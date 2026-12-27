# Connexion de la chaîne YouTube

At `/admin/configuration/youtube`: where Google sends an admin's browser back once they've logged in to connect the
YouTube channel, or refused to (see [Connecting](../../server/video.md#connecting)). It's part of
[Configuration](configuration.md#connexion-google), for admins like it, and nothing links to it. Logged out, e.g.
because the session ended meanwhile, it shows the login form first, like every admin page (see [Admin](layout.md)),
then goes on.

When its address has a `code` and a `state`, the page sends them to the server right away, once, since neither works
twice, saying « Connexion de la chaîne en cours… ». Then:

- **The channel is connected:** the page gives way to Configuration, which says so once, under its title: « La chaîne
  YouTube est connectée. ». Going back in the browser's history doesn't lead to this page.
- **The server refuses:** it says why, e.g. that the account's channel isn't the one entered.
- **The server can't be reached:** it says so, and to reload the page to try again, since the code may not have been
  used.

Once the server has answered, the page takes the code and the state out of its address, so that reloading the page, or
going back to it, doesn't send them again. Not when it answers that the session ended: the page needs them again once
logged in.

When Google's answer is an `error`, the page says that access wasn't given on Google's page, and with an address that
has neither, e.g. once it's loaded again after a refusal, that the link isn't valid. It shows nothing from its address,
since anyone can link to it. Whenever the channel isn't connected, it links back to Configuration, to start again.

## Endpoints

- `POST /api/admin/video/google-login`, with what Google sent the browser back with.
