-- The name of the Discord server of the chat's channel is kept with the credentials, for Configuration to show it (#699). It
-- only adds a column that can be null, which older images ignore, so they keep working once it's applied. It's null for the
-- credentials that are already entered, and stays as it is when such an image saves others, so it can then be another
-- server's: either way, they have to be entered again for Configuration to show the right one.
ALTER TABLE "discord_credentials" ADD COLUMN "server_name" text;