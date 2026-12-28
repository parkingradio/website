-- The Google login with which the server acts as the YouTube channel, and the OAuth client it's made with (#650), neither
-- of which is entered yet. It only adds tables, which older images ignore, so they keep working once it's applied.
CREATE TABLE "google_client" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"client_id" text NOT NULL,
	"client_secret" text NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "google_client_single_row" CHECK ("google_client"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "youtube_login" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"refresh_token" text NOT NULL,
	"channel_id" text NOT NULL,
	"handle" text,
	"client_id" text NOT NULL,
	"connected_by" text NOT NULL,
	"connected_at" timestamp with time zone NOT NULL,
	CONSTRAINT "youtube_login_single_row" CHECK ("youtube_login"."id" = 1)
);
