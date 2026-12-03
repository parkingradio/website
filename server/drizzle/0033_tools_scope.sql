-- Renames the OAuth scope `admin` to `tools` in the connections and the codes that have it (see "Scopes" in
-- docs/design/server/oauth.md): it's the MCP server's tools, rather than the admin role. Apps that refresh with
-- `admin`, or ask for it, get `tools`, since the server ignores the scopes it doesn't know. An older server doesn't know
-- `tools`, so going back to one after this migration makes the tools of every connection fail with insufficient_scope,
-- until the app is connected again.
UPDATE "oauth_connections" SET "scopes" = array_replace("scopes", 'admin', 'tools');--> statement-breakpoint
UPDATE "oauth_codes" SET "scopes" = array_replace("scopes", 'admin', 'tools');
