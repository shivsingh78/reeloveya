// Stands in for Electron where Windows does not allow its program to run: main.cjs runs unchanged, its windows do not exist.
// What it asks Electron for is told to the test, and the test may press what a person would press.
const Module = require("node:module"), { EventEmitter } = require("node:events"), path = require("node:path");
process.resourcesPath = process.env.REELOVEYA_RESOURCES;
const tell = (type, data = {}) => process.send?.({ type, ...data }), handlers = {}, cookies = new Map();
let current;
class BrowserWindow extends EventEmitter {
  constructor(o) { super(); this.url = ""; const main = {}; Object.defineProperty(main, "url", { get: () => this.url }); this.webContents = Object.assign(new EventEmitter(), { mainFrame: main, getURL: () => this.url }); current = BrowserWindow.latest(this); tell("window", { prefs: { ...o.webPreferences, preload: path.basename(o.webPreferences.preload) } }); }
  static latest(w) { return w; }
  async loadURL(u) { this.url = u; tell("page", { url: u, cookies: [...cookies.values()] }); }
  isDestroyed() { return false; } isMinimized() { return false; } isMaximized() { return false; } isFocused() { return false; } focus() { tell("focus"); } restore() {} reload() {} unmaximize() {} setBounds() {} getBounds() { return { x: 0, y: 0, width: 1200, height: 800 }; } setProgressBar(n) { tell("progress", { n }); }
}
class Notification { constructor(o) { this.o = o; } on() {} show() { tell("notification", this.o); } static isSupported() { return true; } }
const app = Object.assign(new EventEmitter(), {
  commandLine: { hasSwitch: () => true }, getPath: () => process.env.USERPROFILE, setPath() {}, setAppUserModelId() {}, getVersion: () => "0.1.0", requestSingleInstanceLock: () => true, whenReady: async () => {}, getGPUInfo: async () => ({}), getGPUFeatureStatus: () => ({}),
  quit() { let held = false; app.emit("before-quit", { preventDefault() { held = true; } }); if (!held) process.exit(0); }, exit: c => process.exit(c),
});
const electron = {
  app, BrowserWindow, Notification, Menu: { setApplicationMenu() {}, buildFromTemplate: t => { tell("menu", { labels: t.map(x => x.label) }); return t; } },
  ipcMain: { handle: (n, f) => { handlers[n] = f; } }, dialog: {}, shell: { openPath: async () => "", openExternal: async u => tell("external", { url: u }) },
  screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1040 } }), getAllDisplays: () => [] },
  session: { defaultSession: { setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, cookies: { set: async c => void cookies.set(c.name, c), get: async () => [...cookies.values()] } } },
};
const load = Module._load;
Module._load = function (name, ...rest) { return name === "electron" ? electron : load.call(this, name, ...rest); };
process.on("message", async m => {
  if (m.do === "quit") app.quit();
  if (m.do === "ask") {
    if (m.folder) electron.dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [m.folder] });
    const e = { sender: m.stranger ? {} : current.webContents, senderFrame: m.frame ? { url: m.frame } : current.webContents.mainFrame };
    try { tell("answer", { value: await handlers[m.name](e, ...(m.args ?? [])) ?? null }); } catch (x) { tell("answer", { error: x.message }); }
  }
});
