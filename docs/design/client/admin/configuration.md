# Configuration

At `/admin/configuration`: the settings that change what the site does. It's for admins (see [Admin](layout.md)). From
top to bottom, it shows:

- "Envoi des candidatures par e-mail": who the applications artists send are emailed to.
- "Connexion SoundCloud": the credentials of the SoundCloud app the server reads SoundCloud through.
- "Connexion YouTube": the Google login with which the server reads the YouTube channel, creates sets' lives on it, and
  writes in the chat of its lives.
- "Chat": the chat, with "Connexion Discord": the Discord bot the server reaches it through, and its channel.
- "Calendriers externes": the calendars that the studio's unavailabilities, and the time protected for sessions, are
  read from.
- "Features": the feature flags.

## Envoi des candidatures par e-mail

Chooses who the applications artists send are emailed to (see [Emails](../../server/applications.md#emails)): email
addresses, each typed then added with + (or Enter) and removed with its ×, like a collective's new artists (see
[Artistes](artistes.md#adding-a-collective)). It says how many there can be (see
[`PUT /api/admin/applications/recipients`](../../server/applications.md#put-apiadminapplicationsrecipients)).
Each change is saved right away. It also says which team member last changed them, and when. While there are none, it
says that applications aren't emailed to anyone, but are still listed in [Candidatures](candidatures.md).

## Connexion SoundCloud

The credentials of the SoundCloud app the server reads SoundCloud through: the tracks of [sets](sessions.md), which the
radio plays (see [The SoundCloud app](../../server/radio.md#the-soundcloud-app)). It says that they're found in the
apps of the SoundCloud account it belongs to, linking to them (`https://soundcloud.com/you/apps`). It shows which team
member last changed the credentials, and when, or, until they're entered, that the radio can't read any track, so it's
off air, and that sets' SoundCloud links can't be checked.

Under that, a form replaces the credentials: the client ID, filled in with the current one, the secret, and "Compte",
[Parking Radio's account](../../server/radio.md#parking-radios-account), filled in with its link. The secret is never
sent back once it's entered, so its field only shows dots in its place, and it has to be typed to replace the
credentials. "vérifier" asks SoundCloud whether it accepts the credentials typed and finds the account, without saving
them, and "enregistrer" saves them, which it only allows once the credentials typed have been verified. Each one shows a
green check mark next to it once it went through, until the credentials are changed again. Until all three are typed,
"vérifier" says what's missing, e.g. « Entrez le Client secret pour vérifier les identifiants. », and until they're
verified, "enregistrer" says « Vérifiez d'abord les identifiants. ». A button with its check mark is only greyed out,
since the check mark says why, even once saving has emptied the secret's field (see
[Controls that can't be used](layout.md#controls-that-cant-be-used)).

## Connexion YouTube

The channel's Google login, and the OAuth client it's made with (see
[The login and its client](../../server/video.md#the-login-and-its-client)). It shows the client, and under it, the
channel, which can't be connected without the client.

It says that the site reads the channel, creates sets' lives on it, and writes in the chat of its lives, with a Google
login, which goes through an OAuth client of type "Web application", linking to the credentials of Google Cloud
projects, where it's created, and gives the redirect address to enter there, with "copier", which copies it. It shows
which team member last changed the client, and when, or that there's none. A form replaces it, like the SoundCloud app's
credentials, with the same buttons and check marks: "ID du client OAuth", filled in with the current one, and "Secret du
client OAuth", whose field only shows dots in its place.

Under that, it shows one of:

- **Not connected:** that no channel is, so no live is detected, no video is listed, and sets' lives can't be created,
  and "connecter".
- **Connected:** the channel, by its handle, or its id when it has none, which links to it, who connected it and when,
  "reconnecter", and "déconnecter".
- **Connected, but the last read of YouTube failed**, e.g. because the login doesn't work anymore: the same, and why, as
  the server says it.

"connecter" and "reconnecter" send the browser to Google's page, which sends it back to [Connexion de la chaîne
YouTube](connexion-youtube.md). Until the client is entered, "connecter" can't be used, and says « Entrez d'abord le
client OAuth. » (see [Controls that can't be used](layout.md#controls-that-cant-be-used)). "déconnecter" disconnects the
channel, once the team member confirms: it says that the site's access is removed at Google too, and that connecting the
channel again takes logging in again with its Google account. When either one fails, the page says why under them.

Saving the client updates the login shown, since it only works with the client it was made with.

## Chat

The chat, in parts, each under its own subheading. For now, there's only one: "Connexion Discord".

### Connexion Discord

The Discord bot the server reaches the chat through, and the channel it reaches (see [The Discord
credentials](../../server/chat.md#the-discord-credentials)). It says that the bot copies the chat of the YouTube lives
there, and reads what's said there to copy it to theirs, when the relay is connected, in [En
direct](direct.md#relais-du-chat). It says that the bot's token is on its application's "Bot" page on Discord's
developer portal, linking to it (`https://discord.com/developers/applications`), and that the channel's id is the second
number in the channel's address, `https://discord.com/channels/<server id>/<channel id>`, then that the home page and
[En direct](direct.md) show that channel too, through WidgetBot, whose bot has to be on the same Discord server (see
[The chat on Home](../../server/chat.md#the-chat-on-home)). It shows the names of the channel, its Discord server and
the bot, e.g. "Salon #chat du serveur « parking.radio test », avec le bot « parking.chat (test) »", which team member
last changed them, and when, or, until they're entered, that there are none. Credentials entered before the Discord
server's name was kept show without it.

Under that, a form replaces them, like the SoundCloud ones, with the same buttons and check marks: "ID du salon
Discord", filled in with the current one, and "Token du bot Discord", whose field only shows dots in its place, since
it's never sent back.
"vérifier" asks Discord whether they pass the check (see
[The Discord credentials](../../server/chat.md#the-discord-credentials)), without saving them.

## Calendriers externes

The calendar feeds that the studio's unavailabilities and holds are read from (see
[Calendar](../../server/calendar.md)). It says that the times when the studio can't have sessions are read from some of
these calendars, « Indisponibilités », each unavailability under its calendar's name, and the time protected for
sessions from others, « Plages protégées », and that the server reads them every 15 minutes.

It lists the feeds in a table, one per row, in the order they were added: "Nom", "Type" (« Indisponibilités » or
« Plages protégées »), "Dernière lecture", then "modifier" and "retirer". "Dernière lecture" is « échec », in the
warnings' color (see [Warnings](layout.md#warnings)), when the feed's last read failed, and otherwise when it was last
read successfully, or « pas encore lu » while it hasn't been read. A feed whose last read failed has a line under its
row, in the warnings' color too, which says why: « La dernière lecture a échoué : <why>. », then when it was last read
successfully, if it was: « Dernière lecture réussie le <date et heure>. ». The line is across the whole table, so that a
long message doesn't widen a column. While there are no feeds, it says so, above "ajouter un calendrier", rather than
showing an empty table. On narrow screens like phones, it scrolls sideways like the admin pages' other tables (see
[Tables](layout.md#tables)).

"retirer" removes a feed, once the team member confirms. When it can't be removed, the line under its row says why.

"modifier" replaces the feed's row with a row across the whole table, holding a form filled in with it: "Nom", which
gets the focus, "Type", « Indisponibilités » or « Plages protégées », one of which is picked, as radio buttons, and
"Lien", which starts empty, with only dots in its place, like the credentials' secrets, since the link is never sent
back (see [Feeds](../../server/calendar.md#feeds)): left empty, or blank, the feed keeps its link, and a link typed
there replaces it. Unlike the secrets, a link that's typed shows as it is, here and when adding a feed. Above the
fields, it says which team member added the feed and when, « Ajouté par <email> le <date et heure>. », and which team
member last changed it and when, if one did, « Modifié par <email> le <date et heure>. ». The line under the feed's row,
if it has one, stays under the form. "enregistrer" saves only what was changed, so that a form opened before another
team member's change doesn't undo it, and closes the form; "annuler" closes it without saving. Either way, the focus
goes back to "modifier".

Under the table, "ajouter un calendrier" opens, in its place, a form that adds a feed, with the same fields, empty,
where no type is picked at first, so that it's always chosen (see
[`POST /api/admin/calendar/feeds`](../../server/calendar.md#post-apiadmincalendarfeeds)), and "Nom" gets the
focus. "ajouter" adds the feed, which then shows in the table, and closes the form; "annuler" closes it without adding
it, losing what was typed. Either way, the focus goes back to "ajouter un calendrier".

"enregistrer" and "ajouter" need a name and a type, and "ajouter" a link too. When a new link is typed, the server reads
it first (see [Reading the feeds](../../server/calendar.md#reading-the-feeds)), which can take a while, and the button
can't be used meanwhile. Changing only the name or the type doesn't read it. When the feed can't be saved, the form says
why, e.g. that another feed has that link, naming it.

## Features

The feature flags (see [Features](../../server/features.md)). It lists every flag, each with a switch, its name, what it
does, and which team member last switched it, and when. Each switch is saved right away (see
[Feature flags](../architecture.md#feature-flags) for when visitors get the change). While there are no flags, it says
so. The flags' names and what they do are in `FEATURE_LABELS`, in `client/src/pages/admin/describe.ts`, from which a
retired flag is removed too.

## Endpoints

- `GET /api/admin/applications/recipients` and `PUT /api/admin/applications/recipients`, for "Envoi des candidatures
  par e-mail".
- `GET /api/admin/radio/credentials`, `POST /api/admin/radio/credentials/check` and
  `PUT /api/admin/radio/credentials`, for "Connexion SoundCloud".
- `GET /api/admin/video/google-login`, `POST /api/admin/video/google-login/start` and
  `DELETE /api/admin/video/google-login`, and for the client, `POST /api/admin/video/google-client/check` and
  `PUT /api/admin/video/google-client`, for "Connexion YouTube".
- `GET /api/admin/chat/discord`, `POST /api/admin/chat/discord/check` and `PUT /api/admin/chat/discord`, for "Chat".
- `GET /api/admin/calendar/feeds`, `POST /api/admin/calendar/feeds`, `PATCH /api/admin/calendar/feeds/:id` and
  `DELETE /api/admin/calendar/feeds/:id`, for "Calendriers externes".
- `GET /api/admin/features` and `PUT /api/admin/features/:id`, for "Features".
