-- Gives team members a role (see "Roles" in docs/design/server/team.md): everyone already on the team is an admin, which
-- the column's default makes them. The default stays, for older servers, which don't know roles, e.g. after a
-- rollback: what they invite are admins, as they can do everything there. Nothing is removed, so no snapshot is needed
-- before deploying it.
ALTER TABLE "users" ADD COLUMN "role" text DEFAULT 'admin' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_role_check" CHECK ("users"."role" in ('resident', 'staff', 'admin'));