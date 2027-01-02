/** Draws every scene's graphics and captions with HyperFrames, all changed scenes in one browser session, as
 *  transparent frames that FFmpeg lays over the speaker. All text is escaped; markup and styles are only ours. */
import { hyperframes } from "../programs.ts";
import { copyFileSync, mkdirSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { config } from "../env.ts";
import { FONTS } from "../render/composition.ts";
import { ffmpegPath, ffprobePath, run } from "../render/probe.ts";
import { sceneHtml, type Segment } from "./scene-markup.ts";
import { FPS, frameCount } from "./timeline.ts";

export { captionPlace, captionTop, drawn, fit, PANEL, sceneHtml, stage, THEME, windowOf, type Picture, type Segment } from "./scene-markup.ts";

/** Writes `<out>/00000.png …` for each segment. */
export async function renderScenes(segments: Segment[], size: { width: number; height: number }, work: string) {
  if (!segments.length) return;
  const nm = path.join(process.cwd(), "node_modules"), dir = path.join(work, "scenes"), out = path.join(dir, "out");
  mkdirSync(path.join(dir, "fonts"), { recursive: true });
  mkdirSync(path.join(dir, "assets"), { recursive: true });
  const local = new Map<string, string>();
  const bring = (file: string) => {
    if (!local.has(file)) { const name = `assets/a${local.size}${path.extname(file)}`; copyFileSync(file, path.join(dir, name)); local.set(file, name); }
    return local.get(file)!;
  };
  for (const weight of [500, 700, 800]) for (const set of ["latin", "devanagari"]) {
    const f = `${FONTS.poppins.pkg}-${set}-${weight}-normal.woff2`;
    copyFileSync(path.join(nm, "@fontsource", FONTS.poppins.pkg, "files", f), path.join(dir, "fonts", f));
  }
  for (const set of ["latin", "devanagari"]) { const f = `${FONTS.noto.pkg}-${set}-800-normal.woff2`; copyFileSync(path.join(nm, "@fontsource", FONTS.noto.pkg, "files", f), path.join(dir, "fonts", f)); }
  copyFileSync(path.join(nm, "gsap/dist/gsap.min.js"), path.join(dir, "gsap.min.js"));
  const { html, frames } = sceneHtml(segments.map(s => ({ ...s, assets: s.assets.map(bring), still: s.still && bring(s.still), pictures: Object.fromEntries(Object.entries(s.pictures ?? {}).map(([id, p]) => [id, { ...p, src: bring(p.src) }])) })), size);
  writeFileSync(path.join(dir, "index.html"), html);
  await run(...hyperframes(["render", dir, "-o", out, "--format", "png-sequence", "--fps", String(FPS), "--workers", "1"]), {
    timeout: config().render.timeoutSec * 1000, maxBuffer: 40 * 1024 * 1024,
    env: { ...process.env, HYPERFRAMES_FFMPEG_PATH: ffmpegPath(), HYPERFRAMES_FFPROBE_PATH: ffprobePath(), DO_NOT_TRACK: "1", HYPERFRAMES_NO_TELEMETRY: "1" },
  });
  const all = readdirSync(out).filter(f => f.endsWith(".png")).sort();
  if (all.length < frames) throw new Error(`Scene rendering produced ${all.length} of ${frames} frames`);
  let next = 0;
  for (const s of segments) {
    const to = s.out!;
    mkdirSync(to, { recursive: true });
    for (let i = 0; i < frameCount(s.clip); i++) renameSync(path.join(out, all[next++]), path.join(to, `${String(i).padStart(5, "0")}.png`));
  }
}
