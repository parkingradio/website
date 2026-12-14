-- Sets can be the team's staff picks (#547), and none of them is one yet. It only adds columns with defaults or nulls,
-- which older images ignore, so they keep working once it's applied.
ALTER TABLE "sets" ADD COLUMN "staff_pick" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "sets" ADD COLUMN "staff_pick_updated_by" text;--> statement-breakpoint
ALTER TABLE "sets" ADD COLUMN "staff_pick_updated_at" timestamp with time zone;