# Connexion de la chaîne YouTube

At `/admin/configuration/youtube`: where Google sends an admin's browser back once they've logged in to connect the
YouTube channel, or refused to (see [Connecting](../../server/video.md#connecting)). Like
[Configuration](configuration.md#connexion-youtube), it's for admins.

When its address has a `code` and a `state`, the page sends them to the server right away, once, since neither works
twice, saying « Connexion de la chaîne en cours… ». Then:

- **The channel is connected:** Configuration replaces the page, also in the browser's history, and says so.
- **The server refuses:** it says why, e.g. that the account's channel isn't the one already connected.
- **The server can't be reached:** it says so, and to reload the page to try again.

Once the server has answered, the page takes the code and the state out of its address, so that reloading it doesn't
send them again, except when the session ended: it needs them once logged in again.

When the address has an `error`, the page says that access wasn't given on Google's page, and when it has none of these,
that the link isn't valid. It shows nothing from its address, since anyone can link to it. Whenever the channel isn't
connected, it links back to Configuration, to start again.

## Endpoints

- `POST /api/admin/video/google-login`, with what Google sent the browser back with.
