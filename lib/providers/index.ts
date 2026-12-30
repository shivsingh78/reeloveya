import type { Language, ScriptContent } from "../types.ts";
// Provider boundaries. Only ScriptProvider has a (demo) implementation today.
export interface ScriptRequest { topic: string; observation?: string; language: Language; duration: number }
export interface ScriptProvider { name: string; generate(req: ScriptRequest): Promise<ScriptContent> }
export interface VoiceProvider { name: string; synthesize(text: string, language: Language): Promise<string> }
export interface TranscriptionProvider { name: string; transcribe(file: string): Promise<string> }
export interface VideoProvider { name: string; render(content: ScriptContent, outFile: string): Promise<void> }
