-- A set without a video has a video offset of 0 (#561): the sets that have another one lose it, then the constraint
-- keeps it so. Both are applied in the same transaction, like every migration. Older images keep working once it's
-- applied, except that a request of theirs that would leave a set without a video with another offset fails with a 500
-- from the constraint, e.g. {"youtubeVideo": null} sent to a set with an offset.
UPDATE "sets" SET "youtube_video_offset_ms" = 0 WHERE "youtube_video_id" IS NULL AND "youtube_video_offset_ms" <> 0;--> statement-breakpoint
ALTER TABLE "sets" ADD CONSTRAINT "sets_youtube_video_offset_without_video" CHECK ("sets"."youtube_video_id" is not null or "sets"."youtube_video_offset_ms" = 0);
