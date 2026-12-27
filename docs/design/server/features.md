# Features

Feature flags are switches that the team turns on and off, to change what the site does without deploying it again.
They're meant for going back to the old version of something if the new one has a problem.

## Flags

Every flag is off until an admin turns it on, so that a flag can be deployed without changing anything until then.
Pages read the flags in the `features` field of [`GET /api/config`](README.md#get-apiconfig), and behave as if a flag
were off when they can't know whether it's on (see [Feature flags](../client/architecture.md#feature-flags)). For that
reason, "off" always has to be the safe option: the old version, or the one that relies the least on our own server.

The flags, in the order `GET /api/admin/features` returns them, are (`FEATURES` in `server/src/features/store.ts`):

| Id | What it switches on |
|---|---|
| `nouvelle-programmation` | [Programmation](../client/programmation.md), with its search, its categories, "cette semaine", a compact list and a calendar, rather than [Programmation (legacy)](../client/programmation-legacy.md) |
| `nouvelles-archives` | [Archives](../client/archives.md), the recorded sets, which the site's player plays, with or without their video, with their links to SoundCloud, a search, genres, "℗picks", a list and a grid, rather than [Archives (legacy)](../client/archives-legacy.md), SoundCloud's player |
| `nouvel-accueil` | [Home](../client/home.md), with the rotation's artists in a black band, the radio's picture and the chat side by side, « Aujourd'hui », the rotation's sets of the next 24 hours, ℗picks, the week's staff picks, which the site's player plays, and links to À propos and Appliquer, rather than [Home (legacy)](../client/home-legacy.md) |
| `nouveau-menu` | The [navigation bar](../client/architecture.md#navigation-bar) in a single row, with the links in the middle, [À propos](../client/a-propos.md) among them, and on narrow screens a numbered full-screen menu, rather than [Navigation bar (legacy)](../client/navigation-bar-legacy.md) |

Retiring a flag takes moving it from this list to the retired flags below, removing it from `FEATURES` and from the
admin pages (see [Configuration](../client/admin/configuration.md#features)), and deleting what was saved for it, with a
migration. The server ignores what's saved for flags that aren't listed. A retired flag's id isn't reused: an older
image deployed again (see [Database migrations](../../deployment.md#database-migrations)), or a database restored from
an older backup, would read what was saved for one of the two flags as the other's.

The retired flags are `evenements-publics`, `nouveau-formulaire-candidature`, `nouveau-lecteur` and `rotation-de-sets`.

## `GET /api/admin/features`

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `total` | number | How many flags `features` has (see [Conventions](README.md#conventions)) |
| `features` | list of flags | Every flag, in the order of the list above. See below |

Each flag:

| Field | Type | |
|---|---|---|
| `id` | string | E.g. `"some-flag"` |
| `enabled` | boolean | Whether it's on |
| `updatedBy`, `updatedAt` | string or null | Who last turned it on or off (a team member's email), and when |

## `PUT /api/admin/features/:id`

| Request field | Type | |
|---|---|---|
| `enabled` | boolean | Whether to turn it on or off |

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `feature` | flag | The flag, like in `GET /api/admin/features` |

Turns the flag on or off. Fails with 400 if `enabled` isn't a boolean, or 404 if there's no such flag, including one
that was retired.
