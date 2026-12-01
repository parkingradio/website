-- Conflicts can be approved (#274): their approvals are kept in a table of their own. It only adds that table, which
-- older images ignore: deleting a session or a calendar feed still deletes its approvals, through their foreign keys,
-- but changing a session's times doesn't forget those of the unavailabilities it no longer overlaps. Nothing is
-- removed, so no snapshot is needed before deploying it.
CREATE TABLE "calendar_conflict_approvals" (
	"id" text PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"feed_id" uuid NOT NULL,
	"unavailability_start" timestamp with time zone NOT NULL,
	"unavailability_end" timestamp with time zone NOT NULL,
	"reason" text NOT NULL,
	"approved_by" text NOT NULL,
	"approved_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "calendar_conflict_approvals" ADD CONSTRAINT "calendar_conflict_approvals_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_conflict_approvals" ADD CONSTRAINT "calendar_conflict_approvals_feed_id_calendar_feeds_id_fk" FOREIGN KEY ("feed_id") REFERENCES "public"."calendar_feeds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "calendar_conflict_approvals_session_id_idx" ON "calendar_conflict_approvals" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "calendar_conflict_approvals_feed_id_idx" ON "calendar_conflict_approvals" USING btree ("feed_id");