import type { Language, Scene } from "../types.ts";
import type { ScriptProvider } from "./index.ts";

type Line = [screen: string, narration: string];
interface Pack { hook: (t: string) => string; cta: string; body: Line[] }

const packs: Record<Language, Pack> = {
  english: {
    hook: t => `Getting ${t} wrong costs you attention.`,
    cta: "Save this and follow for more.",
    body: [
      ["Pick one goal", "Start with one clear goal."],
      ["Know the viewer", "Name the person you are talking to."],
      ["Show, don't tell", "Show the result before the method."],
      ["Keep it simple", "One idea per scene is enough."],
      ["Test two hooks", "Try two openings and compare."],
      ["Track saves", "Saves tell you what was useful."],
      ["Stay consistent", "Post on a schedule you can keep."],
      ["Improve weekly", "Change one thing every week."],
    ],
  },
  hindi: {
    hook: t => `${t}: क्या आप भी यह गलती कर रहे हैं?`,
    cta: "इसे सेव करें और फ़ॉलो करें।",
    body: [
      ["एक लक्ष्य चुनें", "सबसे पहले एक साफ़ लक्ष्य तय करें।"],
      ["दर्शक को पहचानें", "सोचिए कि आप किससे बात कर रहे हैं।"],
      ["करके दिखाएँ", "तरीके से पहले नतीजा दिखाइए।"],
      ["सरल रखें", "हर सीन में सिर्फ़ एक बात रखें।"],
      ["दो हुक आज़माएँ", "दो शुरुआत बनाकर तुलना करें।"],
      ["सेव गिनें", "सेव बताते हैं कि क्या काम आया।"],
      ["नियमित रहें", "ऐसा समय चुनें जो निभा सकें।"],
      ["हर हफ़्ते सुधारें", "हर हफ़्ते एक चीज़ बदलें।"],
    ],
  },
  hinglish: {
    hook: t => `${t} mein aap bhi yeh galti kar rahe ho?`,
    cta: "Save karo aur follow karo.",
    body: [
      ["Ek goal chuno", "Sabse pehle ek clear goal set karo."],
      ["Audience samjho", "Socho aap kisse baat kar rahe ho."],
      ["Result dikhao", "Method se pehle result dikhao."],
      ["Simple rakho", "Har scene mein bas ek idea."],
      ["Do hooks test karo", "Do alag openings try karke dekho."],
      ["Saves track karo", "Saves batate hain kya useful tha."],
      ["Consistent raho", "Aisa schedule rakho jo nibha sako."],
      ["Weekly improve karo", "Har hafte ek cheez badlo."],
    ],
  },
};

const sceneCount = (d: number) => (d <= 10 ? 2 : d <= 15 ? 3 : d <= 30 ? 5 : 8);

export const demoScriptProvider: ScriptProvider = {
  name: "Demo adapter (template-based, no AI model)",
  async generate({ topic, language, duration }) {
    const pack = packs[language];
    const scenes: Scene[] = pack.body.slice(0, sceneCount(duration)).map(([onScreenText, narration], i) => ({
      onScreenText, narration,
      visual: `Motion graphic: numbered card ${i + 1} with animated headline`,
    }));
    return { hook: pack.hook(topic.slice(0, 60)), scenes, cta: pack.cta, duration, language };
  },
};
