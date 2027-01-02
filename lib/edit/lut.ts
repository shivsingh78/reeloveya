/** Colour tables (.cube). An uploaded one is read as numbers only, and what ffmpeg gets is always written anew from them. */
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { AppError, newId } from "../store.ts";

export interface Lut { size: number; low: number[]; high: number[]; values: Float64Array }
export const LUT_BYTES = 12 * 1024 * 1024;
export function parseLut(text: string): Lut {
  const bad = (why: string): never => { throw new AppError(`That is not a colour table this editor can use: ${why}`); };
  let size = 0, low = [0, 0, 0], high = [1, 1, 1], n = 0, values = new Float64Array(0);
  const three = (s: string[]) => { const v = s.map(Number); if (v.length !== 3 || v.some(x => !Number.isFinite(x) || Math.abs(x) > 100)) bad("a line does not hold three numbers"); return v; };
  for (const raw of text.split(/\r\n|\n|\r/)) {
    const row = raw.trim();
    if (!row || row[0] === "#") continue;
    const [word, ...rest] = row.split(/\s+/);
    if (/^[-+.\d]/.test(word)) {
      if (!size) bad("the size of the table is missing");
      if (n >= values.length) bad("it has too many lines");
      for (const v of three([word, ...rest])) values[n++] = v;
    } else if (word === "LUT_3D_SIZE") { size = Number(rest[0]); if (!Number.isInteger(size) || size < 2 || size > 65) bad("tables of 2 to 65 steps are supported"); values = new Float64Array(size ** 3 * 3); }
    else if (word === "DOMAIN_MIN") low = three(rest);
    else if (word === "DOMAIN_MAX") high = three(rest);
    else if (word === "LUT_3D_INPUT_RANGE") { const [a, b] = rest.map(Number); if (!(b > a)) bad("its range is wrong"); low = [a, a, a]; high = [b, b, b]; }
    else if (word === "LUT_1D_SIZE") bad("it is one-dimensional; a 3D table is needed");
    else if (word !== "TITLE") bad("it has lines that do not belong in a .cube file");
  }
  if (!size || n !== values.length) bad("lines are missing");
  if (high.some((h, i) => h <= low[i])) bad("its range is wrong");
  return { size, low, high, values };
}
/** The table at part of its strength, as a file of ours. Made once. */
export function lutFile(source: string, sha: string, strength: number, dir: string): string {
  const out = path.join(dir, `lut-${sha.slice(0, 32)}-${Math.round(strength * 100)}.cube`);
  if (existsSync(out)) return out;
  if (statSync(source).size > LUT_BYTES) throw new AppError("That colour table is too large");
  const { size: n, low, high, values } = parseLut(readFileSync(source, "utf8")), rows: string[] = [`LUT_3D_SIZE ${n}`, `DOMAIN_MIN ${low.join(" ")}`, `DOMAIN_MAX ${high.join(" ")}`];
  for (let b = 0, k = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++, k += 3) rows.push([r, g, b].map((i, c) => { const same = low[c] + ((high[c] - low[c]) * i) / (n - 1); return (same + (values[k + c] - same) * strength).toFixed(6); }).join(" "));
  mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${newId()}.cube`);
  writeFileSync(tmp, rows.join("\n") + "\n");
  renameSync(tmp, out);
  return out;
}
/** A path inside a filter description: quoted for the graph, and its colons and quotes for the filter. */
export const inFilter = (file: string) => `'${file.replaceAll("\\", "/").replaceAll(":", "\\:").replaceAll("'", "'\\\\\\''")}'`;
