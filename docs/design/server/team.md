# The team

The team is everyone who can access the admin pages, each with a role, which says what they can do there. Team
members can be assigned sessions, which they're then responsible for running (see
[Assignees, in Sessions](sessions.md#assignees)). Apps connected to the [MCP server](mcp.md) can only list the team,
e.g. to find the id of the one to assign: they can't invite or revoke anyone, or change their role.

## Roles

Every team member is an admin, staff or a resident:

- **Admins** can do everything, including managing the team, i.e. inviting team members, revoking them, and changing
  their role, whatever it is, and the configuration, which they see and change: the credentials of the SoundCloud app,
  of YouTube and of the chat's Discord bot, the YouTube channel's Google login, the calendar feeds, the feature flags,
  and who applications are emailed to.
- **Staff** do everything but manage the team and the configuration, e.g. add, change and delete artists, collectives
  and applications, and artists' and collectives' photos, change the radio's rotation, and see the YouTube channel's
  lives. They see the team, and of the configuration only the SoundCloud app, which the radio's rotation needs, though
  the calendar and the YouTube channel's lives still show some of it, e.g. the feeds and when each was last read, or
  whether the YouTube credentials are entered.
- **Residents** run the sessions they're assigned to, and go through applications. They see the calendar, its conflicts
  included, every session, and every application, artist and collective, and decide on applications and leave notes
  about them. Of the sessions, they only change those they're assigned to (see
  [Assignees, in Sessions](sessions.md#assignees)): their fields but their assignees, their flyer, status and notes,
  whether they're announced, publishing them on RA, and their sets, which they add, change, reorder, mark, unlist, move
  between two of their sessions, delete, and link to applications, and to Parking Radio's tracks and videos, which they
  see for that (see [Parking Radio's tracks, in Radio](radio.md#parking-radios-tracks), and
  [The channel's videos, in Video](video.md#the-channels-videos)). They can't add or delete sessions, change any
  session's assignees, choose the staff picks among the sets (see [Staff picks, in Sessions](sessions.md#staff-picks)),
  approve or un-approve conflicts, add, change or delete artists, collectives or applications (other than an
  application's decision and notes), or use the radio's rotation or the YouTube channel's lives. What they change about
  their sessions and sets can still change what's on air, e.g. un-announcing a session, cancelling or unlisting a set,
  or deleting it, which takes it out of the rotation, or changing its track or its video (see
  [The rotation of sets, in Radio](radio.md#the-rotation-of-sets)).

Whatever their role, every team member can list the team, e.g. to see who sessions are assigned to, has their own
logged-in sessions and calendar links, and sees and disconnects their connected apps. Which roles each endpoint is for
is in the index of the endpoints (see [The team and apps](README.md#the-team-and-apps)), and what apps can do depends
on the role too (see [Scopes, in OAuth](oauth.md#scopes)).

A team member's role is read at each request, so changing it takes effect right away, for their logged-in sessions and
their connections too, which don't end, except for the connections that hold a scope the new role can't grant. Once
there's one, there's always an admin: admins can't revoke themselves, nor change their own role, and requests sent at
the same time can't leave the team without one.

There's no one on the team to begin with: the first admin of a deployment is created with `tools/create-admin` (see
[deployment.md](../../deployment.md#creating-admins)), which also gives a team member who forgot their password a link
to choose a new one, without changing their role.

## Invites

Admins invite others by email, with their role. The invite links to the client's `/accept-invite?token=<token>` page
(see [Accepting an invite](../client/admin/equipe.md#accepting-an-invite)), which looks the invite up with
[`GET /api/auth/invite`](#get-apiauthinvite), to name the address it's for, and sets the invited team member's password
with [`POST /api/auth/accept-invite`](#post-apiauthaccept-invite). An invite lasts 24 hours and can only be used once.
Inviting an address again, whatever its case, replaces its earlier invite, and the role it gives, but keeps the address
as it was first invited, and when and by whom. Invites can't be sent when `MAIL_DOMAIN` isn't set (see
[Conventions](README.md#conventions)).

An invite can be used until it expires, unless it was used, replaced by a newer invite, or cancelled by revoking its team
member. Both endpoints go by that, so that at any moment, an invite that one of them takes, the other one takes too.
Neither tells why an invite can't be used. Its token is a secret: they take it in the query string or in the body,
rather than in their path, since the server logs paths but not the values of query strings (see Logs, in
[Conventions](README.md#conventions)), and they have no rate limit, since it can't be guessed.

## Sessions

Logging in sets a `session` cookie (`session-<port>` in development, with the server's port, see "Several checkouts" in
the [README](../../../README.md#several-checkouts)): a JWT signed by the server, HTTP-only, `SameSite=Lax`, `Secure` in
production. A logged-in session lasts 7 days from when its cookie was last set, and 30 days from logging in at most. Any
request to a team endpoint that isn't refused, whatever its response, gets a new cookie for the same session once its
own is more than a day old, e.g. [`GET /api/admin/me`](#get-apiadminme) when an admin page opens. The new cookie
lasts 7 days from then, or until those 30 days are up if that's sooner. A session also ends when its team member is
revoked, or chooses a new password. Since `SameSite=Lax` still lets pages on other subdomains send the cookie, requests
to team endpoints other than `GET` that come from another origin are refused (see [Conventions](README.md#conventions)).

Team members can also connect apps, e.g. Claude, which then act as them through the MCP server, with tokens rather than
the cookie (see [OAuth](oauth.md)). Their connections end along with their logged-in sessions, when they're revoked or
choose a new password, but not when they log out.

Their calendar apps read their calendars with the token in their links (see [The team's calendars](team-calendars.md)),
which stop working when they're revoked, but not when they choose a new password, or log out.

The tokens with which the bookmarklet publishes sessions' events on RA, which last an hour, end along with their
logged-in sessions, when they're revoked or choose a new password, but not when they log out (see
[Publishing on RA](ra-publication.md)).

## `POST /api/auth/login`

| Request field | Type | |
|---|---|---|
| `email` | string | Matched whatever its case |
| `password` | string | |
| `turnstileToken` | string | The token Turnstile gave the page (see Turnstile, in [Conventions](README.md#conventions)) |

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `id` | string | The team member's id |
| `email` | string | The team member's email, as it was invited |
| `role` | `"admin"`, `"staff"` or `"resident"` | The team member's role (see [Roles](#roles)) |

Sets the session cookie. Each client gets 10 attempts per 15 minutes, whatever they fail with. The server only sends the
token to Cloudflare once the fields are valid, and only looks at the email and the password once Cloudflare has
accepted the token. So the token may be used up after any failure other than a 400 for the fields, a 413 or a 429: the
caller gets a new one after any failure. How long a 401 takes doesn't tell whether the email is a team member's, nor
whether they have chosen a password yet.

Fails with 400 (missing fields, or Turnstile refused the token), 401 (wrong email or password, or an invite that wasn't
accepted yet), 429 (too many attempts) or 503 (Turnstile couldn't be reached, or couldn't check the token).

## `POST /api/auth/logout`

Takes no body. Clears the session cookie, and responds `{"ok": true}`. There's nothing to revoke on the server: the
session is only in the cookie. The team member's connections stay (see [Sessions](#sessions)).

## `GET /api/auth/invite`

| Query parameter | |
|---|---|
| `token` | From the link the invite emailed |

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `email` | string | The email the invite is for, as it was first invited (see [Invites](#invites)) |

Gives the address the invite `token` is for, while it can be used (see [Invites](#invites)), and changes nothing: the
invite can still be accepted. Fails with 400: a missing `token`, or an invite that can't be used, whose error, unlike
the other's, has `invalidInvite` set to `true`, as that of
[`POST /api/auth/accept-invite`](#post-apiauthaccept-invite) does.

## `POST /api/auth/accept-invite`

| Request field | Type | |
|---|---|---|
| `token` | string | From the link the invite emailed |
| `password` | string | At least 8 characters |

Sets the password of the team member `token` invites, and responds `{"ok": true}`. The invite can't be used again, and
their logged-in sessions, connections and tokens to publish on RA end, e.g. when the invite resets their password. It
also clears the session cookie, as logging out does, so that whoever accepts it in someone else's browser, e.g. that of
the team member who sent the invite, then logs in as themselves; the team member who was logged in there stays logged in
in other browsers. Fails with 400, which changes nothing: missing fields, a password that's too short, or an invite that can't
be used (see [Invites](#invites)), whose error, unlike the others, has `invalidInvite` set to `true`.

## `GET /api/admin/me`

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `id` | string | The logged-in team member's id |
| `email` | string | The logged-in team member's email |
| `role` | `"admin"`, `"staff"` or `"resident"` | The logged-in team member's role, as it is now (see [Roles](#roles)) |

Tells whether there's a session, and whose.

## `POST /api/admin/invite`

| Request field | Type | |
|---|---|---|
| `email` | string | Who to invite: an email address like an artist's (see [Profiles](artists.md#profiles)), up to 200 characters. It's trimmed |
| `role` | `"admin"`, `"staff"` or `"resident"` | The role they'll have (see [Roles](#roles)) |

Emails an invite to `email` (see [Invites](#invites)), and responds `{"ok": true}`. Fails with 400 (an `email` that
isn't such an address, or a `role` that isn't one of these), 409 (already that of a team member who accepted their
invite) or 500 (the server isn't set up to send email). An email that fails to send is only logged.

## `GET /api/admin/team-members`

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `total` | number | How many team members `teamMembers` has (see [Conventions](README.md#conventions)) |
| `teamMembers` | list of team members | By email |

A team member has:

| Field | Type | |
|---|---|---|
| `id` | string | |
| `email` | string | |
| `role` | `"admin"`, `"staff"` or `"resident"` | Their role, which they have once they accept their invite (see [Roles](#roles)) |
| `status` | `"active"`, `"invited"` or `"expired"` | Active once they've chosen their password, and until then, invited while their invite lasts |
| `inviteExpiresAt` | string or null | When their invite expires, while they're invited |
| `invitedBy` | string or null | The email of the team member who invited them. Null when they were created with `tools/create-admin`, or before that was known |
| `createdAt` | string | When they were invited |
| `you` | boolean | Whether this is the team member who asks |

## `DELETE /api/admin/team-members/:id`

Revokes the team member, and responds `{"ok": true}`: they can't log in anymore, their logged-in sessions, connections
and tokens to publish on RA end (see [Publishing on RA](ra-publication.md)), the links of their calendars stop working
(see [The team's calendars](team-calendars.md)), and they're taken from the assignees of their sessions (see
[Assignees, in Sessions](sessions.md#assignees)). For a team member who hasn't accepted their invite, this cancels it.
Fails with 404 (no such team member) or 409 (the team member who asks).

## `PUT /api/admin/team-members/:id/role`

| Request field | Type | |
|---|---|---|
| `role` | `"admin"`, `"staff"` or `"resident"` | Their new role |

Changes a team member's role, whether they've accepted their invite or not, which takes effect right away (see
[Roles](#roles)), and ends their connections, and the codes they were given that weren't exchanged yet, that hold a
scope the new role can't grant (see [Scopes, in OAuth](oauth.md#scopes)).

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `teamMember` | team member | The team member, as [`GET /api/admin/team-members`](#get-apiadminteam-members) gives them |

Fails with 400 (a `role` that isn't one of these), 404 (no such team member) or 409 (the team member who asks).
