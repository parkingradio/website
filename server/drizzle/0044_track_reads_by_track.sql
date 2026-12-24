-- What's read of a set's track is the set's for as long as it has that track, whatever its link (#603, see "Reading the
-- tracks" in docs/design/server/radio.md), since tracks are now read by their id. Every read is kept, as that of the track
-- its set has, so that the radio doesn't have to read them again once it's deployed.
--
-- Older images fail once it's applied, since they read the columns that go: what's on air (/api/on-air), sets' streams, the
-- admin pages of the rotation, and changing a set's track, and no track is read. So a problem found afterwards is fixed
-- forward (see "Database migrations" in docs/deployment.md).
--
-- The schema changes are drizzle-kit's, but for the index, which comes first here, since the foreign key needs it, and the
-- column, which is filled before it's required.
ALTER TABLE "set_track_reads" DROP CONSTRAINT "set_track_reads_set_fk";--> statement-breakpoint
DROP INDEX "sets_id_soundcloud_track_url_idx";--> statement-breakpoint
CREATE UNIQUE INDEX "sets_id_soundcloud_track_id_idx" ON "sets" USING btree ("id","soundcloud_track_id");--> statement-breakpoint
ALTER TABLE "set_track_reads" ADD COLUMN "track_id" text;--> statement-breakpoint
UPDATE "set_track_reads" SET "track_id" = "sets"."soundcloud_track_id" FROM "sets" WHERE "sets"."id" = "set_track_reads"."set_id";--> statement-breakpoint
ALTER TABLE "set_track_reads" ALTER COLUMN "track_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "set_track_reads" ADD CONSTRAINT "set_track_reads_set_fk" FOREIGN KEY ("set_id","track_id") REFERENCES "public"."sets"("id","soundcloud_track_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "set_track_reads" DROP COLUMN "link";--> statement-breakpoint
ALTER TABLE "set_track_reads" DROP COLUMN "read_at";
