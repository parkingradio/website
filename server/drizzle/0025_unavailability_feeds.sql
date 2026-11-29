-- Renames the kind of calendar feeds "occupations" to "unavailabilities" (see "Feeds" in
-- docs/design/server/calendar.md): every "occupations" feed becomes an "unavailabilities" one, and the kinds the column
-- takes follow.
--
-- Older servers don't know this kind: once it's applied, they fail with a 500 wherever their responses have it,
-- GET /api/admin/calendar (and so get_calendar), GET /api/admin/calendar/feeds, POST /api/admin/calendar/feeds/refresh
-- (Calendrier's ↻) and PATCH /api/admin/calendar/feeds/:id on an "unavailabilities" feed, which saves the change before
-- failing, and on adding an "occupations" feed, which the new check refuses. Their /occupations.ics is then empty, and
-- their /availability.ics leaves the unavailabilities out, so that it gives too much available time.
-- Nothing is removed, so no snapshot is needed before deploying it: it can be undone by hand, with
--   ALTER TABLE "calendar_feeds" DROP CONSTRAINT "calendar_feeds_kind";
--   UPDATE "calendar_feeds" SET "kind" = 'occupations' WHERE "kind" = 'unavailabilities';
--   ALTER TABLE "calendar_feeds" ADD CONSTRAINT "calendar_feeds_kind" CHECK ("calendar_feeds"."kind" in ('occupations', 'holds'));
--
-- The schema changes are drizzle-kit's, but for the UPDATE, which is added by hand between them: before the old check
-- is dropped, it would refuse the new kind, and the new check refuses the old one.
ALTER TABLE "calendar_feeds" DROP CONSTRAINT "calendar_feeds_kind";--> statement-breakpoint
UPDATE "calendar_feeds" SET "kind" = 'unavailabilities' WHERE "kind" = 'occupations';--> statement-breakpoint
ALTER TABLE "calendar_feeds" ADD CONSTRAINT "calendar_feeds_kind" CHECK ("calendar_feeds"."kind" in ('unavailabilities', 'holds'));
