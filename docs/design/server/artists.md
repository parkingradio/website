# Artists

The artists Parking Radio knows of: mostly artists who applied, and a few that the team only knows by name. Their
applications for a set are in [Applications](applications.md), the collectives they're in in
[Collectives](collectives.md), and the sets they played in [Sessions](sessions.md#sets).

## Profiles

Each artist has a profile, and maybe a photo, and is a row of the `artists` table (`server/src/db/schema.ts`).

The rules a profile has to follow are the schemas of `server/src/artists/profile.ts` (`ArtistProfile`, and
`AdminArtistProfile` for the team), and the server checks every profile it's sent against them. The server explains
what's wrong with a profile or a photo in French, unlike its other errors, because artists see the same messages when
they apply.

The team can leave out more than artists: the team endpoints take profiles without a country, city, genres, bio, links,
email or phone, since the team brings in artists who applied elsewhere, e.g. through the original Google Form, which
didn't always ask for them, or whom it only knows by name. When an artist is added, what's left out, or sent as null, is
stored as an empty string, or an empty list or object, except the email, which is null, so that any number of artists
can be without one. When some of their fields are changed, what's left out stays as it is, and what's sent as null, or
empty, is removed, and stored the same way. An artist applying alone with `POST /api/applications` has to send all of
them (see [Applying](applications.md#applying)).

A profile has:

| Field | Type | |
|---|---|---|
| `name` | string | Up to 100 characters |
| `country` | string | ISO 3166-1 alpha-2 code, e.g. `"CA"` (one of `COUNTRIES` in `server/src/artists/profile.ts`), or `""` when a team member left it out |
| `city` | string | As the artist wrote it. Up to 100 characters, or `""` when a team member left it out |
| `genres` | list of strings | The ids of at least one of `GENRES` in `server/src/artists/profile.ts` (e.g. `"drum-and-bass"`), most important first, or none when a team member left them out |
| `bio` | string | Up to 5000 characters, or `""` when a team member left it out |
| `links` | object | By site (`soundcloud`, `instagram`, `web`, `bandcamp`, `mixcloud`, `ra`, `youtube`, `spotify`, `tiktok`), at least one, or none when a team member left them out: see below |
| `email` | string or null | Up to 200 characters, or null when a team member left it out. Two artists can't have the same one, whatever its case |
| `phone` | string | At least 7 digits. Up to 40 characters, or `""` when a team member left it out |

A field's length is checked first: one that's too long gets only that error, e.g. not an email address's format (links
aside, whose length is that of what's stored, so it's checked once they're read).

Links are stored as profile names, which the server reduces what was typed or pasted to: e.g.
`https://soundcloud.com/parkingdotradio/sets/x` is stored as `parkingdotradio`. For `web`, it's the address itself.
Either is up to 200 characters. `linkSite(id).url(value)`, in `server/src/artists/profile.ts`, turns a profile name back
into an address.

An artist, as the endpoints below return them, is their profile with:

| Field | Type | |
|---|---|---|
| `id` | string | |
| `createdAt` | string | When the artist was added |
| `createdBy` | string or null | The email of the team member who added the artist, or null when they came through `POST /api/applications`, by applying alone or as one of the artists of a collective that applied |
| `updatedBy` | string or null | The email of the team member who last changed the artist. Joining or leaving a collective doesn't count |
| `updatedAt` | string or null | When |
| `hasPhoto` | boolean | Whether the artist has a photo |
| `collectives` | list of objects | The collectives the artist is in, with the `id` and `name` of each one, by name, whatever its case |

## Photos

An artist can have a [photo](images.md). It's sent with the artist's profile when they're added (see
[`POST /api/admin/artists`](#post-apiadminartists)), or on its own, with
[`PUT /api/admin/artists/:id/photo`](#put-apiadminartistsidphoto), which replaces theirs, and it's removed with
[`DELETE /api/admin/artists/:id/photo`](#delete-apiadminartistsidphoto): changing their profile never changes it. The
MCP server's tools can't send a photo, but they can remove one. It's deleted once no artist has it anymore: removing or
replacing an artist's photo, or deleting the artist, never removes it from another artist who has the same. Once
deleted, it stays in its bucket's previous versions, as a backup, for as long as the database's backups are kept, like
the artist's row, and is gone for good after that.

The public gets the photo of a public artist (see [Public profiles](#public-profiles)) at most 1280 pixels wide, and
without its metadata, e.g. where it was taken, never as it was sent. Once the artist is private again, or once their
photo is replaced or removed, public profiles stop giving it right away, but copies of it can last: up to 4 hours in
shared caches, e.g. Cloudflare's, and for good in the browsers that already have it.

## Public profiles

An artist is public when they're a performer of a set of an [event](events.md), cancelled sets included, or a member of
a public collective (see [Public profiles, in Collectives](collectives.md#public-profiles)). So announcing a session
makes its sets' performers public, and un-announcing it makes them private again, unless something else makes them
public. Everyone else is private, e.g. the artists who only applied: there's no public list of artists, and the public
endpoints fail with 404 for a private artist, as for one that doesn't exist.

An artist's public profile has their `id`, `name`, `country`, `city`, `genres`, `bio` and `links`, as the team endpoints
give them, and `photo`, the URLs of [the sizes of their photo](images.md#public-sizes), by width, `320` and `1280`, or
null when they have none. Never their email or phone, who added or changed them, or their collectives, which could name
collectives that aren't public.

## `GET /api/admin/artists[?collective=<id>]`

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `total` | number | How many artists `artists` has (see [Conventions](README.md#conventions)) |
| `artists` | list of artists | By name, whatever its case, or, with `collective`, only that collective's members, in the collective's order. An unknown collective has none |

Fails with 400 if `collective` is given more than once.

## `GET /api/admin/artists/:id`

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `artist` | artist | |

Fails with 404 when there's no such artist.

## `GET /api/admin/artists/:id/photo`

Responds with an artist's photo, as it was sent, or, with `width`, one of its sizes (see
[Getting an image, in Images](images.md#getting-an-image)). Fails with 404 when there's no such artist, and with the
errors given there.

## `PUT /api/admin/artists/:id/photo`

Gives an artist a photo, or replaces their photo, with the part `photo` (see
[Sending and removing an image, in Images](images.md#sending-and-removing-an-image)).

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `artist` | artist | As they are then |

Fails with 404 when there's no such artist, and with the errors of
[Sending and removing an image, in Images](images.md#sending-and-removing-an-image).

## `DELETE /api/admin/artists/:id/photo`

Removes an artist's photo (see [Sending and removing an image, in Images](images.md#sending-and-removing-an-image)).
Responds like [`PUT /api/admin/artists/:id/photo`](#put-apiadminartistsidphoto), with the artist as they are then. Fails
with 404 when there's no such artist.

## `POST /api/admin/artists`

Adds an artist. It's `multipart/form-data`, with two parts: `artist`, the profile, and `photo`, the artist's photo,
which can be left out (see [Sending and removing an image, in Images](images.md#sending-and-removing-an-image)).

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `artist` | artist | As they were added |

Fails with 400 (an invalid profile or photo, including one that can't be read, see
[Accepted images, in Images](images.md#accepted-images), or a malformed request), 409 (another artist has that email) or
413 (a photo that's too large).

## `PATCH /api/admin/artists/:id`

Changes the fields of an artist's profile it's sent, and leaves the others as they are, their photo included (see
[Changes, in Conventions](README.md#conventions), and [Photos](#photos)). It takes JSON, with any of the fields of a
profile, as `POST /api/admin/artists` takes them. Responds like `POST /api/admin/artists`, with the artist as they are
then. Fails with 400 when a field isn't valid, or when there's no field, 404 when there's no such artist, and 409 when
another artist has that email.

## `DELETE /api/admin/artists/:id`

Deletes an artist, their photo if no other artist has it, and their own applications, but not those of their
collectives, takes them out of their collectives and their [sets](sessions.md#performers), and their applications out of
the sets that come from them (see [Applications, in Sessions](sessions.md#applications)), and responds `{"ok": true}`.
Fails with 404 when there's no such artist.

## `GET /api/artists/:id`

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `artist` | object | The artist's public profile (see [Public profiles](#public-profiles)) |

Fails with 404 when there's no such artist, or when they're private.

## `GET /api/artists/photos/:image/:size`

Responds with a size of a photo that a public artist has, at the URL that their public profile gives (see
[Public profiles](#public-profiles)), while any public artist has that photo. What it responds with, how long that can
be kept, and its errors are in [Public sizes, in Images](images.md#public-sizes).
