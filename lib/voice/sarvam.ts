import type { Language } from "../types.ts";

export interface VoiceProvider { name: string; synthesize(text: string, language: Language): Promise<Buffer> }
export class VoiceError extends Error {
  billable: boolean;
  constructor(message: string, billable = false) { super(message); this.billable = billable; }
}
const CODES: Record<Language, string> = { english: "en-IN", hindi: "hi-IN", hinglish: "hi-IN" };
/** INR per 1,000 characters, pay-as-you-go, checked 2026-12-30. */
export const inrPerThousand = (model: string) => (model === "bulbul:v4-flash" ? 2 : 3);

export function sarvamProvider(key: string, model: string, speaker: string, fetcher: typeof fetch = fetch, sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))): VoiceProvider {
  return {
    name: "sarvam",
    async synthesize(text, language) {
      if (!text.trim() || text.length > 2500) throw new VoiceError("Narration must be 1 to 2,500 characters");
      let res: Response | undefined;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          res = await fetcher("https://api.sarvam.ai/text-to-speech", {
            method: "POST", signal: AbortSignal.timeout(60_000),
            headers: { "api-subscription-key": key, "Content-Type": "application/json" },
            body: JSON.stringify({ text, language_code: CODES[language], model, speaker, output_audio_codec: "wav", speech_sample_rate: 24000 }),
          });
        } catch { throw new VoiceError("Sarvam did not respond in time", true); }
        if (res.status !== 429 && res.status < 500) break;
        if (attempt < 2) await sleep(800 * 2 ** attempt);
      }
      if (!res!.ok) {
        const reason = res!.status === 401 || res!.status === 403 ? "Sarvam rejected the API key" : res!.status === 402 ? "Sarvam quota exhausted" : res!.status === 429 ? "Sarvam rate limit reached" : `Sarvam returned HTTP ${res!.status}`;
        throw new VoiceError(reason);
      }
      const body: any = await res!.json().catch(() => null);
      const audio = Buffer.from(typeof body?.audios?.[0] === "string" ? body.audios[0] : "", "base64");
      if (audio.length < 100 || audio.toString("ascii", 0, 4) !== "RIFF") throw new VoiceError("Sarvam returned no usable audio", true);
      return audio;
    },
  };
}
