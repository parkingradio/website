# Radio

The radio plays the **rotation of sets**, which the team chooses and orders among the sets of announced sessions, and
whose tracks it streams from SoundCloud (see [The SoundCloud app](#the-soundcloud-app)), except while Parking Radio's
YouTube channel is live: the live takes over the radio while it lasts (see [The live](#the-live)).

## The rotation of sets

The rotation of sets is a list of [sets](sessions.md#sets), in the order the team gives them, each one at most once. The
radio goes through it in order, and around, playing each set's track on SoundCloud, so that what's on air is always a
set, with who played it, its session, and its video on YouTube.

### Which sets

A set can be added to the rotation when:

- it isn't cancelled,
- it has both a `soundcloudTrack` and a `youtubeVideo`,
- and its session is announced, so that the rotation never makes anyone public on its own (see
  [What's public, in Events](events.md#whats-public)).

Once in the rotation, a set stays in its place whatever happens to it, but it's **skipped** while it doesn't meet these
conditions, or while its track can't be played in full. The rotation says why, as a list of reasons:

| Reason | |
|---|---|
| `cancelled` | The set is cancelled |
| `no-soundcloud-track` | It has no track on SoundCloud |
| `no-youtube-video` | It has no video on YouTube |
| `not-announced` | Its session isn't announced |
| `unread` | Its track hasn't been read from SoundCloud through the set's link, e.g. because it was just added, or its link changed (see [Reading the tracks](#reading-the-tracks)) |
| `missing` | SoundCloud shows no track at the set's link anymore, or shows another track there, e.g. because it was deleted, renamed, made private, or its private link was reset |
| `unexpected` | SoundCloud describes the track unexpectedly |
| `preview` | Only a 30 second preview of the track can be played |
| `blocked` | The track can't be played at all |
| `not-streamable` | The track can't be streamed |

The last six are about the set's track, so only a set that has one can have them. Deleting a set, or its session,
takes it out of the rotation.

### On air

The server decides what's on air: it keeps the set on air and when it started, and moves along the rotation as sets
end, so that every listener hears the same set at the same point. A set lasts as long as its track on SoundCloud, to the
millisecond, rather than its `durationMinutes`. Skipped sets are passed over: the set after another one is the next one
that isn't skipped, around the rotation. When every set is skipped, or the rotation is empty, the radio is off air.

The rotation is read from a play head: the set on air, or, off air, where the radio comes back on air: after the place
of the set that was on air last, or, when the rotation has been changed since, or no set has ever been on air, at its
first set.

It's a radio, so changing the rotation changes what's on air right away: the rotation is given from the play head, and
its first set that isn't skipped is on air. When that's the set already on air, it goes on where it is. Otherwise, it
goes on air right away, from its start. So giving the rotation back as it was given changes nothing, and taking out the
set on air puts the one after it on air.

What happens to sets elsewhere, e.g. a set being cancelled or deleted, its session being un-announced, or its track
being read again, is taken into account the next time anyone asks what's on air, or within about a minute, when the
server next reads the tracks that are due (see [Reading the tracks](#reading-the-tracks)). When the set on air is then
skipped, out of the rotation, or has another track than the one it went on air with, the first set after its place in the
rotation, in the rotation's order and around it, that isn't skipped goes on air from then on. The radio comes back on
air with the first set from the play head that isn't skipped.

The rotation's sets that aren't skipped are public sets, so every one of them can be streamed with
[`GET /api/sets/:id/stream`](events.md#get-apisetsidstream), not only the one on air, since a listener's clock can be a
little ahead of the server's when a set ends.

### Reading the tracks

The server reads each set's track through the SoundCloud app (see [The SoundCloud app](#the-soundcloud-app)), from the
set's link: its length, and whether it can be played in full. It keeps what it last read of each set's track, in the
rotation or not, so that the radio goes on as it was when the server restarts, or while SoundCloud can't be reached. It
keeps it only while the set has the link it was read through: giving the set another link, removing its track, or
deleting it or its session forgets it, so that nothing is kept of a private link, or its secret, that the set no longer
has.

A set's track is due to be read:

- right away, when it was never read through the link the set has, e.g. because the set was just added, or its link
  changed,
- a minute after its last read, when that failed,
- otherwise, an hour after it was last read, since a track can be deleted, renamed, made private, or blocked on
  SoundCloud,
- or sooner, when the rotation's are read, from 15 minutes before its set goes on air, when it's the next one, or the
  one on air, unless it was read since then, so that a set that can't be played is skipped before it goes on air, or
  soon after. When the next set is skipped, the one that then comes next is due the same way.

The server reads those that are due:

- every minute, those of the rotation, skipped sets included,
- when the rotation is changed, right away, those of the rotation,
- when one of the sets that can be added is asked for (see
  [`GET /api/admin/radio/rotation/candidates/:id`](#get-apiadminradiorotationcandidatesid)), its track, so that its
  length, and whether it would be skipped, are known before it's added,
- and when a public set's stream is asked for (see
  [`GET /api/sets/:id/stream`, in Events](events.md#get-apisetsidstream)), its track, so that only a track that can be
  played in full is streamed.

SoundCloud limits how many requests an app can make a minute, so the rotation's tracks are read at most about 20 a
minute, and those left are still due the next minute. First come those of the set on air and of the next one, then those
never read through their link, from the play head on, or, when the rotation is changed, in the order it's given, then
those tried the longest ago, so that every track gets its turn even when reads keep failing. When SoundCloud answers a
read that it was asked too much (429), no more of them are read for a minute. The reads that someone waits for count
among these 20, and a 429 to one of them stops the others too, but they're never held back: those of a set that can be
added and of a public set whose stream is asked for, and, when the rotation is changed, that of its first set that's on
air, or would be once its track is read.

When a read fails, e.g. because SoundCloud can't be reached, the radio goes on with what was read before, and the team
sees why it failed. A track that's only waiting for its turn stays as it was. Until the credentials of the SoundCloud app
are entered, no track can be read, so the sets that haven't been read stay `unread`.

Private tracks play like the others: they're read and streamed through their private link, which ends with its secret,
and which is never handed out (see [What's public, in Events](events.md#whats-public)).

## The live

While the YouTube channel is live (see [Lives, in Video](video.md#lives)), the live is on the radio, rather than the
rotation, even while the rotation is off air: it's heard from its video on YouTube, at its live point, since there's no
stream of it. The rotation goes on underneath all the same, as if nothing else were on: the set on air moves along as
sets end, and when the live ends, the radio is back on the set on air by then, where it's at.

## The SoundCloud app

The server reads the tracks of the rotation's sets, of the sets that can be added to it and of the public sets that are
streamed, gets their streams (see [Streams](#streams)), resolves the links to the tracks of [sets](sessions.md#links),
and lists Parking Radio's tracks (see [Parking Radio's tracks](#parking-radios-tracks)), through a SoundCloud app, whose
credentials (a client ID and a secret) are found in the apps of the SoundCloud account it belongs to. They're kept in the
database rather than set when the site is deployed, so that they can be changed without deploying it again. Its secret
is never sent back once it's entered: it can only be replaced. It never appears in the logs, or in any error.

The server checks credentials with SoundCloud before it saves them, so that a typo can't take the radio off air, and
starts reading the tracks of the rotation through them within about a minute, about 20 a minute (see
[Reading the tracks](#reading-the-tracks)).

In development and in tests, `SOUNDCLOUD_STAND_IN` has the server use a stand-in for SoundCloud instead, so that nothing
reaches it (see "SoundCloud" in the [README](../../../README.md#soundcloud)): it accepts any credentials and any
account, and shows a track at any link to one, but gives no streams. Parking Radio's tracks are then those it knows as
they are on SoundCloud, `STAND_IN_TRACKS` in `server/src/radio/stand-in-tracks.ts`.

### Streams

A track's stream is got from SoundCloud when it's asked for (see
[`GET /api/sets/:id/stream`, in Events](events.md#get-apisetsidstream)), then shared by everyone who asks for that
track's stream, on the radio or not, for up to 30 minutes, as long as it has at least 2 minutes left: so it's got at
most about twice an hour, however many listen. When it can't be got, that's kept for 30 seconds, so that listeners
asking again don't each ask SoundCloud. SoundCloud limits how many streams an app can get a day: past that, streams
fail with 503 until it lets the app have more.

## Parking Radio's account

Parking Radio's SoundCloud account is entered with the credentials of the SoundCloud app, as its name, e.g.
`parkingdotradio`, or a link to it, read like an artist's SoundCloud link (see [Artists](artists.md)), and checked with
them. Its link, as SoundCloud gives it then, is kept reduced to `https://soundcloud.com/<name>`. Its tracks are listed
by SoundCloud's id for it, so that they still are once it's renamed (see
[Parking Radio's tracks](#parking-radios-tracks)), and RA's events link to it (see
[The event, in Publishing on RA](ra-publication.md#the-event)).

## Parking Radio's tracks

Parking Radio's tracks are those of its [SoundCloud account](#parking-radios-account), which
[`GET /api/admin/radio/soundcloud-tracks`](#get-apiadminradiosoundcloud-tracks) lists, so that a set can be given its
track by picking it (see [Links, in Sessions](sessions.md#links)). Only public tracks are listed, since SoundCloud only
shows those to the SoundCloud app they're read through (see [The SoundCloud app](#the-soundcloud-app)): a private track
is never listed, so a set linked to one never appears as a track's `set`, and it's still given by its private link.

The server reads them from SoundCloud when they're asked for, and keeps the outcome, successful or not, for 2 minutes,
so SoundCloud is asked at most that often, and they're at most 2 minutes old, as long as the credentials of the
SoundCloud app stay the same: others read them again. Until those credentials are entered with the account, they can't
be read.

Each track has the set it's linked to, if any: the set whose `soundcloudTrack` has the track's `id`, cancelled ones
included, since a track belongs to at most one set (see [Rules, in Sessions](sessions.md#rules)). Which set that is
isn't kept with what's read from SoundCloud: it's always as the sets are at the request.

There are many tracks, more than apps can take at once, so they can be narrowed down: to those linked to a set, or those
that aren't, and to those uploaded in a time range. A range is given by `from` and `to`, instants like those requests
send (see [Times, in Conventions](README.md#conventions)), each with the offset in effect at that time, and gives the
tracks uploaded at or after `from` and before `to`. `from` alone gives those from then on, and `to` alone those before
it.

## `GET /api/on-air`

What's on air, and what comes next.

| Query parameter | |
|---|---|
| `upcoming` | How many of the sets that come next to give, a whole number up to 1000. They go around the rotation as many times as that takes. Without it or `hours`, a single round: each other set that isn't skipped, once |
| `hours` | Rather than how many, for how long: the sets that come next that go on air within that many hours of the request, i.e. whose `startsAt` is before then, a whole number from 1 to 48. They go around the rotation as many times as that takes, but there are never more than 1000 |

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `live` | object or null | The YouTube channel's live, while there's one, which is on the radio rather than `current` (see [The live](#the-live)): its video's `id` and `title` on YouTube, and `startedAt`, when YouTube says it started, as [`GET /api/admin/video/live`](video.md#get-apiadminvideolive) gives it. Null otherwise, including while the YouTube credentials haven't been entered, or until YouTube has been read since the server started |
| `current` | object or null | The set on air of the rotation, which goes on during a live, or null when the rotation is off air: `set`, a set (below), `startedAt`, when it went on air, and `durationMs`, how long it lasts, in milliseconds: its track's length. It's played from the current time minus `startedAt`, and on air until `startedAt` plus `durationMs` |
| `upcoming` | list of objects | The sets that come next, in order, each with `set`, `durationMs`, and `startsAt`, when it goes on air if nothing changes until then: `current`'s `startedAt`, as it's given, plus the `durationMs` of `current` and of the sets before it in `upcoming`. Empty when the radio is off air. They can still change |

A set, here, is a public set (see [What's public, in Events](events.md#whats-public)), so never with a private link to
its track.

Fails with 400 if `upcoming` or `hours` is given more than once, if `upcoming` isn't a whole number from 0 to 1000, or
`hours` from 1 to 48, or if both are given.

What's on air can change at any time, e.g. when the team changes the rotation (see [On air](#on-air)), and the set that
was on air can then stop being streamed, or when a live starts or ends, so a client playing the radio has to ask again
regularly, not only when `current` ends, and play the live while there's one, and otherwise what `current` says. What it
gives can be a few seconds behind changes to the rotation, and a live starts and ends within about 30 seconds of
YouTube saying so (see [Reading YouTube](video.md#reading-youtube)), but it never gives a set that has ended.

## `GET /api/admin/radio/rotation`

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `updatedBy`, `updatedAt` | string or null | Who last changed the rotation (a team member's email), and when, or null until it's first changed |
| `current` | object or null | The set on air, its `setId` and when it went on air, `startedAt`, as [`GET /api/on-air`](#get-apion-air) gives them, or null when the radio is off air |
| `sets` | list of objects | The rotation's sets (below), in order, from the play head (see [On air](#on-air)) |

Each of the rotation's sets has:

| Field | Type | |
|---|---|---|
| `id` | string | The set's id |
| `performers` | list of objects | Its performers, as the team endpoints give them (see [Sets](sessions.md#sets)) |
| `genres` | list of strings | Its genres, as the team endpoints give them (see [Sets](sessions.md#sets)) |
| `soundcloudTrack`, `youtubeVideo` | object or null | As the team endpoints give them (see [Links](sessions.md#links)) |
| `cover` | string or null | Its cover, as the team endpoints give it (see [Covers, in Sessions](sessions.md#covers)) |
| `session` | object | Its session's `id`, `title` and `start`, which is null when the session no longer has one, which keeps the set from being added, but not from staying in the rotation, skipped as not announced |
| `durationMs` | number or null | Its track's length, in milliseconds, as it was last read, or null when it hasn't been read |
| `readError` | string or null | Why the last read of its track failed, or null when it didn't. The radio goes on with what was read before |
| `skipped` | list of strings | Why it's skipped, or empty when it isn't (see [Which sets](#which-sets)) |
| `startsAt` | string or null | When it goes on air next, if nothing changes until then: `current`'s `startedAt`, as it's given, plus the `durationMs` of the set on air and of the sets between it and this one that aren't skipped. For the set on air, when it went on air. Null when it's skipped, or the radio is off air |

## `PUT /api/admin/radio/rotation`

| Request field | Type | |
|---|---|---|
| `sets` | list of strings | The ids of the rotation's sets, in order, from the play head: the first that isn't skipped is on air (see [On air](#on-air)) |

Makes the rotation these sets, in this order, which changes what's on air right away (see [On air](#on-air)). A set that
isn't in the rotation yet can only be added when it meets the conditions of [Which sets](#which-sets), while one that
already is stays, even when it doesn't meet them anymore, skipped. Then reads the tracks that are due to be read (see
[Reading the tracks](#reading-the-tracks)), at most about 20 a minute, for up to about 8 seconds, those that aren't read
by then being read later, as they would anyway. When that makes another of the sets the first that can be played, e.g. a
set just added at the play head whose track hadn't been read, it goes on air then, as if the rotation were given again,
unless it has been changed again meanwhile. Then responds like
[`GET /api/admin/radio/rotation`](#get-apiadminradiorotation). It sets `updatedBy` and `updatedAt`, even when nothing
changes.

Fails with:

| Status | When |
|---|---|
| 400 | `sets` isn't a list of strings, the request has another field, a set is there twice (`"A set is only once in the rotation"`), or there's no such set (`"No such set"`) |
| 409 | A set that isn't in the rotation yet doesn't meet the conditions to be added (`"This set can't be added to the rotation"`), with `reasons`, those it doesn't meet, as `skipped` gives them |

The errors about one of the sets have `setIndex`, its place in `sets`, from 0. When it fails, nothing changes.

## `GET /api/admin/radio/rotation/candidates`

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `total` | number | How many sets `sets` has (see [Conventions](README.md#conventions)) |
| `sets` | list of objects | The sets that can be added to the rotation (see [Which sets](#which-sets)), and aren't in it, each with its `id`, `performers`, `genres`, `soundcloudTrack`, `youtubeVideo`, `cover` and `session`, as the rotation's sets have them. The most recent session first (by `start`), then in the session's order |

## `GET /api/admin/radio/rotation/candidates/:id`

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `set` | object | The set, as [`GET /api/admin/radio/rotation/candidates`](#get-apiadminradiorotationcandidates) gives it, with `durationMs`, `readError` and `skipped`, as the rotation's sets have them: what it would be once added |

A set that can be added to the rotation, with what its track says of it. First reads its track, when it's due to be read
(see [Reading the tracks](#reading-the-tracks)), waiting up to about 8 seconds, like changing the rotation: a read that
hasn't ended by then goes on, and what it reads is kept once it ends. So `skipped` has its track's reasons, if any, e.g.
`preview`, or `unread` while its track has never been read through its link, e.g. because the read failed or hasn't
ended. Fails with 404 when it isn't one of the sets that can be added, before or once its track is read, e.g. because
it's in the rotation already.

## `GET /api/admin/radio/credentials`

The SoundCloud app the server reads SoundCloud through (see [The SoundCloud app](#the-soundcloud-app)).

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `credentials` | object or null | The app's `clientId`, `account`, Parking Radio's account's link, or null when it isn't known (see [Parking Radio's account](#parking-radios-account)), and who last changed the credentials (`updatedBy`, a team member's email) and when (`updatedAt`). Null until they're entered: until then, the radio is off air |

## `PUT /api/admin/radio/credentials`

| Request field | Type | |
|---|---|---|
| `clientId` | string | The app's client ID, up to 200 characters. Trimmed |
| `clientSecret` | string | The app's client secret, up to 200 characters. Trimmed |
| `account` | string | Parking Radio's account, its name or a link to it (see [Parking Radio's account](#parking-radios-account)), up to 200 characters. Trimmed |

Asks SoundCloud for a token with the credentials, then finds the account through them, and only if both succeed, saves
them, and responds like `GET /api/admin/radio/credentials`, with them. Fails with 400 (one is blank or too long,
`account` is neither an account's name nor a link to one, SoundCloud refuses the credentials, or finds no such account)
or 503 (SoundCloud can't be reached).

## `POST /api/admin/radio/credentials/check`

Takes the same request as `PUT /api/admin/radio/credentials`, and asks SoundCloud for a token with the credentials and
finds the account the same way, but doesn't save them: it responds `{"ok": true}` when SoundCloud accepts them and finds
the account, and fails like `PUT` otherwise. This lets credentials be verified before they're saved.

## `GET /api/admin/radio/soundcloud-tracks`

Every query parameter can be left out, and the list only has the tracks that match all of those given (see
[Parking Radio's tracks](#parking-radios-tracks)):

| Query parameter | |
|---|---|
| `linked` | `true` for only the tracks linked to a set, `false` for only those that aren't |
| `from` | An instant: only the tracks uploaded at that instant or after it |
| `to` | An instant: only the tracks uploaded before it |

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `total` | number | How many tracks `tracks` has (see [Conventions](README.md#conventions)) |
| `tracks` | list of tracks | The most recent first (by `createdAt`) |

A track has:

| Field | Type | |
|---|---|---|
| `id` | string | SoundCloud's id for the track, as a set's `soundcloudTrack` has it (see [Links, in Sessions](sessions.md#links)) |
| `url` | string | Its link, as a set's `soundcloudTrack` has it, e.g. `https://soundcloud.com/parkingdotradio/3tons` |
| `title` | string | |
| `createdAt` | string | When it was uploaded to SoundCloud |
| `durationMs` | number | Its length, in milliseconds |
| `set` | object or null | The set it's linked to: its `id`, `status` and `performers`, as the team endpoints give them (see [Sets](sessions.md#sets)), and `session`, its session's `id`, `title` and `start`. Null when none is |

Fails with 400 if a query parameter is given more than once, if `linked` isn't `true` or `false`, if `from` or `to` is
empty or isn't an instant with Québec's offset then, from the year 2000 to 2999, in UTC, or if `from` isn't before
`to`. Fails with 503 until the credentials of the SoundCloud app are entered with the account, or when the tracks can't
be read from SoundCloud.
