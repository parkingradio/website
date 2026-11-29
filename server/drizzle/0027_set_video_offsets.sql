-- Sets get where their track starts in their video (#332), 0 for every set until it's set, which has them in sync. It
-- only adds a column with a default, which older images ignore, so they keep working once it's applied.
ALTER TABLE "sets" ADD COLUMN "youtube_video_offset_ms" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sets" ADD CONSTRAINT "sets_youtube_video_offset" CHECK (abs("sets"."youtube_video_offset_ms") <= 86400000);