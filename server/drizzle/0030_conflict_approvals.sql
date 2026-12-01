-- Conflicts can be approved (#274), in a table of their own, which older images ignore: they still delete a session's or
-- a feed's approvals with it, but don't forget them when a session's times change. Nothing is removed, so no snapshot
-- is needed before deploying it.
CREATE TABLE "calendar_conflict_approvals" (
	"session_id" uuid NOT NULL,
	"feed_id" uuid NOT NULL,
	"unavailability_start" timestamp with time zone NOT NULL,
	"unavailability_end" timestamp with time zone NOT NULL,
	"unavailability_whole_day" boolean NOT NULL,
	"unavailability_title" text NOT NULL,
	"reason" text NOT NULL,
	"approved_by" text NOT NULL,
	"approved_at" timestamp with time zone NOT NULL,
	CONSTRAINT "calendar_conflict_approvals_pk" PRIMARY KEY("session_id","feed_id","unavailability_start","unavailability_end","unavailability_whole_day","unavailability_title")
);
--> statement-breakpoint
ALTER TABLE "calendar_conflict_approvals" ADD CONSTRAINT "calendar_conflict_approvals_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_conflict_approvals" ADD CONSTRAINT "calendar_conflict_approvals_feed_id_calendar_feeds_id_fk" FOREIGN KEY ("feed_id") REFERENCES "public"."calendar_feeds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "calendar_conflict_approvals_feed_id_idx" ON "calendar_conflict_approvals" USING btree ("feed_id");