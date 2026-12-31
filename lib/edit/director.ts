/** Decides what each moment of an approved rough cut should show. Rules over what was actually said, in English,
 *  Hinglish and Hindi: no visual model, no invented claims, prices or results. Every choice can be changed by feedback. */
import { cropFor, FPS } from "./timeline.ts";
import type { Clip, Cue, EditMedia, EditProject, MediaAnalysis, PlanBody, SceneSpec, Word } from "./types.ts";

const round = (n: number) => Math.round(n * 1000) / 1000;
export const bare = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "");

// Each idea once per language it is said in. Matching is on whole words.
const W = {
  one: /^(individual|individually|ek-?ek|एक-?एक)$/, no: /^(nahi|nahin|not|never|नहीं|मत)$/,
  campaign: /^(campaign|automatically|automation|कैंपेन|मेंपेन|ऑटोमेटिक)$/,
  image: /^(image|photo|picture|इमेज|फोटो)$/, price: /^(price|prices|कीमत|प्राइस|दाम)$/, discount: /^(discount|offer|डिस्काउंट|दिस्काउंट|ऑफर)$/, name: /^(naam|name|नाम)$/,
  buy: /^(purchase|buy|order|checkout|kharid\p{L}*|खरीद\p{L}*|पर्चेस|ऑर्डर)$/u,
  ask: /^(doubt|doubts|question|questions|reply|replies|sawaal|डाउट|डाउड|रिप्लाई|लिप्लाई|सवाल)$/,
  previous: /^(previous|pichhli|pichli|पिछली|पिछले|प्रीविस|प्रिविस|प्रवियस)$/,
  channel: /^(instagram|whatsapp|website|facebook|youtube|amazon|flipkart|meesho|shopify|इंस्टाग्राम|इंस्टेख्राम|वाट्सेप|व्हाट्सएप|वेबसाइट|वेबसाइत|वेप्साइत)$/,
  system: /^(system|process|setup|सिस्टम|प्रोसेस)$/,
  product: /^(product|brand|jewell?ery|collection|pendant|ring|प्रोडक्ट|ब्रांड|ब्रन्ड|ज्वेलरी|जूएल्री)$/,
  people: /^(customer|customers|people|orders?|views|sales|followers|ग्राहक|कस्टमर\p{M}*)$/u,
};
const CHANNEL_NAMES: [RegExp, string][] = [[/insta|इंस्ट/i, "Instagram"], [/whats|वाट्स|व्हाट्स/i, "WhatsApp"], [/web|वेब|वेप/i, "Website"], [/face/i, "Facebook"], [/you ?tube/i, "YouTube"], [/amazon/i, "Amazon"], [/flip/i, "Flipkart"], [/meesho/i, "Meesho"], [/shopify/i, "Shopify"]];
const channelName = (w: string) => CHANNEL_NAMES.find(([re]) => re.test(w))?.[1] ?? w;

/** The one word of a caption line worth colouring: a figure or something being talked about. Lines of
 *  connecting words stay plain. */
export function keyword(text: string): string | undefined {
  const words = text.split(/\s+/).map(w => ({ w, b: bare(w) }));
  const best = words.find(x => /\d/.test(x.b)) ?? words.find(x => [W.no, W.one, W.campaign, W.image, W.price, W.discount, W.buy, W.ask, W.channel, W.system, W.product, W.previous, W.people].some(re => re.test(x.b)));
  return best?.w.replace(/^[^\p{L}\p{N}₹]+|[^\p{L}\p{M}\p{N}%]+$/gu, "") || undefined;
}

const wordsOf = (cues: Cue[]): Word[] => cues.flatMap(q => q.words?.length ? q.words : [{ start: q.start, end: q.end, word: q.text }]);

export interface Context { brief?: Pick<EditProject, "brand" | "instructions">; assets: EditMedia[] }

/** The visual for one beat, or plain talking head when nothing said calls for one. Templates in `skip` were
 *  shown a moment ago, so the next thing this beat is about is used instead. */
export function sceneFor(cues: Cue[], ctx: Context, index: number, hook?: string, skip: ReadonlySet<string> = new Set()): SceneSpec {
  const words = wordsOf(cues), flat = words.map(w => ({ ...w, b: bare(w.word) }));
  const find = (re: RegExp) => flat.find(w => re.test(w.b));
  const at = (w?: Word) => round(w?.start ?? cues[0]?.start ?? 0);
  const pictures = ctx.assets.filter(a => !a.probe.duration);
  const named = pictures.filter(a => a.name.replace(/\.\w+$/, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).some(t => t.length > 2 && flat.some(w => w.b === t)));
  const assets = (named.length ? named : pictures).slice(0, 9).map(a => a.id);
  const spec = (template: SceneSpec["template"], layout: SceneSpec["layout"], reason: string, more: Partial<SceneSpec> = {}): SceneSpec | undefined =>
    skip.has(template) ? undefined : { template, layout, reason, ...more };
  const brand = ctx.brief?.brand;
  const number = flat.find(w => /^\d[\d,]*$/.test(w.b) && Number(w.b.replaceAll(",", "")) >= 10);
  const things = [["Name", W.name], ["Image", W.image], ["Price", W.price], ["Discount", W.discount]] as const;
  const ticks = things.map(([text, re]) => ({ text, w: find(re) })).filter(x => x.w);
  const channels = flat.filter(w => W.channel.test(w.b));
  const thing = flat.find(w => W.people.test(w.b))?.b ?? "";

  // In order of how much the picture adds to the words.
  return (index === 0 && hook ? spec("hook", "full", "Opens on the payoff said later in the video", { title: hook }) : undefined)
    ?? (ticks.length >= 2 ? spec("checklist", "split", "Several things are listed, so each is ticked as it is said", { items: ticks.map(x => ({ text: x.text, at: at(x.w) })), assets: assets.slice(0, 1) }) : undefined)
    ?? (number ? spec("counter", "split", "A figure is said, so it counts up on screen", { value: Number(number.b.replaceAll(",", "")), title: plural(thing), items: [{ text: "", at: at(number) }] }) : undefined)
    ?? (find(W.no) && find(W.one) ? spec("strike", "full", "Says it is not done one by one", { title: "One by one", items: [{ text: "", at: at(find(W.no)) }] }) : undefined)
    ?? (channels.length ? spec("channels", "full", "Names where it will be sold or sent", { items: channels.slice(0, 4).map(w => ({ text: channelName(w.b), at: at(w) })) }) : undefined)
    ?? (find(W.ask) ? spec("chat", "split", "Talks about questions and replies", { items: [{ text: "", at: at(find(W.ask)) }] }) : undefined)
    ?? (find(W.previous) ? spec("previous", "split", "Refers to an earlier video", { title: "Previous video" }) : undefined)
    ?? (find(W.buy) ? spec("product", "split", "Talks about buying, so the offer card is shown", { title: "Buy now", items: [{ text: "", at: at(find(W.buy)) }], assets: assets.slice(0, 1) }) : undefined)
    ?? (brand && brand.toLowerCase().split(/\s+/).every(t => flat.some(w => w.b === bare(t))) ? spec("wordmark", "split", "The brand is named", { title: brand }) : undefined)
    ?? (find(W.campaign) ? spec("window", "split", "Describes running it from a screen", { title: "New campaign", items: [{ text: "Run campaign", at: at(find(W.campaign)) }] }) : undefined)
    ?? (find(W.system) ? spec("flow", "full", "Describes a system, shown as steps", { items: ["Message", "Buy", "Reply"].map((text, i) => ({ text, at: round((cues[0]?.start ?? 0) + 0.15 + i * 0.4) })) }) : undefined)
    ?? (assets.length && find(W.product) ? spec("broll", "split", "A product is mentioned and there is an approved picture of it", { assets }) : undefined)
    ?? { template: "talk", layout: "full", reason: "Nothing said calls for a new graphic, so the speaker carries it" };
}

const plural = (w: string) => (/^(customer|order|view|sale|follower)$/.test(w) ? `${w}s` : w);

/** A headline made only of words and figures that are said. */
export function hookTitle(clips: Clip[]): string | undefined {
  const flat = wordsOf(clips.flatMap(c => c.captions)).map(w => bare(w.word));
  const number = flat.find(w => /^\d+$/.test(w) && Number(w) >= 10);
  if (!number) return undefined;
  const thing = flat.find(w => W.people.test(w)) ?? "";
  const lead = flat.find(w => /^(message|email|video|product|मैसेज|मेसेज)$/.test(w));
  return `${lead ? `1 ${lead} → ` : ""}${number} ${plural(thing)}`.trim().slice(0, 60);
}

export function ctaFor(brief?: Context["brief"]): { title: string; subtitle?: string } {
  const asked = /\bcomment\s+["“']?([\p{L}\p{M}\p{N}]{2,20})["”']?/iu.exec(brief?.instructions ?? "")?.[1];
  return { title: asked ? `Comment “${asked.toUpperCase()}”` : "Follow for more", ...(brief?.brand ? { subtitle: brief.brand } : {}) };
}

/** Cuts a clip at caption-line boundaries into beats of about 2 to 5 seconds, on the frame grid so audio stays continuous. */
function beats(c: Clip): Clip[] {
  if (!c.captions.length || (c.speed ?? 1) !== 1) return [c];
  const marks = [c.start];
  for (let i = 0; i + 1 < c.captions.length; i++) {
    const at = c.start + Math.round(((c.captions[i].end + c.captions[i + 1].start) / 2 - c.start) * FPS) / FPS;
    const length = at - marks.at(-1)!;
    const next = c.captions[i + 1].end - marks.at(-1)!;
    if (c.end - at >= 1.2 && (length >= 2.6 || (next > 4.5 && length >= 1.2))) marks.push(round(at));
  }
  marks.push(c.end);
  return marks.slice(1).map((end, i) => {
    const start = marks[i];
    const captions = c.captions.filter(q => (q.start + q.end) / 2 >= start && (q.start + q.end) / 2 < end).map(q => {
      const from = Math.max(start, q.start), to = Math.min(end, q.end);
      return { ...q, start: round(from), end: round(to), ...(q.words ? { words: q.words.map(w => ({ ...w, start: round(Math.min(to, Math.max(from, w.start))), end: round(Math.min(to, Math.max(from, w.end))) })) } : {}) };
    }).filter(q => q.end - q.start > 0.02);
    return { ...c, start, end, captions, transition: i ? { type: "cut" as const, duration: 0 } : c.transition };
  });
}

/** Short on-screen phrases: what fits on one line and can be read at a glance. */
export function phrases(cues: Cue[]): Cue[] {
  return cues.flatMap(q => {
    const words = q.words?.map(w => w.word).join(" ") === q.text ? q.words! : undefined;
    if (!words || q.text.length <= 24) return [q];
    const lines: Word[][] = [[]];
    for (const w of words) {
      const line = lines.at(-1)!;
      if (line.length && (line.length >= 4 || [...line, w].map(x => x.word).join(" ").length > 22)) lines.push([w]); else line.push(w);
    }
    // A single short word left over joins the line before it.
    if (lines.length > 1 && lines.at(-1)!.length === 1 && lines.at(-1)![0].word.length < 7) lines.at(-2)!.push(...lines.pop()!);
    return lines.map((line, i) => ({ start: i ? line[0].start : q.start, end: i + 1 < lines.length ? lines[i + 1][0].start : q.end, text: line.map(w => w.word).join(" "), words: line }));
  }).filter(q => q.end > q.start);
}

/** Camera path for one clip: the measured face positions, smoothed. */
export function trackFor(media: EditMedia, a: MediaAnalysis, c: Clip, aspect: PlanBody["aspect"]): [number, number][] | undefined {
  const near = (a.faces ?? []).filter(f => f.t >= c.start - 2 && f.t <= c.end + 2);
  if (near.length < 2) return undefined;
  const points = near.map((f, i) => {
    const three = near.slice(Math.max(0, i - 1), i + 2).map(x => x.cx);
    const cx = three.reduce((n, x) => n + x, 0) / three.length;
    return [round(Math.max(0, f.t - c.start)), cropFor(media, { ...a, faces: [], subject: { cx, cy: 0.5, size: 0 } }, aspect)] as [number, number];
  }).filter((p, i, all) => !i || p[0] > all[i - 1][0]).slice(0, 8);
  // A still speaker gets a still camera.
  return Math.max(...points.map(p => p[1])) - Math.min(...points.map(p => p[1])) > 0.03 ? points : undefined;
}

export type Source = { media: EditMedia; analysis: MediaAnalysis };

/** The full edit of an approved rough cut. The cuts and the words stay exactly as approved. */
export function direct(rough: PlanBody, sources: Source[], ctx: Context): PlanBody {
  const by = new Map(sources.map(s => [s.media.id, s]));
  const pieces = rough.clips.flatMap(beats).slice(0, 80);
  const hook = hookTitle(pieces);
  let move = 0, pictured = 0;
  const recent: string[] = [], shown: string[] = [];
  const clips = pieces.map((c, i): Clip => {
    // Channel labels build up across neighbouring beats; any other graphic waits two beats before it returns.
    let scene = sceneFor(c.captions, ctx, i, hook, new Set(recent.filter(t => t !== "talk" && t !== "channels")));
    recent.push(scene.template);
    if (recent.length > 2) recent.shift();
    if (scene.template === "channels") {
      for (const it of scene.items!) if (!shown.includes(it.text)) shown.push(it.text);
      scene = { ...scene, items: shown.slice(-4).map(text => ({ text, at: scene.items!.find(x => x.text === text)?.at ?? c.start })) };
    }
    // One picture first, the whole set the next time.
    if (scene.template === "broll" && !pictured++) scene = { ...scene, assets: scene.assets!.slice(0, 1) };
    const { media, analysis } = by.get(c.mediaId)!;
    const zoom: Clip["zoom"] = scene.layout !== "full" ? "none" : (["slow", "punch", "none"] as const)[move++ % 3];
    return {
      ...c, id: `c${i + 1}`, scene, zoom, callout: undefined, broll: undefined,
      framing: analysis.subject ? "crop" : c.framing, cropX: analysis.subject ? cropFor(media, analysis, rough.aspect, c.start, c.end) : c.cropX,
      track: trackFor(media, analysis, c, rough.aspect),
      captions: phrases(c.captions).map(q => ({ ...q, key: keyword(q.text) })),
    };
  });
  clips.at(-1)!.tail = 2.4;
  const limitations = rough.limitations.filter(l => !/No visual model/.test(l));
  limitations.push("Scenes are chosen by rules from the words spoken; no visual model looks at the picture.");
  if (!ctx.assets.length) limitations.push("No pictures uploaded: product cards are shown without a photo.");
  if (clips.some(c => c.scene!.template === "chat" || c.scene!.template === "window" || c.scene!.template === "product")) limitations.push("Screens and chats are illustrations, labelled as samples. Upload real screenshots to replace them.");
  return { ...rough, stage: "edit", clips, cta: ctaFor(ctx.brief), captions: { ...rough.captions, enabled: clips.some(c => c.captions.length), animation: "rise" }, limitations: limitations.slice(0, 30) };
}
