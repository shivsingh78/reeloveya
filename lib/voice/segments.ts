/** Narration per beat: cached by text, language, model and voice, so only changed segments are re-generated. */
import { createHash } from "node:crypto";
import { assetPath, storeAsset } from "../assets.ts";
import { reserve, settle } from "../billing.ts";
import { config, providerProblem } from "../env.ts";
import { AppError, repo } from "../store.ts";
import { beats } from "../timing.ts";
import type { ScriptContent } from "../types.ts";
import { inrPerThousand, sarvamProvider, VoiceError, type VoiceProvider } from "./sarvam.ts";

export const segmentKey = (text: string, language: string, model: string, voice: string) =>
  "tts:" + createHash("sha256").update([text, language, model, voice].join("\u0000")).digest("hex");

export async function synthesizeSegments(content: ScriptContent, videoId: string, provider?: VoiceProvider) {
  const c = config();
  const problem = providerProblem("sarvam", c);
  if (problem) throw new AppError(`Voice provider unavailable. ${problem}`, 503);
  const voice = provider ?? sarvamProvider(c.sarvam.key, c.sarvam.model, c.sarvam.voice);
  const out: { file: string; duration: number }[] = [];
  for (const beat of beats(content)) {
    const key = segmentKey(beat.spoken, content.language, c.sarvam.model, c.sarvam.voice);
    let asset = (await repo.read()).assets.find(a => a.cacheKey === key);
    if (!asset) {
      const usd = (beat.spoken.length / 1000) * inrPerThousand(c.sarvam.model) / c.usdInr;
      const job = await reserve("sarvam", usd, videoId);
      let spent = 0;
      try {
        const audio = await voice.synthesize(beat.spoken, content.language);
        spent = usd;
        asset = await storeAsset(audio, ".wav", { kind: "audio", source: "sarvam", label: `Voice ${c.sarvam.voice}: ${beat.spoken.slice(0, 40)}`, license: "Sarvam AI output, per account terms", cacheKey: key });
      } catch (e) {
        if (e instanceof VoiceError && e.billable) spent = usd;
        throw e instanceof VoiceError ? new AppError(e.message, 502) : e;
      } finally {
        await settle(job, spent, `${beat.spoken.length} characters`);
      }
    }
    out.push({ file: assetPath(asset.file), duration: asset.duration! });
  }
  return out;
}
