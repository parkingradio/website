# Events

Parking Radio's public schedule. Publicly, an **event** is an announced [session](sessions.md), with its sets: what's
played at the studio, once the team has made it public (see [Announced](sessions.md#announced)). It has the session's
id. Its sets are also public on their own, except the unlisted ones (see [Public sets](#public-sets)). The events are
also a calendar feed, which calendar apps subscribe to (see [`GET /calendar.ics`](#get-calendarics)). The admin side
keeps calling them sessions. They have nothing to do with RA events, Parking Radio's events on Resident Advisor, which
the server reads from there (see [RA events](ra-events.md)).

## What's public

Every announced session is an event, whatever its status: a cancelled one stays public, marked as cancelled, and so do
its sets, cancelled ones included. Announced sessions always have a start. An event makes public, too, the artists who
are performers of its sets, and the collective whose takeover it is, with its members (see
[Public profiles, in Artists](artists.md#public-profiles) and
[Public profiles, in Collectives](collectives.md#public-profiles)).

An event has:

| Field | Type | |
|---|---|---|
| `id` | string | The session's id |
| `title` | string | The session's `title` |
| `type` | string | The session's `type`, e.g. `"synth-meetup"` (see [Types and names](sessions.md#types-and-names)) |
| `start`, `end` | string | The session's `start` and `end`, which an event always has |
| `cancelled` | boolean | Whether the session is cancelled |
| `description` | string | The session's `effectiveDescription` (see [Descriptions](sessions.md#descriptions)) |
| `flyer` | object or null | Where the public gets the sizes of its flyer, by width, like an artist's photo (see [Public profiles, in Artists](artists.md#public-profiles)), e.g. `/api/events/flyers/<sha256>/w320.v2.webp`, or null when it has none. Events that have the same flyer give the same URLs |
| `raEvent` | string or null | The page of its event on RA, `https://ra.co/events/<id>`, or null when it has none |
| `takeover` | object or null | The collective whose takeover it is, with its `id` and `name`, or null when it isn't a takeover |
| `sets` | list of sets | Its sets, in their order, cancelled ones included (see [Sets' order](sessions.md#sets-order)) |
| `lineup` | list of objects | Its lineup: the performers of its sets that aren't cancelled, in the sets' order then each set's performers' order, each artist once, even when another artist has the same name, with their `id` and `name`, like a set's `performers`. It's empty when there are none, e.g. for a synth meetup without sets: what to show then is up to each consumer |

A set of an event has:

| Field | Type | |
|---|---|---|
| `id` | string | The set's id |
| `performers` | list of objects | Its performers, in order, each with their `id` and `name` |
| `durationMinutes` | number or null | |
| `performanceTypes`, `otherPerformanceType`, `genres` | | As the team endpoints give them (see [Sets](sessions.md#sets)) |
| `cancelled` | boolean | Whether the set is cancelled |
| `soundcloudTrack` | object or null | Its track on SoundCloud, with its `id` and `url`, as the team endpoints give it (see [Links](sessions.md#links)) |
| `youtubeVideo` | object or null | Its video on YouTube, with its `id` and `url`, as the team endpoints give it, even when the video is unlisted on YouTube |
| `youtubeVideoOffsetMs` | number | Where its track starts in its video (see [Links, in Sessions](sessions.md#links)) |
| `cover` | string or null | Its cover, as the team endpoints give it (see [Covers, in Sessions](sessions.md#covers)) |
| `staffPick` | boolean | Whether it's a staff pick, shown this week or not (see [Staff picks, in Sessions](sessions.md#staff-picks)) |

An [unlisted set](sessions.md#unlisted-sets) stays in its event, and its performers in the `lineup`, but without its
recording: its `soundcloudTrack`, its `youtubeVideo` and its `cover` are null, its `youtubeVideoOffsetMs` is 0, and its
`staffPick` is `false`, as for a set that was never recorded.

A set of an event that isn't unlisted is also public on its own, as a **public set**: a set of an event, as above, with
`session`, its session's `id`, `title`, `start` and `takeover`, as its event gives them.

Nothing else is public: not who added or changed a session or a set, their statuses, other than whether they're
cancelled, whether a set is unlisted, its tracklist, or whether it has one, the broadcast created for its live before it
starts (see [Broadcasts, in Video](video.md#broadcasts)), nor their applications.

The radio's rotation of sets only puts public sets on air, and gives them as such (see
[`GET /api/on-air`, in Radio](radio.md#get-apion-air)), so it never makes anything else public.

## Upcoming and past

An event is upcoming until its `end` has passed, so one that's going on is upcoming, and past from its `end` on. That's
worked out from the time of the request, not from the session's status, which doesn't change as time passes (see
[Status](sessions.md#status)).

Without a time range, [`GET /api/events`](#get-apievents) gives every upcoming event, but only the 20 most recent past
ones. With one, it gives every event that starts in that range, split into upcoming and past the same way. A range is
given by `from` and `to`, instants like those requests send (see [Times, in Conventions](README.md#conventions)), and
gives the events that start at or after `from` and before `to`: `from` alone gives those from then on, and `to` alone
those before it. To go through past events, ask for a range, e.g. a few months at a time.

## Public sets

[`GET /api/sets`](#get-apisets) gives every public set, i.e. every set of an event that isn't unlisted (see
[What's public](#whats-public)), cancelled ones included, those of the most recent event first (by `start`, then by when
its session was added), and each event's sets in their order (see [Sets' order, in Sessions](sessions.md#sets-order)).
It can give only those that match all of the filters it's given: an artist among their performers, the collective whose
takeover their event is, any of the genres it's given among their `genres`, whether they're recorded, i.e. have a
`soundcloudTrack` or a `youtubeVideo`, whether they're cancelled, whether they're staff picks, and a time range, `from`
and `to`, like the events', which is about their event's `start`.

## The week's staff picks

The public is shown 8 of the team's [staff picks](sessions.md#staff-picks) at a time, the week's, which change every
Monday at 0:00, in Québec. One can be shown while it's a public set that isn't cancelled, and has both a
`soundcloudTrack` and a `youtubeVideo`.

- **Each Monday**, the week's are the 8 that joined a week's the longest ago, those that never did first, at random
  among those that are tied, or all of them when there are 8 or fewer.
- **During the week**, they stay the same, except that the next in line replaces one that can't be shown anymore. If
  that one can be shown again that week, it takes its place back from the last that joined, which is then the next in
  line. Any other set that can be shown from then on waits for Monday, unless fewer than 8 are shown.

A set keeps when it last joined a week's, even once it's un-picked. A week when nobody asks for them doesn't count.

## `GET /api/events`

Every query parameter can be left out (see [Upcoming and past](#upcoming-and-past)):

| Query parameter | |
|---|---|
| `from` | An instant: only the events that start at that instant or after it |
| `to` | An instant: only the events that start before it |

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `upcoming` | list of events | Every upcoming one, or those in the time range, the soonest first (by `start`) |
| `past` | list of events | The 20 most recent, or every one in the time range, the most recent first (by `start`) |

Fails with 400 if a query parameter is given more than once, if `from` or `to` is empty or isn't an instant with
Québec's offset then, from the year 2000 to 2999, in UTC, or if `from` isn't before `to`.

## `GET /api/sets`

Every query parameter can be left out, and the list only has the public sets that match all of those given (see
[Public sets](#public-sets)):

| Query parameter | |
|---|---|
| `artist` | An artist's id: only the sets with that artist among their performers. An unknown artist has none |
| `takeover` | A collective's id: only the sets of that collective's takeovers. An unknown collective has none |
| `genre` | A genre, an id of `GENRES` in `server/src/artists/profile.ts`: only the sets with it among their `genres`. It can be given more than once, e.g. `genre=techno&genre=house`, for the sets with any of them |
| `recorded` | `true` for only the sets with a `soundcloudTrack` or a `youtubeVideo`, `false` for only those with neither |
| `cancelled` | `true` for only the cancelled sets, `false` for only those that aren't |
| `staffPick` | `true` for only the staff picks, `false` for only the other sets |
| `from` | An instant: only the sets of the events that start at that instant or after it |
| `to` | An instant: only the sets of the events that start before it |

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `sets` | list of public sets | Every one that matches, in the order of [Public sets](#public-sets) |

Fails with 400 if a query parameter other than `genre` is given more than once, if a `genre` isn't one of `GENRES`, if
`recorded`, `cancelled` or `staffPick` isn't `true` or `false`, if `from` or `to` is empty or isn't an instant with
Québec's offset then, from the year 2000 to 2999, in UTC, or if `from` isn't before `to`.

## `GET /api/sets/:id`

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `set` | public set | |

Fails with 404 when there's no such set, when its session isn't announced, or when it's unlisted.

## `GET /api/weekly-staff-picks`

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `sets` | list of public sets | The week's staff picks (see [The week's staff picks](#the-weeks-staff-picks)), at most 8, in the order of [Public sets](#public-sets) |

## `GET /api/sets/:id/stream`

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `url` | string | An HLS playlist on SoundCloud's CDN, which needs no credentials |
| `format` | string | What its audio is in: `"aac"`, or `"mp3"` when SoundCloud doesn't give the track in AAC at 160 kbps (see [Streams, in Radio](radio.md#streams)). Some browsers, e.g. Chrome, play HLS themselves, but not in MP3 |
| `expiresAt` | string | When `url` stops working: the playlist has to be loaded by then. The audio it lists stays available for a while longer (about 2 hours), enough to play the set through |

Where to stream a public set from: its track on SoundCloud, for every public set that has a `soundcloudTrack`, cancelled
ones included, whose track can be played in full, e.g. the radio's (see [On air, in Radio](radio.md#on-air)). Its track
is read when it's due to be read (see [Reading the tracks, in Radio](radio.md#reading-the-tracks)): the request waits for
the read, up to about 8 seconds, only while nothing has been read of the track, and otherwise goes on with what was read
last, as the radio does, while the read goes on. Its stream is shared with whoever else asks for that track's (see
[Streams, in Radio](radio.md#streams)).

Fails with:

| Status | When |
|---|---|
| 404 | It isn't a public set with a `soundcloudTrack`, or its track, as it was last read, can't be played in full: it's `missing`, `unexpected`, `preview`, `blocked` or `not-streamable` (see [Which sets, in Radio](radio.md#which-sets)): `"Not a public set that can be played"` |
| 503 | Nothing has been read of its track yet, e.g. because the credentials of the SoundCloud app haven't been entered, SoundCloud can't be reached, or the read hasn't ended in time, or its stream can't be got right now, e.g. past SoundCloud's daily limit: `"This set cannot be played right now"`. Asking again later can succeed |

## `GET /api/events/flyers/:image/:size`

Responds with a size of a flyer that an event has (see [Flyers](sessions.md#flyers)), at the URL that the event gives,
like [`GET /api/artists/photos/:image/:size`](artists.md#get-apiartistsphotosimagesize), with the same caching: copies
of it can still be shown once its session is un-announced, or its flyer replaced or removed (see
[Photos](artists.md#photos)). It's served while any event has that flyer, even once another one that has it is
un-announced. Fails like it, with 404 when no event has that flyer, e.g. a session that isn't announced, when `:size`
isn't the name of one of its sizes, or when that size is missing.

## `GET /calendar.ics`

The events as a calendar feed, in iCalendar (RFC 5545), which calendar apps subscribe to and read again on their own
schedule, so that their calendar follows as events are announced, changed or cancelled. It's public, and it isn't JSON,
so it isn't under `/api`, nor a tool of the [MCP server](mcp.md). It takes no parameters. The team also has a private
feed of every session, announced or not, which gives them as this one gives events
([`GET /sessions.ics`](team-calendars.md#get-sessionsics)).

It responds with `Content-Type: text/calendar; charset=utf-8` and `Cache-Control: public, max-age=300`: browsers and
calendar apps can keep it for 5 minutes. Unless it fails unexpectedly (see [Errors, in Conventions](README.md#conventions)),
it responds with a calendar, even without any event.

The calendar has `VERSION:2.0`, a `PRODID`, and is named "Parking Radio", in both `NAME` and `X-WR-CALNAME`, which more
apps read. It asks apps to read it again every hour (`REFRESH-INTERVAL;VALUE=DURATION:PT1H` and `X-PUBLISHED-TTL:PT1H`),
which some of them do, while others keep their own schedule.

It has the events that end after a year back (see [A year back, in Conventions](README.md#conventions)), however far
ahead. Older events fall out of the feed, and so out of subscribers' calendars. Each event is a `VEVENT` with:

| Property | Value |
|---|---|
| `UID` | `<id>@parking.radio`, from its `id`, so that a change updates the event in calendars rather than adding another one |
| `DTSTAMP` | The time of the request |
| `DTSTART`, `DTEND` | Its `start` and `end`, in UTC, e.g. `20261115T020000Z` |
| `SUMMARY` | Its `title`, or, for a cancelled event, `[CANCELLED] ` then its title, the way RA marks its cancelled events |
| `STATUS` | `CANCELLED` for a cancelled event, which stays in the feed. Other events don't have one |
| `TRANSP` | `TRANSPARENT`, for every event, so that calendar apps don't show subscribers as busy then: the feed is about what's on at Parking Radio, not the subscriber's own time |
| `LOCATION` | `parking.radio` |
| `DESCRIPTION` | The names of its `lineup`, one per line, then a blank line and its `description`. With an empty lineup, it starts with "OPEN JAM" instead for a synth meetup that isn't cancelled, as on Programmation, and otherwise only has its description. Either can be empty, which leaves out the blank line, and an event without either has no `DESCRIPTION` |
| `URL` | Its `raEvent`, or else the site's Programmation page, e.g. `https://parking.radio/programmation` |

Text values have their backslashes, semicolons, commas and line breaks escaped, and control characters other than tabs
removed, and lines longer than 75 octets are folded, without splitting a character, as RFC 5545 requires.
