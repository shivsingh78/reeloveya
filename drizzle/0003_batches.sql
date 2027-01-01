CREATE TABLE "batches" (
	"id" text PRIMARY KEY NOT NULL,
	"seq" bigserial NOT NULL,
	"parent_id" text,
	"status" text,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE INDEX "batches_parent_idx" ON "batches" USING btree ("parent_id");