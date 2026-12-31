# Server

The server provides the API under `/api`, which this directory specifies, and the [MCP server](mcp.md) at `/mcp`, which
apps connect to through [OAuth](oauth.md), the calendar feed of the public events at
[`/calendar.ics`](events.md#get-calendarics), the team's calendars at [`/sessions.ics`](team-calendars.md),
[`/my-sessions.ics`](team-calendars.md), [`/unavailabilities.ics`](team-calendars.md) and
[`/availability.ics`](team-calendars.md), and serves the client app.

Only one server works on the database at a time, deploys included (see
[How a deploy hands over](../../deployment.md#how-a-deploy-hands-over)), so what the server does on its own, e.g.
moving along the radio's rotation, is done once.

## Conventions

- **JSON.** Requests with a body send JSON (`Content-Type: application/json`), unless said otherwise, and every response
  is JSON, except for photos, flyers, the calendar feed of the events
  ([`GET /calendar.ics`](events.md#get-calendarics)), and the team's calendars ([`GET /sessions.ics`,
  `GET /my-sessions.ics`, `GET /unavailabilities.ics` and `GET /availability.ics`](team-calendars.md)). A body of a
  type the endpoint doesn't take fails with a 4xx, and the server refuses bodies other than `multipart/form-data` that
  are larger than any endpoint needs, with a 413. One exception: in production, nginx itself refuses requests whose
  body is over 52 MB, with a 413 that isn't JSON: that's room for a collective's application with 5 photos.
- **Times.** Parking Radio is in Québec City, so times are in Québec time, the `America/Toronto` time zone, with
  daylight saving time. Instants, e.g. when something was created, or a session's start, are dates and times in Québec
  time, with the offset from UTC in effect in Québec at that instant: since 2007, -05:00, or -04:00 from the second
  Sunday of March at 2:00 to the first Sunday of November at 2:00. Requests send them as
  `YYYY-MM-DDTHH:MM[:SS[.fraction]]±HH:MM`, e.g. `"2026-11-14T21:00-05:00"`, or `"2026-07-01T12:00-04:00"` in summer.
  Any other offset fails with 400, `Z` included: so a time that the clocks skip in spring can't be sent, while one they
  show twice in the fall is sent with either offset, each its own instant. Responses give them as
  `YYYY-MM-DDTHH:MM:SS±HH:MM`, to the second, with the fraction of a second dropped, e.g. `"2026-11-14T21:00:00-05:00"`.
  Days are `"YYYY-MM-DD"`, and times of day `"HH:MM"`, from `"00:00"` to `"23:59"`, both in Québec time, without an
  offset, e.g. an application's `dates` and `timeSlots`. RA events' `start` and `end` are instants too: Resident Advisor
  gives them as local times, which the server reads in the time zone of the event's venue (see
  [RA events](ra-events.md#times)).
- **A year back.** At a given time, e.g. a request's, a year back is 00:00 on the day 365 days before that day, in
  Québec. What's kept or given from a year back is what ends after it, whole, even when it started before: e.g. the
  calendars that calendar apps subscribe to, [`GET /calendar.ics`](events.md#get-calendarics) and
  [the team's](team-calendars.md), have what ends after a year back at their request, so that calendar apps keep the
  past year. How far ahead each one goes is in its section.
- **Text.** Text that endpoints keep or look up can't contain the NUL character (U+0000), which the database can't
  store: requests with it fail with 400 rather than having it removed.
- **Names.** The API's paths, query parameters and fields, and the values they take from fixed lists (e.g. statuses,
  `"live-performance"`), are in English, whatever language the pages that use them are in; so are the MCP tools'
  arguments, which are the fields. E.g. an application's `performanceTypes`, which the Appliquer page calls "Type de
  prestation". Messages aren't names: see Errors, below.
- **Errors.** A request that fails, including one refused before an endpoint handles it (e.g. a body that isn't valid
  JSON), gets a 4xx or 5xx status and an error: an object with `ok` set to `false` and `error`, a message meant for
  people, in English unless it's shown to the public. The only exception is [`GET /healthz`](#get-healthz), which fails
  with `{"ok": false}` alone. Some errors have other fields too, which their endpoints say, e.g. the 409s of the
  endpoints of sessions and sets have what's in the way (see [Rules](sessions.md#rules)). An unexpected failure, e.g.
  the database's, gets a 500, unless the endpoint says otherwise. Either way, its message only says that something went
  wrong: what went wrong is logged, but without the personal data it could include, e.g. the values of a failed
  database query. Successful responses in JSON have `ok` set to `true`, except for those of `GET /api/config`. Unknown
  paths under `/api` get a 404 error, whatever the request's body.
  What apps call for OAuth and MCP has its own errors (see below).
- **OAuth and MCP.** What apps call follows its standards rather than the conventions above: the endpoints that get and
  revoke tokens take forms (`application/x-www-form-urlencoded`), and they and the metadata documents under
  `/.well-known` answer without `ok`, with OAuth's errors (`error` and `error_description`), while `/mcp` answers in
  JSON-RPC (see [OAuth](oauth.md) and [MCP server](mcp.md)).
- **Unavailable.** A request that can't be answered for now, e.g. because a service the server relies on can't be
  reached or fails, or because something hasn't been read yet, fails with 503, as its endpoint says. Nothing the server
  answers is a 502 or a 504, OAuth and MCP included: in production, Cloudflare, which every request goes through,
  replaces them with its own responses, which callers can't read.
- **Logs.** Every request but those to [`GET /healthz`](#get-healthz), and in development to the pages of the stand-ins
  for Discord and YouTube that show their chats, is logged with its method, its path, its status
  and how long it took, but not the values of its query string, which can be secrets. Those to `/mcp`, whose path is
  always the same, are logged with their JSON-RPC method, the name of the tool they call, and the connection and user
  they come from. Unless a request failed unexpectedly (see Errors above), why it failed is logged too: its error's
  message, and for a tool that fails, whose request still gets a 200, the tool's status too. So the server's messages
  never include personal data, secrets, or values the request sent, though they can name things, e.g. a field, and the
  radio's own accounts and calendars, e.g. a YouTube or Discord channel's id, or a calendar feed's name. Bodies, tokens,
  and tools' arguments other than the ids in their paths are never logged. When a request to SoundCloud fails, what's
  known of it is logged: its path, and SoundCloud's status, with its rate limit's headers for a 429, the network error's
  code, or what was unexpected about the answer, which isn't quoted, since it can have secrets. What someone should look
  into is logged as an error, and failures that are retried on their own as warnings. When a team endpoint fails with
  503 because SoundCloud or Discord failed, that's a warning if it's temporary, i.e. the service can't be reached, has a
  problem of its own (5xx) or refuses requests for now (429), and an error if someone has to fix something, or if the
  server can't tell. In production, nginx logs each request too, except those to `/healthz` and those it refuses for
  being for another hostname: the visitor's address (`CF-Connecting-IP`), the time, its method and path without the
  query string, its status and size, and the browser (`User-Agent`), to protect the site against abuse, and to look into
  it. There, the server's log is kept for 90 days, and nginx's for 30.
- **Team endpoints.** The endpoints for the team, which are exactly those under `/api/admin/`, require the session of a
  team member (see [The team](team.md), and [Sessions](team.md#sessions)), and fail with 401
  (`{"ok": false, "error": "Unauthorized"}`) without a valid one. That's the only reason they ever fail with 401, so
  callers can take it to mean that there's no session. Each one is for some of the team's [roles](team.md#roles), which
  the index of the endpoints says (see [The team and apps](#the-team-and-apps)): "team" for every role, "staff" for
  staff and admins, and "admin" for admins only. With the session of a team member whose role it isn't for, it fails
  with 403, whatever the request sends: `{"ok": false, "error": "Only staff and admins can do this"}`, or
  `"Only admins can do this"`. "assignee" is for staff and admins, and for residents only about the sessions they're
  assigned to, and their sets (see [Assignees, in Sessions](sessions.md#assignees)): about another session, a resident's
  request fails with 403, `{"ok": false, "error": "Only staff, admins and the session's assignees can do this"}`. That's
  checked once the session is found, before anything else is checked against what's saved, or done, e.g. resolving a
  track, or storing a flyer. Their requests other than `GET` that a browser says come from another origin, in
  `Sec-Fetch-Site` or else `Origin`, fail with 403 too. The tokens of apps (see [OAuth](oauth.md)) don't work there:
  they only work at `/mcp`. Besides the admin role, "admin" names the `/api/admin/` and `/admin` paths and what's named
  after them, e.g. the admin pages, which the whole team uses, whatever their role.
- **Totals.** The team endpoints that list a collection, e.g. `GET /api/admin/artists`, give `total` with their list:
  how many items it has. Lists inside something else, e.g. a session's sets, don't have one.
- **Rate limits.** A few endpoints limit how many requests each client makes. Clients are told apart by their
  address: `CF-Connecting-IP` when it's there, or else the connection's. That header can be trusted since, in
  production, requests only reach the server through Cloudflare, which sets it, and nginx. IPv6 addresses count by
  their /64 prefix, since a client is usually given a whole range of them. Over the limit, clients get a 429 error.
  The endpoints that apps call for OAuth and MCP have none: their tokens can't be guessed, and apps like Claude send
  their requests from their own servers, which share a few addresses. Neither do the team's calendars (see
  [The team's calendars](team-calendars.md)), for the same reasons: calendar apps like Google's read them from their own
  servers too. Nor do the endpoints that take a token for publishing on RA (see [Publishing on RA](ra-publication.md)),
  nor those that take an invite's token (see [Invites, in The team](team.md#invites)), whose tokens can't be guessed
  either.
- **Turnstile.** [`POST /api/applications`](applications.md#post-apiapplications) and
  [`POST /api/auth/login`](team.md#post-apiauthlogin), which bots could flood, or guess passwords with, take a token
  from Cloudflare Turnstile: pages show its widget, with the site key from [`GET /api/config`](#get-apiconfig), which
  gives them a token once it has checked that the visitor is a person, and the server asks Cloudflare whether the token
  is valid. Cloudflare only accepts each token once, so each endpoint says after which errors a new one is needed. A
  token that Cloudflare refuses, or an empty one, fails with 400, and when Cloudflare can't be reached, or can't check
  the token, the request fails with 503. In the browser tests, `TURNSTILE_STAND_IN` has the server use a stand-in for
  Cloudflare instead (see "Turnstile" in the [README](../../../README.md#turnstile)), which only accepts Cloudflare's
  test token. The server refuses to start with it unless its secret key is the test key that accepts any token.
- **Stand-ins.** In development and in tests, the server can use stand-ins for Discord, SoundCloud, calendars and
  YouTube, each turned on by a variable of its own. It refuses to start with any of them in a deployment, i.e. when
  `ENVIRONMENT` is set to anything but `development`: they give made-up data, and YouTube's lets anyone start a live.
  With both Discord's and YouTube's, made-up messages keep coming in their chats (see [Chat](chat.md)).
- **Emails.** The server sends emails from `noreply@<MAIL_DOMAIN>`. When `MAIL_DOMAIN` isn't set, e.g. in development,
  it doesn't send any.
- **Lists.** A field that takes one of a list of values, e.g. an artist's genres, only ever holds values of that list,
  in responses as in requests. So removing a value from a list, or renaming one, has to change the stored data that
  still uses it, in the same change: until then, every response that would include the old value fails.
- **Unknown fields.** The team endpoints of artists, collectives, applications, sessions, sets, calendar feeds,
  conflicts' approvals and the radio's rotation refuse the fields they don't take in the JSON they're sent: its body, or
  the part of a `multipart/form-data` request that has an item's fields, e.g. an artist's profile. Such a request fails
  with 400, and the error names the field: otherwise, a misspelled field would go unnoticed. That's only the top-level
  fields of that JSON: the objects in it follow their own rules, e.g. the other fields of a collective's members are
  ignored. The parts of a `multipart/form-data` request that the endpoint doesn't read are ignored too, e.g. a form's
  submit button.
- **Changes.** An artist, a collective, an application, a session, a set or a calendar feed is changed with `PATCH`,
  which only changes the fields it's sent, and leaves the others as they are, unless its endpoint says otherwise. It
  takes JSON, never `multipart/form-data`, with any of the fields its endpoint lists, at least one, each following the
  rules it follows when the item is added: a field that's sent replaces the item's as a whole, even a list or an object,
  e.g. an artist's `links`, rather than being merged into it, and null, or a blank string, where adding the item takes
  one for none, removes it the same way. The rules that involve several fields, or other items, e.g. a takeover's
  collective, or sessions not overlapping, are checked on the item as it would then be, with the fields that weren't
  sent as they are. A `PATCH` without any field fails with 400. It sets `updatedBy` and `updatedAt`, even when nothing
  actually changes. Likewise, the endpoints of an item's photo or flyer that give, replace or remove it, `PUT` and
  `DELETE` on `…/photo` and `…/flyer`, set them, even when there's no photo or flyer to remove, and the endpoints that
  change a status, whether a session is announced, whether a set is a staff pick or unlisted, or the notes of an
  application or a session, say who changed them and when even when nothing changes.

Requests and responses are described field by field. A field whose type says "or null" is always there, but can be
`null`.

## Serving the client

The server serves the client's build: its files as they are, and the app, with a 200 status, for any other `GET` or
`HEAD` request, except for the server's own paths: `/healthz`, `/calendar.ics`, `/sessions.ics`, `/my-sessions.ics`,
`/unavailabilities.ics`, `/availability.ics`, and those under `/api`, `/mcp`, `/.well-known`, where the metadata
documents of [OAuth](oauth.md) are, and `/assets`, where the build's files are. The app then shows the page for that
path. This includes paths that aren't one of the app's pages (a "soft 404", see
[Page introuvable](../client/not-found.md)), since the server doesn't know which pages the app has. Other requests for
paths that don't exist, whatever their body, and paths that don't exist under `/assets` and `/.well-known`, e.g.
`/.well-known/openid-configuration`, get a 404 error (see [Conventions](#conventions)).

Other sites can't show the app in a frame (`X-Frame-Options: DENY` and `Content-Security-Policy: frame-ancestors
'none'`), so that they can't trick the team into clicking its buttons, e.g. to allow an app (see
[Autoriser une application](../client/admin/autoriser.md)).

The names of the files under `/assets` change with their content, so they can be cached for good. The app itself is
checked again every time it's loaded, so that a deploy shows right away, and so are its other files, e.g.
`/ra-bookmarklet.js`, the script of the bookmarklet that creates sessions' events on RA (see
[Publier sur RA](../client/admin/publier-sur-ra.md)), whose path doesn't change. RA's pages load it, as a classic
script, which needs no CORS: it's public, and holds no secrets.

## `GET /healthz`

Checks that the database answers. Responds `{"ok": true}`, or 500 with `{"ok": false}` when it doesn't, and is never
cached. Deploys, the integration tests and the deployments' uptime check, every few seconds, use it. Only why a request
failed is logged.

## `GET /api/config`

Values that depend on the environment, which the client needs. It's public, since the client needs them before there's
a session.

| Response field | Type | |
|---|---|---|
| `assetsDomain` | string | The domain serving the static assets, e.g. `"assets.parking.radio"` |
| `turnstileSiteKey` | string | The site key of the Cloudflare Turnstile widget, which gives pages the token that `POST /api/applications` and `POST /api/auth/login` ask for (see [Conventions](#conventions)) |
| `environment` | string | The server's environment: the deployment it's part of, e.g. `production` or `test`, or `development` when it isn't told one (see [deployment.md](../../deployment.md#deploying-the-web-app)) |
| `chatAddress` | string or null | The page that shows the chat, for the site to embed: its address, or with the stand-in for Discord, its path on the site. Null when there's none (see [The chat on Home, in Chat](chat.md#the-chat-on-home)) |
| `features` | object | Whether each feature flag is on (`true`) or off (`false`), by id, e.g. `{"some-flag": true}`. A flag that isn't there is off (see [Features](features.md)) |

The response is never cached (`Cache-Control: no-store`), so that switching a feature flag takes effect for every page
loaded after that. When the flags can't be read from the database, `features` is empty, so they're all off, rather than
the request failing. Likewise, `chatAddress` is null when the Discord credentials can't be read.

## Endpoints

Every endpoint, by the part of the site it serves.

### The public site

What the public site's pages and the public's calendar apps call, and `GET /healthz`. They're all public.

| Endpoint | What it's for |
|---|---|
| [`GET /healthz`](#get-healthz) | Whether the server and its database work |
| [`GET /api/config`](#get-apiconfig) | Environment-specific values the client needs |
| [`GET /api/on-air`](radio.md#get-apion-air) | What's on the radio: the YouTube channel's live, if any, and the rotation's set on air, and what comes next |
| [`GET /api/artists/:id`](artists.md#get-apiartistsid) | A public artist's profile |
| [`GET /api/artists/photos/:image/:size`](artists.md#get-apiartistsphotosimagesize) | One of the sizes of a photo that a public artist has |
| [`GET /api/collectives/:id`](collectives.md#get-apicollectivesid) | A public collective's profile, with its members |
| [`GET /api/collectives/photos/:image/:size`](collectives.md#get-apicollectivesphotosimagesize) | One of the sizes of a photo that a public collective has |
| [`POST /api/applications`](applications.md#post-apiapplications) | A new artist or collective applying, with their profile and maybe a photo |
| [`GET /api/events`](events.md#get-apievents) | The public schedule, the announced sessions, with their sets: the upcoming ones and the 20 most recent past ones, or every one that starts in a time range when one is given |
| [`GET /api/sets`](events.md#get-apisets) | The public sets, those of the events but the unlisted ones, each with a few of its event's fields, or only those that match the filters given: an artist, a takeover's collective, genres, whether it's recorded, cancelled or a staff pick, a time range |
| [`GET /api/sets/:id`](events.md#get-apisetsid) | A public set, with a few of its event's fields |
| [`GET /api/weekly-staff-picks`](events.md#get-apiweekly-staff-picks) | The staff picks the public is shown this week, at most 8 |
| [`GET /api/sets/:id/stream`](events.md#get-apisetsidstream) | Where to stream a public set from, the radio's among them: its track on SoundCloud, when it can be played in full |
| [`GET /api/events/flyers/:image/:size`](events.md#get-apieventsflyersimagesize) | One of the sizes of a flyer that an event has |
| [`GET /calendar.ics`](events.md#get-calendarics) | The calendar feed of the events, from a year back, however far ahead, in iCalendar, for calendar apps |

### The team and apps

What the admin pages call, logging in included, the team's calendars, what the bookmarklet that publishes a session's
event on RA calls, and what apps call to connect through OAuth and to use the MCP server. They're public, for the team,
with the roles they're for (see [Conventions](#conventions)), for apps, which need a connection's token (see
[Authorization](mcp.md#authorization)), or need another token: a team member's calendar app needs their token in its
link (see [The token, in The team's calendars](team-calendars.md#the-token)), and the bookmarklet needs one for the
session whose event it publishes (see [The token, in Publishing on RA](ra-publication.md#the-token)).

| Endpoint | Access | What it's for |
|---|---|---|
| [`POST /api/auth/login`](team.md#post-apiauthlogin) | public | Logging in as a team member |
| [`POST /api/auth/logout`](team.md#post-apiauthlogout) | public | Logging out |
| [`GET /api/auth/invite`](team.md#get-apiauthinvite) | public | The address an invite is for, while it can be used |
| [`POST /api/auth/accept-invite`](team.md#post-apiauthaccept-invite) | public | Setting an invited team member's password |
| [`GET /api/admin/me`](team.md#get-apiadminme) | team | The logged-in team member |
| [`POST /api/admin/invite`](team.md#post-apiadmininvite) | admin | Inviting someone to the team by email |
| [`GET /api/admin/team-members`](team.md#get-apiadminteam-members) | team | Every team member, their role, and whether they accepted their invite |
| [`DELETE /api/admin/team-members/:id`](team.md#delete-apiadminteam-membersid) | admin | Revoking a team member, which takes them from their sessions' assignees |
| [`PUT /api/admin/team-members/:id/role`](team.md#put-apiadminteam-membersidrole) | admin | Changing a team member's role, which takes effect right away |
| [`GET /.well-known/oauth-protected-resource/mcp`](oauth.md#get-well-knownoauth-protected-resourcemcp) | public | Where apps get tokens for the MCP server |
| [`GET /.well-known/oauth-authorization-server`](oauth.md#get-well-knownoauth-authorization-server) | public | The OAuth endpoints, and what they support |
| [`GET /api/admin/oauth/authorization`](oauth.md#get-apiadminoauthauthorization) | team | What allowing an app would grant |
| [`POST /api/admin/oauth/authorization`](oauth.md#post-apiadminoauthauthorization) | team | Allowing an app, or refusing |
| [`POST /api/oauth/token`](oauth.md#post-apioauthtoken) | public | An app getting tokens for its connection |
| [`POST /api/oauth/revoke`](oauth.md#post-apioauthrevoke) | public | An app ending its connection |
| [`GET /api/admin/connections`](oauth.md#get-apiadminconnections) | team | The logged-in team member's connected apps |
| [`DELETE /api/admin/connections/:id`](oauth.md#delete-apiadminconnectionsid) | team | Disconnecting one of them |
| [`POST /mcp`](mcp.md#the-endpoint) | app | The MCP server, for connected apps |
| [`GET /api/admin/radio/rotation`](radio.md#get-apiadminradiorotation) | staff | The rotation of sets, from the play head, and the sets that are skipped, and why |
| [`PUT /api/admin/radio/rotation`](radio.md#put-apiadminradiorotation) | staff | Changing the rotation of sets, which changes what's on air right away |
| [`GET /api/admin/radio/rotation/candidates`](radio.md#get-apiadminradiorotationcandidates) | staff | The sets that can be added to the rotation of sets |
| [`GET /api/admin/radio/rotation/candidates/:id`](radio.md#get-apiadminradiorotationcandidatesid) | staff | A set that can be added to the rotation of sets, with its track read: its length, and whether it would be skipped |
| [`GET /api/admin/radio/credentials`](radio.md#get-apiadminradiocredentials) | staff | The SoundCloud app the server reads SoundCloud through, and Parking Radio's account |
| [`PUT /api/admin/radio/credentials`](radio.md#put-apiadminradiocredentials) | admin | Entering the credentials of that SoundCloud app, with Parking Radio's account |
| [`POST /api/admin/radio/credentials/check`](radio.md#post-apiadminradiocredentialscheck) | admin | Whether SoundCloud accepts credentials and finds Parking Radio's account, without saving them |
| [`GET /api/admin/radio/soundcloud-tracks`](radio.md#get-apiadminradiosoundcloud-tracks) | team | Parking Radio's public tracks on SoundCloud, the most recent first, each with the set it's linked to, if any, or only those that match the filters given: whether they're linked to a set, a time range |
| [`GET /api/admin/video/google-login`](video.md#get-apiadminvideogoogle-login) | admin | The YouTube channel's Google login, why the last read of the lives through it failed, if it did, and the OAuth client it's made with |
| [`PUT /api/admin/video/google-client`](video.md#put-apiadminvideogoogle-client) | admin | Entering the OAuth client, once Google accepts it |
| [`POST /api/admin/video/google-client/check`](video.md#post-apiadminvideogoogle-clientcheck) | admin | Whether Google accepts an OAuth client, without saving it |
| [`POST /api/admin/video/google-login/start`](video.md#post-apiadminvideogoogle-loginstart) | admin | Starting to connect the channel, which gives the address of Google's page |
| [`POST /api/admin/video/google-login`](video.md#post-apiadminvideogoogle-login) | admin | Connecting the channel, with what Google sent the browser back with |
| [`DELETE /api/admin/video/google-login`](video.md#delete-apiadminvideogoogle-login) | admin | Disconnecting the channel, which revokes the login at Google |
| [`GET /api/admin/video/live`](video.md#get-apiadminvideolive) | staff | Whether the YouTube channel is live, with which video and since when, the page of the live's chat, its scheduled lives, and why the last read failed, if it did |
| [`GET /api/admin/video/youtube-videos`](video.md#get-apiadminvideoyoutube-videos) | team | The YouTube channel's public videos, the most recent first, each with the set it's linked to, if any, or only those that match the filters given: whether they're linked to a set, a time range |
| [`GET /api/admin/artists`](artists.md#get-apiadminartistscollectiveid) | team | Every artist, or a collective's |
| [`GET /api/admin/artists/:id`](artists.md#get-apiadminartistsid) | team | An artist |
| [`GET /api/admin/artists/:id/photo`](artists.md#get-apiadminartistsidphoto) | team | An artist's photo, as it was sent, or one of its sizes |
| [`PUT /api/admin/artists/:id/photo`](artists.md#put-apiadminartistsidphoto) | staff | Giving an artist a photo, or replacing their photo |
| [`DELETE /api/admin/artists/:id/photo`](artists.md#delete-apiadminartistsidphoto) | staff | Removing an artist's photo |
| [`POST /api/admin/artists`](artists.md#post-apiadminartists) | staff | Adding an artist, with or without a photo |
| [`PATCH /api/admin/artists/:id`](artists.md#patch-apiadminartistsid) | staff | Changing an artist's profile, only the fields it's sent |
| [`DELETE /api/admin/artists/:id`](artists.md#delete-apiadminartistsid) | staff | Deleting an artist, their photo if no other artist has it, and their applications, which their sets lose, and taking them out of their collectives and their sets |
| [`GET /api/admin/collectives`](collectives.md#get-apiadmincollectives) | team | Every collective |
| [`GET /api/admin/collectives/:id`](collectives.md#get-apiadmincollectivesid) | team | A collective |
| [`GET /api/admin/collectives/:id/photo`](collectives.md#get-apiadmincollectivesidphoto) | team | A collective's photo, as it was sent, or one of its sizes |
| [`PUT /api/admin/collectives/:id/photo`](collectives.md#put-apiadmincollectivesidphoto) | staff | Giving a collective a photo, or replacing its photo |
| [`DELETE /api/admin/collectives/:id/photo`](collectives.md#delete-apiadmincollectivesidphoto) | staff | Removing a collective's photo |
| [`POST /api/admin/collectives`](collectives.md#post-apiadmincollectives) | staff | Adding a collective, with or without a photo, and the members it names |
| [`PATCH /api/admin/collectives/:id`](collectives.md#patch-apiadmincollectivesid) | staff | Changing a collective's profile or members, only the fields it's sent |
| [`DELETE /api/admin/collectives/:id`](collectives.md#delete-apiadmincollectivesid) | staff | Deleting a collective without takeovers, its photo if no other collective has it, and its applications, but not its members |
| [`GET /api/admin/applications`](applications.md#get-apiadminapplications) | team | Every application, or an artist's or a collective's: when they're given, only those with one of the statuses and with at least one of their dates in the range of days |
| [`GET /api/admin/applications/:id`](applications.md#get-apiadminapplicationsid) | team | An application |
| [`POST /api/admin/applications`](applications.md#post-apiadminapplications) | staff | Creating an application for an artist or a collective |
| [`PATCH /api/admin/applications/:id`](applications.md#patch-apiadminapplicationsid) | staff | Changing an application, only the fields it's sent |
| [`PUT /api/admin/applications/:id/decision`](applications.md#put-apiadminapplicationsiddecision) | team | Accepting or rejecting an application |
| [`PUT /api/admin/applications/:id/notes`](applications.md#put-apiadminapplicationsidnotes) | team | Changing what the team notes about an application, for each other |
| [`DELETE /api/admin/applications/:id`](applications.md#delete-apiadminapplicationsid) | staff | Deleting an application, but not its sets and sessions, which stay without it |
| [`GET /api/admin/applications/recipients`](applications.md#get-apiadminapplicationsrecipients) | admin | Who applications from artists are emailed to |
| [`PUT /api/admin/applications/recipients`](applications.md#put-apiadminapplicationsrecipients) | admin | Choosing who applications from artists are emailed to |
| [`GET /api/admin/sessions`](sessions.md#get-apiadminsessions) | team | Every session, or those with a set an artist played, or a collective's takeovers, only those that start in a time range when one is given, with their sets |
| [`GET /api/admin/sessions/:id`](sessions.md#get-apiadminsessionsid) | team | A session, with its sets |
| [`GET /api/admin/sessions/:id/flyer`](sessions.md#get-apiadminsessionsidflyer) | team | A session's flyer, as it was sent, or one of its sizes |
| [`PUT /api/admin/sessions/:id/flyer`](sessions.md#put-apiadminsessionsidflyer) | assignee | Giving a session a flyer, or replacing its flyer |
| [`DELETE /api/admin/sessions/:id/flyer`](sessions.md#delete-apiadminsessionsidflyer) | assignee | Removing a session's flyer |
| [`POST /api/admin/sessions`](sessions.md#post-apiadminsessions) | staff | Adding a session, with or without a flyer, and its sets |
| [`PATCH /api/admin/sessions/:id`](sessions.md#patch-apiadminsessionsid) | assignee | Changing a session, only the fields it's sent |
| [`PUT /api/admin/sessions/:id/status`](sessions.md#put-apiadminsessionsidstatus) | assignee | Marking a session as planned, done or cancelled, which can mark its sets too |
| [`PUT /api/admin/sessions/:id/announced`](sessions.md#put-apiadminsessionsidannounced) | assignee | Announcing a session, or un-announcing it |
| [`PUT /api/admin/sessions/:id/notes`](sessions.md#put-apiadminsessionsidnotes) | assignee | Changing what the team notes about a session, for each other |
| [`DELETE /api/admin/sessions/:id`](sessions.md#delete-apiadminsessionsid) | staff | Deleting a session, its flyer if no other session has it, and its sets, which leave the radio's rotation |
| [`POST /api/admin/sessions/:id/sets`](sessions.md#post-apiadminsessionsidsets) | assignee | Adding a set to a session, which can make it planned again |
| [`GET /api/admin/sets`](sessions.md#get-apiadminsets) | team | Every set, with a few of its session's fields, or only those that match the filters given: an artist, a takeover's collective, genres, statuses, whether it's recorded, a staff pick or unlisted, a time range |
| [`GET /api/admin/sets/:id`](sessions.md#get-apiadminsetsid) | team | A set, with a few of its session's fields |
| [`PATCH /api/admin/sets/:id`](sessions.md#patch-apiadminsetsid) | assignee | Changing a set, only the fields it's sent |
| [`PUT /api/admin/sets/:id/status`](sessions.md#put-apiadminsetsidstatus) | assignee | Marking a set as planned, done or cancelled, which can make its session done, or planned again |
| [`PUT /api/admin/sets/:id/staff-pick`](sessions.md#put-apiadminsetsidstaff-pick) | staff | Making a set a staff pick, or not |
| [`PUT /api/admin/sets/:id/unlisted`](sessions.md#put-apiadminsetsidunlisted) | assignee | Unlisting a set, which takes its recording off the public site, or listing it again |
| [`PUT /api/admin/sets/:id/position`](sessions.md#put-apiadminsetsidposition) | assignee | Moving a set to another place among its session's sets |
| [`PUT /api/admin/sets/:id/session`](sessions.md#put-apiadminsetsidsession) | assignee | Moving a set to another session, which can change both sessions' statuses |
| [`GET /api/admin/sets/:id/youtube-broadcast/draft`](video.md#get-apiadminsetsidyoutube-broadcastdraft) | assignee | The title, the description, the start and the settings that the server suggests for a set's broadcast on YouTube, and which of its performers, or its takeover's collective, have no links |
| [`POST /api/admin/sets/:id/youtube-broadcast`](video.md#post-apiadminsetsidyoutube-broadcast) | assignee | Creating a set's broadcast on YouTube, which becomes its video once its live has started |
| [`DELETE /api/admin/sets/:id/youtube-broadcast/:broadcastId`](video.md#delete-apiadminsetsidyoutube-broadcastbroadcastid) | assignee | Deleting a set's broadcast, on YouTube too, unless its live has started |
| [`DELETE /api/admin/sets/:id`](sessions.md#delete-apiadminsetsid) | assignee | Deleting a set, which can make its session done, and takes it out of the radio's rotation |
| [`GET /sessions.ics`](team-calendars.md#get-sessionsics) | token | A team member's calendar of the sessions, announced or not, from a year back, however far ahead, in iCalendar |
| [`GET /my-sessions.ics`](team-calendars.md#get-my-sessionsics) | token | A team member's calendar of the sessions they're assigned to, announced or not, from a year back, however far ahead, in iCalendar |
| [`GET /unavailabilities.ics`](team-calendars.md#get-unavailabilitiesics) | token | A team member's calendar of the unavailabilities, from a year back, in iCalendar, once every calendar feed of unavailabilities has been read, and of those whose last read failed |
| [`GET /availability.ics`](team-calendars.md#get-availabilityics) | token | A team member's calendar of the studio's available time, from a year back to the end of the year ahead, in iCalendar: empty without a feed of holds, otherwise once every calendar feed has been read, and with the feeds whose last read failed |
| [`GET /api/admin/ics-subscription-token`](team-calendars.md#get-apiadminics-subscription-token) | team | The token of the links of the team member's calendars |
| [`POST /api/admin/ics-subscription-token`](team-calendars.md#post-apiadminics-subscription-token) | team | Replacing that token, which makes the previous links stop working |
| [`GET /api/admin/calendar`](calendar.md#get-apiadmincalendar) | team | The studio's sessions and unavailabilities over a range of days, its available time, and the feeds that unavailabilities and holds are read from, with their status, and, whatever the range, the sessions outside protected time and those without an assignee of the next 365 days, and the sessions without a date |
| [`GET /api/admin/calendar/conflicts`](calendar.md#get-apiadmincalendarconflicts) | team | The conflicts over a range of days, the next 365 days by default, approved or not, or only those that are, or aren't, with their approvals, and the feeds |
| [`PUT /api/admin/calendar/conflicts/:id/approval`](calendar.md#put-apiadmincalendarconflictsidapproval) | staff | Approving a conflict that's expected, with the reason, or changing the reason |
| [`DELETE /api/admin/calendar/conflicts/:id/approval`](calendar.md#delete-apiadmincalendarconflictsidapproval) | staff | Un-approving a conflict, which then needs settling again |
| [`GET /api/admin/calendar/feeds`](calendar.md#get-apiadmincalendarfeeds) | admin | The calendar feeds that the studio's unavailabilities and holds are read from, with their kinds, and when each was last read, or why that failed |
| [`POST /api/admin/calendar/feeds/refresh`](calendar.md#post-apiadmincalendarfeedsrefresh) | team | Reading every calendar feed now, and the feeds once each read has ended |
| [`POST /api/admin/calendar/feeds`](calendar.md#post-apiadmincalendarfeeds) | admin | Adding a calendar feed of unavailabilities or holds, once its link gives a calendar |
| [`PATCH /api/admin/calendar/feeds/:id`](calendar.md#patch-apiadmincalendarfeedsid) | admin | Changing a calendar feed's name, kind or link, once a new link gives a calendar |
| [`DELETE /api/admin/calendar/feeds/:id`](calendar.md#delete-apiadmincalendarfeedsid) | admin | Removing a calendar feed, and forgetting what was read from it |
| [`POST /api/admin/sessions/:id/ra-publication`](ra-publication.md#post-apiadminsessionsidra-publication) | assignee | A token for publishing a session's event on Resident Advisor with the bookmarklet, which lasts an hour |
| [`GET /api/ra-publication`](ra-publication.md#get-apira-publication) | token | The event that the bookmarklet creates on Resident Advisor for a token's session |
| [`GET /api/ra-publication/flyer`](ra-publication.md#get-apira-publicationflyer) | token | The flyer of a token's session, as the bookmarklet uploads it to Resident Advisor |
| [`PUT /api/ra-publication/ra-event`](ra-publication.md#put-apira-publicationra-event) | token | Setting a token's session's event on Resident Advisor, once the bookmarklet created it, only while it has none |
| [`GET /api/admin/ra-events`](ra-events.md#get-apiadminra-events) | team | Parking Radio's events, from Resident Advisor: the upcoming ones and the 20 most recent past ones, or every one that starts in a time range when one is given |
| [`GET /api/admin/chat/discord`](chat.md#get-apiadminchatdiscord) | admin | The Discord bot the server reaches the chat through, and its channel |
| [`PUT /api/admin/chat/discord`](chat.md#put-apiadminchatdiscord) | admin | Entering the bot's token and the channel, once they pass the check with Discord |
| [`POST /api/admin/chat/discord/check`](chat.md#post-apiadminchatdiscordcheck) | admin | Whether a bot's token and a channel pass the check with Discord, without saving them |
| [`GET /api/admin/chat/relay`](chat.md#get-apiadminchatrelay) | staff | Whether the relay between the YouTube live's chat and Discord is connected, who last connected or disconnected it, what it's doing, and the page that shows its Discord channel |
| [`PUT /api/admin/chat/relay`](chat.md#put-apiadminchatrelay) | staff | Connecting the relay, once the Discord credentials pass the check, or disconnecting it |
| [`GET /api/admin/features`](features.md#get-apiadminfeatures) | admin | Every feature flag, and whether it's on |
| [`PUT /api/admin/features/:id`](features.md#put-apiadminfeaturesid) | admin | Turning a feature flag on or off |
