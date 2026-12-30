-- The team connects and disconnects the relay of the YouTube live's chat (#685), and it's disconnected until then. It only
-- adds a table, which older images ignore, so they keep working once it's applied: they have no relay.
CREATE TABLE "chat_relay" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"connected" boolean NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "chat_relay_single_row" CHECK ("chat_relay"."id" = 1)
);
