-- Lets sessions have an assignee, the admin who runs them (see "Assignees" in docs/design/server/sessions.md): none at
-- first, so there's nothing to backfill. Older servers still work once it's applied: they never give a session an
-- assignee, and revoking an admin leaves their sessions without one, but without the sessions' lock (see
-- sessions/store.ts), so going back to an older server can make revoking an admin, while one of their sessions is
-- changed, fail. Nothing is removed, so no snapshot is needed before deploying it.
ALTER TABLE "sessions" ADD COLUMN "assignee_id" uuid;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_assignee_id_users_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sessions_assignee_id_idx" ON "sessions" USING btree ("assignee_id");