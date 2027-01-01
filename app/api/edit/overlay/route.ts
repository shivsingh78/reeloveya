import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { authorize, failure } from "@/lib/http";
import { FONTS } from "@/lib/render/composition";

let kit: Promise<{ fonts: Record<string, string>; gsap: string }> | undefined;
/** The fonts and the animation library the renderer uses, for the editor's sealed overlay, which may load nothing itself. */
const load = async () => {
  const nm = path.join(process.cwd(), "node_modules"), names = ["latin", "devanagari"].flatMap(set => [...[500, 700, 800].map(w => [FONTS.poppins.pkg, `${FONTS.poppins.pkg}-${set}-${w}-normal.woff2`]), [FONTS.noto.pkg, `${FONTS.noto.pkg}-${set}-800-normal.woff2`]]);
  return {
    fonts: Object.fromEntries(await Promise.all(names.map(async ([pkg, f]) => [f, (await readFile(path.join(nm, "@fontsource", pkg, "files", f))).toString("base64")]))) as Record<string, string>,
    gsap: await readFile(path.join(nm, "gsap/dist/gsap.min.js"), "utf8"),
  };
};
export async function GET(req: Request) {
  try {
    await authorize(req);
    return NextResponse.json(await (kit ??= load().catch(e => { kit = undefined; throw e; })), { headers: { "Cache-Control": "private, max-age=3600" } });
  } catch (e) { return failure(e); }
}
