-- What YouTube answered of the thumbnails of sets' videos, for their covers (#566), none of which is known yet. It only
-- adds a table, which older images ignore, so they keep working once it's applied.
CREATE TABLE "video_thumbnails" (
	"video_id" text PRIMARY KEY NOT NULL,
	"found" boolean NOT NULL,
	"checked_at" timestamp with time zone NOT NULL
);
