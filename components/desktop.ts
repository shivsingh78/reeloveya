/** What the desktop window offers to its pages. In a browser there is nothing, and the pages do without. */
export interface Desktop {
  info(): Promise<{ version: string; gpu: string; hardware: boolean }>;
  pickFolder(why: "media" | "model"): Promise<string | null>;
  chooseWorkspace(): Promise<{ error?: string }>;
  openLogs(): Promise<void>;
}
export const desktop = (): Desktop | undefined => typeof window === "undefined" ? undefined : (window as unknown as { reeloveya?: Desktop }).reeloveya;
