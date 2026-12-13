-- Keeps Parking Radio's SoundCloud account, entered on the Configuration page, and the YouTube channel's handle, read
-- when the YouTube credentials are saved (#532). Neither is filled in: until they're entered, Parking Radio's tracks can't
-- be listed, and its events on RA have no media links. Older images ignore them, so no snapshot is needed before
-- deploying it.
CREATE TABLE "soundcloud_account" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"user_urn" text NOT NULL,
	"url" text NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "soundcloud_account_single_row" CHECK ("soundcloud_account"."id" = 1)
);
--> statement-breakpoint
ALTER TABLE "youtube_credentials" ADD COLUMN "handle" text;