# Applications

An application says when the artist would like to play and what they'd do. Applications are stored in the
`applications` table (`server/src/db/schema.ts`). Each one belongs to either an artist or a
[collective](collectives.md), never both, and is deleted when its artist or collective is deleted. An application has
the same fields either way: for a collective's, "the artist" below means the collective, and the fields describe its
show as a whole, e.g. its performance types aren't each member's.

The server checks every application against the rules in `server/src/applications/fields.ts` (the `ApplicationFields`
schema). These rules only make sure the data is valid: every field below has to be there when an application is created,
with its type, even when it's empty, while a change only sends the fields it changes, which follow the same rules.
Suggestions and limits, like which dates or time slots to offer, are up to the forms. Error messages are in French, like
for [profiles](artists.md#profiles), because artists see them, and as in profiles, a text field that's too long only gets
that error. The notes are the exception: only the team writes them, and their error is in English.

Applications are created in two ways:

- A new artist or collective applies with `POST /api/applications`, which creates them and their application together
  (see [Applying](#applying)).
- Staff and admins create an application, for an artist or a collective who already exists, e.g. to bring in one that
  came by email, or through the original Google Form.

An application has these fields:

| Field | Type | |
|---|---|---|
| `dates` | list of strings | The days the artist would like to play, in Québec time (see [Times, in Conventions](README.md#conventions)), sorted. At least one. Past days are allowed, e.g. to import old applications |
| `timeSlots` | list of objects | The times of day that work for the artist, on any of their dates, sorted. Each one has a `start` and an `end`, times of day in Québec time (see [Times, in Conventions](README.md#conventions)), e.g. `{"start": "18:00", "end": "22:00"}`. The end is later the same day. A slot can't run past midnight: one that would ends at 23:59 instead, since a slot from 00:00 is the early morning of each date. An empty list means any time |
| `performanceTypes` | list of strings | What the artist would do: ids from `PERFORMANCE_TYPES` in `server/src/applications/fields.ts`, e.g. `"dj"` or `"live-performance"`. Requests can list them in any order, even more than once, and other values are refused with 400. Responses list them in the order of `PERFORMANCE_TYPES`. Can be empty |
| `otherPerformanceType` | string | Anything else the artist would do, in a few words, e.g. `"Synthé modulaire"`. Up to 60 characters. Can be empty |
| `details` | string | The artist's questions or other details. Up to 2000 characters. Can be empty |

What an artist would do is stored as an id that doesn't change, so that applications can be told apart by what the
artists would do, whatever its name, e.g. once it's translated.

The endpoints below also return these fields:

| Field | Type | |
|---|---|---|
| `id` | string | |
| `artistId` | string or null | The artist who applied, or null for a collective's application |
| `collectiveId` | string or null | The collective that applied, or null for an artist's application |
| `receivedAt` | string | When the artist sent the application, which isn't always when it was created: one that came by email, or through the original Google Form, can be brought in long after. For one sent through `POST /api/applications`, that's when it was created. For one a team member created, it's what the team member said, or else when it was created. The team can change it either way |
| `createdAt` | string | When the application was created |
| `createdBy` | string or null | The email of the team member who created the application, or null if the artist sent it themselves |
| `updatedBy`, `updatedAt` | string or null | Who last changed the application (a team member's email), and when. Changes to its `decision` and its `notes` don't count, and neither do changes to its sets and sessions |
| `status` | `"new"`, `"accepted"`, `"planned"`, `"done"` or `"rejected"` | Worked out from its `decision` and from its sets or sessions: see [Status](#status) |
| `decision` | `"new"`, `"accepted"` or `"rejected"` | What the team decided about it: see [Status](#status) |
| `decisionUpdatedBy`, `decisionUpdatedAt` | string or null | Who last changed its `decision` (a team member's email), and when |
| `notes` | string | What team members note about the application, for each other, e.g. why they rejected it, as plain text. Artists never see them, and they aren't sent when applying, or when creating or changing the application: only `PUT /api/admin/applications/:id/notes` changes them, which replaces them as a whole, so adding to them is sending them back with the addition. Their line breaks become `\n`, and they're trimmed, then up to 2000 characters, or `""` for none |
| `notesUpdatedBy`, `notesUpdatedAt` | string or null | Who last changed its `notes` (a team member's email), and when |
| `sets` | list of objects | The sets that come from the application, which only an artist's has: see below |
| `sessions` | list of objects | The sessions that come from the application, which only a collective's has: see below |

An application can lead to sets, for an artist's, or to sessions, for a collective's, its takeovers (see
[Applications, in Sessions](sessions.md#applications)). They're linked to it from the set or the session, whose
`application` it then is, which follows the rules there, and the application lists them, so that each can be found from
the other. It can be several sets' or sessions', e.g. a cancelled set's and the set that replaces it. Their statuses
make the application's (see [Status](#status)). Each one is listed with its `id`, `durationMinutes` and `status`, as its
endpoints give them, in the order of `GET /api/admin/sessions`, then of a session's sets: a session with its `title`,
`start` and `end` too, and a set with its `session`, an object with its session's `id`, `title` and `start`. Deleting
an application takes it from its sets and sessions, which stay.

## Status

An application only keeps what the team decided about it, its `decision`: every application starts as `"new"`, then the
team accepts it (`"accepted"`) or rejects it (`"rejected"`), or makes it new again, with
`PUT /api/admin/applications/:id/decision`. Its `status` is worked out from that and from the statuses of its sets or
sessions (see [Status, in Sessions](sessions.md#status)) whenever it's read: the first of these that applies.

| `status` | When |
|---|---|
| `"rejected"` | The team rejected it |
| `"planned"` | One of its sets or sessions is planned, whether it has a date or not |
| `"done"` | One of its sets or sessions is done |
| `"accepted"` | The team accepted it, or it has sets or sessions, all of them cancelled |
| `"new"` | Otherwise |

```
             accept
  new ───────────────────▶ accepted
   │                        │   ▲
   │   a planned set        │   │ all its sets and sessions
   │      or session        ▼   │ cancelled
   └────────────────────▶ planned ───── played ─────▶ done

  new, accepted ───── reject ─────▶ rejected
```

So an application, whether it's new or accepted, is planned by being a planned set's or session's `application` (see
[Applications, in Sessions](sessions.md#applications)), and done once it's played: never through
`PUT /api/admin/applications/:id/decision`, which only takes what the team decides. Once its sets and sessions are all
cancelled, it's accepted, to be booked again. What the team decided can still be changed to `"new"` or `"accepted"`
while its sets or sessions make it planned or done: it's kept, and shows once they don't anymore.

**A rejected application has no set or session that's planned or done** (see
[Applications, in Sessions](sessions.md#applications)), even for requests sent at the same time. Rejecting an
application fails with 409 while it has one, but one whose sets and sessions are all cancelled can be rejected, and they
keep it. Then, until it's accepted or made new again, giving it to a set or a session that's planned or done fails with
400, and un-cancelling one of its sets or sessions, i.e. marking it planned or done, with 409.

## `GET /api/admin/applications`

Every query parameter can be left out, and the list only has the applications that match all of those given. Like the
calendar's, and unlike the `from` and `to` of the lists of sessions and of events, which are instants, `from` and `to`
are days, and `to` is included: e.g. the applications that could play on December 12 are those of
`from=2026-12-12&to=2026-12-12`.

| Query parameter | |
|---|---|
| `artist` | An artist's id: only that artist's applications. An unknown artist has none. Not with `collective` |
| `collective` | A collective's id: only that collective's applications. An unknown collective has none. Not with `artist` |
| `status` | A status (see [Status](#status)): only the applications with that status. It can be given more than once, e.g. `status=new&status=accepted`, for the applications with any of them |
| `from` | A day, `YYYY-MM-DD`, in Québec: only the applications with at least one of their `dates` from `from` to `to`, or from `from` on when there's no `to` |
| `to` | A day, `YYYY-MM-DD`, in Québec, included: likewise, or up to `to` when there's no `from` |

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `total` | number | How many applications `applications` has (see [Conventions](README.md#conventions)) |
| `applications` | list of applications | The most recently received first (by `receivedAt`, then `createdAt`) |

Fails with 400 if a query parameter other than `status` is given more than once, if both `artist` and `collective` are
given, if a `status` isn't one of the statuses, if `from` or `to` is empty or isn't a day from 2000-01-01 to
2999-12-31, or if `to` is before `from`.

## `GET /api/admin/applications/:id`

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `application` | application | |

Fails with 404 if the application doesn't exist.

## `POST /api/admin/applications`

Creates an application for an existing artist or collective. The request has the application's fields, plus:

| Request field | Type | |
|---|---|---|
| `artistId` | string, optional | The id of the artist who's applying |
| `collectiveId` | string, optional | The id of the collective that's applying |
| `receivedAt` | string, optional | When the artist sent the application: an instant, in Québec time, with the offset from UTC in effect then (see [Times, in Conventions](README.md#conventions)), from the year 2000, in UTC, which can't be in the future. Now if it's left out (it can't be null) |

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `application` | application | The new application |

Exactly one of `artistId` and `collectiveId` has to be there (neither can be null). Fails with 400 if the application
or `receivedAt` isn't valid (with a message in French), or else if there's neither or both, or if the one that's there
isn't the id of an artist or a collective that exists (in English, since only the team sends ids).

## `PATCH /api/admin/applications/:id`

Changes the fields of an application it's sent, and leaves the others as they are (see
[Changes, in Conventions](README.md#conventions)). It takes any of the fields that `POST /api/admin/applications` takes
but `artistId` and `collectiveId`: the artist or the collective doesn't change, and neither do what the team decided or
its notes, which have endpoints of their own. `receivedAt` can't be null, as for `POST`. The response is the same as for
`POST /api/admin/applications`, with the updated application. Fails with 400 if a field isn't valid, or if there's no
field, and 404 if the application doesn't exist.

## `PUT /api/admin/applications/:id/decision`

| Request field | Type | |
|---|---|---|
| `decision` | `"new"`, `"accepted"` or `"rejected"` | What the team decides about the application |

Changes an application's `decision` (see [Status](#status)). The response is the same as for
`POST /api/admin/applications`, with the status that's then worked out, which stays planned or done while its sets or
sessions make it so. Fails with 400 if `decision` isn't one of these values, e.g. `"planned"`, 404 if the application
doesn't exist, or 409 (`"A rejected application has no set or session that's planned or done"`) when it's rejected
while it has a set or a session that's planned or done.

## `PUT /api/admin/applications/:id/notes`

| Request field | Type | |
|---|---|---|
| `notes` | string | What the team notes about the application, as its `notes` are (see above) |

Replaces an application's `notes` as a whole, whatever they were, e.g. if another team member changed them in the
meantime, and says who changed them and when, but not that the application changed (`updatedBy` and `updatedAt`). The
response is the same as for `POST /api/admin/applications`. Fails with 400 if `notes` isn't a string, or is too long,
and 404 if the application doesn't exist.

## `DELETE /api/admin/applications/:id`

Deletes an application, and responds `{"ok": true}`. The artist or the collective stays, and so do the application's
sets and sessions, without it. Fails with 404 if the
application doesn't exist.

## Applying

A new artist or collective applies with `POST /api/applications`. For an artist applying alone, it creates the artist,
with their profile and photo, if they sent one, and their application. For a collective, it creates the collective,
with its profile and photo, if it sent one, an artist for each of its artists, with their profiles and photos, and its
application, which belongs to the collective (see [`POST /api/applications`](#post-apiapplications)). Everything it
creates has a null `createdBy`, since nobody on the team created it.

Anyone can call this endpoint, so it has two protections against bots and floods:

- **Cloudflare Turnstile.** The page sends a token from Turnstile with the application, which the server checks with
  Cloudflare (see [Conventions](README.md#conventions)).
- **A rate limit.** Each client can send 5 requests per hour. Requests that fail count too.

**Only new artists and collectives can apply this way.** If an artist applying alone has the email of an artist who
already exists, or a collective has the contact email of a collective that already exists (ignoring upper and lower
case), the request fails with 409 and nothing is created. Otherwise, anyone could take over a profile just by typing its
email. A collective can still have an artist's email, and an artist a collective's, since emails are only unique among
artists, and among collectives (see [Profiles](collectives.md#profiles)). The downside is that the 409 tells whoever
sent the request that this email belongs to an artist, or to a collective. To make that harder to abuse, the server
only checks the email after Turnstile has accepted the token.

**Applying is accepting the terms of use and the privacy policy.** Artists who apply this way accept Parking Radio's
terms of use, which say, e.g., what it can do with the recordings of their performances (see
[Conditions d'utilisation](../client/conditions.md)), and its privacy policy (see
[Confidentialité](../client/confidentialite.md)), and for a collective, whoever applies accepts them on its behalf: the
request has to say so, with `acceptedTerms`. Nothing about it is kept. Applications the team creates involve no
acceptance.

**When the page needs a new token.** Cloudflare only accepts each token once. To let artists fix their mistakes, the
server checks that the terms are accepted, the profile, each artist's profile for a collective, the application, and
that the photos are of the right type, and of at most 10 MB, before it sends the token to Cloudflare. So if the request
fails because one of those isn't valid, the page can send it again with the same token. The photos are only read once
Cloudflare has accepted the token, though, since that takes the most work: a photo that can't be read (see
[Photos](artists.md#photos)) is refused after that. After that error, or any other one, the token may already be used
up, and the page needs to get a new one from the widget.

## `POST /api/applications`

A new artist or collective applies (see [Applying](#applying)). The request is `multipart/form-data`, with these parts:

| Part | |
|---|---|
| `artist` | Who applies, as JSON, in a field rather than a file: see below |
| `application` | The application's fields, as JSON, the same way |
| `photo` | The photo of the artist, or of the collective, which can be left out (see [Photos](artists.md#photos)) |
| `memberPhoto` | For a collective, its artists' photos: one part for each of its artists, in their order, where an empty part is no photo. Those after the last photo can be left out |
| `turnstileToken` | The token Turnstile gave the page |
| `acceptedTerms` | `true`, as JSON, like `artist`: whoever applies accepts the terms of use and the privacy policy (see [Applying](#applying)) |

A few other fields or files, e.g. a form's submit button, are ignored. A second `photo` isn't, and neither is a
`memberPhoto` part for an artist the collective doesn't have, or any from an artist applying alone: the request fails.
On success, the response is `{"ok": true}`, and the emails are sent (see [Emails](#emails)).

The server reads at most 10 files and 10 fields, each file up to 10 MB and each field up to 256 KB: a request with more
files or fields, or a longer field, fails as malformed. Since the profiles are all in the `artist` field, that bounds
how many artists a collective can send at once. In production, the whole request also has to fit in nginx's limit,
photos included (see [Conventions](README.md#conventions)).

Who applies follows the `Applicant` schema of `server/src/applications/applicant.ts`. `kind` says whether it's an artist
applying alone (`"artist"`), or a collective (`"collective"`):

- An artist sends their profile, with every field of an artist's profile (see [Profiles](artists.md#profiles)), none of
  them left out.
- A collective sends its profile, with every field of a collective's profile but its members (see
  [Profiles](collectives.md#profiles)), none of them left out, the email and phone being its contact's. Its `members`
  are its artists, in order, at least one, each with an artist's `name`, `country`, `city`, `genres`, `bio` and `links`,
  none of them left out, but no email or phone: the team only reaches the collective's contact.

Other fields are ignored. What the server creates from it is:

- For an artist: the artist, with their profile and their photo.
- For a collective: the collective, with its profile and its photo. Its members are its artists, in order, each one a
  new artist, even when another artist has that name, with their profile, without an email or a phone, and the photo
  sent for them, which is theirs. A collective has no genres of its own, since its genres are its artists'.

Errors are in French, since artists see them. An error about one of a collective's artists starts with which one it is,
counting from 1 in their order, e.g. "Artiste 2 : Indiquez la ville.":

| Status | When |
|---|---|
| 400 | `acceptedTerms` isn't `true` ("Vous devez accepter les conditions d'utilisation et la politique de confidentialité pour envoyer votre candidature."), a profile, the application or a photo isn't valid, including a photo that can't be read, the request is malformed (including a `memberPhoto` part too many), or Turnstile refused the token |
| 409 | An artist applying alone has the email of an artist who already exists, or a collective the contact email of a collective that already exists |
| 413 | A photo is larger than 10 MB, which is answered while the request is read, before anything else, or the request isn't `multipart/form-data` and is too large (see [Conventions](README.md#conventions)) |
| 429 | The client sent too many requests |
| 503 | Turnstile couldn't be reached, or couldn't check the token |

## Emails

Once an application sent with `POST /api/applications` is saved, the server sends two emails, in French, from the
server's address (see [Conventions](README.md#conventions)):

- To the recipients chosen by an admin (see `GET /api/admin/applications/recipients`): the profile and the application,
  as they were saved, i.e. everything that was sent, except the photos, which the team can see on the admin pages. For a
  collective, that's the collective's profile, with its contact's email and phone, and its application, then each of
  its artists' profiles. The application's dates and time slots are written as the site writes them (see
  [Dates, times and durations](../client/architecture.md#dates-times-and-durations)).
  Replying to it answers the artist, or the collective's contact. When nobody was chosen, it isn't sent: applications
  are only saved, and confirmed. When the recipients can't be read, it's as if nobody was chosen.
- To the artist, or the collective's contact: a confirmation that the application was received, which says how it goes
  from there: because of the number of applications, going through them can take up to a month, only the artists and
  collectives retained are contacted, by email, and those who've heard nothing within three months can apply again.
  Replying to it answers the recipients, if there are any. It goes to whatever address the application has, so it
  doesn't repeat anything the artist wrote: otherwise, anyone could have the server send their own text to any address.

Emails that can't be sent are only logged: the application is saved either way, and the request still succeeds.
Applications that the team creates aren't emailed.

## `GET /api/admin/applications/recipients`

Who applications sent with `POST /api/applications` are emailed to (see [Emails](#emails)).

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `recipients` | list of strings | Email addresses. Empty until an admin chooses them |
| `updatedBy`, `updatedAt` | string or null | Who last changed the recipients (a team member's email), and when |

## `PUT /api/admin/applications/recipients`

| Request field | Type | |
|---|---|---|
| `recipients` | list of strings | Email addresses, up to 10, each one like an artist's (see [Profiles](artists.md#profiles)). They're trimmed, and blanks and duplicates (ignoring upper and lower case) are dropped. Empty means nobody |

Replaces the recipients, and responds like `GET /api/admin/applications/recipients`. Fails with 400 if `recipients`
isn't a list of strings, if one of them isn't an email address like an artist's, or if there are more than 10.
