/** AI Video Editor records. Plans are immutable: a change is always a new version. */
import type { AiId } from "../ai/prefs.ts";
export type Aspect = "9:16" | "1:1" | "16:9";
export interface Approval { version: number; planHash: string; by: string; at: string }
export interface EditProject {
  id: string; ownerId: string; name: string; aspect: Aspect; createdAt: string; updatedAt: string;
  context?: string; instructions?: string; targetSec?: number; brand?: string;
  language?: string; // spoken language, an id from languages.ts; unset lets the speech model decide
  captionScript?: "roman" | "devanagari"; // unset: as the speech model wrote it
  approval?: Approval; // cleared by every new plan version
  roughApproval?: Approval;
  run?: number; // workflow thread number
  clientId?: string;
  style?: StyleRules; // kept for this project only; it goes before the client's style
  /** What the owner lets an outside AI app read. Nothing until they say so in the editor. */
  sharing?: { text: boolean; frames: boolean; by: string; at: string };
  /** The one company whose model, asked by this app, may read this project's words. */
  cloud?: { provider: "openai" | "anthropic"; by: string; at: string };
}

export interface MediaProbe {
  duration: number; width: number; height: number; fps: number; videoCodec: string; audioCodec?: string; hasAudio: boolean; container: string;
}
export interface EditMedia {
  id: string; projectId: string; role: "raw" | "reference" | "broll" | "music" | "lut"; name: string; file: string; sha256: string; sizeBytes: number; createdAt: string; probe: MediaProbe;
}
export interface Word { start: number; end: number; word: string; p?: number } // p: how sure the speech model was
/** Something about a transcript that a person should check before relying on it. */
export interface TranscriptWarning { kind: "missing" | "no-words" | "unsure" | "timing" | "language"; start: number; end: number; note: string }
export interface Transcript {
  edited?: true; // corrected by a person: not heard again unless asked
  note?: string; at?: string; // what made this wording, and when
  heard?: string; // the language it was decoded in
  warnings?: TranscriptWarning[];
  status: "done" | "unavailable" | "failed" | "no-audio" | "unreliable"; detail: string; model?: string; version?: number; language?: string;
  vocabulary?: string; // the names the speech model was given to expect
  fixes?: { heard: string; written: string; at: number }[]; // names respelled the way the person typed them
  segments: { start: number; end: number; text: string; words: Word[]; logprob?: number }[];
}
export interface MediaAnalysis {
  earlier?: Transcript[]; // wordings this one replaced, newest first
  later?: Transcript[]; // what Undo took back
  revision?: number; // counts changes, so that two people cannot overwrite each other
  unapplied?: [number, number]; // stretch of the recording where the captions may still say the old words
  id: string; projectId: string; mediaId: string; sha256: string; createdAt: string;
  scenes: number[]; silences: [number, number][]; fades: number;
  frames: { t: number; file: string }[]; transcript: Transcript;
  visual: "unavailable";
  /** Short dips in level: safe places to change framing without cutting speech. */
  pauses?: [number, number][];
  quality?: { t: number; luma: number; blur: number }[];
  /** Where the face usually is, as fractions of the frame. Position only; nothing else about the picture is known. */
  subject?: { cx: number; cy: number; size: number };
  subjectNote?: string;
  faces?: { t: number; cx: number }[];
}
export interface Characteristics {
  pace?: "fast" | "medium" | "slow"; avgShotSec?: number; cutsPerMinute?: number; wordsPerMinute?: number; silenceRatio?: number;
  aspect?: Aspect; transition?: "cut" | "fade" | "crossfade"; captions?: boolean; captionPosition?: "bottom" | "middle" | "top";
  captionSize?: "medium" | "large"; zoom?: "none" | "punch" | "slow"; framing?: "fit" | "crop"; notes?: string;
}
export interface EditReference {
  id: string; projectId: string; createdAt: string; kind: "url" | "video" | "observation" | "description";
  key: string; // used to refuse duplicates
  label: string; url?: string; mediaId?: string; insightId?: string; text?: string;
  status: "usable" | "unavailable" | "pending"; characteristics: Characteristics; limitations: string[];
}

export interface Cue { start: number; end: number; text: string; words?: Word[]; key?: string; fixed?: true } // fixed: worded or timed by hand, so no rule divides, joins or moves it
/** What a scene shows besides the speaker. A closed set: plans and models cannot supply markup or filters. */
export const TEMPLATES = ["talk", "hook", "strike", "window", "counter", "checklist", "product", "chat", "flow", "wordmark", "previous", "channels", "broll", "callout", "lowerthird", "compare", "steps"] as const;
export const LAYOUTS = ["full", "split", "card"] as const; // speaker full frame, speaker under a panel, graphic only
export interface SceneSpec {
  template: (typeof TEMPLATES)[number]; layout: (typeof LAYOUTS)[number];
  title?: string; value?: number;
  items?: { text: string; at: number }[]; // source time, so an item lands on its word
  assets?: string[]; // uploaded pictures of this project
  /** What the scene has, lacks or could use, and what is shown if nothing is uploaded. */
  need?: { status: "available" | "missing" | "generatable" | "optional"; what: string; fallback: string };
  reason: string;
  /** Set by hand. dx and dy move a floating graphic, as shares of the frame. */
  hidden?: true; dx?: number; dy?: number; scale?: number; opacity?: number;
}
/** How a motion graphic moves: its speed, how far parts travel, whether they spring, and whether they leave again. */
export interface MotionStyle { speed?: number; intensity?: number; spring?: boolean; exit?: boolean }
/** What a motion graphic shows. Pictures are ids of uploaded files. */
export interface Fields { title?: string; subtitle?: string; value?: number; of?: number; unit?: string; items?: { text: string; value?: number }[]; pictures?: string[] }
/** How a position is reached from the one before it: a name, or the two handles of a cubic Bezier curve. */
export type Ease = "linear" | "smooth" | "in" | "out" | "inOut" | "overshoot" | [number, number, number, number];
/** How a layer comes or goes. left, right, top and bottom: from or to that side of the frame. */
export interface Reveal { kind: "fade" | "pop" | "rise" | "focus" | "left" | "right" | "top" | "bottom" | "wipe" | "wipeUp" | "iris"; seconds: number; ease?: Ease }
/** Times are in the clip's own source file. */
export interface Callout { start: number; end: number; text: string }
export interface Cutaway { mediaId: string; start: number; end: number }
export interface Clip {
  id: string; mediaId: string; start: number; end: number; // seconds in the source file
  framing: "fit" | "crop"; cropX: number; zoom: "none" | "punch" | "slow"; speed?: number;
  callout?: Callout; broll?: Cutaway;
  transition: { type: "cut" | "fade" | "crossfade"; duration: number }; // how this clip begins
  captions: Cue[]; // source time
  scene?: SceneSpec;
  tail?: number; // seconds the last frame is held, for the end card
  /** Zoom set by hand: at a source time, how close (1 is the whole frame) and the point (0 to 1) that keeps its place. */
  keyframes?: { at: number; scale: number; x: number; y: number; ease?: Ease }[];
  volume?: number; // 1 is as recorded
  track?: [number, number][]; // [seconds from the clip start, cropX], to follow the speaker
}
export type FontName = "poppins" | "noto";
/** Colours are #rrggbb. x is the middle and y the top of the lines, as shares of the frame; both replace `position`. */
export interface CaptionStyle { font?: FontName; color?: string; background?: string; highlight?: string; scale?: number; align?: "left" | "center" | "right"; x?: number; y?: number }
/** A title, picture, video or sound placed freely in time. Positions are shares of the frame and name its middle. */
export interface Element {
  id: string; kind: "text" | "image" | "video" | "sound" | "graphic"; clip: string; at: number; seconds: number; // from this moment of this clip, for so long
  x: number; y: number; width: number; rotation?: number; opacity?: number; under?: true; hidden?: true;
  text?: string; font?: FontName; size?: number; color?: string; background?: string; align?: "left" | "center" | "right";
  /** A motion graphic: which one, what it says and its second colour. */
  template?: string; fields?: Fields; accent?: string; motion?: MotionStyle;
  asset?: string; crop?: { x: number; y: number; w: number; h: number };
  moves?: { at: number; x: number; y: number; scale: number; rotation?: number; opacity?: number; ease?: Ease }[]; // seconds from its start
  enter?: Reveal; exit?: Reveal;
  /** mask round: rounded corners; circle: a round window. blur: smear while it moves, 1 for a shutter that never closes. */
  mask?: "round" | "circle"; border?: string; shadow?: true; blur?: number;
  /** Videos and sounds: where in their file they begin, and how loud they are. volume 1 is as loud as the speech; without
   *  it a video is silent. `duck` is how many dB it stays below while someone speaks. */
  from?: number; volume?: number; fadeIn?: number; fadeOut?: number; duck?: number;
}
/** Background sound. volume 1 is as loud as the speech; `under` is how many dB it stays below while someone speaks. */
export interface Music { mediaId: string; volume: number; from?: number; fadeIn?: number; fadeOut?: number; under: number }
export type ColorPreset = "none" | "natural" | "warm" | "cool" | "punchy";
export type RemovalReason = "silence" | "not selected" | "false start" | "repeated" | "filler" | "feedback";
export interface PlanBody {
  projectId: string; aspect: Aspect; sources: string[]; clips: Clip[];
  captions: { enabled: boolean; position: "bottom" | "middle" | "top"; size: "medium" | "large"; animation?: "none" | "rise" | "word" } & CaptionStyle;
  /** Free layers over the video, from the back to the front. */
  elements?: Element[];
  /** Layers nobody may change until they are unlocked. */
  locks?: string[];
  audio: { keepOriginal: true; normalize?: boolean; denoise?: "light" | "strong"; volume?: number; fadeIn?: number; fadeOut?: number; music?: Music };
  color?: ColorPreset;
  /** A colour table the person uploaded, over the whole picture. */
  lut?: { mediaId: string; strength: number };
  blur?: number; // smear of the camera while it zooms, as for layers
  brand?: string;
  stage?: "rough" | "edit"; // rough: cuts and framing only, approved before any composing
  cta?: { title: string; subtitle?: string };
  removed: { mediaId: string; start: number; end: number; reason: RemovalReason }[];
  limitations: string[];
  provenance: { references: string[]; analyses: string[] };
}
/** How a client's videos should look. Every field is optional: what is not said is left to the video. */
export interface StyleRules {
  captions?: Partial<Omit<PlanBody["captions"], "enabled">>; zoom?: "none" | "punch" | "slow"; transition?: "cut" | "fade" | "crossfade"; pace?: "fast" | "medium" | "slow";
  color?: ColorPreset; brand?: string; targetSec?: number;
  rules?: string[]; // in words, for whoever plans
  spellings?: { heard: string; written: string }[]; avoid?: SceneSpec["template"][];
  pictures?: string[]; // given to every new video of the client
}
export interface Client { id: string; ownerId: string; name: string; createdAt: string }
/** One version of a client's style. Never changed; going back makes a new one. */
export interface ClientStyle { id: string; ownerId: string; clientId: string; version: number; rules: StyleRules; why: string; by: string; createdAt: string; restores?: number }
/** One entry of the notebook. Never changed: taking one back adds "forgotten". */
export interface MemoryEvent {
  id: string; ownerId: string; at: string; kind: "approved" | "rejected" | "corrected" | "style" | "forgotten"; scope: "video" | "project" | "style";
  projectId?: string; clientId?: string; version?: number; reason?: string; of?: string; key?: string;
  data?: { rules?: StyleRules; spellings?: { heard: string; written: string }[]; version?: number; about?: string[]; hook?: string; opening?: string; graphics?: string[]; seconds?: number; cutsPerMinute?: number; look?: StyleRules; score?: number; findings?: string[] };
}
export type BatchStep = "analyze" | "plan" | "compose" | "preview" | "revise" | "export";
export interface BatchItem {
  id: string; projectId: string; name: string; key?: string;
  step: BatchStep; state: "waiting" | "working" | "review" | "exported" | "failed" | "cancelled";
  seq: number; tries: number; repairs: number; // seq names each step once, so that a restart finds its job again
  job?: string; version?: number; feedback?: string; error?: string;
  before?: { version: number; score: number }; // what an automatic repair started from
}
export interface Batch {
  id: string; ownerId: string; name: string; createdAt: string; clientId?: string; status: "open" | "paused" | "cancelled";
  brief: { context?: string; instructions?: string; brand?: string; language?: string; targetSec?: number };
  cloud?: "openai" | "anthropic"; // the person allowed this company for every video of the batch
  items: BatchItem[];
}
export interface AiReport { calls: number; asked: number; accepted: number; retried: number; failures: string[]; fallback: { scene: number; why: string }[] }
export interface EditPlan extends PlanBody {
  id: string; version: number; createdAt: string;
  planner: { source: AiId | "fallback" | "feedback" | "agent" | "history"; model?: string; ms: number; note: string };
  /** What the model was asked and what it could not do, so a plan never hides that rules stood in for it. */
  ai?: AiReport;
  parentVersion?: number; changes?: string[]; feedback?: string;
  key?: string; // makes creation idempotent
  /** What was remembered when this version was planned. */
  memory?: { clientId?: string; style?: number; examples: string[]; applied: string[] };
  restores?: number; // made by undo or redo: the version whose contents this is
  redo?: number[]; // versions that were undone, latest last
}
export type PlanSummary = Pick<EditPlan, "id" | "version" | "createdAt" | "planner" | "parentVersion" | "changes" | "stage" | "restores" | "redo" | "feedback">;
/** Something the check of a finished preview measured or found in its plan. */
export interface Finding {
  scene: number; time: number; code: string; severity: "blocking" | "major" | "minor";
  evidence: string; fix?: string; op?: unknown; confidence: number;
}
export type EditJobKind = "analyze" | "plan" | "preview" | "revise" | "compose" | "export";
export interface EditJob {
  id: string; projectId: string; kind: EditJobKind; status: "queued" | "running" | "completed" | "failed" | "cancelled";
  createdAt: string; finishedAt?: string; attempts: number; progress: string; error?: string;
  planVersion?: number; file?: string; info?: { width: number; height: number; duration: number; sizeBytes: number; hasAudio: boolean; loudness?: number; warnings?: string[]; reusedClips?: number; sheets?: { scenes: number[] }[]; look?: { at: string; by: string; provider: string; model: string; usd: number; stills: number; notes: { scene: number; text: string }[] }; findings?: Finding[]; score?: number };
  sharp?: true; // a preview in full size
  key?: string; feedback?: string; baseVersion?: number; ms?: number; estimatedCostUsd?: number;
  timeline?: boolean; // after analysing, lay out a first timeline by rules when there is none
  section?: { media: string; from: number; to: number; language?: string }; // only this stretch is transcribed again
  worker?: string; beatAt?: string; // which running copy of the app has it, and when that last said so
  lease?: string; // names one run of the job: a run that was replaced can no longer write
}
