-- Drops the default of team members' role (#436), so that one can't be added without a role, rather than becoming an
-- admin (see "Roles" in docs/design/server/team.md). This server always gives the role.
--
-- Servers from before roles (#429) leave the role out, so once it's applied, their invites, and create-admin, fail
-- rather than make admins. Of those, only the ones from before #425 can still run since 0034_several_session_assignees,
-- and nothing goes back that far: deploy it only while production runs an image from #429 or later, so that a handover
-- that rolls back returns to one that still invites. Nothing is removed, so no snapshot is needed before deploying it:
-- it can be undone by hand, with
--   ALTER TABLE "users" ALTER COLUMN "role" SET DEFAULT 'admin';
ALTER TABLE "users" ALTER COLUMN "role" DROP DEFAULT;
