import type { AiId } from "./ai/prefs.ts";
import type { EditJob, EditMedia, EditPlan, EditProject, EditReference, MediaAnalysis, Batch, Client, ClientStyle, MemoryEvent } from "./edit/types.ts";
export type Language = "english" | "hindi" | "hinglish";
export type ScriptStatus = "DRAFT" | "IN_REVIEW" | "APPROVED" | "REJECTED";
export type RenderStatus = "queued" | "rendering" | "completed" | "failed";
export type Origin = "demo" | "manual" | "upload" | "apify";

export interface Metrics { views: number; likes: number; comments: number; followers: number }
export interface Insight {
  id: string; createdAt: string; origin: Origin;
  topic: string; observation: string; sourceUrl?: string; sourceKind?: "reel" | "profile";
  uploadFile?: string; uploadInfo?: string;
  metrics?: Partial<Metrics>; score: number | null; hookAnalysis: string; opportunities: string[]; imported?: Imported; analysis?: Analysis;
}
// Set only on imported posts (origin "apify").
export interface Imported {
  synthetic: boolean; externalId: string; owner: string; caption: string;
  postedAt?: string; collectedAt: string; missing: string[];
}
export interface Profile {
  username: string; fullName: string; followers?: number; postsCount?: number;
  verified: boolean; synthetic: boolean; collectedAt: string;
}
export type ImportStatus = "running" | "completed" | "insufficient" | "failed";
export interface ImportJob {
  id: string; createdAt: string; finishedAt?: string; url: string; synthetic: boolean;
  status: ImportStatus; message: string; added: number; updated: number; skipped: number; costUsd: number;
}
export interface Spend { jobId: string; at: string; usd: number; provider?: "apify" | "openai" | "anthropic" | "sarvam"; videoId?: string; units?: string }
export interface Scene { narration: string; visual: string; onScreenText: string; stockQuery?: string; assetId?: string }
export type Role = "editor" | "approver";
export interface User { id: string; email: string; role: Role; passwordHash: string; createdAt: string }
export interface Audit { id: string; at: string; actor: string; action: string; scriptId: string; version: number; hash: string; note?: string }
export interface Snapshot { id: string; postId: string; at: string; views?: number; likes?: number; comments?: number }
export interface Asset {
  id: string; createdAt: string; kind: "image" | "video" | "audio"; file: string; source: "pexels" | "company" | "sarvam";
  label: string; license: string; sourceUrl?: string; author?: string; authorUrl?: string;
  width?: number; height?: number; duration?: number; cacheKey?: string;
}
export interface Watch { id: string; url: string; intervalHours: number; createdAt: string; createdBy: string; lastRunAt?: string; lastMessage?: string }
export interface Generation { source: AiId | "template"; model?: string; ms: number; usd: number }
export interface AiCall { provider?: AiId; /** what went wrong, see LlmErrorKind */ kind?: string; projectId?: string; jobId?: string; ms?: number; id: string; at: string; task: string; model: string; promptVersion: string; inputTokens: number; outputTokens: number; usd: number; ok: boolean; error?: string }
export interface Analysis { category: string; hookType: string; pattern: string; audience: string; opportunities: string[]; model: string; promptVersion: string; source?: AiId; ms?: number }
export interface ScriptContent {
  hook: string; scenes: Scene[]; cta: string;
  duration: number; language: Language; narrationFile?: string; narrationName?: string;
  hookAssetId?: string; ctaAssetId?: string;
}
export interface Script {
  id: string; createdAt: string; updatedAt: string; topic: string; insightId?: string;
  status: ScriptStatus; version: number; content: ScriptContent; provider: string;
  approval?: { version: number; hash: string; at: string };
  reviewNote?: string;
  history: { version: number; at: string; content: ScriptContent }[];
  generation?: Generation;
  voiceRevision?: number; // bumps when a narration segment is re-synthesised
}
export interface Render {
  id: string; scriptId: string; version: number; topic: string; status: RenderStatus;
  createdAt: string; finishedAt?: string; content: ScriptContent;
  file?: string; width?: number; height?: number; duration?: number; sizeBytes?: number;
  hasAudio?: boolean; error?: string;
  quality?: "preview" | "final"; attempts?: number; voiceRevision?: number;
  voice?: "sarvam" | "upload" | "none"; captionSync?: "segment audio" | "estimated"; note?: string;
}
export interface Settings {
  brandName: string; handle: string; accent: string; logoAssetId?: string;
  font: "noto" | "poppins"; captions: "reveal" | "static" | "off"; brief: string;
}
export interface Activity { id: string; at: string; text: string; ownerId?: string }
export interface Database {
  editProjects: EditProject[]; editMedia: EditMedia[]; editAnalyses: MediaAnalysis[];
  editReferences: EditReference[]; editPlans: EditPlan[]; editJobs: EditJob[];
  clients: Client[]; clientStyles: ClientStyle[]; editMemory: MemoryEvent[]; batches: Batch[];
  insights: Insight[]; scripts: Script[]; renders: Render[];
  activity: Activity[]; settings: Settings;
  profiles: Profile[]; imports: ImportJob[]; spend: Spend[];
  users: User[]; audit: Audit[]; snapshots: Snapshot[]; assets: Asset[]; watches: Watch[]; aiCalls: AiCall[];
}
