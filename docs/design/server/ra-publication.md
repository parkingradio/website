# Publishing on RA

What the bookmarklet that creates a session's event on Resident Advisor gets from the server, and how it saves the event
in the session (see [Publier sur RA](../client/admin/publier-sur-ra.md)). The bookmarklet runs on RA's site, as the team
member logged in to RA there, since RA only takes their login from their own browser: it's the one that calls RA, and
the server never does. Everything else, i.e. what the event is, comes from the server. A session's event on RA is its
`raEvent` (see [Links, in Sessions](sessions.md#links)), which the bookmarklet sets once it created the event on RA, or
a team member sets by hand.

These endpoints aren't tools of the [MCP server](mcp.md), since the token is a secret.

## Which sessions can be published

A session's event can only be published while the session has a start, since RA needs one, isn't cancelled or `"done"`
(see [Status, in Sessions](sessions.md#status)), hasn't ended, i.e. its `end` hasn't passed, and has no event on RA, so
that it isn't created twice. Otherwise,
[`POST /api/admin/sessions/:id/ra-publication`](#post-apiadminsessionsidra-publication) gives no token for it, and
[`GET /api/ra-publication`](#get-apira-publication) no longer gives its event: both fail with 409, with an error that
says why. When the session has an event on RA, whatever else, the error says so, and, unlike the others, has
`hasRaEvent` set to `true`.

## The token

The session's page asks for a token for the session
([`POST /api/admin/sessions/:id/ra-publication`](#post-apiadminsessionsidra-publication)), which it hands to the
bookmarklet. The token gives access to that session's event and its flyer for publishing them, and to setting the
session's event on RA while it has none, and to nothing else.

It's signed by the server, with a key it derives from its secret for this purpose only, so that it can never pass for
another of its tokens, e.g. a team member's logged-in session. It holds the session, the team member who asked for it,
and when it expires, 1 hour after it was given. The server keeps nothing of it: on each use, it checks its signature,
that it hasn't expired, and that the team member hasn't been revoked or chosen a new password since it was given, which
end it as they end the team member's logged-in sessions (see [Sessions, in The team](team.md#sessions)). A resident
only gets one for a session they're assigned to (see [Assignees, in Sessions](sessions.md#assignees)), and it lasts its
hour even if they're no longer assigned to it, or their role changes, in the meantime.

Requests send it in their `Authorization` header, as `Bearer <token>`, rather than in their address, which the
servers in front of this one log, e.g. nginx and Cloudflare. Requests without a valid one fail with 403, and an error
that doesn't quote it, before anything else is read. Not 401, which only team endpoints give (see
[Team endpoints, in Conventions](README.md#conventions)). There's no rate limit (see
[Rate limits, in Conventions](README.md#conventions)): tokens can't be guessed.

The bookmarklet gets the token through the fragment of RA's page's address, which RA's own scripts can read before the
bookmarklet removes it: whoever has it can only read the event that's going to RA, and its flyer, and set the session's
event on RA, while it has none, for an hour at most.

## Reaching them from RA

The bookmarklet calls the endpoints that take the token from RA's pages, i.e. from another site: they allow
`https://ra.co` and its subdomains, e.g. `https://fr.ra.co`, to read their responses, errors included (CORS), without
cookies, and no other site. Since requests send the `Authorization` header, browsers first ask whether they may, with an
`OPTIONS` request to the same path (a preflight), which gets 204, allowing that header, `Content-Type`, since one of them
takes JSON, and their methods, `GET` and `PUT`, to those sites. Every response, whether it succeeds or fails, has
`Cache-Control: no-store`.

## The event

What the bookmarklet sends to RA to create the session's event, as RA's `EventInput` (RA's own name for what its
`createEvent` mutation takes):

| Field | Type | |
|---|---|---|
| `title` | string | The session's `title` |
| `startTime`, `endTime` | string | The session's `start` and `end`, in Québec time without their offset, to the millisecond, as RA takes them, e.g. `"2026-11-20T21:00:00.000"` |
| `lineup` | string | One performer per line: the names of the session's lineup, as its event gives it, or would once it's announced (see `lineup` in [Events](events.md#whats-public)): the performers of its sets that aren't cancelled, in the order of its `sets`, each set's in their order, each artist once, e.g. `"Aurore\nBrume"` for a set of Aurore and Brume. RA needs one, so a session without such performers has `"OPEN JAM"` for a `"synth-meetup"`, as Parking Radio's synth meetups do on RA, or else its `title` |
| `venueId` | string | Parking Radio's venue on RA, `"288529"` (`https://ra.co/clubs/288529`) |
| `promoterIds` | list of strings | Parking Radio's promoter page on RA, `["183980"]` (`https://ra.co/promoters/183980`) |
| `content` | string | The session's `effectiveDescription` |
| `promotionalLinks` | list of objects | The event's promotional links on RA, Parking Radio's site and Instagram, each a `title` and its `url`: `[{"title": "parking.radio", "url": "https://parking.radio"}, {"title": "instagram", "url": "https://www.instagram.com/parking.radio"}]` |
| `playerLinks` | list of objects | The event's media links on RA, each a `sourceId`, its address: Parking Radio's YouTube channel, by its handle, `https://www.youtube.com/<handle>` (see [The YouTube credentials, in Video](video.md#the-youtube-credentials)), then its SoundCloud account's link (see [Parking Radio's account, in Radio](radio.md#parking-radios-account)), e.g. `[{"sourceId": "https://www.youtube.com/@parkingdotradio"}, {"sourceId": "https://soundcloud.com/parkingdotradio"}]`. Each is left out while it isn't known, so it's empty while neither is |
| `submissionSource` | string | `"SUBMITEVENTPAGE"`, as RA's own form sends it |

It's the same whether the session is announced or not. The bookmarklet adds the session's flyer to it, as `images`, once
RA has it (see [The flyer](#the-flyer)).

## The flyer

The session's flyer (see [Flyers, in Sessions](sessions.md#flyers)), as the bookmarklet uploads it to RA: a JPEG of at
most 2000 × 2000 pixels and 3,000,000 bytes, as RA takes them, with the flyer's proportions, never larger than it,
upright and without any of its metadata, e.g. where it was taken, as photos' sizes are (see
[Photos, in Artists](artists.md#photos)), in sRGB without a colour profile, converted from its own when it has one, with
its transparent parts, if any, on white, lowering its quality only as far as it needs to fit.

## `POST /api/admin/sessions/:id/ra-publication`

Takes no body. Gives a new token for the session (see [The token](#the-token)), for the logged-in team member.

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `token` | string | The token |

Fails with 404 when there's no such session, and 409 when its event can't be published (see
[Which sessions can be published](#which-sessions-can-be-published)).

## `GET /api/ra-publication`

The session's event, for the token in `Authorization`.

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `environment` | string | The server's environment, as [`GET /api/config`](README.md#get-apiconfig) gives it, so that the bookmarklet warns outside production |
| `session` | string | The session's id, which the bookmarklet's link to the session's page has |
| `hasFlyer` | boolean | Whether the session has a flyer, which [`GET /api/ra-publication/flyer`](#get-apira-publicationflyer) gives |
| `event` | object | The session's event (see [The event](#the-event)) |

Fails with 403 without a valid token, 404 when the session no longer exists, and 409 when its event can't be published
(see [Which sessions can be published](#which-sessions-can-be-published)), e.g. once it's cancelled, played or ended
since the token was given, or has an event on RA that the bookmarklet created since.

## `GET /api/ra-publication/flyer`

The session's flyer, for the token in `Authorization`, as the bookmarklet uploads it to RA (see
[The flyer](#the-flyer)), as `image/jpeg` rather than JSON. Browsers are told not to guess another type
(`X-Content-Type-Options: nosniff`).

Fails with 403 without a valid token, and 404 when the session no longer exists, when it has no flyer, or when its flyer
is missing.

## `PUT /api/ra-publication/ra-event`

Sets the session's `raEvent`, for the token in `Authorization`, once the bookmarklet created the event on RA. It's the
only endpoint where the token, rather than a team member's logged-in session, changes something, and it only changes
that: the session's `raEvent`, only while it has none. It counts as changing the session, by the team member the token
is for, now (`updatedBy` and `updatedAt`), whatever the session's status or start, since the event is on RA all the
same. Once it's saved, the server drops the RA events it keeps, so that the next request for them reads RA again (see
[Reading the events from RA](ra-events.md#reading-the-events-from-ra)).

| Request field | Type | |
|---|---|---|
| `raEvent` | string | The event, as a session's `raEvent` takes it (see [Links, in Sessions](sessions.md#links)), but never none |

Responds `{"ok": true}`. Fails with 403 without a valid token, 400 when `raEvent` isn't an event on RA, 404 when the
session no longer exists, and 409 when it already has an event on RA, even the same one, whose error has `hasRaEvent`
set to `true`, as above.
