-- Sets only have public tracks on SoundCloud (see "Links" in docs/design/server/sessions.md), so what it takes to stream a
-- private one is no longer kept, and the private links that sets still have, if any, lose their secret, since every set's
-- link is public. Such a set keeps its track, but its link leads nowhere while its track is private, so it's skipped as
-- "missing" once its track is read again. What was read through its private link goes first, since its foreign key keeps the
-- link from changing. No set had a private link in production, so no snapshot is needed before deploying it.
--
-- Older images can't read what was read of sets' tracks once it's applied, since they read the column: what's on air
-- (/api/on-air), sets' streams, and the admin pages of the rotation fail, and no track is read. So a problem found
-- afterwards is fixed forward (see "Database migrations" in docs/deployment.md).
DELETE FROM "set_track_reads" USING "sets" WHERE "sets"."id" = "set_track_reads"."set_id" AND "sets"."soundcloud_track_url" ~ '^https://soundcloud\.com/[^/]+/[^/]+/s-';--> statement-breakpoint
UPDATE "sets" SET "soundcloud_track_url" = regexp_replace("soundcloud_track_url", '^(https://soundcloud\.com/[^/]+/[^/]+)/s-.*$', '\1') WHERE "soundcloud_track_url" ~ '^https://soundcloud\.com/[^/]+/[^/]+/s-';--> statement-breakpoint
ALTER TABLE "set_track_reads" DROP COLUMN "secret_token";
