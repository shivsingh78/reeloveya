// A stand-in for the Ollama server on a loopback port. It runs no model.
import { createServer } from "node:http";

const scenes = {
  english: ["Pick one clear offer for weekdays.", "Tell regulars when it runs.", "Check what changed after a week."],
  hindi: ["हफ़्ते के लिए एक साफ़ ऑफ़र चुनें।", "ग्राहकों को समय बताएं।", "एक हफ़्ते बाद नतीजा देखें।"],
  hinglish: ["Weekdays ke liye ek clear offer chuno.", "Regulars ko timing batao.", "Ek hafte baad result dekho."],
};
const hooks = { english: "Quiet afternoons at your cafe?", hindi: "आपका कैफ़े दोपहर में खाली है?", hinglish: "Dopahar mein cafe khali hai?" };
const scene = text => ({ narration: text, visual: "Counter close-up", onScreenText: text.slice(0, 40), stockQuery: "cafe counter" });
export function answer(task, user) {
  if (task === "editplan") return { keep: [...user.matchAll(/"id":"(s\d+)"/g)].map(m => m[1]), captionPosition: "bottom", captionSize: "medium", transition: "crossfade", zoom: "none", rationale: "Keeps every segment in order." };
  if (task === "look") return { notes: [{ scene: 1, text: "The caption touches the chin." }] };
  if (task === "agent") return { calls: [], done: true, summary: "Nothing to do in the stand-in." };
  if (task === "storyboard") return { beats: [...user.matchAll(/"n":(\d+)/g)].map(m => ({ n: Number(m[1]), template: "talk", title: "", items: [], highlight: "", picture: "", file: "", fullScreen: false })) };
  const language = /Language: (hindi|hinglish)/.exec(user)?.[1] ?? "english";
  if (task === "analyze") return { category: "Local business", hookType: "question", pattern: "Names a pain, then offers one step", audience: "Cafe owners", opportunities: ["Show the prep routine before opening"] };
  if (task === "scene") return scene(scenes[language][2]);
  return { hook: hooks[language], scenes: scenes[language].map(scene), cta: scenes[language][2] };
}

/** `behave(body)` may return { status, body, text, delay, drop } to simulate a failure. */
export async function startMockOllama({ model = "qwen3:4b-instruct", behave } = {}) {
  const requests = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", c => (raw += c));
    req.on("end", () => {
      const send = (status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(typeof body === "string" ? body : JSON.stringify(body)); };
      if (req.url === "/api/tags") return send(200, { models: [{ name: model }] });
      const body = JSON.parse(raw);
      if (req.url === "/api/show") return send(200, { capabilities: ["completion", "vision"] });
      requests.push(body);
      if (req.url === "/api/generate") return send(200, { done: true }); // unloading the model
      const b = behave?.(body) ?? {};
      if (b.drop) return res.socket.destroy();
      if (body.model !== model) return send(404, { error: `model '${body.model}' not found` });
      const props = Object.keys(body.format.properties);
      const task = props.includes("notes") ? "look" : props.includes("calls") ? "agent" : props.includes("beats") ? "storyboard" : props.includes("keep") ? "editplan" : props.includes("category") ? "analyze" : props.includes("scenes") ? "script" : "scene";
      const text = b.text ?? JSON.stringify(answer(task, body.messages[1].content));
      setTimeout(() => send(b.status ?? 200, b.body ?? { message: { role: "assistant", content: text }, done: true, done_reason: "stop", prompt_eval_count: 500, eval_count: 200 }), b.delay ?? 0);
    });
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${server.address().port}`, requests, close: () => new Promise(r => { server.closeAllConnections(); server.close(r); }) };
}
