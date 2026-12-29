# Collectives

The collectives Parking Radio knows of, whose members are [artists](artists.md). A collective usually gets a whole time
slot, for its takeover, which is a session (see [Types and names](sessions.md#types-and-names)).

## Profiles

Each collective has a profile, a photo maybe, and its members, and is a row of the `collectives` table
(`server/src/db/schema.ts`), with its members in `collective_members`.

The rules a profile has to follow are the schema `AdminCollectiveProfile` of `server/src/collectives/profile.ts`, and
the server checks every profile it's sent against it. Most rules are an artist's (see [Profiles](artists.md#profiles)),
and so are their messages, in French, except those about members' ids, which are in English, since only the team sends
ids.

The team can leave out the same fields as for an artist, i.e. the country, city, description, links, email and phone,
e.g. for collectives the team only knows by name, from their past takeovers. They're stored the same way, whether
they're left out when a collective is added, or removed when some of its fields are changed: an empty string or object,
and null for the email, so that any number of collectives can be without one. A collective
applying with `POST /api/applications` has to send all of them (see [Applying](applications.md#applying)).

A profile has:

| Field | Type | |
|---|---|---|
| `name` | string | Up to 100 characters |
| `members` | list | The collective's artists, in order: see [Members](#members) |
| `country` | string | Like an artist's |
| `city` | string | Like an artist's |
| `description` | string | Like an artist's bio |
| `links` | object | Like an artist's |
| `email` | string or null | The contact's, like an artist's. Two collectives can't have the same one, whatever its case |
| `phone` | string | The contact's, like an artist's |

A collective has no genres of its own: its genres are its members', whom `GET /api/admin/artists?collective=<id>`
returns.

Emails are unique among collectives, and among artists, but not across both: a collective's contact is often one of
its members, who may also apply alone, with the same email. So a person can't be the contact of two collectives.

A collective, as the endpoints below return it, is its profile, where `members` is a list of objects with the `id` and
`name` of each member, in order, with:

| Field | Type | |
|---|---|---|
| `id` | string | |
| `createdAt` | string | When the collective was added |
| `createdBy` | string or null | The email of the team member who added the collective, or null when it added itself, by applying (see [Applying](applications.md#applying)) |
| `updatedBy` | string or null | The email of the team member who last changed the collective. Changing its members' profiles, or deleting them, doesn't count |
| `updatedAt` | string or null | When |
| `hasPhoto` | boolean | Whether the collective has a photo |

## Members

A collective's members are artists, in order, at least one when it's added or changed. An artist can be in several
collectives, but only once in each. Artists return the collectives they're in (see [Profiles](artists.md#profiles)).

Requests send the members as a list of objects, in order, each one either:

- `{"id": <id>}`: an artist who exists. An id that's there twice is dropped, keeping the first.
- `{"name": <name>}`: a new artist, with that name, which follows an artist's rules, and everything else left out. The
  server creates them along with the collective, as the team member who sends the request (see `createdBy` in
  [Profiles](artists.md#profiles)). Each one is a new artist, even when another artist has that name.

Other fields are ignored, so that the members a collective returns can be sent back as they are: when there's both an
`id` and a `name`, the `id` is what counts. An `id` that isn't a string, or isn't that of an artist, fails with 400
(`"No such artist"`).

Deleting an artist takes them out of their collectives, which can leave a collective without members: it stays as it
is, but changing its members then takes at least one member again. Its other fields can still be changed on their own.

## Photos

A collective can have a [photo](images.md). It's sent with the collective's profile when the collective is added (see
[`POST /api/admin/collectives`](#post-apiadmincollectives)), or on its own, with
[`PUT /api/admin/collectives/:id/photo`](#put-apiadmincollectivesidphoto), which replaces the collective's photo, if it
has one, and it's removed with [`DELETE /api/admin/collectives/:id/photo`](#delete-apiadmincollectivesidphoto): changing
the collective's profile never changes its photo. The MCP server's tools can't send a photo, but they can remove one.
It's deleted once no collective has it anymore: removing or replacing a collective's photo, or deleting the collective,
never removes it from another collective that has the same.

The public gets the photo of a public collective (see [Public profiles](#public-profiles)) at most 1280 pixels wide, and
without its metadata, e.g. where it was taken, never as it was sent. Once the collective is private again, or once its
photo is replaced or removed, its public profile stops giving it right away, but copies of it can last: up to 4 hours in
shared caches, e.g. Cloudflare's, and for good in the browsers that already have it.

## Public profiles

A collective is public when it has a takeover that's an [event](events.md), whatever that takeover's status, and its
members are then public too (see [Public profiles, in Artists](artists.md#public-profiles)). So announcing a takeover
makes its collective public, and un-announcing it, or making it another type of session, makes it private again, unless
it has another takeover that's an event. Every other collective is private: there's no public list of collectives, and
the public endpoints fail with 404 for a private collective, as for one that doesn't exist.

A collective's public profile has its `id`, `name`, `country`, `city`, `description` and `links`, as the team endpoints
give them, `members`, its members, in order, each with their `id` and `name`, and `photo`, the URLs of
[the sizes of its photo](images.md#public-sizes), by width, `320` and `1280`, or null when it has none. Never its
contact's email or phone, or who added or changed it.

## `GET /api/admin/collectives`

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `total` | number | How many collectives `collectives` has (see [Conventions](README.md#conventions)) |
| `collectives` | list of collectives | By name, whatever its case |

## `GET /api/admin/collectives/:id`

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `collective` | collective | |

Fails with 404 when there's no such collective.

## `GET /api/admin/collectives/:id/photo`

Responds with a collective's photo, as it was sent, or, with `width`, one of its sizes (see
[Getting an image, in Images](images.md#getting-an-image)). Fails with 404 when there's no such collective, and with the
errors given there.

## `PUT /api/admin/collectives/:id/photo`

Gives a collective a photo, or replaces its photo, with the part `photo` (see
[Sending and removing an image, in Images](images.md#sending-and-removing-an-image)).

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `collective` | collective | As it is then |

Fails with 404 when there's no such collective, and with the errors of
[Sending and removing an image, in Images](images.md#sending-and-removing-an-image).

## `DELETE /api/admin/collectives/:id/photo`

Removes a collective's photo (see [Sending and removing an image, in Images](images.md#sending-and-removing-an-image)).
Responds like [`PUT /api/admin/collectives/:id/photo`](#put-apiadmincollectivesidphoto), with the collective as it is
then. Fails with 404 when there's no such collective.

## `POST /api/admin/collectives`

Adds a collective, and creates the members it sends by name. It's `multipart/form-data`, with two parts: `collective`,
the profile, and `photo`, the collective's photo, which can be left out (see
[Sending and removing an image, in Images](images.md#sending-and-removing-an-image)).

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `collective` | collective | As it was added |

Fails with 400 (an invalid profile or photo, including one that can't be read, see
[Accepted images, in Images](images.md#accepted-images), a member who isn't an artist, or a malformed request), 409
(another collective has that email) or 413 (a photo that's too large). When it fails, nothing is created.

## `PATCH /api/admin/collectives/:id`

Changes the fields of a collective's profile it's sent, and leaves the others as they are, its photo included (see
[Changes, in Conventions](README.md#conventions), and [Photos](#photos)). It takes JSON, with any of the fields of a
profile, as `POST /api/admin/collectives` takes them. `members`, when it's sent, replaces the collective's members, and
creates those sent by name, as `POST` does. Responds like `POST /api/admin/collectives`, with the collective as it is
then. Fails with 400 when a field isn't valid, a member isn't an artist, or there's no field, 404 when there's no such
collective, and 409 when another collective has that email. When it fails, nothing is saved.

## `DELETE /api/admin/collectives/:id`

Deletes a collective, its photo if no other collective has it, and its [applications](applications.md), but not its
members, and responds `{"ok": true}`. Fails with 404 when there's no such collective, or with 409 while it has
takeovers, which need it (see [Types and names](sessions.md#types-and-names)), with one of them in `session`, and `set`
null, like the 409s of sessions (see [Rules](sessions.md#rules)). Its takeovers are listed with
`GET /api/admin/sessions?takeover=<id>`, and are given another collective, or another type, first.

## `GET /api/collectives/:id`

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `collective` | object | The collective's public profile (see [Public profiles](#public-profiles)) |

Fails with 404 when there's no such collective, or when it's private.

## `GET /api/collectives/photos/:image/:size`

Responds with a size of a photo that a public collective has, at the URL that its public profile gives (see
[Public profiles](#public-profiles)), while any public collective has that photo. What it responds with, how long that
can be kept, and its errors are in [Public sizes, in Images](images.md#public-sizes).
