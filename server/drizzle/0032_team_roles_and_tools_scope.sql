-- Gives team members a role (see "Roles" in docs/design/server/team.md), admin for everyone already on the team, and
-- renames the OAuth scope `admin` to `tools` in the connections and codes that have it (see "Scopes" in
-- docs/design/server/oauth.md). The role's default stays for older servers, which don't know roles, e.g. after a
-- rollback: what they invite are admins, as everyone can do everything there. Going back to an older server makes the
-- tools of every connection fail with insufficient_scope until the app is connected again, since it doesn't know
-- `tools`. Nothing is removed, so no snapshot is needed before deploying it.
ALTER TABLE "users" ADD COLUMN "role" text DEFAULT 'admin' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_role_check" CHECK ("users"."role" in ('resident', 'staff', 'admin'));--> statement-breakpoint
UPDATE "oauth_connections" SET "scopes" = array_replace("scopes", 'admin', 'tools');--> statement-breakpoint
UPDATE "oauth_codes" SET "scopes" = array_replace("scopes", 'admin', 'tools');
