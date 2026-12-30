CREATE TABLE "activity" (
	"id" text PRIMARY KEY NOT NULL,
	"seq" bigserial NOT NULL,
	"parent_id" text,
	"status" text,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_calls" (
	"id" text PRIMARY KEY NOT NULL,
	"seq" bigserial NOT NULL,
	"parent_id" text,
	"status" text,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "approvals" (
	"id" text PRIMARY KEY NOT NULL,
	"seq" bigserial NOT NULL,
	"parent_id" text,
	"status" text,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assets" (
	"id" text PRIMARY KEY NOT NULL,
	"seq" bigserial NOT NULL,
	"parent_id" text,
	"status" text,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cost_ledger" (
	"id" text PRIMARY KEY NOT NULL,
	"seq" bigserial NOT NULL,
	"parent_id" text,
	"status" text,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "imports" (
	"id" text PRIMARY KEY NOT NULL,
	"seq" bigserial NOT NULL,
	"parent_id" text,
	"status" text,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "metric_snapshots" (
	"id" text PRIMARY KEY NOT NULL,
	"seq" bigserial NOT NULL,
	"parent_id" text,
	"status" text,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "posts" (
	"id" text PRIMARY KEY NOT NULL,
	"seq" bigserial NOT NULL,
	"parent_id" text,
	"status" text,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "profiles" (
	"id" text PRIMARY KEY NOT NULL,
	"seq" bigserial NOT NULL,
	"parent_id" text,
	"status" text,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "renders" (
	"id" text PRIMARY KEY NOT NULL,
	"seq" bigserial NOT NULL,
	"parent_id" text,
	"status" text,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "script_versions" (
	"script_id" text NOT NULL,
	"version" integer NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "script_versions_script_id_version_pk" PRIMARY KEY("script_id","version")
);
--> statement-breakpoint
CREATE TABLE "scripts" (
	"id" text PRIMARY KEY NOT NULL,
	"seq" bigserial NOT NULL,
	"parent_id" text,
	"status" text,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"id" text PRIMARY KEY NOT NULL,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"seq" bigserial NOT NULL,
	"parent_id" text,
	"status" text,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "watches" (
	"id" text PRIMARY KEY NOT NULL,
	"seq" bigserial NOT NULL,
	"parent_id" text,
	"status" text,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE INDEX "activity_parent_idx" ON "activity" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "ai_calls_parent_idx" ON "ai_calls" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "approvals_parent_idx" ON "approvals" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "assets_parent_idx" ON "assets" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "cost_ledger_parent_idx" ON "cost_ledger" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "imports_parent_idx" ON "imports" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "metric_snapshots_parent_idx" ON "metric_snapshots" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "posts_parent_idx" ON "posts" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "profiles_parent_idx" ON "profiles" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "renders_parent_idx" ON "renders" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "scripts_parent_idx" ON "scripts" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "users_parent_idx" ON "users" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "watches_parent_idx" ON "watches" USING btree ("parent_id");