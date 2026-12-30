# Design

These documents are the authoritative reference for what the site does. They're split in two:

- [server/](server/README.md): the server, area by area. Each document says what the server keeps for its area, how
  it behaves, and every endpoint of the area, with what it accepts and returns. Together, they specify the API
  completely, along with everything the server does on its own, e.g. moving along the radio's rotation.
- [client/](client/architecture.md): the site as visitors and the team see it, one document per page. Each one says what
  the page shows and does, and ends with the endpoints it calls. It links to the server documents for what the server
  does, rather than saying it again.

A change that affects both starts with the server documents: what the server accepts, returns and does is decided
there first, and the pages are designed on top of it. The server documents can say what callers have to do to use the
API correctly (e.g. which errors need a new Turnstile token), but not how pages look or behave. The client documents
say what pages do, and link to the server documents for why.

For the areas whose endpoints are the MCP server's tools, the part of their server document before its first endpoint is
also what LLM apps get as the area's rules (see [`read_documentation`](server/mcp.md#read_documentation)), so it has to
be enough to use the tools correctly: what they need goes there, rather than after the endpoints.

The code implements these documents, and has to match them: when they disagree, including with comments in the code,
the documents win. The lists and rules that the server documents name in the server's code (e.g. `GENRES`, or the
`ArtistProfile` schema, in `server/src/artists/profile.ts`) are part of the design by reference.

The API's OpenAPI document, `server/openapi.json`, is generated from the schemas that the server's routes validate their
requests and responses with, and the client's types are generated from it (`npm run generate:api`). Both are checked in,
and CI checks that they're up to date. The document shows the API, i.e. every endpoint under `/api` but the two that
apps call for OAuth, which take forms (see [OAuth](server/oauth.md)), as it's implemented, while these documents are its
design: when they disagree, these documents still win.

## Server

| Document | What it covers |
|---|---|
| [README](server/README.md) | Conventions every endpoint follows, how the server serves the client, `/healthz`, `/api/config`, emails, and the index of every endpoint |
| [Radio](server/radio.md) | The radio's rotation of sets, which the team chooses and orders, the SoundCloud app its tracks are read through, and Parking Radio's tracks on SoundCloud |
| [Video](server/video.md) | The YouTube channel's lives, which the server detects, its videos, the broadcasts it creates for sets, and the Google login with which the server reads the channel, and acts as it |
| [Artists](server/artists.md) | Artists, their photos, and their public profiles |
| [Collectives](server/collectives.md) | Collectives, their members, their photos, and their public profiles |
| [Applications](server/applications.md) | Artists' and collectives' applications, applying through the form, and the emails about them |
| [Sessions](server/sessions.md) | Sessions at the studio and their sets: who runs them, who played, when, and their recordings on SoundCloud and YouTube |
| [Events](server/events.md) | The public schedule: the announced sessions, as events, with their sets, which are also public on their own, and their calendar feed |
| [Images](server/images.md) | The rules that artists' and collectives' photos and sessions' flyers all follow: which images are accepted, how they're sent, kept and served, and what the public gets of them |
| [Calendar](server/calendar.md) | The studio's calendar, with its conflicts, which the team approves when they're expected, its available time, the unavailabilities that keep sessions out of the studio, the holds that protect its time for sessions, and the calendar feeds they're read from |
| [The team's calendars](server/team-calendars.md) | The team's calendars of the sessions, or only theirs, the unavailabilities and the available time, which they subscribe to in their calendar apps, and the token in their links |
| [The team](server/team.md) | Who can log in to the admin pages, their roles, invites and logged-in sessions |
| [OAuth](server/oauth.md) | Apps that act as a team member, e.g. Claude: connecting them, and their connections |
| [MCP server](server/mcp.md) | What connected apps can do: the API's endpoints, as tools |
| [RA events](server/ra-events.md) | Parking Radio's events, read from Resident Advisor |
| [Publishing on RA](server/ra-publication.md) | What the bookmarklet that creates a session's event on Resident Advisor gets from the server, and the token it gets it with |
| [Chat](server/chat.md) | The chat of Parking Radio's Discord server, the Discord bot the server reaches it through, and the relay, which copies messages between it and the chat of the YouTube channel's lives |
| [Features](server/features.md) | Feature flags |

## Client

| Document | What it covers |
|---|---|
| [Architecture](client/architecture.md) | The single-page application, the navigation bar, and what every page shares |
| [Navigation bar (legacy)](client/navigation-bar-legacy.md) | The navigation bar while the `nouveau-menu` feature flag is off, with its links in a drawer on narrow screens |
| [Player](client/player.md) | The audio player shared by every page, which plays the radio and recorded sets on their own, with their videos, and the radio's picture: their states, and what changes them |
| [Home](client/home.md) | The main page: the rotation's artists in a band, the radio's picture and the chat, « Aujourd'hui », the rotation's sets of the next 24 hours, ℗picks, the week's staff picks, and links to À propos and Appliquer |
| [Home (legacy)](client/home-legacy.md) | Home while the `nouvel-accueil` feature flag is off |
| [Archives](client/archives.md) | The recorded sets, which the player plays, with or without their video, with their links to SoundCloud |
| [Archives (legacy)](client/archives-legacy.md) | Archives while the `nouvelles-archives` feature flag is off: SoundCloud's player |
| [Programmation](client/programmation.md) | Parking Radio's events |
| [Programmation (legacy)](client/programmation-legacy.md) | Programmation while the `nouvelle-programmation` feature flag is off |
| [Synth Meetups](client/synth-meetups.md) | The Synth Meetups |
| [Appliquer](client/appliquer.md) | The form artists apply through |
| [Contribuer](client/contribuer.md) | Donations |
| [À propos](client/a-propos.md) | What Parking Radio is, in French or in English |
| [Confidentialité](client/confidentialite.md) | The site's privacy policy |
| [Page introuvable](client/not-found.md) | Any URL that isn't one of the site's pages |
| [Admin](client/admin/layout.md) | What every admin page shares: logging in, the menu, what each role sees |
| [Calendrier](client/admin/calendrier.md) | The studio's calendar: sessions and unavailabilities, its available time, their conflicts, which the team approves when they're expected, the sessions outside protected time, the sessions without an assignee, and the sessions without a date |
| [Candidatures](client/admin/candidatures.md) | Going through applications |
| [Sessions](client/admin/sessions.md) | Sessions at the studio and their sets: who runs them, who played, when, and their recordings |
| [Sets](client/admin/sets.md) | The sets on their own, whatever their session, and each one's page, where it's changed, moved or deleted |
| [Publier sur RA](client/admin/publier-sur-ra.md) | Creating a session's event on Resident Advisor, with a bookmarklet |
| [Artistes](client/admin/artistes.md) | The artists and collectives Parking Radio knows of |
| [Rotation radio](client/admin/rotation.md) | The radio's rotation of sets, and choosing and ordering them |
| [En direct](client/admin/direct.md) | Whether the YouTube channel is live, as the server detects it, its chat and Discord's side by side, with the relay between them, which the team connects and disconnects, and its scheduled lives |
| [Intégrations](client/admin/integrations.md) | Connecting Claude, the team member's connected apps, and the RA bookmarklet |
| [Autoriser une application](client/admin/autoriser.md) | Allowing an app, e.g. Claude, to act as the team member, and the page that ends connecting an app |
| [Équipe](client/admin/equipe.md) | The team, who can access the admin pages |
| [Configuration](client/admin/configuration.md) | The settings that change what the site does |
| [Connexion de la chaîne YouTube](client/admin/connexion-youtube.md) | Where Google sends the browser back when an admin connects the YouTube channel |

The deployment is described in [deployment.md](../deployment.md).
