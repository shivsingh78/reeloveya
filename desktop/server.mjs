/** Runs the Reeloveya server inside the installed app, by the Node that comes with it. The window program starts it, talks
 *  to it over a private channel and is the only reason it exists: when that channel closes, for whatever reason, it ends
 *  its work and itself. Listens on this computer only. */
import { createServer } from "node:http";
import next from "next";

const dir = import.meta.dirname, hostname = "127.0.0.1";
process.chdir(dir);
let ending = false;
function end(code = 0) {
  if (ending) return;
  ending = true;
  // The same signal a stopped server gets elsewhere: open streams close. Programs of running jobs end with this process.
  for (const f of process.listeners("SIGTERM")) try { f("SIGTERM"); } catch {}
  server?.close();
  setTimeout(() => process.exit(code), 300);
}
let server;
process.on("message", m => { if (m === "stop") end(); });
process.on("disconnect", () => end());

const listen = port => new Promise((ok, no) => {
  const s = createServer();
  s.requestTimeout = 0; // a long recording may take its time to be copied
  s.once("error", no);
  s.listen(port, hostname, () => { s.off("error", no); ok(s); });
});
try {
  const wanted = Number(process.env.REELOVEYA_PORT) || 0;
  server = await listen(wanted).catch(() => listen(0));
  const { port } = server.address();
  process.env.APP_URL = `http://${hostname}:${port}`;
  const app = next({ dev: false, dir, hostname, port });
  const handle = app.getRequestHandler();
  let ready = false;
  server.on("request", (req, res) => { if (ready) return handle(req, res); res.statusCode = 503; res.end(); });
  await app.prepare();
  ready = true;
  process.send?.({ type: "ready", port });
} catch (e) {
  console.error("The server could not start:", e?.stack ?? e);
  process.send?.({ type: "failed", message: String(e?.message ?? e).slice(0, 300) });
  end(1);
}
