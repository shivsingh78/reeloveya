import { analyzeHook, opportunitiesFor, trendScore } from "../analysis.ts";
import { parseInstagramUrl, type ParsedInstagram } from "../instagram.ts";
import { AppError, log, newId, now, repo } from "../store.ts";
import { monthSpend, reserveIn } from "../billing.ts";
import type { Database, ImportJob, Insight, Metrics, Profile } from "../types.ts";
import { apifyConfig, type ApifyConfig } from "./config.ts";
import { apifyTransport, ProviderError, type Transport } from "./client.ts";
import { syntheticTransport } from "./fixtures.ts";
import { normalizePost, normalizeProfile, providerError, type NormalPost } from "./normalize.ts";

const g = globalThis as unknown as { apifyLive?: Set<string> };
const live = (g.apifyLive ??= new Set<string>());
const FOLLOWER_AGE_MS = 7 * 86_400_000;

export async function apifyStatus() {
  const c = apifyConfig();
  const problem = c.mode === "off" ? (c.enabled ? c.problem : "Apify import is off.") : "";
  return { mode: c.mode, problem, maxPosts: c.maxPosts, maxImportUsd: c.maxImportUsd, monthlyUsd: c.monthlyUsd, monthSpentUsd: monthSpend(await repo.read()) };
}

const stale = (db: Database) => db.imports.filter(j => j.status === "running" && !live.has(j.id));
export async function reconcileImports() {
  if (!stale(await repo.read()).length) return;
  await repo.update(db => stale(db).forEach(j =>
    Object.assign(j, { status: "failed", finishedAt: now(), message: "Interrupted by a server restart. The estimated cost stays counted; check the Apify console." })));
}

/** Validates, checks every limit, reserves budget, then collects in the background. */
export async function startImport(input: unknown, transport?: Transport): Promise<{ job: ImportJob; done: Promise<void> }> {
  const c = apifyConfig();
  if (c.mode === "off") throw new AppError(c.enabled ? `Live collection is locked. ${c.problem}` : "Apify import is off. Use the manual form below.", 403);
  const target = typeof input === "string" ? parseInstagramUrl(input) : null;
  if (!target) throw new AppError("Enter a valid Instagram Reel or profile URL");
  if (target.kind === "profile" && c.allowed.length && !c.allowed.includes(target.handle.toLowerCase()))
    throw new AppError("That profile is not on the authorized list", 403);
  await reconcileImports();
  const synthetic = c.mode === "synthetic";
  // Worst case: one profile result, plus the posts.
  const estimate = synthetic ? 0 : (1 + (target.kind === "profile" ? c.maxPosts : 1)) * c.usdPerResult;
  const id = newId();
  live.add(id); // registered before saving so it is never seen as stale
  let job: ImportJob;
  try {
    job = await repo.update(db => {
      if (db.imports.some(j => j.status === "running")) throw new AppError("Another import is running. Wait for it to finish.", 429);
      const mine = db.imports.filter(j => j.synthetic === synthetic);
      if (mine.filter(j => j.createdAt.slice(0, 10) === now().slice(0, 10)).length >= c.maxPerDay) throw new AppError(`Daily import limit of ${c.maxPerDay} reached`, 429);
      if (mine[0] && Date.now() - Date.parse(mine[0].createdAt) < c.minIntervalSec * 1000) throw new AppError(`Wait ${c.minIntervalSec} seconds between imports`, 429);
      if (mine.some(j => j.url === target.url && j.status !== "failed" && Date.now() - Date.parse(j.createdAt) < c.cacheHours * 3_600_000))
        throw new AppError(`Already imported in the last ${c.cacheHours} hours. The saved results are below.`, 409);
      if (estimate > c.maxImportUsd) throw new AppError(`Estimated cost $${estimate.toFixed(4)} is above the per-import limit of $${c.maxImportUsd}`, 402);
      if (!synthetic) reserveIn(db, "apify", estimate, undefined, id);
      const j: ImportJob = { id, createdAt: now(), url: target.url, synthetic, status: "running", message: "Collecting…", added: 0, updated: 0, skipped: 0, costUsd: estimate };
      db.imports.unshift(j);
      db.imports.length = Math.min(db.imports.length, 100);
      return j;
    });
  } catch (e) { live.delete(id); throw e; }
  const chosen = transport ?? (synthetic ? syntheticTransport : apifyTransport(c.token));
  return { job, done: execute(job, target, c, chosen).finally(() => live.delete(id)) };
}

async function execute(job: ImportJob, target: ParsedInstagram, c: ApifyConfig, transport: Transport) {
  let spent = 0;
  const run = async (actor: string, body: Record<string, unknown>, maxItems: number) => {
    const floor = job.synthetic ? 0 : maxItems * c.usdPerResult;
    try {
      const r = await transport.run(actor, body, { maxItems, maxUsd: Math.max(floor, c.maxImportUsd - spent), timeoutSec: c.timeoutSec });
      // Apify's first cost figure can be preliminary, so never book less than the list price.
      spent += job.synthetic ? 0 : Math.max(r.usd ?? 0, r.items.length * c.usdPerResult);
      return r.items;
    } catch (e) {
      if (e instanceof ProviderError && e.charged && !job.synthetic) spent += Math.max(e.usd ?? 0, floor);
      throw e;
    }
  };
  const fetchProfile = async (handle: string) => {
    const items = await run(c.profileActor, { usernames: [handle] }, 1);
    const problem = providerError(items);
    if (problem) throw new AppError(`Instagram data not available: ${problem}`);
    const p = normalizeProfile(items[0]);
    if (!p || p.username.toLowerCase() !== handle.toLowerCase()) throw new AppError("The provider response did not match the requested profile");
    if (p.private) throw new AppError("This account is private. Nothing was saved.");
    return p;
  };

  try {
    let profile: Profile | undefined, items: unknown[];
    const keep = (p: Awaited<ReturnType<typeof fetchProfile>>): Profile => {
      const { private: _, ...rest } = p;
      return { ...rest, synthetic: job.synthetic, collectedAt: now() };
    };
    if (target.kind === "profile") {
      profile = keep(await fetchProfile(target.handle)); // private accounts stop here, before posts are requested
      items = await run(c.reelActor, { username: [target.handle], resultsLimit: c.maxPosts }, c.maxPosts);
    } else {
      items = await run(c.reelActor, { username: [target.url], resultsLimit: 1 }, 1);
    }
    const problem = providerError(items);
    if (problem) throw new AppError(`Instagram data not available: ${problem}`);

    const posts = new Map<string, NormalPost>();
    let skipped = 0;
    for (const item of items) {
      const p = normalizePost(item);
      const wanted = p && (target.kind === "reel" ? p.code === target.handle : p.owner.toLowerCase() === target.handle.toLowerCase());
      if (p && wanted && !posts.has(p.code)) posts.set(p.code, p); else skipped++;
    }
    if (items.length && !posts.size) throw new AppError("The provider response had no valid posts for this URL");

    if (target.kind === "reel" && posts.size) {
      const owner = [...posts.values()][0].owner;
      if (c.allowed.length && !c.allowed.includes(owner.toLowerCase())) throw new AppError("The Reel's owner is not on the authorized list. Nothing was saved.");
      const known = (await repo.read()).profiles.find(p => p.username.toLowerCase() === owner.toLowerCase() && p.synthetic === job.synthetic && Date.now() - Date.parse(p.collectedAt) < FOLLOWER_AGE_MS);
      profile = known ?? keep(await fetchProfile(owner));
    }
    await save(job, [...posts.values()], profile, skipped, spent);
  } catch (e) {
    if (!(e instanceof AppError)) console.error("apify import failed", job.id, (e as Error).message);
    await finish(job.id, { status: "failed", message: e instanceof AppError ? e.message : "The import failed unexpectedly" }, spent);
  }
}

function finish(id: string, patch: Partial<ImportJob>, spent: number) {
  return repo.update(db => {
    const j = db.imports.find(x => x.id === id);
    if (j) Object.assign(j, patch, { finishedAt: now(), costUsd: spent });
    const s = db.spend.find(x => x.jobId === id);
    if (s) s.usd = spent;
    log(db, `Import ${patch.status}: ${j?.url ?? id}`);
  });
}

async function save(job: ImportJob, posts: NormalPost[], profile: Profile | undefined, skipped: number, spent: number) {
  let added = 0, updated = 0, scored = 0;
  await repo.update(db => {
    if (profile) db.profiles = [profile, ...db.profiles.filter(p => !(p.username.toLowerCase() === profile.username.toLowerCase() && p.synthetic === profile.synthetic))];
    for (const post of posts) {
      const metrics: Partial<Metrics> = { ...post.metrics, ...(profile?.followers !== undefined && { followers: profile.followers }) };
      const missing = (["views", "likes", "comments", "followers"] as const).filter(k => metrics[k] === undefined);
      const hook = post.caption.split("\n")[0].trim().slice(0, 200);
      const topic = (hook || `Reel by @${post.owner}`).slice(0, 100);
      if (!missing.length) scored++;
      // One entry per post: synthetic and collected data never overwrite each other.
      const id = `${job.synthetic ? "syn" : "ig"}-${post.code}`;
      const at = db.insights.findIndex(i => i.id === id);
      const insight: Insight = {
        id, createdAt: at >= 0 ? db.insights[at].createdAt : now(), origin: "apify", topic, observation: hook,
        sourceUrl: `https://www.instagram.com/reel/${post.code}/`, sourceKind: "reel", metrics,
        score: missing.length ? null : trendScore(metrics as Metrics),
        hookAnalysis: analyzeHook(hook), opportunities: opportunitiesFor("your own take on this format"),
        imported: { synthetic: job.synthetic, externalId: post.code, owner: post.owner, caption: post.caption, postedAt: post.postedAt, collectedAt: now(), missing },
      };
      if (at >= 0) { insight.analysis = db.insights[at].analysis; db.insights[at] = insight; updated++; } else { db.insights.unshift(insight); added++; }
      const { views, likes, comments } = metrics;
      db.snapshots.push({ id: newId(), postId: id, at: now(), views, likes, comments });
    }
  });
  const summary = `${added} new, ${updated} already saved and refreshed${skipped ? `, ${skipped} invalid or unrelated skipped` : ""}.`;
  const status = scored ? "completed" : "insufficient";
  const message = !posts.length ? "No Reels were returned, so there is nothing to analyse. Add observations manually."
    : scored ? `${summary} ${scored} of ${posts.length} have enough data for a trend score.`
    : `${summary} None has all of views, likes, comments and followers, so no trend score.`;
  await finish(job.id, { status, message, added, updated, skipped }, spent);
}
