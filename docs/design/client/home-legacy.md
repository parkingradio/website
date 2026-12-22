# Home (legacy)

The version of [Home](home.md) shown while the `nouvel-accueil` feature flag is off (see
[Features](../server/features.md)). Until it knows whether the flag is on, the page shows nothing (see [Home](home.md)).

From top to bottom, it shows the pieces below. The radio's picture and the Discord chat used to be a single
custom-built widget (a static HTML/JS page hosted externally, on Cloudflare R2, embedded as an iframe), whose look they
keep.

- **Rotation banner**: lists the artists of the radio's rotation of sets (see [Radio](../server/radio.md)), from the set
  on air and once per set, named as the player names them (see [Player](player.md#the-set-on-air)), scrolling from
  right to left in a loop, except for visitors who asked for less motion. It goes on during a live, since the rotation
  goes on underneath (see [The live, in Radio](../server/radio.md#the-live)). The rotation is read each time the page is
  shown. The banner's band shows, empty, while it's read, and goes away if the radio is off air, or if the rotation
  can't be read.
- **The radio's picture**: as in [Home](home.md#the-radios-picture), except for its box, below.
- **Discord chat**: an embedded WidgetBot widget showing a specific text channel from Parking Radio's Discord
  server, letting visitors follow and join the conversation without leaving the site.

## The radio's picture's box

The box is of the 16:9 format, the page's whole width, but at least 200 px high, which YouTube asks of its players. For
now, the navigation bar and the player's bar can cover part of it, e.g. the player's bar its bottom on most computers'
screens, and the box scrolls under them like the rest of the page.

## Endpoints

- `GET /api/on-air`, for the rotation banner. The radio's picture is as in [Home](home.md#endpoints).
