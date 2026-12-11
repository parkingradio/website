-- Lets a set come from several applications, one per performer (#307), in set_applications, which starts with the
-- application each set came from, if any, then sets lose their application_id. Older images don't work once it's applied,
-- since they read that column, so a problem with it is fixed forward: take a snapshot of the database before deploying
-- it (see "Database migrations" in docs/deployment.md).
CREATE TABLE "set_applications" (
	"set_id" uuid NOT NULL,
	"application_id" uuid NOT NULL,
	CONSTRAINT "set_applications_set_id_application_id_pk" PRIMARY KEY("set_id","application_id")
);
--> statement-breakpoint
INSERT INTO "set_applications" ("set_id", "application_id") SELECT "id", "application_id" FROM "sets" WHERE "application_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "sets" DROP CONSTRAINT "sets_application_id_applications_id_fk";
--> statement-breakpoint
DROP INDEX "sets_application_id_idx";--> statement-breakpoint
ALTER TABLE "set_applications" ADD CONSTRAINT "set_applications_set_id_sets_id_fk" FOREIGN KEY ("set_id") REFERENCES "public"."sets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "set_applications" ADD CONSTRAINT "set_applications_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "set_applications_application_id_idx" ON "set_applications" USING btree ("application_id");--> statement-breakpoint
ALTER TABLE "sets" DROP COLUMN "application_id";