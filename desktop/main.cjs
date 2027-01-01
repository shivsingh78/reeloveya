/** The window of Reeloveya on Windows. It starts the server, shows its pages and ends it again. No video work, no AI and no
 *  project data here: this process only owns windows, dialogs and the life of the server. */
const { app, BrowserWindow, dialog, ipcMain, Menu, Notification, screen, session, shell } = require("electron");
const { execFile, spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const TEST = app.commandLine.hasSwitch("reeloveya-test"); // lets the acceptance test use its own folders
const home = (TEST && process.env.REELOVEYA_HOME) || path.join(process.env.LOCALAPPDATA || app.getPath("appData"), "Reeloveya");
const resources = process.resourcesPath, server = path.join(resources, "server"), bin = path.join(resources, "bin");
const files = { settings: path.join(home, "desktop.json"), running: path.join(home, "running.json"), logs: path.join(home, "logs") };
fs.mkdirSync(files.logs, { recursive: true });
app.setPath("userData", path.join(home, "window"));
app.setAppUserModelId("in.madquick.reeloveya");

const read = (file, other) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return other; } };
const write = (file, value) => { fs.writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 1)); fs.renameSync(`${file}.tmp`, file); };
const settings = () => ({ workspace: (TEST && process.env.REELOVEYA_WORK) || path.join(app.getPath("home"), "Reeloveya"), ...read(files.settings, {}) });
const save = change => write(files.settings, { ...read(files.settings, {}), ...change });

// ---- the log: programs and errors, kept small -----------------------------------------------------------------------
const logFile = path.join(files.logs, "reeloveya.log");
function log(text) {
  try {
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > 2_000_000) fs.renameSync(logFile, `${logFile}.old`);
    fs.appendFileSync(logFile, `${new Date().toISOString()} ${String(text).trimEnd()}\n`);
  } catch {}
}

// ---- the server -----------------------------------------------------------------------------------------------------
let child, origin = "", secret = "", busy = 0, quitting = false, crashes = [], win;
/** Only what the programs need. Keys or settings of other software on this computer do not reach them. */
function environment(workspace, port) {
  const e = {};
  for (const k of ["SystemRoot", "windir", "SystemDrive", "ComSpec", "PATH", "PATHEXT", "TEMP", "TMP", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "LOCALAPPDATA", "APPDATA", "ProgramData", "ProgramFiles", "USERNAME", "USERDOMAIN", "COMPUTERNAME", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "OS", "PSModulePath", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY"]) if (process.env[k]) e[k] = process.env[k];
  return {
    ...e, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", DO_NOT_TRACK: "1",
    HYPERFRAMES_NO_TELEMETRY: "1", HYPERFRAMES_NO_UPDATE_CHECK: "1", HYPERFRAMES_NO_AUTO_INSTALL: "1", HYPERFRAMES_NO_OPTIONAL_INSTALL: "1", HYPERFRAMES_SKIP_SKILLS: "1",
    HYPERFRAMES_BROWSER_PATH: path.join(bin, "chrome", "chrome-headless-shell.exe"),
    CHROME_LOG_FILE: path.join(files.logs, "drawing.log"), // or it writes beside itself, into the app
    APP_MODE: "live", AUTH_SECRET: randomBytes(32).toString("hex"), REELOVEYA_START_SECRET: secret, REELOVEYA_DESKTOP: "1",
    REELOVEYA_DATA_DIR: workspace, REELOVEYA_MODELS_DIR: path.join(home, "models"), REELOVEYA_PORT: String(port || ""),
    TRANSCRIBE_PYTHON: path.join(bin, "python", "python.exe"),
    REELOVEYA_MCP_PROGRAM: path.join(bin, "node.exe"), REELOVEYA_MCP_SCRIPT: path.join(server, "mcp.mjs"),
    ...(TEST ? JSON.parse(process.env.REELOVEYA_TEST_ENV || "{}") : {}),
  };
}
function startServer() {
  return new Promise((ok, no) => {
    const { workspace, port } = settings();
    try { fs.mkdirSync(workspace, { recursive: true }); } catch { return no(new Error(`The work folder cannot be used: ${workspace}`)); }
    secret = randomBytes(32).toString("hex");
    const c = child = spawn(path.join(bin, "node.exe"), [path.join(server, "server.mjs")], { cwd: server, env: environment(workspace, port), windowsHide: true, stdio: ["ignore", "pipe", "pipe", "ipc"] });
    let up = false;
    const slow = setTimeout(() => { if (!up) { no(new Error("The editing service did not start within a minute.")); void stopServer(); } }, 60_000);
    for (const s of [c.stdout, c.stderr]) s.on("data", b => log(b));
    c.on("error", e => { clearTimeout(slow); no(e); });
    c.on("message", m => {
      if (m?.type === "ready" && Number.isInteger(m.port)) {
        up = true; clearTimeout(slow);
        origin = `http://127.0.0.1:${m.port}`;
        if (m.port !== port) save({ port: m.port });
        write(files.running, { url: origin, data: workspace, pid: c.pid });
        log(`ready at ${origin}`);
        ok();
      } else if (m?.type === "failed") { clearTimeout(slow); no(new Error(String(m.message))); }
      else if (m?.type === "jobs") jobs(m);
    });
    c.on("exit", (code, signal) => {
      clearTimeout(slow);
      log(`the editing service ended (${signal ?? code})`);
      if (child !== c) return;
      child = undefined; busy = 0; progress();
      fs.rmSync(files.running, { force: true });
      if (!up) return no(new Error("The editing service ended while it was starting."));
      if (!quitting && !c.stopping) void recover();
    });
  });
}
/** Asks first. Whatever is still there after that is ended, with the programs it started. */
function stopServer() {
  const c = child;
  if (!c || c.exitCode !== null) return Promise.resolve();
  c.stopping = true;
  return new Promise(ok => {
    const force = setTimeout(() => execFile(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe"), ["/PID", String(c.pid), "/T", "/F"], { windowsHide: true }, () => {}), 8000);
    const giveUp = setTimeout(ok, 12_000);
    c.once("exit", () => { clearTimeout(force); clearTimeout(giveUp); ok(); });
    try { c.send("stop"); } catch {}
  });
}
/** The pages belong to the person at this Windows account; the server is told so by a secret of this start. */
async function signIn() {
  const r = await fetch(`${origin}/api/desktop/session`, { method: "POST", headers: { "x-reeloveya-start": secret }, signal: AbortSignal.timeout(30_000) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || `The editing service answered with status ${r.status}`);
  await session.defaultSession.cookies.set({ url: origin, name: "rv_session", value: body.session, httpOnly: true, sameSite: "strict", path: "/" });
}
async function begin() {
  await startServer();
  await signIn();
  // A session lasts 12 hours; a window can stay open longer.
  clearInterval(begin.again);
  begin.again = setInterval(() => void signIn().catch(e => log(e.message)), 6 * 3_600_000);
}
async function recover() {
  crashes = [...crashes.filter(t => Date.now() - t < 5 * 60_000), Date.now()];
  if (crashes.length > 2) return trouble(new Error("The editing service stopped several times in a row."));
  try { const at = win && !win.isDestroyed() ? new URL(win.webContents.getURL()).pathname : "/editor"; await begin(); await win?.loadURL(origin + (at.startsWith("/") ? at : "/editor")); notify("Reeloveya was restarted", "The editing service had stopped. Your work is saved."); }
  catch (e) { trouble(e); }
}
async function trouble(e) {
  log(`trouble: ${e?.stack ?? e}`);
  if (TEST) { console.error(e); return app.exit(1); }
  const { response } = await dialog.showMessageBox({ type: "error", title: "Reeloveya", message: "Reeloveya could not start", detail: `${e.message}\n\nYour work is not affected.`, buttons: ["Try again", "Open the log folder", "Quit"], cancelId: 2, noLink: true });
  if (response === 2) return app.quit();
  if (response === 1) { await shell.openPath(files.logs); return trouble(e); }
  try { await stopServer(); await begin(); openWindow("/editor"); } catch (x) { trouble(x); }
}

// ---- telling the person ---------------------------------------------------------------------------------------------
const progress = () => { if (win && !win.isDestroyed()) win.setProgressBar(busy ? 2 : -1); };
function notify(title, body, to) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, silent: true });
  n.on("click", () => { show(); if (to) void win.loadURL(origin + to); });
  n.show();
}
function jobs(m) {
  busy = Number(m.busy) || 0;
  progress();
  if (win?.isFocused()) return;
  for (const j of (Array.isArray(m.ended) ? m.ended : []).slice(0, 3)) {
    const what = { analyze: "The recording was analysed", plan: "The edit is ready", preview: "The preview is ready", export: "The finished video is ready" }[j.kind];
    if (what && /^[\w-]{1,40}$/.test(j.project)) notify(j.ok ? what : "Something did not work", j.ok ? "Open Reeloveya to see it." : "Open Reeloveya for the reason.", `/editor/${j.project}`);
  }
}

// ---- the window -----------------------------------------------------------------------------------------------------
const ours = url => { try { return !!origin && new URL(url).origin === origin; } catch { return false; } };
const outside = url => { try { if (new URL(url).protocol === "https:") void shell.openExternal(url); } catch {} };
function show() { if (!win || win.isDestroyed()) return openWindow("/editor"); if (win.isMinimized()) win.restore(); win.focus(); }
function openWindow(to) {
  if (win && !win.isDestroyed()) return void win.loadURL(origin + to);
  const b = settings().bounds, area = screen.getPrimaryDisplay().workAreaSize;
  const visible = b && screen.getAllDisplays().some(d => b.x < d.bounds.x + d.bounds.width - 80 && b.x + b.width > d.bounds.x + 80 && b.y >= d.bounds.y - 10 && b.y < d.bounds.y + d.bounds.height - 80);
  win = new BrowserWindow({
    ...(visible ? b : { width: Math.min(1440, area.width), height: Math.min(920, area.height) }), minWidth: 720, minHeight: 560, backgroundColor: "#0b0b0f", title: "Reeloveya", show: !TEST || !process.env.REELOVEYA_HIDDEN,
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false, spellcheck: false, backgroundThrottling: !TEST },
  });
  win.on("close", e => {
    if (!win.isMaximized() && !win.isMinimized()) save({ bounds: win.getBounds() });
    if (quitting || !busy || TEST) return;
    const r = dialog.showMessageBoxSync(win, { type: "question", title: "Reeloveya", message: "A video is still being worked on", detail: "If you quit now, the work is stopped. Batches go on at the next start; a single preview has to be started again.", buttons: ["Keep working", "Stop and quit"], defaultId: 0, cancelId: 0, noLink: true });
    if (r === 0) e.preventDefault();
  });
  // Windows is shutting down or the person signs out: there is little time.
  win.on("session-end", () => { quitting = true; try { child?.send("stop"); } catch {} });
  win.webContents.on("render-process-gone", (_e, d) => { log(`the page ended: ${d.reason}`); if (!quitting) win.reload(); });
  void win.loadURL(origin + to);
  progress();
}
app.on("web-contents-created", (_e, c) => {
  c.setWindowOpenHandler(({ url }) => { if (!ours(url)) outside(url); else void win.loadURL(url); return { action: "deny" }; });
  for (const event of ["will-navigate", "will-redirect"]) c.on(event, (e, url) => { if (!ours(url)) { e.preventDefault(); outside(url); } });
  c.on("will-attach-webview", e => e.preventDefault());
});

// ---- what a page may ask --------------------------------------------------------------------------------------------
/** Only the main page of our own server is answered. */
const answer = (name, fn) => ipcMain.handle(name, (e, ...args) => { if (!win || e.sender !== win.webContents || e.senderFrame !== win.webContents.mainFrame || !ours(e.senderFrame.url)) throw new Error("Not allowed"); return fn(...args); });
answer("info", async () => {
  const gpu = await app.getGPUInfo("complete").catch(() => ({})), status = app.getGPUFeatureStatus();
  const name = gpu.auxAttributes?.glRenderer || "Unknown";
  return { version: app.getVersion(), gpu: String(name).replace(/^ANGLE \(([^,]*), ([^,(]*).*$/, "$2").trim().slice(0, 80) || "Unknown", hardware: String(status.gpu_compositing).startsWith("enabled") };
});
answer("pick-folder", async why => {
  const r = await dialog.showOpenDialog(win, { title: why === "model" ? "Folder of a speech model" : "Folder an AI app may import from", properties: ["openDirectory"] });
  return r.canceled ? null : r.filePaths[0];
});
answer("open-logs", async () => { await shell.openPath(files.logs); });
answer("choose-workspace", () => chooseWorkspace());
async function chooseWorkspace(given) {
  if (busy) return { error: "Something is still being worked on. Wait until it is done." };
  const r = given ? { filePaths: [given] } : await dialog.showOpenDialog(win, { title: "Folder for your work", defaultPath: settings().workspace, properties: ["openDirectory", "createDirectory"] });
  const to = r.filePaths?.[0], from = settings().workspace;
  if (!to || to === from) return {};
  if (to.startsWith("\\\\")) return { error: "Choose a folder on this computer, not on the network." };
  const inside = path.relative(path.dirname(resources), to);
  if (!inside.startsWith("..") && !path.isAbsolute(inside)) return { error: "That folder belongs to the app itself and is emptied by updates. Choose another." };
  const there = fs.readdirSync(to);
  // Never spread over a folder full of other things.
  if (there.length && !there.includes("reeloveya.sqlite")) return { error: "Choose an empty folder, or one that already holds Reeloveya work." };
  await stopServer();
  save({ workspace: to });
  try { await begin(); } catch (e) { await stopServer(); save({ workspace: from }); await begin(); await win.loadURL(`${origin}/setup`); return { error: `That folder cannot be used: ${e.message}` }; }
  await win.loadURL(`${origin}/setup`);
  return {};
}

const side = half => { const a = screen.getDisplayMatching(win.getBounds()).workArea, w = Math.max(720, Math.floor(a.width / 2)); win.unmaximize(); win.setBounds({ x: half ? a.x + a.width - w : a.x, y: a.y, width: w, height: a.height }); };
function menu() {
  const go = to => () => { show(); void win.loadURL(origin + to); };
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: "File", submenu: [{ label: "Videos", accelerator: "Ctrl+Shift+E", click: go("/editor") }, { label: "Many videos at once", click: go("/editor/batches") }, { type: "separator" }, { label: "Open work folder", click: () => shell.openPath(settings().workspace) }, { type: "separator" }, { role: "quit", label: "Quit" }] },
    { label: "Edit", submenu: ["cut", "copy", "paste", "selectAll"].map(role => ({ role })) }, // undo belongs to the editor page
    { label: "View", submenu: [{ role: "reload" }, { type: "separator" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" }, { label: "Left half, next to another app", click: () => side(0) }, { label: "Right half, next to another app", click: () => side(1) }, { role: "togglefullscreen" }] },
    { label: "Settings", submenu: [{ label: "Setup", click: go("/setup") }, { label: "AI Integrations", click: go("/settings/ai") }] },
    { label: "Help", submenu: [{ label: "Open the log folder", click: () => shell.openPath(files.logs) }, { label: "Licences", click: () => shell.openPath(path.join(resources, "LICENSES")) }, { label: `Version ${app.getVersion()}`, enabled: false }] },
  ]));
}

// ---- start and end --------------------------------------------------------------------------------------------------
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", show);
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", e => {
    if (quitting) return;
    e.preventDefault();
    quitting = true;
    clearInterval(begin.again);
    void stopServer().finally(() => { log("closed"); app.exit(0); });
  });
  app.whenReady().then(async () => {
    log(`start ${app.getVersion()}`);
    session.defaultSession.setPermissionRequestHandler((c, what, done) => done(ours(c.getURL()) && ["fullscreen", "clipboard-sanitized-write"].includes(what)));
    session.defaultSession.setPermissionCheckHandler((_c, what, from) => ours(from) && ["fullscreen", "clipboard-sanitized-write"].includes(what));
    menu();
    try { await begin(); const r = await fetch(`${origin}/api/desktop/setup?first`, { headers: { Cookie: (await session.defaultSession.cookies.get({ url: origin })).map(c => `${c.name}=${c.value}`).join("; ") } }); openWindow((await r.json()).done ? "/editor" : "/setup"); }
    catch (e) { void trouble(e); }
  });
}
