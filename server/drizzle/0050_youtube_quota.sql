-- The units of YouTube's daily quota that the server uses are counted (#685), and none are yet. It only adds a table, which
-- older images ignore, so they keep working once it's applied. What such an image uses isn't counted.
CREATE TABLE "youtube_quota" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"day" date NOT NULL,
	"used" integer NOT NULL,
	CONSTRAINT "youtube_quota_single_row" CHECK ("youtube_quota"."id" = 1)
);
