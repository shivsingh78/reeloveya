import { bigserial, index, jsonb, pgTable, primaryKey, text, integer } from "drizzle-orm/pg-core";

// Each row keeps its full record in `data`; columns we filter or join on are promoted.
const table = (name: string) => pgTable(name, {
  id: text("id").primaryKey(),
  seq: bigserial("seq", { mode: "number" }),
  parentId: text("parent_id"),
  status: text("status"),
  data: jsonb("data").notNull(),
}, t => [index(`${name}_parent_idx`).on(t.parentId)]);

export const users = table("users");
export const profiles = table("profiles");
export const posts = table("posts");
export const metricSnapshots = table("metric_snapshots");
export const scripts = table("scripts");
export const approvals = table("approvals");
export const assets = table("assets");
export const renders = table("renders");
export const imports = table("imports");
export const watches = table("watches");
export const costLedger = table("cost_ledger");
export const aiCalls = table("ai_calls");
export const activity = table("activity");

export const editProjects = table("edit_projects"); // parent_id is the owner
// Editing memory: clients, the versions of their style, and a notebook that is only added to.
export const clients = table("clients");
export const clientStyles = table("client_styles");
export const editMemory = table("edit_memory");
export const batches = table("batches");
// Everything else in the editor belongs to a project and is removed with it.
const owned = (name: string) => pgTable(name, {
  id: text("id").primaryKey(),
  seq: bigserial("seq", { mode: "number" }),
  parentId: text("parent_id").notNull().references(() => editProjects.id, { onDelete: "cascade" }),
  status: text("status"),
  data: jsonb("data").notNull(),
}, t => [index(`${name}_parent_idx`).on(t.parentId)]);
export const editMedia = owned("edit_media");
export const editAnalyses = owned("edit_analyses");
export const editReferences = owned("edit_references");
export const editPlans = owned("edit_plans");
export const editJobs = owned("edit_jobs");

export const scriptVersions = pgTable("script_versions", {
  scriptId: text("script_id").notNull(),
  version: integer("version").notNull(),
  data: jsonb("data").notNull(),
}, t => [primaryKey({ columns: [t.scriptId, t.version] })]);

export const settings = pgTable("settings", { id: text("id").primaryKey(), data: jsonb("data").notNull() });
