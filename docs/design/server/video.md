# Video

The site shows a video, which the server decides: for now, the newest upload of Parking Radio's YouTube channel. Clients
show the video the server says, without knowing why it's that one, so that other rules can decide it later without
changing them. The server also detects the channel's lives, and those that are scheduled, which admins see, but which
nothing public uses yet.

## Reading YouTube

The server reads the channel through the YouTube Data API, with a key, both entered on the admin pages (see [The YouTube
credentials](#the-youtube-credentials)): until they are, there's no video to show, and no live is detected. It reads
YouTube on its own, whether anything is asked for or not: about every 30 seconds, through the credentials entered last,
and right away when they're entered. Each read is of the channel's 20 newest uploads, from which it takes the video, the
live and the scheduled lives (see [Lives](#lives)). With a key, YouTube only shows public videos, so only public lives,
and public scheduled lives, are known. The server keeps what it read in memory, and gives what it read last: requests
never wait for YouTube, except for the first read through the credentials, while it's under way. A channel with no
uploads has no video to show.

When reading YouTube fails, e.g. because YouTube can't be reached, refuses the key, or uses up its quota, the server
goes on with what it read before, the lives included. So does it when YouTube gives a video id that isn't 11 letters,
digits, `-` or `_`, which counts as a failed read, since clients put the id in addresses. Only admins see why the last
read failed, in the `error` of the credentials and of the live: visitors never see YouTube's errors.

## Lives

The channel is live when one of the uploads read is, as YouTube says: it has started, and hasn't ended. A video that's
only scheduled isn't live. When several are, the live is the one that started last. A live has its video's id and
title, and when YouTube says it started, which can be before the server detected it.

The scheduled lives are those of the uploads read that YouTube says are scheduled, and haven't started, each with its
video's id and title, and when it's scheduled to start: the time entered on YouTube, which a live can start well after.
Those that YouTube gives no such time for are left out.

The server logs when it starts detecting a live, and when it stops, with the video's id and when YouTube says the live
started, so that how long lives take to be detected can be checked.

## The YouTube credentials

The channel's id, found in the [advanced settings](https://www.youtube.com/account_advanced) of its YouTube account, and
the key the server reads it with, an API key of a Google Cloud project, restricted to the YouTube Data API v3. They're
kept in the database rather than set when the site is deployed, so that they can be changed without deploying it again.
The key is made only of letters, digits, `-` and `_`, as Google's API keys are: one in any other form, e.g. with a line
break pasted into it, is refused without being sent anywhere. The key is never sent back once it's entered: it can only
be replaced. It never appears in the logs, or in any error.

The server checks them with YouTube before it saves them, so that a typo can't leave the site without a video, and reads
YouTube through them right away. With another key for the same channel, it goes on with what it read before until it
reads YouTube with the new key, while with another channel, it starts over.

Their `error` is why the last read of YouTube through them failed, or null when it succeeded, or while none has been
made through them. It's only kept in memory, so it's null after the server restarts, until a read fails.

In development and in tests, `YOUTUBE_STAND_IN` has the server use a stand-in for YouTube instead, so that nothing
reaches it (see "YouTube" in the [README](../../../README.md#youtube)): it accepts any credentials in the right format,
has a few uploads, and lives are simulated through endpoints that only exist with the stand-in.

## `GET /api/video`

The video the site shows now.

| Response field | Type | |
|---|---|---|
| `video` | object or null | `{"id": "<the video's id on YouTube>"}`, or null when there's none, e.g. the channel has no uploads |

Fields can be added to the response, and to `video`, without breaking clients, which ignore those they don't know.

Fails with 502 until something has been read through the credentials entered last (they haven't been entered, YouTube
refuses the key, YouTube can't be reached or refuses requests for now, e.g. its quota is used up, or the database
couldn't be reached since the server started).

## `GET /api/admin/video/credentials` (admin)

The YouTube channel the server reads the video and the lives from (see
[The YouTube credentials](#the-youtube-credentials)), as the server last loaded the credentials. Fails with 502 until
the server has loaded them since it started, like [`GET /api/admin/video/live`](#get-apiadminvideolive-admin).

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `credentials` | object or null | The `channelId`, who last changed the credentials (`updatedBy`, an admin's email) and when (`updatedAt`), and `error` (see [The YouTube credentials](#the-youtube-credentials)). Null until they're entered: until then, there's no video to show |

## `PUT /api/admin/video/credentials` (admin)

| Request field | Type | |
|---|---|---|
| `channelId` | string | The channel's id: `UC`, then 22 letters, digits, `-` or `_`. Trimmed |
| `apiKey` | string | The API key: up to 200 letters, digits, `-` or `_`. Trimmed |

Asks YouTube for the channel with the key, and only if YouTube accepts the key and finds the channel, saves them, reads
YouTube through them, and responds like `GET /api/admin/video/credentials`: its `error` is that of this read, which
can fail even though they were saved. Fails with 400 (either one is blank, too long or not in its format, YouTube
refuses the key, saying why, or finds no such channel) or 502 (YouTube can't be reached or refuses requests for now,
e.g. its quota is used up).

## `POST /api/admin/video/credentials/check` (admin)

Takes the same request as `PUT /api/admin/video/credentials`, and asks YouTube for the channel with the key the same
way, but doesn't save them: it responds `{"ok": true}` when YouTube accepts the key and finds the channel, and fails
like `PUT` otherwise. This lets credentials be verified before they're saved.

## `GET /api/admin/video/live` (admin)

Whether the channel is live, and its scheduled lives, as the server last read them (see [Lives](#lives)).

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `credentialsEntered` | boolean | Whether the YouTube credentials have been entered. Until they are, no live is detected |
| `live` | object or null | The live, with its video's `id` and `title` on YouTube, and `startedAt`, when YouTube says it started. Null when none is detected, e.g. while no read has succeeded |
| `scheduled` | list of objects | The scheduled lives, each with its video's `id` and `title`, and `scheduledStart`, when it's scheduled to start, the soonest first. Empty when there are none |
| `error` | string or null | Why the last read of YouTube failed, as the credentials' `error` |

Fails with 502 until the server has loaded the credentials since it started, e.g. while the database can't be reached,
so that it never says they haven't been entered when it doesn't know.
