-- The channel's Google login becomes the server's only connection to YouTube, and the API key goes away, with everything kept
-- with it (#662). The login takes over the playlist of the channel's uploads, which the lives and the videos are read from,
-- so that the channel doesn't have to be connected again. A login of another channel than the one entered with the key
-- didn't work, and is dropped: the channel then has to be connected.
--
-- Older images need the key to detect the lives, so none is detected once it's applied: a problem found afterwards is fixed
-- forward (see "Database migrations" in docs/deployment.md).
ALTER TABLE "youtube_login" ADD COLUMN "uploads_playlist_id" text;--> statement-breakpoint
UPDATE "youtube_login" SET "uploads_playlist_id" = "youtube_credentials"."uploads_playlist_id" FROM "youtube_credentials" WHERE "youtube_credentials"."channel_id" = "youtube_login"."channel_id";--> statement-breakpoint
DELETE FROM "youtube_login" WHERE "uploads_playlist_id" IS NULL;--> statement-breakpoint
ALTER TABLE "youtube_login" ALTER COLUMN "uploads_playlist_id" SET NOT NULL;--> statement-breakpoint
DROP TABLE "youtube_credentials" CASCADE;
