-- Sessions get notes that the team writes for each other (#465), empty for every session until then. It only adds
-- columns with defaults or nulls, which older images ignore, so they keep working once it's applied.
ALTER TABLE "sessions" ADD COLUMN "notes" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "notes_updated_by" text;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "notes_updated_at" timestamp with time zone;