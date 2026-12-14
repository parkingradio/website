-- Keeps Parking Radio's SoundCloud account with the SoundCloud app's credentials, and the YouTube channel's handle with
-- the YouTube credentials, each found through them when they're saved (#532). Neither is filled in: until the
-- credentials are saved again, Parking Radio's tracks can't be listed, and its events on RA have no media links. Older
-- images ignore them, so they keep working with the migrated database.
ALTER TABLE "soundcloud_credentials" ADD COLUMN "account_urn" text;--> statement-breakpoint
ALTER TABLE "soundcloud_credentials" ADD COLUMN "account_url" text;--> statement-breakpoint
ALTER TABLE "youtube_credentials" ADD COLUMN "handle" text;