CREATE TABLE "edit_analyses" (
	"id" text PRIMARY KEY NOT NULL,
	"seq" bigserial NOT NULL,
	"parent_id" text NOT NULL,
	"status" text,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "edit_jobs" (
	"id" text PRIMARY KEY NOT NULL,
	"seq" bigserial NOT NULL,
	"parent_id" text NOT NULL,
	"status" text,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "edit_media" (
	"id" text PRIMARY KEY NOT NULL,
	"seq" bigserial NOT NULL,
	"parent_id" text NOT NULL,
	"status" text,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "edit_plans" (
	"id" text PRIMARY KEY NOT NULL,
	"seq" bigserial NOT NULL,
	"parent_id" text NOT NULL,
	"status" text,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "edit_projects" (
	"id" text PRIMARY KEY NOT NULL,
	"seq" bigserial NOT NULL,
	"parent_id" text,
	"status" text,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "edit_references" (
	"id" text PRIMARY KEY NOT NULL,
	"seq" bigserial NOT NULL,
	"parent_id" text NOT NULL,
	"status" text,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "edit_analyses" ADD CONSTRAINT "edit_analyses_parent_id_edit_projects_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."edit_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edit_jobs" ADD CONSTRAINT "edit_jobs_parent_id_edit_projects_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."edit_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edit_media" ADD CONSTRAINT "edit_media_parent_id_edit_projects_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."edit_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edit_plans" ADD CONSTRAINT "edit_plans_parent_id_edit_projects_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."edit_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edit_references" ADD CONSTRAINT "edit_references_parent_id_edit_projects_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."edit_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "edit_analyses_parent_idx" ON "edit_analyses" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "edit_jobs_parent_idx" ON "edit_jobs" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "edit_media_parent_idx" ON "edit_media" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "edit_plans_parent_idx" ON "edit_plans" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "edit_projects_parent_idx" ON "edit_projects" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "edit_references_parent_idx" ON "edit_references" USING btree ("parent_id");