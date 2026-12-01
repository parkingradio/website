-- Applications get notes that admins write for each other (#384), empty for every application until then. It only
-- adds columns with defaults or nulls, which older images ignore, so they keep working once it's applied.
ALTER TABLE "applications" ADD COLUMN "notes" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "notes_updated_by" text;--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "notes_updated_at" timestamp with time zone;