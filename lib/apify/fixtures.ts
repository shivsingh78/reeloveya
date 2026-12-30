// SYNTHETIC provider responses, shaped like the documented actor output. No network calls.
// Handles/shortcodes starting with these words simulate problems: private_, missing_, thin_, fail_, slow_ / GONE, THIN.
import { ProviderError, type Transport } from "./client.ts";

const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const captions = [
  "Stop discounting your weekday coffee\nDo this instead.",
  "5 things your menu is getting wrong\nSave this.",
  "Why do regulars stop coming back?\nHere is what we found.",
  "Behind the counter at 6 am\nOur opening routine.",
];
const reel = (code: string, owner: string, i: number) => ({
  type: "Video", shortCode: code, url: `https://www.instagram.com/reel/${code}/`, ownerUsername: owner,
  caption: captions[i % captions.length], likesCount: 900 + i * 350, commentsCount: 40 + i * 12,
  videoPlayCount: 14000 + i * 6000, timestamp: day(i + 1),
});

export const syntheticTransport: Transport = {
  async run(actor, input, limits) {
    const target = String((input.usernames as string[] | undefined)?.[0] ?? (input.username as string[])[0]);
    const code = /\/reel\/([^/]+)/.exec(target)?.[1];
    const handle = code ? "synthetic_creator" : target.toLowerCase();
    await new Promise(r => setTimeout(r, handle.startsWith("slow_") || code?.startsWith("SLOW") ? 1500 : 50));
    if (handle.startsWith("fail_")) throw new ProviderError("Apify run timed out after 120s and was asked to stop (synthetic)", true);
    let items: unknown[];
    if (handle.startsWith("missing_") || code?.startsWith("GONE"))
      items = [{ error: "not_found", errorDescription: "Post or profile does not exist" }];
    else if (actor.includes("profile"))
      items = [{ username: handle, fullName: "Synthetic profile", followersCount: handle.startsWith("thin_") ? undefined : 8200, postsCount: 120, private: handle.startsWith("private_"), verified: false }];
    else if (code)
      items = [code.startsWith("THIN") ? { ...reel(code, handle, 0), likesCount: -1, videoPlayCount: undefined } : reel(code, handle, 1)];
    else
      items = captions.map((_, i) => reel(`SYN${handle.replace(/[^A-Za-z0-9]/g, "").slice(0, 12)}${i}`, handle, i));
    return { items: items.slice(0, limits.maxItems), usd: 0 };
  },
};
