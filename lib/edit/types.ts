/** AI Video Editor records. Plans are immutable: a change is always a new version. */
export type Aspect = "9:16" | "1:1" | "16:9";
export interface Approval { version: number; planHash: string; by: string; at: string }
export interface EditProject {
  id: string; ownerId: string; name: string; aspect: Aspect; createdAt: string; updatedAt: string;
  context?: string; instructions?: string; targetSec?: number; brand?: string;
  language?: "hi" | "en"; // spoken language; unset lets the speech model decide
  approval?: Approval; // cleared by every new plan version
  roughApproval?: Approval;
  run?: number; // workflow thread number
  /** What the owner lets an outside AI app read. Nothing until they say so in the editor. */
  sharing?: { text: boolean; frames: boolean; by: string; at: string };
}

export interface MediaProbe {
  duration: number; width: number; height: number; fps: number; videoCodec: string; audioCodec?: string; hasAudio: boolean; container: string;
}
export interface EditMedia {
  id: string; projectId: string; role: "raw" | "reference" | "broll"; name: string; file: string; sha256: string; sizeBytes: number; createdAt: string; probe: MediaProbe;
}
export interface Word { start: number; end: number; word: string; p?: number } // p: how sure the speech model was
export interface Transcript {
  status: "done" | "unavailable" | "failed" | "no-audio" | "unreliable"; detail: string; model?: string; version?: number; language?: string;
  vocabulary?: string; // the names the speech model was given to expect
  fixes?: { heard: string; written: string; at: number }[]; // names respelled the way the person typed them
  segments: { start: number; end: number; text: string; words: Word[] }[];
}
export interface MediaAnalysis {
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
}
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
  keyframes?: { at: number; scale: number; x: number; y: number }[];
  track?: [number, number][]; // [seconds from the clip start, cropX], to follow the speaker
}
export type ColorPreset = "none" | "natural" | "warm" | "cool" | "punchy";
export type RemovalReason = "silence" | "not selected" | "false start" | "repeated" | "filler" | "feedback";
export interface PlanBody {
  projectId: string; aspect: Aspect; sources: string[]; clips: Clip[];
  captions: { enabled: boolean; position: "bottom" | "middle" | "top"; size: "medium" | "large"; animation?: "none" | "rise" | "word" };
  audio: { keepOriginal: true; normalize?: boolean };
  color?: ColorPreset;
  brand?: string;
  stage?: "rough" | "edit"; // rough: cuts and framing only, approved before any composing
  cta?: { title: string; subtitle?: string };
  removed: { mediaId: string; start: number; end: number; reason: RemovalReason }[];
  limitations: string[];
  provenance: { references: string[]; analyses: string[] };
}
export interface AiReport { calls: number; asked: number; accepted: number; retried: number; failures: string[]; fallback: { scene: number; why: string }[] }
export interface EditPlan extends PlanBody {
  id: string; version: number; createdAt: string;
  planner: { source: "ollama" | "openai" | "fallback" | "feedback" | "agent" | "history"; model?: string; ms: number; note: string };
  /** What the model was asked and what it could not do, so a plan never hides that rules stood in for it. */
  ai?: AiReport;
  parentVersion?: number; changes?: string[]; feedback?: string;
  key?: string; // makes creation idempotent
  restores?: number; // made by undo or redo: the version whose contents this is
  redo?: number[]; // versions that were undone, latest last
}
/** Something the check of a finished preview measured or found in its plan. */
export interface Finding {
  scene: number; time: number; code: string; severity: "blocking" | "major" | "minor";
  evidence: string; fix?: string; op?: unknown; confidence: number;
}
export type EditJobKind = "analyze" | "plan" | "preview" | "revise" | "compose" | "export";
export interface EditJob {
  id: string; projectId: string; kind: EditJobKind; status: "queued" | "running" | "completed" | "failed" | "cancelled";
  createdAt: string; finishedAt?: string; attempts: number; progress: string; error?: string;
  planVersion?: number; file?: string; info?: { width: number; height: number; duration: number; sizeBytes: number; hasAudio: boolean; loudness?: number; warnings?: string[]; reusedClips?: number; findings?: Finding[]; score?: number };
  key?: string; feedback?: string; baseVersion?: number; ms?: number; estimatedCostUsd?: number;
  timeline?: boolean; // after analysing, lay out a first timeline by rules when there is none
  lease?: string; // names one run of the job: a run that was replaced can no longer write
}
