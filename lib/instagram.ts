const RESERVED = new Set(["p","reel","reels","stories","explore","accounts","direct","tv","about","developer","legal"]);
export type ParsedInstagram = { kind: "reel" | "profile"; handle: string; url: string };

export function parseInstagramUrl(input: string): ParsedInstagram | null {
  let u: URL;
  try { u = new URL(input.trim()); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (!/^(www\.)?instagram\.com$/i.test(u.hostname) || u.port || u.username) return null;
  const parts = u.pathname.split("/").filter(Boolean);
  if (parts.length === 2 && ["reel", "reels", "p"].includes(parts[0]) && /^[A-Za-z0-9_-]{5,40}$/.test(parts[1]))
    return { kind: "reel", handle: parts[1], url: `https://www.instagram.com/reel/${parts[1]}/` };
  if (parts.length === 1 && !RESERVED.has(parts[0].toLowerCase()) && /^[A-Za-z0-9._]{1,30}$/.test(parts[0]))
    return { kind: "profile", handle: parts[0], url: `https://www.instagram.com/${parts[0]}/` };
  return null;
}
