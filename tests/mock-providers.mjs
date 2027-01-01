// Preloaded into the test server: fake provider responses, and every other outside request is refused.
import { readFileSync } from "node:fs";

const real = globalThis.fetch;
const media = process.env.MOCK_MEDIA_DIR;
const json = body => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
const scene = { narration: "Start with one clear offer today.", visual: "Counter close-up", onScreenText: "One clear offer", stockQuery: "cafe counter" };
const answers = {
  analyze: { category: "Local business", hookType: "question", pattern: "Names a pain, then offers one step", audience: "Cafe owners", opportunities: ["Show the prep routine before opening"] },
  script: { hook: "Quiet afternoons at your cafe?", scenes: [scene, { ...scene, narration: "Tell regulars when it runs.", onScreenText: "Say when" }, { ...scene, narration: "Check what changed after a week.", onScreenText: "Measure it" }], cta: "Save this for later" },
  scene: { ...scene, narration: "Rewritten: offer one thing only.", onScreenText: "Only one thing" },
};

// A made-up provider answers whatever the request's own schema asks for.
const filled = s => s.anyOf ? filled(s.anyOf[0]) : s.enum ? s.enum[0] : s.type === "object" ? Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, filled(v)])) : s.type === "array" ? [] : s.type === "boolean" ? true : s.type === "string" ? "text" : 0;
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  if (["127.0.0.1", "localhost"].includes(url.hostname)) return real(input, init);
  if (url.hostname === "api.anthropic.com") {
    const key = new Headers(init.headers).get("authorization")?.replace("Bearer ", ""), no = (status, type, message) => new Response(JSON.stringify({ type: "error", error: { type, message } }), { status, headers: { "content-type": "application/json" } });
    if (!key?.startsWith("sk-ant-canary")) return no(401, "authentication_error", "invalid x-api-key");
    if (url.pathname === "/v1/models") return json({ data: [{ id: "claude-opus-5-6", type: "model" }, { id: "claude-haiku-5-5", type: "model" }], has_more: false });
    const body = JSON.parse(init.body);
    if (key.includes("slow")) await new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason)));
    return json({ id: "msg_1", type: "message", role: "assistant", model: body.model, stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(filled(body.output_config.format.schema)) }], usage: { input_tokens: 120, output_tokens: 30 } });
  }
  if (url.hostname === "api.openai.com") {
    if (url.pathname === "/v1/models") return json({ data: [{ id: "gpt-6-luna" }, { id: "gpt-5.4-mini" }] });
    const name = JSON.parse(init.body).text.format.name;
    return json({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(answers[name]) }] }], usage: { input_tokens: 900, output_tokens: 300 } });
  }
  if (url.hostname === "api.sarvam.ai") return json({ audios: [readFileSync(`${media}/voice.wav`).toString("base64")] });
  if (url.hostname === "api.pexels.com") return json({ videos: [{ url: "https://www.pexels.com/video/test-1/", duration: 4, width: 720, height: 1280, image: "https://images.pexels.com/thumb.png", user: { name: "Test Author", url: "https://www.pexels.com/@test" }, video_files: [{ file_type: "video/mp4", width: 720, height: 1280, link: "https://videos.pexels.com/clip.mp4" }] }] });
  if (url.hostname === "videos.pexels.com") return new Response(readFileSync(`${media}/clip.mp4`), { headers: { "content-type": "video/mp4" } });
  throw new Error(`Test blocked an outside request to ${url.hostname}`);
};
