import path from "node:path";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import type { Database, Script } from "../types.ts";
import type { Repository } from "./repository.ts";
import { withDefaults } from "./seed.ts";
import * as t from "./schema.ts";

type Row = { id: string; parentId: string | null; status: string | null; data: any };
const keyOf = (r: any) => String(r.id ?? r.jobId ?? r.username);

// collection -> table, newest-first?, promoted columns
const maps = [
  ["users", t.users, false], ["profiles", t.profiles, true], ["insights", t.posts, true],
  ["snapshots", t.metricSnapshots, false], ["scripts", t.scripts, true], ["audit", t.approvals, false],
  ["assets", t.assets, true], ["renders", t.renders, true], ["imports", t.imports, true],
  ["watches", t.watches, false], ["spend", t.costLedger, false], ["aiCalls", t.aiCalls, false], ["activity", t.activity, true],
  // Projects first: the rows below reference them.
  ["editProjects", t.editProjects, true], ["editMedia", t.editMedia, false], ["editAnalyses", t.editAnalyses, false],
  ["editReferences", t.editReferences, false], ["editPlans", t.editPlans, false], ["editJobs", t.editJobs, false],
  ["clients", t.clients, false], ["clientStyles", t.clientStyles, false], ["editMemory", t.editMemory, false], ["batches", t.batches, true],
] as const;
// A database from before one of these migrations keeps serving everything else.
const LATER: Record<string, string> = { editProjects: "edit_jobs", editMedia: "edit_jobs", editAnalyses: "edit_jobs", editReferences: "edit_jobs", editPlans: "edit_jobs", editJobs: "edit_jobs", clients: "edit_memory", clientStyles: "edit_memory", editMemory: "edit_memory", batches: "batches" };

const rowId = (name: string, r: any) => (name === "profiles" ? `${r.synthetic ? "syn:" : ""}${r.username.toLowerCase()}` : keyOf(r));
const toRow = (name: string, r: any): Row => {
  const data = name === "scripts" ? { ...r, history: undefined } : r;
  return { id: rowId(name, r), parentId: r.scriptId ?? r.postId ?? r.projectId ?? r.ownerId ?? null, status: r.status ?? null, data };
};
// jsonb does not keep key order, so compare canonically.
const stable = (v: unknown): string => JSON.stringify(v, (_, x) => x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x);

export function postgresRepository(url: string) {
  const pool = new pg.Pool({ connectionString: url, max: 5 });
  const db = drizzle(pool);

  const there = new Set<string>();
  const available = async (tx: typeof db) => {
    for (const t of new Set(Object.values(LATER))) if (!there.has(t) && (await tx.execute(sql`select to_regclass(${t}) as t`)).rows[0]?.t) there.add(t);
    return maps.filter(([name]) => !LATER[name] || there.has(LATER[name]));
  };

  async function load(tx: typeof db): Promise<Database> {
    const out: any = {};
    for (const [name, table, newestFirst] of await available(tx)) {
      const rows = await tx.select().from(table).orderBy(newestFirst ? sql`seq desc` : sql`seq asc`);
      out[name] = rows.map(r => r.data);
    }
    const versions = await tx.select().from(t.scriptVersions).orderBy(sql`version asc`);
    for (const s of out.scripts as Script[]) s.history = versions.filter(v => v.scriptId === s.id).map(v => v.data as Script["history"][number]);
    const [row] = await tx.select().from(t.settings).where(eq(t.settings.id, "main"));
    if (row) out.settings = row.data;
    return withDefaults(out);
  }

  async function save(tx: typeof db, before: Map<string, Map<string, string>>, after: Database, versions: Set<string>) {
    const can = new Set((await available(tx)).map(([n]) => n as string));
    if (Object.keys(LATER).some(n => !can.has(n) && ((after as any)[n]?.length ?? 0) > 0))
      throw new Error("The database is missing the video editor tables. Run: npm run db:migrate");
    for (const [name, table, newestFirst] of await available(tx)) {
      const old = before.get(name)!;
      const rows = ((after as any)[name] as any[]).map(r => toRow(name, r));
      if (newestFirst) rows.reverse(); // insert oldest first so seq follows age
      for (const row of rows) {
        const previous = old.get(row.id);
        if (previous === undefined) await tx.insert(table).values(row);
        else if (previous !== stable(row.data)) await tx.update(table).set(row).where(eq(table.id, row.id));
        old.delete(row.id);
      }
      if (old.size) await tx.delete(table).where(inArray(table.id, [...old.keys()]));
    }
    for (const s of after.scripts) for (const h of s.history)
      if (!versions.has(`${s.id}:${h.version}`)) await tx.insert(t.scriptVersions).values({ scriptId: s.id, version: h.version, data: h }).onConflictDoNothing();
    await tx.insert(t.settings).values({ id: "main", data: after.settings }).onConflictDoUpdate({ target: t.settings.id, set: { data: after.settings } });
  }

  const repository: Repository = {
    read: () => db.transaction(tx => load(tx as unknown as typeof db), { isolationLevel: "repeatable read" }),
    update: fn => db.transaction(async tx => {
      // One writer at a time, across processes.
      await tx.execute(sql`select pg_advisory_xact_lock(727274)`);
      const state = await load(tx as unknown as typeof db);
      const before = new Map(maps.map(([name]) => [name as string, new Map((((state as any)[name] ?? []) as any[]).map(r => { const row = toRow(name, r); return [row.id, stable(row.data)]; }))]));
      const versions = new Set(state.scripts.flatMap(s => s.history.map(h => `${s.id}:${h.version}`)));
      const result = fn(state);
      await save(tx as unknown as typeof db, before, state, versions);
      return result;
    }),
    close: () => pool.end(),
  };
  return { ...repository, migrate: () => migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") }) };
}
