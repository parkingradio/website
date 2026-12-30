-- The id of the Discord server of the chat's channel is kept with the credentials, for Home to show that channel (#691). It
-- only adds a column that can be null, which older images ignore, so they keep working once it's applied. It's null for the
-- credentials that are already entered, and stays as it is when such an image saves others: either way, they have to be
-- entered again for Home to show their channel.
ALTER TABLE "discord_credentials" ADD COLUMN "server_id" text;