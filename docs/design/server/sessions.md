# Sessions

What's played at the studio: **sessions**, the occasions at the studio, and the **sets** played during them, with who
played, what they did, and where the recordings are. A session is e.g. an evening of three artists, or a collective's
4-hour takeover. A set is one performance during a session, usually about an hour, streamed as its own YouTube live and
uploaded as its own SoundCloud track: a 4-hour takeover is one session of 4 sets. The recordings stay on SoundCloud and
YouTube, which the server only links to. Only the team sees sessions and sets, until a session is announced, which makes
it public, as an event (see [Announced](#announced)). They have nothing to do with the sessions team members log in with
(see [Sessions, in The team](team.md#sessions)).

Each session is a row of the `sessions` table (`server/src/db/schema.ts`), with its assignees in `session_assignees`,
and each set a row of `sets`, with its performers in `set_performers`. The rules each of their fields follows are
`SESSION_FIELDS` and `SET_FIELDS` in `server/src/sessions/fields.ts`. The server checks the fields it's sent against
them, then the rules that involve several fields on the session or the set as it will be once it's added or changed,
with the fields a change doesn't send as they are, then the [rules](#rules) that involve other sessions and sets. Its
errors are in English, since only the team sees them.

## Sessions

A session has:

| Field | Type | |
|---|---|---|
| `start` | string or null | When the session starts, or null for a session whose date isn't known yet: see [Times](#times) |
| `durationMinutes` | number | How long the session lasts: see [Times](#times) |
| `type` | string | What kind of session it is, which gives it its name: see [Types and names](#types-and-names) |
| `takeover` | object or null | The collective whose takeover the session is, which only takeovers have, and they always do: see [Types and names](#types-and-names) |
| `application` | object or null | The application the session comes from, a takeover's collective's: see [Applications](#applications) |
| `name` | string | The session's own name, which replaces the one its type gives it, as free text: see [Types and names](#types-and-names). Each run of spaces, tabs or line breaks becomes a single space, and it's trimmed, then up to 100 characters, or `""` when there's none |
| `raEvent` | object or null | The session's event on Resident Advisor: see [Links](#links) |
| `description` | string | The session's own description, which replaces the one its type gives it, as plain text: see [Descriptions](#descriptions). Its line breaks become `\n`, and it's trimmed, then up to 5000 characters, or `""` when there's none |
| `assignees` | list | The team members who are responsible for running the session: see [Assignees](#assignees) |

A session, as the endpoints below return it, also has:

| Field | Type | |
|---|---|---|
| `id` | string | |
| `title` | string | What the session is called: its `name`, or else the name its type gives it, e.g. `"HAUTE RIVE TAKEOVER"`. Never empty: see [Types and names](#types-and-names) |
| `end` | string or null | When the session ends: its `start` plus its `durationMinutes`, or null when it has no `start` |
| `effectiveDescription` | string | The session's description: its `description`, or else the one its type gives it, or `""` when neither has one: see [Descriptions](#descriptions) |
| `hasFlyer` | boolean | Whether the session has a flyer: see [Flyers](#flyers) |
| `sets` | list of sets | Its sets, in their order, cancelled ones included: see [Sets' order](#sets-order) |
| `createdAt` | string | When the session was added |
| `createdBy` | string | The email of the team member who added it |
| `updatedBy`, `updatedAt` | string or null | Who last changed the session (a team member's email), and when, its flyer included. Changes to its status, to whether it's announced or to its notes don't count, nor do changes to its sets (e.g. a set moved into it or out of it), renaming the takeover's collective, its application being deleted, or one of its assignees being revoked |
| `status` | `"planned"`, `"done"` or `"cancelled"` | See [Status](#status) |
| `statusUpdatedBy`, `statusUpdatedAt` | string or null | Who last changed the status (a team member's email), and when (see [Status](#status)) |
| `announced` | boolean | Whether the session is announced: see [Announced](#announced) |
| `announcedUpdatedBy`, `announcedUpdatedAt` | string or null | Who last announced or un-announced it (a team member's email), and when |
| `notes` | string | What team members note about the session, for each other, e.g. the equipment it needs, or anything else about running it, as plain text. They're never public, even once the session is announced, and they aren't sent when adding or changing the session: only `PUT /api/admin/sessions/:id/notes` changes them, which replaces them as a whole, so adding to them is sending them back with the addition. Their line breaks become `\n`, and they're trimmed, then up to 2000 characters, or `""` for none |
| `notesUpdatedBy`, `notesUpdatedAt` | string or null | Who last changed its `notes` (a team member's email), and when |

## Sets

Every set belongs to a session: the one it's added to, or added with, or the one it was last moved to (see
[Sets' order](#sets-order)). Sets are in their sessions, and are also listed on their own, each with a few of its
session's fields, e.g. to find an artist's sets, those of a genre, or the staff picks (see
[`GET /api/admin/sets`](#get-apiadminsets)).
The `total` of a list of sessions counts sessions, not sets. A session can be added with its sets, all of them or
nothing, in a single request, whose errors about one of the sets say which it is, by its place in the list of sets sent,
from 0, `setIndex` (see [`POST /api/admin/sessions`](#post-apiadminsessions)). A set has:

| Field | Type | |
|---|---|---|
| `performers` | list | The artists who played, in order: see [Performers](#performers) |
| `durationMinutes` | number or null | How long the set lasts, or null when that isn't known yet: see [Times](#times) and [Sets' order](#sets-order) |
| `performanceTypes` | list of strings | What the performers do: ids from `PERFORMANCE_TYPES` in `server/src/applications/fields.ts`, like an application's (see [Applications](applications.md)), e.g. `"dj"` or `"live-performance"`. Requests can list them in any order, even more than once, and other values fail with 400. Responses list them in the order of `PERFORMANCE_TYPES`. Can be empty |
| `otherPerformanceType` | string | Anything else the performers do, in a few words, e.g. `"Synthé modulaire"`. Each run of spaces, tabs or line breaks becomes a single space, and it's trimmed, then up to 60 characters, or `""` when there's none |
| `genres` | list of strings | The set's genres: ids of `GENRES` in `server/src/artists/profile.ts`, like an artist's (see [Profiles](artists.md#profiles)), most important first, or none. They describe the set, which can differ from its performers' genres, e.g. an ambient set by a techno artist. A genre that's there twice is dropped, keeping the first, and other values fail with 400 |
| `soundcloudTrack` | object or null | The set's track on SoundCloud: see [Links](#links) |
| `youtubeVideo` | object or null | The set's video on YouTube: see [Links](#links) |
| `youtubeVideoOffsetMs` | number | Where the set's track starts in its video, or 0 when it has no video: see [Links](#links) |
| `applications` | list | The applications the set comes from, at most one per performer, each one of its performers': see [Applications](#applications) |
| `tracklist` | list of strings | The set's tracks, in the order they were played, each one as free text, e.g. `"Artist - Track (Remix) [Label]"`, or `[]` when there's none. In each one, each run of spaces, tabs or line breaks becomes a single space, and it's trimmed, then up to 300 characters. Blank ones are dropped, then there are at most 500. The same one can be there several times, e.g. `"ID - ID"`. Only the team sees it: it's never public, even once the set's session is announced |

A set, as the endpoints below return it, also has:

| Field | Type | |
|---|---|---|
| `id` | string | |
| `createdAt` | string | When the set was added |
| `createdBy` | string | The email of the team member who added it |
| `updatedBy`, `updatedAt` | string or null | Who last changed the set (a team member's email), and when. Moving it to another session counts. Status changes don't, nor does making it a staff pick or not, unlisting it or listing it again, nor do changes to its session (e.g. its start changing, or moving the set or another one among the session's sets), a performer being deleted, one of its applications being deleted, or its broadcast becoming its video |
| `status` | `"planned"`, `"done"` or `"cancelled"` | See [Status](#status) |
| `statusUpdatedBy`, `statusUpdatedAt` | string or null | Who last changed the status (a team member's email), and when (see [Status](#status)) |
| `youtubeBroadcast` | object or null | The live that was created for the set on YouTube from its page, while it hasn't started as far as the server knows, with its video's `id` and `url`, like `youtubeVideo` (see [Links](#links)), which it then becomes: see [Broadcasts, in Video](video.md#broadcasts). It isn't sent when adding or changing the set. Only the team sees it |
| `cover` | string or null | See [Covers](#covers) |
| `staffPick` | boolean | Whether the set is a staff pick: see [Staff picks](#staff-picks) |
| `staffPickUpdatedBy`, `staffPickUpdatedAt` | string or null | Who last made it a staff pick, or not (a team member's email), and when |
| `unlisted` | boolean | Whether the set is unlisted: see [Unlisted sets](#unlisted-sets) |
| `unlistedUpdatedBy`, `unlistedUpdatedAt` | string or null | Who last unlisted it, or listed it again (a team member's email), and when |

A set can be in the radio's rotation (see [The rotation of sets, in Radio](radio.md#the-rotation-of-sets)). Deleting it,
or its session, takes it out. Cancelling it, unlisting it, removing its video, or un-announcing its session gets it
skipped while that lasts, and so does removing its track, while giving it another track gets it skipped until that one
is read. Another link to the same track changes nothing.

## Times

A session has a start, which can be null, and a duration, which can't. A session without a start is one whose date
isn't known yet, e.g. a collective's artists grouped into a takeover while it's being planned. Requests send `start` in
Québec time, with or without seconds, with the offset from UTC in effect then, e.g. `"2026-11-14T21:00-05:00"`, or
`"2026-07-01T21:00-04:00"` in summer, or as null, or a blank string, for none. Any other offset is refused, e.g.
`"2026-11-14T21:00-04:00"`, and so is a time the clocks skip, e.g. 2:30 on March 14, 2027. A time they show twice, e.g.
1:30 on November 1, 2026, takes the offset of the one it is: -04:00 for the first, -05:00 for the second. Responses give
it, and the `end` the server works out, in Québec time, to the second, with the offset in effect then, e.g.
`"2026-11-14T21:00:00-05:00"` (see [Times, in Conventions](README.md#conventions)). A start can be in the past or in the
future.

A set has a duration, which can be null while it isn't known yet, but no start: its place in its session is its place
among the session's sets (see [Sets' order](#sets-order)).

Durations are whole numbers of minutes, of time that actually passes, whatever the clocks say: a session from 21:00 to
2:00 on the night the clocks go back an hour lasts 360 minutes, not 300. A session can last several days, e.g. a weekend,
which is one session. It takes place within the years 2000 to 2999, in UTC: it starts in them, and ends at the latest at
the start of 3000, which is checked on the session as it would then be, e.g. when a session without a start is given
one. Requests that would make it end later fail with 400 (`"A session ends by the start of the year 3000, in UTC"`). A
duration, a session's or a set's, is at least 1 minute, and at most the time from the start of 2000 to the start of
3000.

To find the sessions of a period, e.g. next week, list them with `from` and `to`, instants like `start`, each with the
offset in effect at that time: that gives the sessions that start at or after `from` and before `to`, and leaves out
those without a start. `from` alone gives those from then on. E.g. for the week of Monday, October 26, 2026, when the
clocks go back: `from` `"2026-10-26T00:00-04:00"`, `to` `"2026-11-02T00:00-05:00"`. A session that starts before `from`
isn't among them, even when it's still going on then.

## Rules

- **Sessions don't overlap**, unless one of them is cancelled or has no start: there's one studio. A session takes from
  its start, included, to its end, excluded, so a session can start when the one before it ends.
- **A SoundCloud track, or a YouTube video, belongs to at most one set**, cancelled ones included. A set's
  `youtubeBroadcast` is its video too, for this rule.
- **A cancelled session only has cancelled sets** (see [Status](#status)).
- **A done session has no planned set** (see [Status](#status)).
- **A takeover has a collective** (see [Types and names](#types-and-names)), so a collective with takeovers can't be
  deleted.
- **A set with a `youtubeBroadcast` can't be cancelled or deleted**, nor given a video, but for its broadcast's own once
  it isn't planned anymore, until its broadcast is deleted (see [Broadcasts, in Video](video.md#broadcasts)). Nor can
  its session be cancelled or deleted, since that cancels or deletes its sets.

Requests that would break a rule fail with 409, even when they're sent at the same time: when two requests would break a
rule together, one of them fails, except for the rule that a done session has no planned set, which the server keeps by
changing statuses instead (see [Status](#status)). Requests fail with 409 for:

- adding or changing a session so that it overlaps another one, or un-cancelling it when it would then overlap one,
- adding a set to a cancelled session, moving a set that isn't cancelled into one, or un-cancelling one of its sets,
- giving a set a track or a video that's another set's, including another set added in the same request,
- un-cancelling a set or a session, i.e. marking it planned or done, that has a rejected application (see
  [Applications](#applications)),
- deleting a collective that has takeovers,
- cancelling or deleting a set that has a `youtubeBroadcast`, or a session with such a set, whatever that set's status,
  or giving such a set a video, but for the one that its rule above allows.

These 409s also have `session` and `set`, what's in the way, as the endpoints return them, so that it can be named and
linked to without another request. `set` is the set in the way, if it's a set, or else null, and `session` is the session
in the way, or that set's session. In particular:

- A set that's added to, moved into, or un-cancelled in a cancelled session has that session in the way.
- Deleting a collective that has takeovers has one of them in the way.
- What a set's `youtubeBroadcast` prevents has that set in the way, even when it's the one being changed.
- When several things are in the way, it's one of them.
- Both are null for the 409s that aren't about a session or a set, e.g. those about a rejected application, and when the
  set in the way is another one of the same request, which `otherSetIndex` gives instead, by its place in the list of
  sets sent, from 0 (see [`POST /api/admin/sessions`](#post-apiadminsessions)).

The studio can't have a session during an unavailability (see [Calendar](calendar.md)), but the server doesn't refuse a
session that overlaps one, since they're read from calendars it doesn't control: that's a conflict. Nor does it refuse a
session that isn't within the time that's protected for sessions (see
[Protected time, in Calendar](calendar.md#protected-time)). Apps that add a session with a start, give a session a
start, change its start or its duration, or un-cancel it, should look at the calendar over its time first, and its
available time (see [Availability, in Calendar](calendar.md#availability)), and tell the team member when it would
overlap something, or not be within protected time, while there's a `holds` feed.

## Sets' order

Each set is streamed as its own YouTube live, so a session's sets take place one at a time, one after the other, in the
order the team gives them, which is the order of the session's `sets`. There's no break between them: each set starts
when the one before it ends. The server doesn't say when each set starts or ends, since sets don't keep to their times
exactly: only their order and their durations are known. Every set has its place in the order, whatever its status: a
cancelled set keeps its place, and its duration still counts.

A new set goes after the session's other sets, and the sets added with their session are in the order they're sent.
Giving a set another place, e.g. one that was added last, takes moving it afterwards, with
[`PUT /api/admin/sets/:id/position`](#put-apiadminsetsidposition), to its place among the session's sets, from 0
for the first, cancelled ones included: the other sets keep their order. Deleting a set leaves the others in their
order.

A set can also be moved to another session, with [`PUT /api/admin/sets/:id/session`](#put-apiadminsetsidsession).
It then goes after that session's sets, and the sets of the session it leaves keep their order, as when it's deleted.

A session's sets are meant to last no longer than the session: their durations are meant to add up to no more than its
duration, those of cancelled sets included, since they keep their place, while a duration that isn't known counts for
nothing. The server doesn't require it, since a session's duration and its sets' are changed one at a time. Apps that add
sets, or change a session's duration or its sets' durations, should tell the team member when its sets add up to more
than the session. E.g. a cancelled set and the set that replaces it both count: removing the cancelled set's duration,
or deleting it, stops it counting.

## Status

A new session or set is `"planned"`, then `"done"` once it's been played, or `"cancelled"`, e.g. a set whose artist
didn't show up. Any status can be changed to any other, except as below, and except that a cancelled set or session
that has a rejected application stays cancelled (see [Applications](#applications)), and one that has a broadcast can't
be cancelled (see [Rules](#rules)). Statuses only change when a team member:

- changes a session's or a set's status,
- adds a set,
- moves a set to another session,
- deletes a set,

never as time passes, e.g. once a session's end has passed. Each of these can change other statuses, as below, as the
same team member, at the same time, and the endpoints that do so respond with the session as it then is, with its sets,
or, for moving a set, with both sessions. Moving a set never changes its own status, only those of the sessions it
leaves and joins.

- **Cancelling a session cancels its sets**: every one that isn't already cancelled, done ones included. A cancelled
  session only has cancelled sets (see [Rules](#rules)), so while it's cancelled:
  - its sets can still be changed, and moved to another session, where they stay cancelled,
  - none of its sets can be un-cancelled,
  - no set can be added to it, and only cancelled sets can be moved into it.

  Un-cancelling a session leaves its sets cancelled: each one is un-cancelled on its own, once the session isn't
  cancelled anymore.
- **A done session has no planned set** (see [Rules](#rules)): marking a session done marks its planned sets done, while
  its cancelled sets stay cancelled. A done session is planned again once it gets a planned set:
  - one of its sets' status is set to planned,
  - a set is added to it, as a new set is planned,
  - a planned set is moved into it.

  Marking a session planned leaves its sets as they are.
- **A planned session becomes done once its sets are played**: whenever one of these happens, a session that's then
  planned, with at least one set that's done and none that's planned, becomes done:
  - one of its sets' status is set, even to the one it already has,
  - one of its sets is deleted, or moved to another session,
  - a set is moved into it.

  E.g. two sets done and one cancelled make it done, whichever comes last, but not three cancelled, and so does a done
  set moved into a planned session without sets. A session that's marked planned while none of its sets is planned
  isn't made done until one of these happens.

These hold even for requests sent at the same time, e.g. two sets marked done together.

Otherwise, a session's status and its sets' are independent, e.g. a session that's done can have a cancelled set, and
one that's planned can have sets that are done.

## Announced

A session is prepared behind the scenes, then announced, which makes it public, as an event, with its sets, which are
then public on their own too, except the unlisted ones (see [Unlisted sets](#unlisted-sets)), and makes public the
profiles and photos of its sets' performers, and of the collective whose takeover it is, with its members (see
[Events](events.md)). Un-announcing it makes them private again, unless something else makes them public, though the
sizes of photos and flyers that were already fetched can still be shown (see [Photos](artists.md#photos)). A new session
isn't announced. Whether it's announced doesn't depend on its status, e.g. a cancelled session can stay announced. Only
a session with a start can be announced, and an announced session's start can't be removed until it's un-announced,
which it always can be: requests that would leave an announced session without a start fail with 400
(`"An announced session has a start"`), even when they're sent at the same time.

## Performers

A set's performers are the artists who played it, in order, at least one when it's added or changed. Each artist is only
once in a set. Several artists can play a set together. A set is always played by artists: when a collective plays, some
of its artists do, during its takeover (see [Types and names](#types-and-names)).

Requests send the performers as a list of objects, in order, each one `{"id": <id>}`, an artist's id. Other fields are
ignored, so that the performers a set returns can be sent back as they are. A performer that's there twice, whatever the
case of its id, is dropped, keeping the first. A performer that isn't an object with an `id` that's a string, or whose
`id` isn't that of an artist who exists, fails with 400 (`"No such artist"`).

Responses list them as objects with the `id` and `name` of each one, in order.

Deleting an artist takes them out of their sets, which stay as they are, even without performers. Changing such a
set's performers then takes at least one again, but its other fields and its status can still be changed on their own.

## Types and names

A session has one type, which says what kind of session it is, and gives it its name:

| `type` | The name it gives |
|---|---|
| `"guest-mixes"` | `GUEST MIXES` |
| `"live-performance"` | `LIVE PERFORMANCE` |
| `"takeover"` | `<COLLECTIVE> TAKEOVER`: the name of the collective whose takeover it is, in upper case (Unicode's default case mapping), then a space and `TAKEOVER`, e.g. `SAUT DE CLÔTURE TAKEOVER` for Saut de Clôture |
| `"synth-meetup"` | `SYNTH MEETUPS` |
| `"other"` | None, e.g. for a workshop: it needs a `name` |

A takeover is a collective's session. The performers of its sets are usually the collective's artists, but they don't
have to be, e.g. for a guest. Only takeovers have a collective (`takeover`), and every takeover has one, so a collective
can't be deleted while it has takeovers (see
[`DELETE /api/admin/collectives/:id`](collectives.md#delete-apiadmincollectivesid)).

A session's `name` is its own name, which replaces the one its type gives it, e.g. for a special evening,
`"SPECIAL HALLOWEEN — MINIMALTIDE TAKEOVER"`. Any type can have one, and `"other"` needs one. It's kept as it's sent,
its case included, e.g. `"ATELIER DE DJing POUR FEMMES & OPEN DECKS"`, but for its spaces (see [Sessions](#sessions)).

What a session is called is its `title`: its `name`, or else the one its type gives it, so it's never empty. It's worked
out when the session is read, from its collective's name as it is then, so renaming a collective renames its takeovers,
unless they have a name of their own. Apps that change a session send back its `name`, not its `title`: otherwise the
name its type gives it would become its own, and stop following its collective's name and its type.

Requests send `type` as one of the types above, and fail with 400 otherwise (`"The type must be one of guest-mixes,
live-performance, takeover, synth-meetup, other"`). They send `takeover` as the collective's id, or null, or a blank
string, when there's none. A `takeover` that isn't a string or null fails with 400 (`"The takeover must be a
collective's id, or null"`), and so does a takeover without a collective (`"A takeover has a collective"`), a session of
another type with one (`"Only a takeover has a collective"`), a session of type `"other"` without a `name` (`"A session
of type other has a name"`), and a string that isn't the id of a collective that exists (`"No such collective"`). These
are checked on the session as it would then be: turning a takeover into another type takes sending `takeover` as null
in the same request, and turning a session into a takeover, or into an `"other"`, takes sending its collective, or its
`name`, unless it already has one.
Responses give `takeover` as an object with the collective's `id` and `name`, or null.

## Applications

A set or a session can come from applications (see [Applications](applications.md)), e.g. to go from one to the other,
which neither has to. A session's is its `application`, a collective's application, whose collective is the one whose
takeover the session is. A set's are its `applications`, artists' applications, each one of the set's performers', and
at most one per performer, e.g. those of two artists who applied separately and play together. An application can be
several sets' or sessions', e.g. a cancelled set's and the set that replaces it, and it lists them (see
[Applications](applications.md)). Their statuses make the application's (see
[Status, in Applications](applications.md#status)), while an application never changes theirs.

Requests send a session's `application` as the application's id, or null, or a blank string, when there's none. One
that isn't a string or null fails with 400 (`"The application must be an application's id, or null"`). They send a
set's `applications` as a list of applications' ids, in any order, or `[]` for none: an id that's there more than once,
whatever its case, counts once. One that isn't a list of strings, null included, fails with 400 (`"The applications
must be a list of applications' ids"`). A string that isn't the id of an application that exists fails with 400 too
(`"No such application"`), and so does an application that doesn't go with the set (`"Each of a set's applications is
one of its performers'"`, or `"A set has at most one application per performer"`) or the session (`"Only a takeover has
an application"`, or `"A session's application is that of the collective whose takeover it is"`), in that order. These
are checked on the set or the session as it would then be, after its other fields, the rules between them, and whether
its takeover's collective or its performers exist. So, in the same request, taking an artist out of a set's performers
takes sending `applications` without their application, changing a session that has an application to another type
takes sending `application` as null, and changing its takeover's collective takes sending it as null, or as an
application of the new collective. A change that only sends `applications` or `application` is checked against the
performers, or the type and the collective, that the set or the session already has. Since a set's `applications`
replace those it has (see [Changes, in Conventions](README.md#conventions)), giving it another one takes sending those
it has along with it.

**A rejected application has no set or session that's planned or done** (see
[Status, in Applications](applications.md#status)). So adding or changing a set or a session so that it has a rejected
application while it's planned or done fails with 400 (`"A rejected application has no set or session that's planned or
done"`), like an application that doesn't go with it, which is checked first. A new set or session is planned, and a
change keeps the status it has, so a cancelled set or session can keep a rejected application, or be given one, and be
changed with it. It can't be un-cancelled, though: marking it planned or done fails with 409, with that same message,
and `session` and `set` null (see [Rules](#rules)), until it has no rejected application, e.g. once its application is
accepted or made new again. Rejecting an application fails with 409 while it has a set or a session that's planned or
done.

These rules hold even for requests sent at the same time.

Deleting an application takes it from its sets and sessions, which stay, without it, and so does deleting an artist,
which deletes their applications. A collective with an application that's a session's can't be deleted anyway, since
the session is its takeover (see [Types and names](#types-and-names)). Deleting a set or a session leaves its
applications as they are.

Responses give a session's `application` as an object with the application's `id` and `receivedAt` (see
[Applications](applications.md)), or null, and a set's `applications` as a list of such objects, each with the id of its
artist too, `artistId`, in the order of their artists among the set's performers, or `[]` when it has none.

## Assignees

A session's assignees are the team members it's assigned to, who are responsible for running it: as many as it needs,
or none, whatever its status. Any team member who has chosen their password, i.e. accepted their invite, can be one
(see [The team](team.md)), and staff and admins can assign anyone, or unassign them. Team members' ids, and which one
is asking (`you`), are in the team's list (see [`GET /api/admin/team-members`](team.md#get-apiadminteam-members)).

Residents only change the sessions they're assigned to, and their sets (see [Roles, in The team](team.md#roles)), and
can't change any session's assignees: a change that sends the assignees the session already has, in any order, isn't a
change of assignees, so a resident can send a session back whole. They can't add a session either, nor delete one.
Otherwise, they change their sessions as staff and admins do, e.g. moving a set from one of their sessions to another,
but not to or from someone else's. Their requests about another session, one without assignees included, fail with 403
(see [Team endpoints, in Conventions](README.md#conventions)), and so does one that changes the assignees
(`"Only staff and admins can change a session's assignees"`). The assignees are checked along with the change, so that
a resident's request about a session that's unassigned from them in the meantime is refused.

Requests send `assignees` as a list of team members' ids, in any order, or `[]` for none: an id that's there more
than once, whatever its case, counts once. One that isn't a list of strings, null included, fails with 400
(`"The assignees must be a list of team members' ids"`), and so does a list with a string that isn't the id of a team
member (`"No such team member"`), or that of a team member who hasn't chosen their password yet
(`"The assignees must be team members who have accepted their invite"`). Responses give `assignees` as a list of
objects with each team member's `id` and `email`, by email, as the team's list has them, or `[]` when there are none.

Changing the assignees is a change to the session (`updatedBy` and `updatedAt`). Revoking a team member takes them
from every session's assignees, which isn't a change to those sessions (`updatedBy` and `updatedAt` stay as they are),
while `createdBy` and `updatedBy` keep the email of a team member who's revoked. A request sent at the same time as a
team member it assigns is revoked either fails with 400, or leaves the session without them.

## Descriptions

A session's `description` is its own text, e.g. for a special evening, which replaces the one its type gives it. It's
plain text, without markup, on several lines: each `\r\n` or `\r` becomes `\n`, and it's trimmed, but its spaces and
line breaks are kept as they are. Types give these, which are what Parking Radio puts on its events on Resident Advisor:

| `type` | The description it gives |
|---|---|
| `"guest-mixes"`, `"live-performance"`, `"takeover"` | `LIVE STREAMING FROM QUÉBEC CITY. SPACE OPEN TO PUBLIC` |
| `"synth-meetup"` | A text in French that presents the Synth Meetups and the studio's ceiling of LEDs |
| `"other"` | None |

These are `DEFAULT_DESCRIPTIONS`, in `server/src/sessions/descriptions.ts`. A session's `effectiveDescription` is its
`description`, or else the one its type gives it, so it's `""` for a session of type `"other"` without one. Apps that
change a session send back its `description`, not its `effectiveDescription`: otherwise the one its type gives it would
become its own, and stop following its type.

## Flyers

A session can have a flyer, an image, which follows the same rules as an artist's photo (see
[Photos](artists.md#photos)): it's a JPEG, PNG or WebP image of up to 10 MB, whose type is checked from its contents,
that can be read, and kept in the app's private files, with the same sizes. It's deleted, with its sizes, once no
session has it anymore: removing or replacing a session's flyer, or deleting the session, never removes it from another
session that has the same, e.g. the same flyer for every session of a month. It's sent along with the session's fields
when it's added (see [`POST /api/admin/sessions`](#post-apiadminsessions)), or on its own, with
[`PUT /api/admin/sessions/:id/flyer`](#put-apiadminsessionsidflyer), which gives the session a flyer or replaces
its own, and it's removed with [`DELETE /api/admin/sessions/:id/flyer`](#delete-apiadminsessionsidflyer): changing
the session's fields never changes it. The MCP server's tools can't send one, so a session added with a tool has none,
but they can remove one. The sizes of an announced session's flyer are public, as its event's (see [Events](events.md)),
and browsers and shared caches can keep them as long as those of photos (see [Photos](artists.md#photos)), even once
it's un-announced, or its flyer replaced or removed.

## Links

Requests send each of these as a string, or null, or a blank string, when there's none. Links can be `http://` or
`https://` ones, with or without `www.` or `m.`, and a trailing `/` and parameters, e.g. `?si=...`, are allowed:

- A session's `raEvent`: the event's id on RA, which is only digits, up to 20, as
  [`GET /api/admin/ra-events`](ra-events.md#get-apiadminra-events) gives it, e.g. `"6683745"`, or a link to its page,
  `https://ra.co/events/<id>`, or the same on a subdomain of `ra.co`, e.g. `https://fr.ra.co/events/<id>`. It isn't
  checked against RA, so any event can be given, e.g. another promoter's. Several sessions can have the same one.
- A set's `soundcloudTrack`: a link to a public track on soundcloud.com, e.g.
  `https://soundcloud.com/parkingdotradio/3tons`. A private link, which ends with its secret, e.g.
  `https://soundcloud.com/parkingdotradio/3tons/s-AbC123`, fails with 400 (`"Only public SoundCloud tracks are
  supported, and this link is private"`), and so do other links, e.g. the `on.soundcloud.com` ones that SoundCloud's app
  shares. The link is reduced to `https://soundcloud.com/<account>/<track>`. When the set is saved, the server resolves
  it to the track through the SoundCloud app (see [The SoundCloud app](radio.md#the-soundcloud-app)), and refuses links
  where SoundCloud shows no track. The track can be any track SoundCloud shows. A link that reduces to the set's track's
  `url` isn't resolved again, and a change that doesn't send `soundcloudTrack` keeps the set's track without resolving
  it, so that a set can be changed while SoundCloud can't be reached. A track's link changes when it's renamed on
  SoundCloud, and its old one then leads nowhere: the set keeps the old one until it's given the new one, but its track
  can still be played, since it's read and streamed by its `id`.
- A set's `youtubeVideo`: a link to the video on YouTube, as `youtube.com/watch?v=<id>`, `youtu.be/<id>`,
  `youtube.com/live/<id>`, `youtube.com/shorts/<id>` or `youtube.com/embed/<id>`, or the video's id itself, which is 11
  letters, digits, `-` or `_`. The link is reduced to the video's id. It isn't checked against YouTube: only its
  thumbnail is (see [Covers](#covers)). Giving a set its `youtubeBroadcast`'s video, when it can be (see
  [Rules](#rules)), takes its broadcast off, while a change that gives it none leaves it.

Parking Radio's public tracks and videos, each with the set it's linked to, if any, are listed by
[`GET /api/admin/radio/soundcloud-tracks`](radio.md#get-apiadminradiosoundcloud-tracks) and
[`GET /api/admin/video/youtube-videos`](video.md#get-apiadminvideoyoutube-videos), e.g. to find a set's: a set takes
their `url` as it is.

Responses give each one as an object, or null when there's none, with an `id` and a `url`:

| Field | `id` | `url` |
|---|---|---|
| `raEvent` | The event's id on RA | `https://ra.co/events/<id>` |
| `soundcloudTrack` | SoundCloud's id for the track, which doesn't change when the track is renamed | The link it was resolved from, reduced as above |
| `youtubeVideo` | The video's id | `https://www.youtube.com/watch?v=<id>` |

A set's track and its video are recorded apart, the track by the studio and the video as the live's replay on YouTube,
so they're a few seconds apart, which differs from set to set. A set's `youtubeVideoOffsetMs` is where its track starts
in its video, in milliseconds: at any point of the track, the video is that much further. E.g. 4500 when the track
starts 4.5 s into the video, and -4500 when the video starts 4.5 s into the track. It's a whole number from -86,400,000
to 86,400,000 (a day either way), and 0 has them in sync, which a set gets when it's added without one. A set without a
video has 0, which removing its video resets it to: a request that would leave a set without a video with another offset
fails with 400 (`"A set without a video has a video offset of 0"`), e.g. one that adds a set with an offset but no
video, or removes a set's video while sending one other than 0. Changing the set's track, or giving it another video,
leaves the offset as it is.

## Covers

A set's cover is a picture of it that apps can show with it: its video's thumbnail on YouTube, which the team chooses in
YouTube Studio, not through the API. `cover` is the thumbnail's 1280 × 720 size,
`https://i.ytimg.com/vi/<id>/maxresdefault.jpg`, once the server has found that YouTube has it at that address, which it
asks without the channel's Google login. It's null when the set has no video, when YouTube doesn't have that size of its
thumbnail, e.g. until some time after a live has ended, or for a video under 720p, and while it isn't known yet, so that
apps never show the 120 × 90 grey placeholder that YouTube gives for a thumbnail it doesn't have. YouTube's answer is
the status of a request for the thumbnail: 200 when it has it, and 404 when it doesn't. Any other status, or none, e.g.
while YouTube can't be reached, isn't an answer, and the video keeps its last answer, across restarts too. Answers are
about videos, whichever set has them. A video is checked when a set is given it: the request waits up to about 3 seconds
for the answers about the videos of all of its sets together, and saves the sets without them otherwise. It's then
checked every minute until it has an answer, and again an hour after its last. Apps use `cover` rather than making it
from the video, since where covers come from can change.

## Staff picks

The team recommends some of the sets: its staff picks, which it calls ℗picks. A new set isn't one. A set needs both a
`soundcloudTrack` and a `youtubeVideo` to be made one, whatever its status, and whether its session is announced or not,
or the set unlisted or not. It stays one if it loses either, until it's un-picked, which it always can be. Only staff
and admins choose them, with [`PUT /api/admin/sets/:id/staff-pick`](#put-apiadminsetsidstaff-pick). They don't choose
when each one is shown: the public is shown 8 at a time, which change every week (see
[The week's staff picks, in Events](events.md#the-weeks-staff-picks)).

## Unlisted sets

A set can be unlisted, e.g. when an artist wants their recording taken off the site. That takes its recording off the
public site, not the fact that it was played: the set is no longer public on its own, but its event still has it,
without its recording (see [What's public, in Events](events.md#whats-public)), and it's skipped in the radio's rotation
(see [Which sets, in Radio](radio.md#which-sets)). It has nothing to do with who can see the track on SoundCloud or the
video on YouTube, which stay there as they are.

A new set isn't unlisted. Any set can be, whatever its status, whether it has a track or a video or not, and whether its
session is announced or not, with [`PUT /api/admin/sets/:id/unlisted`](#put-apiadminsetsidunlisted), which lists it
again too. It stays unlisted when it's changed, or moved to another session.

## Events on RA

Parking Radio lists its sessions as events on Resident Advisor, under its promoter page (see
[RA events](ra-events.md)). A session's event there is its `raEvent` (see [Links](#links)), which a team member creates
on RA, either with the bookmarklet, from what the server gives for the session, which then sets it as its `raEvent` (see
[Publishing on RA](ra-publication.md)), or by hand, then sets it as its `raEvent`. The server never creates, changes or
removes events on RA itself: a session's `raEvent` is only a link, so un-announcing, cancelling or deleting the session
leaves its event as it is, to be changed or removed on RA.

## `GET /api/admin/sessions`

Every query parameter can be left out, and the list only has the sessions that match all of those given:

| Query parameter | |
|---|---|
| `artist` | An artist's id: only the sessions with at least one set, whatever its status, that has that artist among its performers, with all of their sets. An unknown artist has none. Not with `takeover` |
| `takeover` | A collective's id: only that collective's takeovers. An unknown collective has none |
| `from` | An instant (see [Times, in Conventions](README.md#conventions)): only the sessions that start at that instant or after it, which leaves out those without a start |
| `to` | An instant: only the sessions that start before it, which leaves out those without a start |

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `total` | number | How many sessions `sessions` has (see [Conventions](README.md#conventions)) |
| `sessions` | list of sessions | Whatever their status. The sessions without a start come first, the most recently added first, then the others, the most recent first (by `start`, then `createdAt`) |

Fails with 400 if a query parameter is given more than once, if both `artist` and `takeover` are given, if `from` or
`to` is empty or isn't an instant with Québec's offset then (see [Times](#times)), from the year 2000 to 2999, in UTC,
or if `from` isn't before `to`.

## `GET /api/admin/sessions/:id`

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `session` | session | |

Fails with 404 when there's no such session.

## `GET /api/admin/sessions/:id/flyer`

Responds like [`GET /api/admin/artists/:id/photo`](artists.md#get-apiadminartistsidphoto), which takes the same
`width`, with the session's flyer, one of its sizes, or a 304, and fails like it, with 404 when there's no such session,
when it has no flyer, or when its flyer is missing.

## `PUT /api/admin/sessions/:id/flyer`

Gives a session a flyer, or replaces its flyer, and changes nothing else. It's `multipart/form-data`, with one part,
`flyer`, the flyer (see [Flyers](#flyers)). A few other fields or files are ignored, but a second flyer isn't: the
request fails. The flyer it replaces is deleted unless another session has it (see [Flyers](#flyers)). It sets the
session's `updatedBy` and `updatedAt`, since its flyer is part of it.

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `session` | session | As it is then, with its sets |

Fails with 400 when the request is malformed, has no flyer, or the flyer isn't a JPEG, PNG or WebP image that can be
read (see [Flyers](#flyers)), 404 when there's no such session, and 413 when the flyer is larger than 10 MB.

## `DELETE /api/admin/sessions/:id/flyer`

Removes a session's flyer, which is deleted unless another session has it, and changes nothing else. It sets the
session's `updatedBy` and `updatedAt` (see [Changes, in Conventions](README.md#conventions)). Responds like
[`PUT /api/admin/sessions/:id/flyer`](#put-apiadminsessionsidflyer), with the session as it is then. Fails with
404 when there's no such session.

## `POST /api/admin/sessions`

Adds a session, as `"planned"`, with the sets it's sent, if any. It's `multipart/form-data`, like
[`POST /api/admin/artists`](artists.md#post-apiadminartists), with two parts: `session`, the session's fields as
JSON, in a field rather than a file, which are its `start`, `durationMinutes`, `type`, `takeover`, `application`,
`name`, `raEvent`, `description` and `assignees`, as above, none of them left out, along with `sets`, which can be left
out, and `flyer`, its flyer, which can be left out. A few other fields or files are ignored, but a second flyer isn't:
the request fails. The `session` part can be up to 1 MB: with a larger one, the request is malformed.

`sets` is a list of sets, each as [`POST /api/admin/sessions/:id/sets`](#post-apiadminsessionsidsets) takes it,
refusing the fields it doesn't take, which are added in order, as that endpoint would add each one right after the
session and the sets before it. Their
tracks are resolved once every field is valid, before anything is checked against what's saved, e.g. that the session
doesn't overlap another: an error about resolving a track comes first.

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `session` | session | As it was added, with its sets |

Fails with:

| Status | When |
|---|---|
| 400 | The request is malformed, a field isn't valid, the session would end after the start of the year 3000 (see [Times](#times)), the session's `takeover` doesn't go with its `type`, a session of type `"other"` has no `name`, the takeover's collective doesn't exist, the application doesn't exist, doesn't go with the session, or is rejected (see [Applications](#applications)), `raEvent` isn't one of the links above, an assignee isn't a team member who has accepted their invite (see [Assignees](#assignees)), the flyer isn't a JPEG, PNG or WebP image that can be read (see [Flyers](#flyers)), or one of the sets would fail with 400 |
| 409 | The session would overlap another one, which is in `session` (see [Rules](#rules)), or one of the sets would fail with 409, with what's in the way, or, when that's another set of the list, its place in `sets`, `otherSetIndex` |
| 413 | The flyer is larger than 10 MB |
| 503 | One of the sets' tracks has to be resolved, and SoundCloud can't be reached, or answers unexpectedly |

Only an error about one of the sets has `setIndex`: that set's place in `sets`, from 0. When it fails, nothing is saved.

## `PATCH /api/admin/sessions/:id`

Changes the fields of a session it's sent, and leaves the others as they are, its flyer included (see
[Changes, in Conventions](README.md#conventions), and [Flyers](#flyers)). It doesn't change its status, whether it's
announced, its notes, or its sets, which stay as they are, even when they add up to more than the session (see
[Sets' order](#sets-order)). It takes JSON, with any of the fields that `POST /api/admin/sessions` takes but `sets`. Its
`start` and `durationMinutes` are checked together, and so are its `type`, `takeover`, `application` and `name`, and
it's checked against the other sessions, as the session would then be. Responds like `POST /api/admin/sessions`, with
the session as it is then, and fails like it, but without the errors about its sets or its flyer, with 400 when there's
no field, or when it would remove an announced session's start (see [Announced](#announced)), with 404 when there's
no such session, and with 403 for a resident it isn't assigned to, or who changes its assignees (see
[Assignees](#assignees)), which comes before its fields are checked together and against what's saved.

Changing its `start` or its `durationMinutes` forgets the approvals of the conflicts it no longer has, those of the
unavailabilities it no longer overlaps (see [Approving conflicts, in Calendar](calendar.md#approving-conflicts)).

## `PUT /api/admin/sessions/:id/status`

| Request field | Type | |
|---|---|---|
| `status` | `"planned"`, `"done"` or `"cancelled"` | |

Changes a session's status, and its sets' when it's cancelled or marked done (see [Status](#status)), and responds like
`POST /api/admin/sessions`, with its sets as they are then. Fails with 400 if `status` isn't one of these values, 404 when
there's no such session, or 409 when the session would then overlap another one, with that session in `session`, when it
would be cancelled while one of its sets has a broadcast (see [Rules](#rules)), or when it wouldn't be cancelled anymore
while its application is rejected, with `session` and `set` null (see [Applications](#applications)).

## `PUT /api/admin/sessions/:id/announced`

| Request field | Type | |
|---|---|---|
| `announced` | boolean | |

Announces a session, or un-announces it (see [Announced](#announced)), and responds like `POST /api/admin/sessions`.
Fails with 400 if `announced` isn't a boolean, or when it's announced without a start, and 404 when there's no such
session.

## `PUT /api/admin/sessions/:id/notes`

| Request field | Type | |
|---|---|---|
| `notes` | string | What the team notes about the session, as its `notes` are (see [Sessions](#sessions)) |

Replaces a session's `notes` as a whole, whatever they were, e.g. if another team member changed them in the meantime,
and says who changed them and when, but not that the session changed (`updatedBy` and `updatedAt`). Responds like
`POST /api/admin/sessions`. Fails with 400 if `notes` isn't a string, or is too long, and 404 when there's no such
session.

## `DELETE /api/admin/sessions/:id`

Deletes a session, its flyer if no other session has it, and its sets, which leave the radio's rotation (see
[The rotation of sets, in Radio](radio.md#the-rotation-of-sets)), and responds `{"ok": true}`. Their performers
stay, and so do their applications. Fails with 404 when there's no such session, or 409 when one of its sets has a
broadcast (see [Rules](#rules)).

## `POST /api/admin/sessions/:id/sets`

Adds a set to a session, as `"planned"`, after its other sets (see [Sets' order](#sets-order)), which makes the session
planned again if it's done (see [Status](#status)). The request has the set's `performers`, `durationMinutes`,
`performanceTypes`, `otherPerformanceType`, `genres`, `soundcloudTrack`, `youtubeVideo` and `applications`, as above,
none of them left out, and `youtubeVideoOffsetMs` (see [Links](#links)) and `tracklist`, which can be.

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `session` | session | The set's session, with the set as it was added |

Fails with:

| Status | When |
|---|---|
| 400 | A field isn't valid, a performer doesn't exist, one of the applications doesn't exist, isn't one of the performers', is another of the same performer's, or is rejected (see [Applications](#applications)), a link isn't one of those above, the set would have a video offset without a video (see [Links](#links)), or SoundCloud shows no track at `soundcloudTrack` |
| 404 | There's no such session, which is checked before the track is resolved |
| 409 | The session is cancelled, which is checked before the track is resolved too, or the set's track or its video is another set's, with what's in the way in `session` and `set` (see [Rules](#rules)). Or `soundcloudTrack` has to be resolved and the credentials of the SoundCloud app haven't been entered yet, with both null |
| 503 | `soundcloudTrack` has to be resolved, and SoundCloud can't be reached, or answers unexpectedly |

When it fails, nothing is saved.

## `GET /api/admin/sets`

Every query parameter can be left out, and the list only has the sets that match all of those given:

| Query parameter | |
|---|---|
| `artist` | An artist's id: only the sets with that artist among their performers. An unknown artist has none |
| `takeover` | A collective's id: only the sets of that collective's takeovers. An unknown collective has none |
| `genre` | A genre, an id of `GENRES` in `server/src/artists/profile.ts`: only the sets with it among their `genres`. It can be given more than once, e.g. `genre=techno&genre=house`, for the sets with any of them |
| `status` | A status (see [Status](#status)): only the sets with that status. It can be given more than once, for the sets with any of them |
| `recorded` | `true` for only the sets with a `soundcloudTrack` or a `youtubeVideo`, `false` for only those with neither |
| `staffPick` | `true` for only the staff picks, `false` for only the other sets (see [Staff picks](#staff-picks)) |
| `unlisted` | `true` for only the unlisted sets, `false` for only the other sets (see [Unlisted sets](#unlisted-sets)) |
| `from` | An instant (see [Times, in Conventions](README.md#conventions)): only the sets of the sessions that start at that instant or after it, which leaves out those without a start |
| `to` | An instant: only the sets of the sessions that start before it, which leaves out those without a start |

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `total` | number | How many sets `sets` has (see [Conventions](README.md#conventions)) |
| `sets` | list of sets | Whatever their status, each with `session`, its session's `id`, `title`, `start`, `status`, `announced`, `takeover` and `assignees`, e.g. to tell which sets a resident can change (see [Assignees](#assignees)). In the order of their sessions, as [`GET /api/admin/sessions`](#get-apiadminsessions) gives them, then in their order within each one (see [Sets' order](#sets-order)) |

Fails with 400 if a query parameter other than `genre` and `status` is given more than once, if a `genre` isn't one of
`GENRES`, if a `status` isn't one of the statuses, if `recorded`, `staffPick` or `unlisted` isn't `true` or `false`, if
`from` or `to` is empty or isn't an instant with Québec's offset then (see [Times](#times)), from the year 2000 to 2999,
in UTC, or if `from` isn't before `to`.

## `GET /api/admin/sets/:id`

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `set` | set | With `session`, as [`GET /api/admin/sets`](#get-apiadminsets) gives it |

Fails with 404 when there's no such set.

## `PATCH /api/admin/sets/:id`

Changes the fields of a set it's sent, even when its session is cancelled, and leaves the others as they are, but
removing its video resets its `youtubeVideoOffsetMs` (see [Changes, in Conventions](README.md#conventions), and
[Links](#links)). It doesn't change the set's session (see
[`PUT /api/admin/sets/:id/session`](#put-apiadminsetsidsession)), its place among its session's sets, its status, or
whether it's a staff pick or unlisted. It takes any of the fields that `POST /api/admin/sessions/:id/sets` takes, and
only resolves `soundcloudTrack` when it's sent (see [Links](#links)). Responds like `POST /api/admin/sessions/:id/sets`,
with the session as it is then, and fails like it, but with 400 when there's no field, with 404 when there's no such
set, which is checked before the track is resolved, with 409 when the set's broadcast keeps it from being given this
video (see [Rules](#rules)), and without the 409 for a cancelled session.

## `PUT /api/admin/sets/:id/status`

| Request field | Type | |
|---|---|---|
| `status` | `"planned"`, `"done"` or `"cancelled"` | |

Changes a set's status, and its session's when that makes it done, or planned again (see [Status](#status)), and
responds like `POST /api/admin/sessions/:id/sets`, with the session as it is then. Fails with 400 if `status` isn't one
of these values, 404 when there's no such set, or 409 when the set would be cancelled while it has a broadcast (see
[Rules](#rules)), when it wouldn't be cancelled anymore while its session is, with that session in `session`, or else
while it has a rejected application, with `session` and `set` null (see [Applications](#applications)).

## `PUT /api/admin/sets/:id/staff-pick`

| Request field | Type | |
|---|---|---|
| `staffPick` | boolean | Whether the set is a staff pick |

Makes a set a staff pick, or not (see [Staff picks](#staff-picks)), and says who did and when, but not that the set
changed (`updatedBy` and `updatedAt`). Responds like `POST /api/admin/sessions/:id/sets`, with the session as it is
then. Fails with 400 if `staffPick` isn't a boolean, 404 when there's no such set, and 409 when `staffPick` is `true` and
the set doesn't have both a `soundcloudTrack` and a `youtubeVideo`, even if it's a staff pick already, with `session` and
`set` null.

## `PUT /api/admin/sets/:id/unlisted`

| Request field | Type | |
|---|---|---|
| `unlisted` | boolean | Whether the set is unlisted |

Unlists a set, or lists it again (see [Unlisted sets](#unlisted-sets)), and says who did and when, but not that the set
changed (`updatedBy` and `updatedAt`). Responds like `POST /api/admin/sessions/:id/sets`, with the session as it is
then. Fails with 400 if `unlisted` isn't a boolean, and 404 when there's no such set.

## `PUT /api/admin/sets/:id/position`

| Request field | Type | |
|---|---|---|
| `position` | number | The set's new place among its session's sets, from 0 for the first, cancelled ones included. Past the last, it goes last |

Moves a set to another place among its session's sets, even when its session is cancelled, and leaves the others in
their order (see [Sets' order](#sets-order)). It doesn't change the set's fields or its status, or who last changed it.
Responds like `POST /api/admin/sessions/:id/sets`. Fails with 400 if `position` isn't a whole number from 0 to 2^53 − 1,
and 404 when there's no such set.

## `PUT /api/admin/sets/:id/session`

| Request field | Type | |
|---|---|---|
| `session` | string | The id of the session to move the set to |

Moves a set to another session, after its sets, which counts as changing the set (`updatedBy` and `updatedAt`), and
leaves the sets of the session it leaves in their order (see [Sets' order](#sets-order)). Nothing else about the set
changes, its status included. Then both sessions follow their sets (see [Status](#status)). A set moved to the session
it's in stays where it is, and no status changes, but it still counts as changed.

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `session` | session | The set's session, which it was moved to, with its sets, as it is then |
| `previousSession` | session | The session the set was in, with its other sets, as it is then: the same one as `session` when the set was moved to the session it was in |

Fails with 400 if `session` isn't a string, or when there's no such session (`"No such session"`), 404 when there's no
such set, which is checked before the session, or 409 when the set isn't cancelled and the session is, with that
session in `session` (see [Rules](#rules)). A resident has to be assigned to both sessions (see
[Assignees](#assignees)): it fails with 403 otherwise, for the set's session once the set is found, and for the other
once it's found, after its 400.

## `DELETE /api/admin/sets/:id`

Deletes a set, which can make its session done (see [Status](#status)), and takes it out of the radio's rotation (see
[The rotation of sets, in Radio](radio.md#the-rotation-of-sets)), and responds like
`POST /api/admin/sessions/:id/sets`, with the session as it is then, without the set. The session's other sets keep their
order. Its performers stay, and so do its applications. Fails with 404 when there's no such set, or 409 when it has a
broadcast (see [Rules](#rules)).
