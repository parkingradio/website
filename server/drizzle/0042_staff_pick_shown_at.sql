-- When each set last joined the week's staff picks, those the public is shown that week (#570), which none has yet. It only
-- adds a column with nulls, which older images ignore, so they keep working once it's applied.
ALTER TABLE "sets" ADD COLUMN "staff_pick_shown_at" timestamp with time zone;