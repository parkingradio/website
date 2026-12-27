# Video

The server reads Parking Radio's YouTube channel to detect its lives, which take over the radio while they last (see
[On air, in Radio](radio.md#on-air)), and those that are scheduled, which only the team sees, and lists its videos, so
that a set can be given its video by picking it (see [The channel's videos](#the-channels-videos)). A set's video is
its own link, which isn't checked against YouTube (see [Links, in Sessions](sessions.md#links)): only its thumbnail
is, for the set's cover (see [Covers, in Sessions](sessions.md#covers)).

## Reading YouTube

The server reads the channel through the YouTube Data API, with a key, both entered on the admin pages (see [The YouTube
credentials](#the-youtube-credentials)): until they are, no live is detected, and no video is listed. For the lives,
it reads YouTube on its own, whether anything is asked for or not: about every 30 seconds, through the credentials
entered last, and right away when they're entered. Each of these reads is of the channel's 20 newest uploads, from which
it takes the live and the scheduled lives (see [Lives](#lives)). With a key, YouTube only shows public videos, so only
public lives, and public scheduled lives, are known. The server keeps what it read in memory, and gives what it read
last: requests never wait for these reads, except the team endpoints, for the first read through the credentials,
while it's under way: until it has ended, e.g. right after the server starts,
[`GET /api/on-air`](radio.md#get-apion-air) gives no live. The channel's videos are read apart, when they're
asked for (see [The channel's videos](#the-channels-videos)).

When a read of the lives fails, e.g. because YouTube can't be reached, refuses the key, or uses up its quota, the server
goes on with what it read before, except for the live: once a read fails 5 minutes or more after the last one that
succeeded, there's no live anymore, so that a live that ends while YouTube can't be read doesn't hold the radio. The
next read that succeeds finds it again if it's still live. YouTube giving a video id that isn't 11 letters, digits, `-`
or `_` counts as a failed read, since clients put the id in addresses. Only the team sees why the last read of the lives
failed, in the `error` of the credentials and of the live: visitors never see YouTube's errors.

## Lives

The channel is live when one of the uploads read is, as YouTube says: it has started, and hasn't ended. Every live of the
channel counts, wherever it's streamed from, but a video that's only scheduled isn't live. When several are, the live is
the one that started last. A live has its video's id and title, and when YouTube says it started, which can be before
the server detected it. It's public: [`GET /api/on-air`](radio.md#get-apion-air) gives it, but nothing else of
what's read from YouTube.

The scheduled lives are those of the uploads read that YouTube says are scheduled, and haven't started, each with its
video's id and title, and when it's scheduled to start: the time entered on YouTube, which a live can start well after.
Those that YouTube gives no such time for are left out.

The server logs when it starts detecting a live, and when it stops, e.g. once it has ended, or once YouTube hasn't been
read for 5 minutes (see [Reading YouTube](#reading-youtube)), with the video's id and when YouTube says the live
started, so that how long lives take to be detected can be checked.

## The channel's videos

The channel's videos are listed by [`GET /api/admin/video/youtube-videos`](#get-apiadminvideoyoutube-videos). Only
public videos are listed: an unlisted or private video is never listed, so a set linked to one never appears as a
video's `set`, and it's still given by its link. Nor are the lives that are only scheduled, which aren't recordings
yet, while a live that has started is, from then on. A video is dated by when its live started, as YouTube says, or, for
a video that wasn't a live, when it was published.

The server reads them from YouTube when they're asked for, through the credentials entered last, and keeps the outcome,
successful or not, for 5 minutes, as long as the credentials stay the same: others read them again. A read costs some of
the key's daily quota, about 2 units for every 50 videos, and the lives are read with the same quota, about every 30
seconds: keeping the videos that long keeps them from using it up, at the cost of a video published since being listed
up to 5 minutes later. A read that fails has the list fail, for those 5 minutes, without changing what's known of the
lives, or the credentials' `error`, which are only about the reads of the lives.

Each video has the set it's linked to, if any: the set whose `youtubeVideo` has the video's `id`, cancelled ones
included, since a video belongs to at most one set (see [Rules, in Sessions](sessions.md#rules)). Which set that is
isn't kept with what's read from YouTube: it's always as the sets are at the request.

There are many videos, more than apps can take at once, so they can be narrowed down: to those linked to a set, or
those that aren't, and to those dated in a time range. A range is given by `from` and `to`, instants like those
requests send (see [Times, in Conventions](README.md#conventions)), each with the offset in effect at that time, and
gives the videos dated at or after `from` and before `to`. `from` alone gives those from then on, and `to` alone those
before it.

## The YouTube credentials

The channel's id, found in the [advanced settings](https://www.youtube.com/account_advanced) of its YouTube account, and
the key the server reads it with, an API key of a Google Cloud project, restricted to the YouTube Data API v3. They're
kept in the database rather than set when the site is deployed, so that they can be changed without deploying it again.
The key is made only of letters, digits, `-` and `_`, as Google's API keys are: one in any other form, e.g. with a line
break pasted into it, is refused without being sent anywhere. The key is never sent back once it's entered: it can only
be replaced. It never appears in the logs, or in any error.

The server checks them with YouTube before it saves them, so that a typo can't keep lives from being detected, and reads
the lives through them right away. With another key for the same channel, it goes on with the lives it read before until
it reads them with the new key, while with another channel, it starts over.

When it checks them, the server also reads the channel's handle, e.g. `@parkingdotradio`, which RA's events link to
(see [The event, in Publishing on RA](ra-publication.md#the-event)), and keeps it with them.

Their `error` is why the last read of the lives through them failed, or null when it succeeded, or while none has been
made through them. It's only kept in memory, so it's null after the server restarts, until a read fails.

In development and in tests, `YOUTUBE_STAND_IN` has the server use a stand-in for YouTube instead, so that nothing
reaches it (see "YouTube" in the [README](../../../README.md#youtube)): it accepts any credentials in the right format,
for any channel, whose handle is `@parkingdotradio`, and lives are simulated through endpoints that only exist with the
stand-in, with videos of their own, or with a real YouTube video, so that the site can play it. The channel's videos are
then a sample of Parking Radio's, `STAND_IN_VIDEOS` in `server/src/video/stand-in-videos.ts`, and the simulated lives
that have started. Only the videos of `STAND_IN_VIDEOS`, which are real, have thumbnails (see
[Covers, in Sessions](sessions.md#covers)).

## `GET /api/admin/video/credentials`

The YouTube channel the server reads the lives from (see
[The YouTube credentials](#the-youtube-credentials)), as the server last loaded the credentials. Fails with 503 until
the server has loaded them since it started, like [`GET /api/admin/video/live`](#get-apiadminvideolive).

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `credentials` | object or null | The `channelId`, the channel's `handle`, or null when it has none or isn't known, who last changed the credentials (`updatedBy`, a team member's email) and when (`updatedAt`), and `error`, why the last read of the lives failed (see [The YouTube credentials](#the-youtube-credentials)). Null until they're entered: until then, no live is detected |

## `PUT /api/admin/video/credentials`

| Request field | Type | |
|---|---|---|
| `channelId` | string | The channel's id: `UC`, then 22 letters, digits, `-` or `_`. Trimmed |
| `apiKey` | string | The API key: up to 200 letters, digits, `-` or `_`. Trimmed |

Asks YouTube for the channel with the key, and only if YouTube accepts the key and finds the channel, saves them, reads
the lives through them, and responds like `GET /api/admin/video/credentials`: its `error` is that of this read, which
can fail even though they were saved. Fails with 400 (either one is blank, too long or not in its format, YouTube
refuses the key, saying why, or finds no such channel) or 503 (YouTube can't be reached or refuses requests for now,
e.g. its quota is used up).

## `POST /api/admin/video/credentials/check`

Takes the same request as `PUT /api/admin/video/credentials`, and asks YouTube for the channel with the key the same
way, but doesn't save them: it responds `{"ok": true}` when YouTube accepts the key and finds the channel, and fails
like `PUT` otherwise. This lets credentials be verified before they're saved.

## `GET /api/admin/video/live`

Whether the channel is live, and its scheduled lives, as the server last read them (see [Lives](#lives)).

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `credentialsEntered` | boolean | Whether the YouTube credentials have been entered. Until they are, no live is detected |
| `live` | object or null | The live, with its video's `id` and `title` on YouTube, and `startedAt`, when YouTube says it started, as [`GET /api/on-air`](radio.md#get-apion-air) gives it. Null when none is detected, e.g. while no read has succeeded, or once one has failed 5 minutes or more after the last that did (see [Reading YouTube](#reading-youtube)) |
| `scheduled` | list of objects | The scheduled lives, each with its video's `id` and `title`, and `scheduledStart`, when it's scheduled to start, the soonest first. Empty when there are none |
| `error` | string or null | Why the last read of the lives failed, as the credentials' `error` |

Fails with 503 until the server has loaded the credentials since it started, e.g. while the database can't be reached,
so that it never says they haven't been entered when it doesn't know.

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
with 503 until the server has loaded the credentials since it started, like
[`GET /api/admin/video/live`](#get-apiadminvideolive), until they're entered, or when the videos can't be read from
YouTube.

## The channel's Google login

With the key, the server only reads what's public on the channel. Acting as the channel, e.g. creating a broadcast,
takes a login of the Google account that owns it, which an admin makes once, on the admin pages: it's then the channel's
login, whoever made it. The lives and the videos are still read with the key, and nothing about the login changes how
they are.

The login takes two things, each kept in the database, apart from the YouTube credentials:

- **The client**: the ID and the secret of an OAuth client of a Google Cloud project, which Google knows the site by.
  Each deployment has its own, or one that accepts its redirect address, `<site>/admin/configuration/youtube`, where
  Google sends the browser back. Creating it is in [deployment.md](../../deployment.md#youtube).
- **The login**: the refresh token that Google gives for the account, with the channel's id and handle, the ID of the
  client it was made with, and who made it and when.

Neither the secret nor the refresh token is ever sent back, and like the access tokens, which are only kept in memory,
they never appear in the logs, or in any error. Google's answers about them are never quoted: what the server says of
them is its own words, or at most Google's error code, e.g. `invalid_grant`.

Saving the client, connecting, disconnecting and checking the login are done one at a time, each waiting for the one
before, so that none of them acts on a login or a client that another is replacing.

### Connecting

1. The server gives the address of Google's page (see
   [`POST /api/admin/video/google-login/start`](#post-apiadminvideogoogle-loginstart)), where the admin chooses the
   account, and allows the server to manage its YouTube channel: the `https://www.googleapis.com/auth/youtube` scope,
   which is enough to create and change broadcasts, and offline access, so that the login lasts. Google asks for the
   account and for the admin's consent each time, since it only gives a refresh token when it asks for consent.
2. Google sends the browser back to the redirect address, with a `code` and the `state` that the server gave it, or an
   `error`. That page (see [Connexion de la chaîne YouTube](../client/admin/connexion-youtube.md)) sends the code and
   the state to the server (see [`POST /api/admin/video/google-login`](#post-apiadminvideogoogle-login)), once: neither
   works twice.
3. The server exchanges the code for the login's tokens, and keeps the login if it has the scope and a refresh token,
   and the account's channel is the one entered with [the YouTube credentials](#the-youtube-credentials). It replaces
   the one before, if any. When it's refused, the one before stays as it was. Either way, nothing is revoked at Google,
   which could take away the login that's kept too (see [Disconnecting](#disconnecting)). So to change Google accounts,
   an admin disconnects the channel first: otherwise, the access of the account before lasts until it's removed in that
   account.

The `state` is random, and lasts 15 minutes. It only works for the admin it was given to, so that no one can have an
admin connect an account of someone else's by sending them a link. It's kept in memory, with the PKCE verifier
([RFC 7636](https://www.rfc-editor.org/rfc/rfc7636)) that the code is exchanged with, so an admin starts again if the
server restarts meanwhile.

### Whether it works

A login doesn't work anymore, and its `error` says why, when:

- Google refuses it, e.g. because the server's access was removed in the Google account, or the client's secret isn't
  the right one anymore.
- The channel's id entered with the YouTube credentials isn't the login's anymore, so that the server never acts as
  another channel than the one entered.
- The client's ID isn't the one the login was made with, since a login only works with its client.

The login is kept in every case, so it works again once the channel's id, or the client, is put back as it was. A new
secret for the same client doesn't affect it. Otherwise, an admin connects the channel again.

The server checks the login with Google by getting a new access token: when it starts, then once a day, which also keeps
Google from ending it, or its client, for not being used in 6 months, and costs none of the key's quota. It also does
when the login is asked for (see [`GET /api/admin/video/google-login`](#get-apiadminvideogoogle-login)), at most once a
minute. When Google refuses, it's logged as an error when it's found, then once a day for as long as it lasts, so that
someone is alerted (see [Alerts](../../deployment.md#alerts)). When Google can't be reached, or refuses requests for
now, what was known of the login doesn't change, and the server tries again an hour later.

What the server does as the channel uses an access token that it gets as needed. When YouTube refuses one, the server
gets another, which finds out whether the login still works.

### Disconnecting

The server revokes the login at Google, then forgets it. Google then ends the access of the whole Google Cloud project
to the account, whichever client it was given through: another deployment connected with the same account has to be
connected again. When Google can't be reached, the login is kept, so that it can still be revoked, while one that Google
already doesn't know is forgotten. The client is kept either way.

### The stand-in

With `YOUTUBE_STAND_IN`, Google is replaced too: any client in the right format is accepted, and connecting skips
Google's page, going straight to the redirect address, for a login that's always of Parking Radio's channel,
`UCvMw4qUIPPwkcZmBRRS0vNA`, which is refused when another channel's id is entered.

## `GET /api/admin/video/google-login`

The Google login of the channel, and the client it's made with (see
[The channel's Google login](#the-channels-google-login)), once the login has been checked with Google, unless it was
less than a minute ago.

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `redirectAddress` | string | The redirect address to enter for the client on Google Cloud: `<site>/admin/configuration/youtube` |
| `client` | object or null | The client: its `clientId`, who last changed it (`updatedBy`, a team member's email) and when (`updatedAt`). Null until it's entered |
| `login` | object or null | The login: the `channelId` and the `handle` of its channel, as they were when it was made, the handle being null when the channel has none, who made it (`connectedBy`, a team member's email) and when (`connectedAt`), and `error`, why it doesn't work anymore, or null when it does (see [Whether it works](#whether-it-works)). Null while the channel isn't connected |

## `PUT /api/admin/video/google-client`

| Request field | Type | |
|---|---|---|
| `clientId` | string | The client's ID: up to 200 characters, letters, digits and `-`, then `.apps.googleusercontent.com`. Trimmed |
| `clientSecret` | string | Its secret, up to 200 characters. Trimmed |

Checks with Google that it knows the client, and that the secret is its own, and only then saves them, and responds like
[`GET /api/admin/video/google-login`](#get-apiadminvideogoogle-login), once the login, if any, has been checked with
them. Google has no request for checking a client alone, so the server asks it to refresh a made-up token: it refuses
the client when it's wrong, and otherwise only the token. This doesn't check the redirect address, which Google only
does on its own page. Fails with 400 (either one is blank, too long or not in its format, or Google refuses the client)
or 503 (Google can't be reached or refuses requests for now).

## `POST /api/admin/video/google-client/check`

Takes the same request as `PUT /api/admin/video/google-client`, and checks the client with Google the same way, but
doesn't save it: it responds `{"ok": true}` when Google accepts it, and fails like `PUT` otherwise.

## `POST /api/admin/video/google-login/start`

Starts connecting the channel (see [Connecting](#connecting)). Takes no body.

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `address` | string | Where to send the browser: Google's page, or with the stand-in, a path of the site |

Fails with 409 until both the client and the YouTube credentials, which have the channel's id, are entered.

## `POST /api/admin/video/google-login`

| Request field | Type | |
|---|---|---|
| `code` | string | The `code` that Google sent the browser back with |
| `state` | string | The `state` that it sent it back with |

Connects the channel (see [Connecting](#connecting)), and responds like
[`GET /api/admin/video/google-login`](#get-apiadminvideogoogle-login). The state can't be used again, even when this
fails, so connecting then starts again from
[`POST /api/admin/video/google-login/start`](#post-apiadminvideogoogle-loginstart).

Fails with 400 (`state` isn't one that was given to this admin in the last 15 minutes, or was already used, the client's
ID changed since, Google refuses the code or the client, or gives no refresh token, the scope wasn't allowed, the
account has no YouTube channel, or its channel isn't the one entered, whose handle and id the error has, but not the
logs, since it can be someone's own) or 503 (Google or YouTube can't be reached, or refuses requests for now).

## `DELETE /api/admin/video/google-login`

Disconnects the channel (see [Disconnecting](#disconnecting)), and responds like
[`GET /api/admin/video/google-login`](#get-apiadminvideogoogle-login), whose `login` is then null, even when there was
no login. Fails with 503 when Google can't be reached, or doesn't revoke the login, which is then kept.
