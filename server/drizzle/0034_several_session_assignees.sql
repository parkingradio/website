-- Lets a session have several assignees (#500), in session_assignees, which starts with the assignee each session had,
-- if any, then sessions lose their assignee_id. Older images don't work once it's applied, since they read that column,
-- so a problem with it is fixed forward: take a snapshot of the database before deploying it (see "Database
-- migrations" in docs/deployment.md).
CREATE TABLE "session_assignees" (
	"session_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	CONSTRAINT "session_assignees_session_id_user_id_pk" PRIMARY KEY("session_id","user_id")
);
--> statement-breakpoint
INSERT INTO "session_assignees" ("session_id", "user_id") SELECT "id", "assignee_id" FROM "sessions" WHERE "assignee_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "sessions" DROP CONSTRAINT "sessions_assignee_id_users_id_fk";
--> statement-breakpoint
DROP INDEX "sessions_assignee_id_idx";--> statement-breakpoint
ALTER TABLE "session_assignees" ADD CONSTRAINT "session_assignees_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_assignees" ADD CONSTRAINT "session_assignees_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "session_assignees_user_id_idx" ON "session_assignees" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "sessions" DROP COLUMN "assignee_id";
