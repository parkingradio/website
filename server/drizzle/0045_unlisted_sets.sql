-- Sets can be unlisted, which takes their recording off the public site (#577), and none of them is yet. It only adds
-- columns with defaults or nulls, which older images ignore, so they keep working once it's applied.
--
-- But older images show unlisted sets again, in Archives, the week's staff picks, the radio's rotation and streams. To keep
-- one off the site with such an image, remove its track and its video, which its event keeps it without, after noting both
-- links and its video offset, to put them back with a newer image, for which the set is still unlisted.
ALTER TABLE "sets" ADD COLUMN "unlisted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "sets" ADD COLUMN "unlisted_updated_by" text;--> statement-breakpoint
ALTER TABLE "sets" ADD COLUMN "unlisted_updated_at" timestamp with time zone;
