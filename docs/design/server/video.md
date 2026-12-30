# Video

The server reads Parking Radio's YouTube channel to detect its lives, which take over the radio while they last (see [On
air, in Radio](radio.md#on-air)), and those that are scheduled, which only the team sees, and lists its videos, so that
a set can be given its video by picking it (see [The channel's videos](#the-channels-videos)). It can also create a
set's live there, whose video then becomes the set's on its own (see [Broadcasts](#broadcasts)). A set's video is its
own link, which isn't checked against YouTube (see [Links, in Sessions](sessions.md#links)): only its thumbnail is, for
the set's cover (see [Covers, in Sessions](sessions.md#covers)).

## Reading YouTube

The server reads the channel through the YouTube Data API, with [the channel's Google
login](#the-channels-google-login): until an admin connects it, no live is detected, and no video is listed. For the
lives, it reads YouTube on its own, whether anything is asked for or not:

- about every 30 seconds while a live is scheduled, whatever its scheduled time, while the channel is live, or after a
  read that failed;
- about every 5 minutes otherwise, to save YouTube's daily quota (see [The quota](#the-quota));
- and right away when the login, or the client it's made with, is changed.

A live is scheduled, here, once a read has found it among the scheduled lives (see [Lives](#lives)), or as long as a
set has it as its broadcast (see [Broadcasts](#broadcasts)). So one created from a set's page counts as soon as it's
created, while one scheduled in YouTube Studio or in OBS can take up to about 5 minutes to count, and a live that the
server didn't know was scheduled can take as long to be detected.

Each of these reads is of the channel's 50 newest uploads, from which it takes the live and the scheduled lives, and of
the sets' broadcasts. The server keeps what it read in memory, and gives what it read last: requests never wait for
these reads, except the team endpoints, for the first one since the server started. Until that one has ended,
[`GET /api/on-air`](radio.md#get-apion-air) gives no live. The channel's videos are read apart, when they're asked for
(see [The channel's videos](#the-channels-videos)).

Only what YouTube says is public counts, for the lives, the scheduled lives and the videos. The login can also see the
private and unlisted ones: the server leaves them out itself, whatever else YouTube says of them, so that they never
keep the others from being read.

When a read of the lives fails, e.g. because the login doesn't work anymore, or can't be loaded from the database, or
because YouTube can't be reached, or its quota is used up, the server goes on with what it read before, except for the
live: once a read fails 5 minutes or more after the last one that succeeded, there's no live anymore, so that a live
that ends while YouTube can't be read doesn't hold the radio. The next read that succeeds finds it again if it's still
live. YouTube giving a video id that isn't 11 letters, digits, `-` or `_` counts as a failed read, since clients put the
id in addresses, and so does a video without its privacy status, since it can't be told whether it's public. Only the
team sees why the last read of the lives failed, in the `error` of the login and of the live.

## Lives

The channel is live when one of the public uploads read is, as YouTube says: it has started, and hasn't ended. Every
public live of the channel counts, wherever it's streamed from, but a video that's only scheduled isn't live. When
several are, the live is the one that started last. A live has its video's id and title, and when YouTube says it
started, which can be before the server detected it. It's public: [`GET /api/on-air`](radio.md#get-apion-air) gives it,
but nothing else of what's read from YouTube. Its chat is copied to Discord, and Discord's to it, when the team wants it
(see [The relay, in Chat](chat.md#the-relay)).

The scheduled lives are those of the public uploads read that YouTube says are scheduled, and haven't started, each with
its video's id and title, and when it's scheduled to start, which isn't when it really starts. Those that YouTube gives
no such time for are left out.

The server logs when it starts detecting a live, and when it stops, e.g. once it has ended, or once YouTube hasn't been
read for 5 minutes (see [Reading YouTube](#reading-youtube)), with the video's id and when YouTube says the live
started, so that how long lives take to be detected can be checked.

## The channel's videos

The channel's videos are listed by [`GET /api/admin/video/youtube-videos`](#get-apiadminvideoyoutube-videos). An
unlisted or private video can still be given to a set by its link, but that set then never appears as a video's `set`.
The lives that are only scheduled aren't listed, since they aren't recordings yet, while a live that has started is,
from then on. A video is dated by when its live started, as YouTube says, or, for a video that wasn't a live, when it
was published.

The server reads them from YouTube when they're asked for, and keeps the outcome, successful or not, for 5 minutes, or
until the channel is connected again. A read costs some of the daily quota of the client's Google Cloud project, about 2
units for every 50 videos, and the lives are read with the same quota (see [Reading YouTube](#reading-youtube)): keeping
the videos that long keeps them from using it up, at the cost of a video published since being listed up to 5 minutes
later. A read that fails has the list fail, for those 5 minutes, without changing what's known of the lives, or the
login's `error`, which are only about the reads of the lives.

Each video has the set it's linked to, if any: the set whose `youtubeVideo` has the video's `id`, cancelled ones
included, since a video belongs to at most one set (see [Rules, in Sessions](sessions.md#rules)). Which set that is
isn't kept with what's read from YouTube: it's always as the sets are at the request.

There are many videos, more than apps can take at once, so they can be narrowed down: to those linked to a set, or
those that aren't, and to those dated in a time range. A range is given by `from` and `to`, instants like those
requests send (see [Times, in Conventions](README.md#conventions)), each with the offset in effect at that time, and
gives the videos dated at or after `from` and before `to`. `from` alone gives those from then on, and `to` alone those
before it.

## Broadcasts

A set's live can be created from the set's page on the admin pages, shortly before the set, rather than in OBS, which
apps can't do: creating one publishes on the channel. It's a **broadcast** on YouTube, with a title and a description
that the server suggests from what it knows (see [The title and the description](#the-title-and-the-description)), and
that whoever runs the session then picks in OBS, among the existing ones.

A broadcast isn't the set's video yet: until its live starts, the set only has it as its `youtubeBroadcast` (see
[Sets, in Sessions](sessions.md#sets)), which only the team sees, and counts as having no video everywhere, e.g. for the
public, the staff picks and the radio's rotation. Once YouTube says that it has started, whether it has ended since or
not, and whatever its privacy, it becomes the set's `youtubeVideo`, whatever the set's status, and isn't its broadcast
anymore. That doesn't count as changing the set. When another set has that video by then, which only a version of the
server from before broadcasts can have given it, the set only loses its broadcast, which is logged.

A set has a video or a broadcast, never both: a broadcast can only be created for a set that has neither, is planned,
and whose session has a start. Only a version of the server from before broadcasts can leave both, which the set then
gives, so that the broadcast can still be deleted.

Nothing done on the site leaves a set's broadcast behind on YouTube, where the public would see it, and where whoever
runs the session could pick it in OBS by mistake. That's why a set that has one can't be cancelled, for instance, until
it's deleted (see [Rules, in Sessions](sessions.md#rules)), on YouTube too, from the set's page. It's only deleted while
it hasn't started, so that a recording never is. When the server couldn't see it start, the set can be given its video
by hand once it isn't planned anymore: before, that would make a live that hasn't started public.

The server finds out that broadcasts have started with its reads of the lives, i.e. about 30 seconds later, or at the
first read that succeeds once YouTube, or the server, is back. It asks YouTube about the sets' broadcasts by their ids,
in the same request as the uploads, so that they're found however old they are, and cost nothing more. That request has
at most 50 videos: the broadcasts come first, at most 25 of them, so that those that never start don't keep the lives
from being detected, then the newest uploads. A broadcast that isn't among these uploads is never taken for the
channel's live, nor for a scheduled one.

The server never changes a broadcast on YouTube once it's created, other than to delete it, even when its session or its
sets change. One that never starts, or that was deleted in YouTube Studio, stays its set's until it's deleted from the
set's page, and keeps the reads at every 30 seconds until then.

### The title and the description

For a set of DJ Exemple's during a takeover:

```
DJ EXEMPLE | COLLECTIF FICTIF TAKEOVER @ parking.radio | 2026.12.23
```

The title has the names of the set's performers in upper case, in order, joined with " & ", then the session's title and
" @ ", only for a takeover, then "parking.radio", and the day the session starts in Québec, even for a set played after
midnight. It starts at the session's title, or at "parking.radio", once the set's performers are all deleted. It's never
cut, so it can be longer than YouTube takes.

The description has a section for each performer, in order, then one for the collective during a takeover, each with the
name in upper case, then the address of each of the links of their profile, in the order of `LINK_SITES` in
`server/src/artists/profile.ts`, or only the name when they have none. It ends with Parking Radio's, which is always the
same (`PARKING_RADIO` in `server/src/video/broadcast-text.ts`):

```
DJ EXEMPLE
• https://soundcloud.com/dj-exemple
• https://instagram.com/dj.exemple

COLLECTIF FICTIF
• https://instagram.com/collectif.fictif
• https://collectif-fictif.example

PARKING
• https://soundcloud.com/parkingdotradio
• https://instagram.com/parking.radio
• https://www.parking.radio

contact@parking.radio
```

### Settings

A broadcast is created with these. Three are chosen for each one, starting from what the server suggests, which for the
latency and the DVR is what the studio uses in OBS (`BROADCAST_DEFAULTS` in `server/src/video/youtube.ts`):

- **Start:** the time that YouTube announces. The live really starts when OBS starts streaming to it, whatever this says.
  The server suggests the session's start, plus the durations of the sets before this one, as [Sets' order, in
  Sessions](sessions.md#sets-order) counts them, or, once that has passed, the first multiple of 5 minutes after now, e.g.
  21:05. A start that has passed when the broadcast is created, or is less than a minute away, becomes a minute from then,
  since YouTube only takes one in the future.
- **Latency:** `"normal"`, which is suggested, `"low"` or `"ultraLow"`. The lower it is, the shorter the delay between
  the studio and the viewers, but the likelier the video is to stop for them. YouTube limits `"ultraLow"` to 1080p.
- **DVR:** whether viewers can go back in it while it's live, which is suggested. YouTube's documentation doesn't
  exclude it with any latency.

The others are never chosen. They're together in the code (`BROADCAST_SETTINGS` in the same file), but for the privacy:

- **Privacy:** public when the server's environment is `production` (see [`GET /api/config`](README.md#get-apiconfig)),
  and unlisted in any other. So the lives created from another environment are never on the radio, since only public
  ones count.
- It starts on its own when OBS starts streaming to it, and ends on its own about a minute after OBS stops, so that
  nobody has to click "Go live" or "End Broadcast" in OBS, or can forget to. There's no preview to go through first
  (YouTube's monitor stream).
- Its category is Music, and it isn't made for kids.
- It has no tags. Its cover is chosen in YouTube Studio.

## The channel's Google login

The server reads the channel, and acts as it to create broadcasts, and to write in its lives' chats, with a login of the
Google account that owns it. An admin connects the channel on the admin pages, which apps can't do. The channel's handle,
e.g. `@parkingdotradio`, which RA's events link to (see [The event, in Publishing on RA](ra-publication.md#the-event)),
is only known while it's connected.

The login can stop working, e.g. because the server's access was removed in the Google account. YouTube can't be read
then, until an admin connects the channel again.

## `GET /api/admin/video/live`

Whether the channel is live, and its scheduled lives, as the server last read them (see [Lives](#lives)).

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `connected` | boolean | Whether the channel is connected. Also `true` when the database couldn't be read to tell, which `error` then says |
| `live` | object or null | The live, with its video's `id` and `title` on YouTube, and `startedAt`, when YouTube says it started, as [`GET /api/on-air`](radio.md#get-apion-air) gives it, and `chatPage`, which it doesn't give, described below. Null when none is detected, e.g. while no read has succeeded, or once one has failed 5 minutes or more after the last that did (see [Reading YouTube](#reading-youtube)) |
| `scheduled` | list of objects | The scheduled lives, each with its video's `id` and `title`, and `scheduledStart`, when it's scheduled to start, the soonest first. Empty when there are none |
| `error` | string or null | Why the last read of the lives failed, or null when it succeeded, or while the channel isn't connected (see [Reading YouTube](#reading-youtube)). Only kept in memory, like the rest |

The live's `chatPage` is the page that shows its chat, `https://www.youtube.com/live_chat?v=<id>`, or with the stand-in,
its path on the site, or null when the live has no chat, which it also loses as it ends. To embed YouTube's page, its
address needs the host of the page that embeds it too, as `embed_domain`, or the chat doesn't open. YouTube doesn't show
it embedded in phones' browsers.

## `GET /api/admin/video/youtube-videos`

Every query parameter can be left out, and the list only has the videos that match all of those given (see
[The channel's videos](#the-channels-videos)):

| Query parameter | |
|---|---|
| `linked` | `true` for only the videos linked to a set, `false` for only those that aren't |
| `from` | An instant: only the videos dated at that instant or after it |
| `to` | An instant: only the videos dated before it |

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `total` | number | How many videos `videos` has (see [Conventions](README.md#conventions)) |
| `videos` | list of videos | The most recent first, by `liveStartedAt`, or `publishedAt` for a video that wasn't a live |

A video has:

| Field | Type | |
|---|---|---|
| `id` | string | The video's id, as a set's `youtubeVideo` has it (see [Links, in Sessions](sessions.md#links)) |
| `url` | string | `https://www.youtube.com/watch?v=<id>`, as a set's `youtubeVideo` has it |
| `title` | string | |
| `publishedAt` | string | When it was published on YouTube |
| `liveStartedAt` | string or null | When its live started, as YouTube says, or null for a video that wasn't a live |
| `set` | object or null | The set it's linked to, as [`GET /api/admin/radio/soundcloud-tracks`](radio.md#get-apiadminradiosoundcloud-tracks) gives a track's |

Fails with 400 like [`GET /api/admin/radio/soundcloud-tracks`](radio.md#get-apiadminradiosoundcloud-tracks). Fails
with 503 until the channel is connected, or when the videos can't be read from YouTube.

## `GET /api/admin/sets/:id/youtube-broadcast/draft`

What the broadcast of a set would be (see [Broadcasts](#broadcasts)), before it's created.

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `title` | string | The title the server suggests, which can be longer than the 100 characters that YouTube takes |
| `description` | string | The description it suggests |
| `start` | string | The start it suggests (see [Settings](#settings)) |
| `latency` | `"normal"`, `"low"` or `"ultraLow"` | The latency it suggests (see [Settings](#settings)) |
| `dvr` | boolean | Whether it suggests that viewers can go back in it while it's live |
| `withoutLinks` | list of strings | The names of the performers, in order, then of the takeover's collective, that have no links in their profile |

Fails with 403 and 404, and with 409 for the same reasons as
[`POST /api/admin/sets/:id/youtube-broadcast`](#post-apiadminsetsidyoutube-broadcast), but only checks that the channel
is connected, without asking Google whether its login still works: so it never fails because of Google.

## `POST /api/admin/sets/:id/youtube-broadcast`

Creates a set's broadcast on YouTube, and gives it to the set (see [Broadcasts](#broadcasts)), which counts as changing
the set (`updatedBy` and `updatedAt`).

| Request field | Type | |
|---|---|---|
| `title` | string | Each run of spaces, tabs or line breaks becomes a single space, and it's trimmed, then from 1 to 100 characters, without `<` or `>`, which YouTube refuses |
| `description` | string | Its line breaks become `\n`, and it's trimmed, then up to 5000 characters, without `<` or `>`, or `""` for none |
| `start` | string | An instant (see [Times, in Conventions](README.md#conventions)), which can have passed: see [Settings](#settings) |
| `latency` | `"normal"`, `"low"` or `"ultraLow"` | See [Settings](#settings) |
| `dvr` | boolean | Whether viewers can go back in it while it's live |

Responds like [`POST /api/admin/sessions/:id/sets`](sessions.md#post-apiadminsessionsidsets), with the set's session as
it is then. Broadcasts are created and deleted one at a time, each once the set is checked, so that two requests about
the same set don't both create one. YouTube is given 30 seconds to answer.

Fails with:

| Status | When |
|---|---|
| 400 | A field isn't valid, or YouTube refuses to create the broadcast, e.g. because it refuses the access token, or doesn't let the channel stream |
| 403 | The set's session isn't assigned to the resident |
| 404 | There's no such set |
| 409 | The set isn't planned, has a video, or a broadcast already, or its session has no start. Or the channel isn't connected, or its login doesn't work anymore. `session` and `set` are null |
| 503 | Google or YouTube can't be reached, refuses requests for now, or answers something unexpected, or YouTube says that the broadcast already exists. Or the broadcast was created, but couldn't be saved, e.g. because the set was deleted, or given a video, in the meantime: the error then has it, as `youtubeBroadcast`, with its `id` and `url` |

A 4xx means that this request created nothing, nor has YouTube said that there's one already. After any other failure,
no answer included, there can be a broadcast on YouTube.

## `DELETE /api/admin/sets/:id/youtube-broadcast/:broadcastId`

Deletes a set's broadcast, whose video's id is `broadcastId`, on YouTube, then takes it off the set (see
[Broadcasts](#broadcasts)), which counts as changing the set. The server first asks YouTube whether it has started. One
that YouTube doesn't have is only taken off the set, and logged as a warning, since it can also be one of a channel that
was connected before. A set that has no broadcast anymore, e.g. since an earlier request deleted it, stays as it is.
Responds like [`POST /api/admin/sessions/:id/sets`](sessions.md#post-apiadminsessionsidsets), with the session as it is
then.

Fails with:

| Status | When |
|---|---|
| 400 | YouTube refuses to give the broadcast's status, or to delete it, e.g. because it refuses the access token |
| 403 | The set's session isn't assigned to the resident |
| 404 | There's no such set |
| 409 | The set has another broadcast, or this one has become its video, e.g. since the page that asks was loaded. Or its live is starting, has started, or is over, as YouTube says: it's about to become the set's video. Or the channel isn't connected, or its login doesn't work anymore. `session` and `set` are null |
| 503 | Google or YouTube can't be reached, refuses requests for now, or answers something unexpected |

When it fails, whatever the reason, the set keeps its broadcast, even if YouTube has deleted it, e.g. when its answer
was lost, or when the set couldn't be saved then: the request can be sent again.

## The login and its client

[The channel's Google login](#the-channels-google-login) takes two things, both kept in the database rather than set
when the site is deployed, so that they can be changed without deploying it again:

- **The client**: the ID and the secret of an OAuth client of a Google Cloud project, which has to accept the site's
  redirect address, `<site>/admin/configuration/youtube`, where Google sends the browser back (see
  [deployment.md](../../deployment.md#youtube)).
- **The login**: the refresh token that Google gives for the account, with the channel's id, and its handle when it was
  connected.

Neither the secret nor the refresh token is ever sent back. Like the access tokens, which are only kept in memory, they
never appear in the logs, or in any error. Nor does what Google or YouTube answers when a request fails, except for its
error code, e.g. `invalid_grant`, and the names of the fields that aren't as expected.

Once a channel is connected, another one can't be until it's disconnected. The same one can be connected again, which
replaces its login, whether that still works or not.

The login doesn't work anymore when Google refuses it, or when the client's ID isn't the one it was made with, since a
login only works with its client. It's kept, so that it works again once the client is put back, for instance. The reads
of the lives log why as an error, once until a read succeeds, the reason changes, or the login or its client is changed,
so that someone is alerted right away (see [Alerts](../../deployment.md#alerts)). YouTube refusing a request isn't the
login not working: if it refused the access token, the reads of the lives have it replaced within about 5 minutes, or
about a minute while a live is expected.

In development and in tests, `YOUTUBE_STAND_IN` has the server use stand-ins for YouTube and Google instead, so that
nothing reaches their APIs, though browsers still load the lives' videos from YouTube (see "YouTube" in the
[README](../../../README.md#youtube)). Lives are then simulated, through
endpoints that only exist with the stand-in, and a broadcast that's created is one of the scheduled lives, whatever its
privacy. The stand-in also serves the page that shows the chat of the live under way, where made-up messages can come on
their own (see [Chat](chat.md)).

## The quota

YouTube gives a Google Cloud project 10,000 units of quota a day by default, renewed at midnight in Pacific Time,
usually 3:00 in Québec. Each request that the server sends to YouTube's API costs one, even one that YouTube refuses,
except the reads of a live's chat, which cost 5, and the messages written in it, 20 each, while those to Google for the
login, and for videos' thumbnails, cost none.

The server counts the units its requests cost each day, and saves the count, so that a restart doesn't forget it: it
doesn't start when it can't read the count. No request waits for the count to be saved, or fails because it can't be,
e.g. while the database can't be reached. Those units are then saved with a later request's.

Detecting lives comes before copying their chat. So the [chat's relay](chat.md#the-relay) only uses what's left once
these are set aside: 240 units for each hour until the renewal, which is what the reads of the lives cost at their most
frequent, and 500 units for the rest, e.g. listing the channel's videos. It stops writing in the live's chat when fewer
than 500 units are left, which is enough to go on reading it for about an hour and a half, and writes again once 800 are.
It pauses altogether when fewer than 25 are left, and resumes once 300 are. More units are left e.g. at the renewal, or
as fewer hours are left until then while no live is on. When YouTube refuses one of the relay's requests because the
quota is used up, e.g. because something else uses the project, or because YouTube renews it a little late, the relay
pauses for an hour, or until the renewal if that's sooner. Nothing else is limited.

The server logs, as warnings, when writing or the relay pauses, and why, and when the lives can't be read because the
quota is used up, so that the team is alerted (see [Alerts](../../deployment.md#alerts)).

The server logs a day's total once that day is over, with its next request, to be compared with what Google Cloud shows
for the project, which also has what others use of it, e.g. another program with a client of the same project.

## Connecting

1. The server gives the address of Google's page (see
   [`POST /api/admin/video/google-login/start`](#post-apiadminvideogoogle-loginstart)), where the admin chooses the
   account, and allows the server to manage its YouTube channel: the `https://www.googleapis.com/auth/youtube` scope,
   with offline access, so that the login lasts. It has Google ask for consent each time, since Google only gives a
   refresh token then.
2. Google sends the browser back to the redirect address, with a `code` and the `state` that the server gave it, or an
   `error`. That page, [Connexion de la chaîne YouTube](../client/admin/connexion-youtube.md), sends the code and the
   state to the server (see [`POST /api/admin/video/google-login`](#post-apiadminvideogoogle-login)).
3. The server exchanges the code for the login's tokens, and keeps the login if it has the scope and a refresh token,
   and the account has a YouTube channel, which is the one already connected, if any. It replaces the login before, if
   any, which otherwise stays as it was. Neither is revoked at Google, since that could end the one that's kept too (see
   [`DELETE /api/admin/video/google-login`](#delete-apiadminvideogoogle-login)): the server's access to the account of
   the one that isn't kept, when it's another one, lasts until it's removed there.

The `state` is random, and lasts 15 minutes, or until the server restarts, since it's only kept in memory. It only works
for the admin it was given to, so that no one can have an admin connect someone else's account by sending them a link.
The code is exchanged with PKCE ([RFC 7636](https://www.rfc-editor.org/rfc/rfc7636)).

Saving the client, connecting, disconnecting and getting access tokens are done one at a time.

## `GET /api/admin/video/google-login`

The Google login of the channel, and the client it's made with (see
[The login and its client](#the-login-and-its-client)).

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `redirectAddress` | string | The redirect address to enter for the client on Google Cloud |
| `client` | object or null | The client: its `clientId`, who last changed it (`updatedBy`, a team member's email) and when (`updatedAt`). Null until it's entered |
| `login` | object or null | The login: the `channelId` and the `handle` of its channel, as they were when it was made, the handle being null when the channel has none, who made it (`connectedBy`, a team member's email) and when (`connectedAt`), and `error`, why the last read of the lives through it failed, e.g. because it doesn't work anymore, as [`GET /api/admin/video/live`](#get-apiadminvideolive) gives it. Null while the channel isn't connected |

## `PUT /api/admin/video/google-client`

| Request field | Type | |
|---|---|---|
| `clientId` | string | The client's ID: up to 200 characters, letters, digits and `-`, then `.apps.googleusercontent.com`. Trimmed |
| `clientSecret` | string | Its secret, up to 200 characters. Trimmed |

Checks with Google that it knows the client, and that the secret is its own, and only then saves them, reads the lives,
and responds like [`GET /api/admin/video/google-login`](#get-apiadminvideogoogle-login). This doesn't check that the
client accepts the redirect address, which Google only does on its own page. Fails with 400 (either one is blank, too
long or not in its format, or Google refuses the client) or 503 (Google can't be reached or refuses requests for now).

## `POST /api/admin/video/google-client/check`

Takes the same request as `PUT /api/admin/video/google-client`, and checks the client with Google the same way, but
doesn't save it: it responds `{"ok": true}` when Google accepts it, and fails like `PUT` otherwise.

## `POST /api/admin/video/google-login/start`

Starts connecting the channel (see [Connecting](#connecting)). Takes no body.

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `address` | string | Where to send the browser: Google's page, or with the stand-in, a path of the site |

Fails with 409 until the client is entered.

## `POST /api/admin/video/google-login`

| Request field | Type | |
|---|---|---|
| `code` | string | The `code` that Google sent the browser back with |
| `state` | string | The `state` that it sent it back with |

Connects the channel (see [Connecting](#connecting)), reads the lives, and responds like
[`GET /api/admin/video/google-login`](#get-apiadminvideogoogle-login). The state can't be used again, even when this
fails: connecting then starts again from
[`POST /api/admin/video/google-login/start`](#post-apiadminvideogoogle-loginstart).

Fails with 400 (`state` isn't one that was given to this admin in the last 15 minutes, was given before the server
restarted, or was already used, the client's ID changed since, Google refuses the code or the client, or gives no
refresh token, the scope wasn't allowed, YouTube refuses to give the account's channel, e.g. because its API isn't
enabled for the client's Google Cloud project, the account has no channel, or its channel isn't the one already
connected) or 503 (Google or YouTube can't be reached, or refuses requests for now).

## `DELETE /api/admin/video/google-login`

Disconnects the channel: revokes the login at Google, then forgets it, along with the live and the scheduled lives, and
responds like [`GET /api/admin/video/google-login`](#get-apiadminvideogoogle-login), even when there was no login. The
client is kept. Google then ends the access of the whole Google Cloud project to the account: another deployment whose
client is of the same project, connected with the same account, has to be connected again.

Fails with 503 when Google can't be reached, or doesn't revoke the login, which is then kept, so that it can still be
revoked. One that Google already ended is forgotten.
