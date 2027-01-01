CREATE TABLE "client_styles" (
	"id" text PRIMARY KEY NOT NULL,
	"seq" bigserial NOT NULL,
	"parent_id" text,
	"status" text,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clients" (
	"id" text PRIMARY KEY NOT NULL,
	"seq" bigserial NOT NULL,
	"parent_id" text,
	"status" text,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "edit_memory" (
	"id" text PRIMARY KEY NOT NULL,
	"seq" bigserial NOT NULL,
	"parent_id" text,
	"status" text,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE INDEX "client_styles_parent_idx" ON "client_styles" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "clients_parent_idx" ON "clients" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "edit_memory_parent_idx" ON "edit_memory" USING btree ("parent_id");