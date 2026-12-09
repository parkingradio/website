-- Deletes what was saved for the `evenements-publics` feature flag, now retired (see docs/design/server/features.md).
-- Once it's applied, older servers, which still list it, read it as off: their Programmation and Synth Meetups then read
-- Parking Radio's events from RA again, which still works, until an admin turns the flag back on from their admin pages.
-- Nothing older images need is removed, so no snapshot is needed before deploying it.
DELETE FROM "feature_flags" WHERE "id" = 'evenements-publics';
