-- Deletes what was saved for the retired feature flags (see "Retiring a flag" in docs/design/server/features.md). Once
-- it's applied, older servers that still list one of them read it as off: images older than 0026_retire_playlist that
-- list `rotation-de-sets` then also try the playlist 0026 dropped, and fail. Images since 0026, the only ones a
-- rollback reaches, ignore these rows, so no snapshot is needed before deploying it.
DELETE FROM "feature_flags" WHERE "id" IN ('nouveau-formulaire-candidature', 'nouveau-lecteur', 'rotation-de-sets');
