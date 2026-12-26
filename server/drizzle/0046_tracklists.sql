-- A set can have a tracklist, which only the team sees (#591), and none of them has one yet. It only adds a column with a
-- default, which older images ignore, so they keep working once it's applied, and the sets they change keep theirs.
ALTER TABLE "sets" ADD COLUMN "tracklist" text[] DEFAULT '{}' NOT NULL;