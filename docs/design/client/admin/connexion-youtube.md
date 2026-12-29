# Connexion de la chaîne YouTube

At `/admin/configuration/youtube`: where Google sends an admin's browser back once they've logged in to connect the
YouTube channel, or refused to (see [Connecting](../../server/video.md#connecting)). Like
[Configuration](configuration.md#connexion-youtube), it's for admins.

When its address has a `code` and a `state`, the page sends them to the server right away, once, since neither works
twice, saying « Connexion de la chaîne en cours… ». Then:

- **The channel is connected:** it says so, « La chaîne YouTube est connectée. », with a link to Configuration, and takes
  the code and the state out of its address.
- **It isn't:** it says why, e.g. that the account's channel isn't the one already connected, or that the server can't be
  reached.

When the session ended, the page connects the channel once logged in again.

When the address has an `error`, the page says that access wasn't given on Google's page, and when it has none of these,
that the link isn't valid, or was already used. It shows nothing from its address, since anyone can link to it. Whenever
the channel isn't connected, it links back to Configuration, to start again.

## Endpoints

- `POST /api/admin/video/google-login`, with what Google sent the browser back with.
