/** Speech models a person can choose. Each is fixed to one published revision and every file is checked against the
 *  checksum published with it. Nothing is fetched until somebody presses the button that names the size. */
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statfsSync, statSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { changePrefs } from "../ai/prefs.ts";
import { config } from "../env.ts";
import { AppError } from "../store.ts";

/** sha256 of large files; for small ones the id Git gives their content. */
interface Part { name: string; size: number; sha256?: string; blob?: string }
export interface SpeechModel { id: string; title: string; about: string; repo: string; revision: string; memoryGb: number; files: Part[] }
export const MODELS: SpeechModel[] = [
  { id: "small", title: "Small", about: "Hindi, English and others. Quick; makes more mistakes in Hindi and Hinglish.", repo: "Systran/faster-whisper-small", revision: "536b0662742c02347bc0e980a01041f333bce120", memoryGb: 1.5, files: [
    { name: "config.json", size: 2370, blob: "e5047537059bd8f182d9ca64c470201585015187" }, { name: "tokenizer.json", size: 2203239, blob: "7818adb6de9fa3064d3ff81226fdd675be1f6344" },
    { name: "vocabulary.txt", size: 459861, blob: "c9074644d9d1205686f16d411564729461324b75" }, { name: "model.bin", size: 483546902, sha256: "3e305921506d8872816023e4c273e75d2419fb89b24da97b4fe7bce14170d671" }] },
  { id: "large-v3-turbo", title: "Large (turbo)", about: "Best for Hindi and Hinglish. Slower, and needs more memory.", repo: "mobiuslabsgmbh/faster-whisper-large-v3-turbo", revision: "0a363e9161cbc7ed1431c9597a8ceaf0c4f78fcf", memoryGb: 4, files: [
    { name: "config.json", size: 2263, blob: "0351d1d6870005e865747b781b5d7c23ea0459cd" }, { name: "preprocessor_config.json", size: 340, blob: "931c77a740890c46365c7ae0c9d350ba3cca908f" }, { name: "tokenizer.json", size: 2710337, blob: "17456db595adc78a973f97d69d8cb50bc87c0b1c" },
    { name: "vocabulary.json", size: 1068114, blob: "0adcd01e7c237205d593b707e66dd5d7bc785d2d" }, { name: "model.bin", size: 1617884929, sha256: "e76620f83d5f5b69efd3d87e3dc180c1bd21df9fbebacfd4335e5e1efcc018da" }] },
  { id: "small.en", title: "Small, English only", about: "Only for English speech. It cannot hear Hindi.", repo: "Systran/faster-whisper-small.en", revision: "d1d751a5f8271d482d14ca55d9e2deeebbae577f", memoryGb: 1.5, files: [
    { name: "config.json", size: 2657, blob: "ced3fd5bbb3e9f7664658065d2d36164712cf1d5" }, { name: "tokenizer.json", size: 2128466, blob: "15d7bdf9ba25718ca2504eec6a8f02bc55af0a6a" },
    { name: "vocabulary.txt", size: 422309, blob: "ee695b8d3e3c10d488304e04468efec4ca27554a" }, { name: "model.bin", size: 483545366, sha256: "62b2a45b05ee59acb4a5341b33ee35e041395d378d418a18acfe4c9e768ee37a" }] },
];
export const sizeOf = (m: SpeechModel) => m.files.reduce((n, f) => n + f.size, 0);
export const modelsDir = () => process.env.REELOVEYA_MODELS_DIR || path.join(config().storagePath, "models");
export const folderOf = (m: SpeechModel) => path.join(modelsDir(), m.id);
/** Complete means every file is there in its full size. Their content was checked before they got their names. */
export const installed = (m: SpeechModel) => m.files.every(f => { try { return statSync(path.join(folderOf(m), f.name)).size === f.size; } catch { return false; } });

interface Fetching { id: string; done: number; total: number; stop: AbortController; error?: string }
const g = globalThis as unknown as { rvFetching?: Fetching };
export const fetching = () => g.rvFetching && { id: g.rvFetching.id, done: g.rvFetching.done, total: g.rvFetching.total, error: g.rvFetching.error, running: !g.rvFetching.stop.signal.aborted && !g.rvFetching.error && g.rvFetching.done < g.rvFetching.total };
export const stopFetching = () => g.rvFetching?.stop.abort();

async function right(file: string, f: Part): Promise<boolean> {
  const h = f.sha256 ? createHash("sha256") : createHash("sha1").update(`blob ${f.size}\0`);
  for await (const c of createReadStream(file)) h.update(c);
  return h.digest("hex") === (f.sha256 ?? f.blob);
}
/** Starts a download and returns at once. An interrupted one goes on where it stopped. */
export function fetchModel(id: unknown, from = "https://huggingface.co", list = MODELS): Promise<void> {
  const m = list.find(x => x.id === id);
  if (!m) throw new AppError("Unknown speech model", 404);
  if (fetching()?.running) throw new AppError("A model is already being downloaded", 409);
  const dir = folderOf(m), total = sizeOf(m);
  mkdirSync(dir, { recursive: true });
  const s = statfsSync(dir), free = s.bavail * s.bsize;
  if (free < total + 2 * 1024 ** 3) throw new AppError(`This needs ${(total / 1e9 + 2).toFixed(1)} GB of free disk space, and ${(free / 1e9).toFixed(1)} GB are free`, 507);
  const state: Fetching = (g.rvFetching = { id: m.id, done: 0, total, stop: new AbortController() }), { signal } = state.stop;
  return (async () => {
    let before = 0;
    for (const f of m.files) {
      const file = path.join(dir, f.name), part = `${file}.part`;
      if (!(existsSync(file) && statSync(file).size === f.size)) {
        let have = existsSync(part) ? statSync(part).size : 0;
        if (have > f.size) { rmSync(part); have = 0; }
        if (have < f.size) {
          const r = await fetch(`${from}/${m.repo}/resolve/${m.revision}/${f.name}`, { signal, headers: have ? { Range: `bytes=${have}-` } : {} });
          if (!r.ok || !r.body) throw new Error(`The server answered with status ${r.status}`);
          if (r.status !== 206) have = 0;
          let got = have;
          const count = async function* (source: AsyncIterable<Uint8Array>) { for await (const c of source) { got += c.length; if (got > f.size) throw new Error(`${f.name} is larger than published`); state.done = before + got; yield c; } };
          await pipeline(Readable.fromWeb(r.body as never), count, createWriteStream(part, { flags: have ? "a" : "w" }), { signal });
        }
        if (statSync(part).size !== f.size || !await right(part, f)) { rmSync(part, { force: true }); throw new Error(`${f.name} arrived damaged and was deleted. Try again`); }
        renameSync(part, file);
      }
      state.done = before += f.size;
    }
    useModel(m.id);
  })().catch(e => { state.error = signal.aborted ? "Stopped. It goes on from here next time." : /fetch failed|ENOTFOUND|ECONN|terminated/.test(String(e?.message)) ? "The connection broke off. Try again; it goes on from here." : String(e?.message ?? e).slice(0, 200); });
}
/** A model from the list, or a folder that already holds one in the same form. */
export function useModel(choice: string) {
  const m = MODELS.find(x => x.id === choice), dir = m ? folderOf(m) : choice;
  if (m ? !existsSync(path.join(dir, "model.bin")) : !path.isAbsolute(dir) || !["model.bin", "config.json", "tokenizer.json"].every(f => existsSync(path.join(dir, f)))) throw new AppError("There is no speech model in that folder. It needs model.bin, config.json and tokenizer.json.");
  changePrefs(config().storagePath, p => { p.speechModel = dir; });
}
export function removeModel(id: unknown) {
  const m = MODELS.find(x => x.id === id);
  if (!m) throw new AppError("Unknown speech model", 404);
  if (fetching()?.running && fetching()?.id === id) throw new AppError("Stop the download first", 409);
  rmSync(folderOf(m), { recursive: true, force: true });
  if (config().edit.transcribeModel === folderOf(m)) changePrefs(config().storagePath, p => { delete p.speechModel; });
}
