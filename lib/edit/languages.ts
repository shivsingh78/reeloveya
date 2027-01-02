/** The spoken languages a project can be set to. One more is one more line here; `whisper` is what the speech model is
 *  told, and `script` is what captions are written in unless the project says otherwise. */
export const SPOKEN = [
  { id: "", label: "Detect automatically", whisper: "", script: undefined },
  { id: "hi", label: "Hindi", whisper: "hi", script: "devanagari" },
  { id: "hi-en", label: "Hinglish (Hindi and English mixed)", whisper: "hi", script: "roman" },
  { id: "en", label: "English", whisper: "en", script: "roman" },
] as const;
/** Raised when decoding changes, so a transcript made by the earlier method is made again when it is next asked for. */
export const TRANSCRIBER = 4;
export const SCRIPTS = [{ id: "roman", label: "Roman letters" }, { id: "devanagari", label: "Devanagari" }] as const;
export type CaptionScript = (typeof SCRIPTS)[number]["id"];
export const spoken = (id = "") => SPOKEN.find(l => l.id === id);
export const whisperCode = (id = "") => spoken(id)?.whisper ?? id;
/** What captions are written in for this project; undefined leaves them as the speech model wrote them. */
export const scriptFor = (p: { language?: string; captionScript?: CaptionScript }): CaptionScript | undefined => p.captionScript ?? (p.language === "hi-en" ? "roman" : undefined);
