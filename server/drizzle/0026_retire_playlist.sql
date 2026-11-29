-- The SoundCloud playlist is retired, now that the radio plays the rotation of sets (#331): its storage, the playlist
-- chosen for the radio, with the secret of its private link if it was private, and its track on air, is dropped. Nothing
-- else reads them, and the playlist itself stays on SoundCloud, so no snapshot is needed before deploying it. Once it's
-- applied, an older image deployed again fails GET /api/radio and the streams of its tracks, and GET and PUT
-- /api/admin/radio/credentials too, since they load the chosen playlist, so Configuration's « Connexion SoundCloud »
-- breaks. Its player and banner still play the rotation of sets, since `rotation-de-sets` is still saved as on in
-- feature_flags, which this leaves as it is. A problem found afterwards is fixed forward (see "Database
-- migrations" in docs/deployment.md).
DROP TABLE "radio_on_air" CASCADE;--> statement-breakpoint
DROP TABLE "radio_settings" CASCADE;