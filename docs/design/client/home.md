# Home

This page is the radio's home page. From top to bottom, it shows the pieces below. The radio's picture and the Discord
chat used to be a single custom-built widget (a static HTML/JS page hosted externally, on Cloudflare R2, embedded as an
iframe), whose look they keep.

- **Rotation banner**: lists the artists of the radio's rotation of sets (see [Radio](../server/radio.md)), from the set
  on air and once per set, named as the player names them (see [Player](player.md#the-set-on-air)), scrolling from
  right to left in a loop, except for visitors who asked for less motion. It goes on during a live, since the rotation
  goes on underneath (see [The live, in Radio](../server/radio.md#the-live)). The rotation is read each time the page is
  shown. The banner's band shows, empty, while it's read, and goes away if the radio is off air, or if the rotation
  can't be read.
- **The radio's picture**: the video of the set the radio plays, as if the radio were streamed, or of the live (see
  below).
- **Discord chat**: an embedded WidgetBot widget showing a specific text channel from Parking Radio's Discord
  server, letting visitors follow and join the conversation without leaving the site.

## The radio's picture

The box shows the radio's picture (see [States, in Player](player.md#states)). It looks like a stream, not a video:
visitors can't seek it or see how far it is, since YouTube's controls, its keyboard shortcuts and its fullscreen button
are hidden, and clicking it, which pauses it, stops the radio (see [Player](player.md#a-set-with-the-picture-on)). The
box is of the 16:9 format, the page's whole width, but at least 200 px high, which YouTube asks of its players. For
now, the navigation bar and the player's bar can cover part of it, e.g. the player's bar its bottom on most computers'
screens, and the box scrolls under them like the rest of the page.

What the box shows:

- Until the page knows what's on air: nothing, in the box's dark background.
- Off air: « hors ondes ».
- While the picture shows, docked: YouTube's player, and nothing else: the page draws nothing over it but the bars (see
  above) and the navigation bar's menu, once it's opened.
- Otherwise, i.e. while the picture is off, floats, or has nothing to show, including while the player holds a set from
  Archives, which isn't the radio: the cover of the set, its `cover` (see
  [Covers, in Sessions](../server/sessions.md#covers)), or the live's, its thumbnail on YouTube, or, for a set without
  one, only the box's dark background. It's a button, which turns the picture on (see [Player](player.md#transitions)),
  while the picture is off and its video is ready (see [Invariants, in Player](player.md#invariants)).

### The floating picture

While the picture shows, it's docked in the home page's box while more than half of the box is on screen, between the
navigation bar and the player's bar, and otherwise floats: it's in a small box of its own over the page, which follows
the visitor from page to page. The video goes on from one to the other as it was, without starting again.

The floating picture's video is 356 × 200 px, or on narrow screens like phones, as wide as the screen leaves room for,
8 px from either side, and 200 px high. Above it is a slim bar, which drags it, with « × », which stops the radio, as
pausing it does.

It starts at the bottom right of the screen, above the player's bar. It can be dragged anywhere on the screen, with the
mouse or a finger, but stays 8 px clear of the screen's edges, of the player's bar, and of the navigation bar where it
stays on screen. The browser remembers where it was put, as it does the volume, and keeps it in the same place relative
to the screen when the window changes size. What covers the whole screen on purpose, like the menu's drawer on phones
or the Synth Meetups lightbox, covers it while it's open.

## Endpoints

- `GET /api/on-air`, for the rotation banner. The radio's picture shows what the player knows of what's on air (see
  [Player](player.md#asking-whats-on-air)), and asks nothing of its own.

The radio's picture also loads YouTube's IFrame Player API from `www.youtube.com` and YouTube's player from
`www.youtube-nocookie.com`, once it's made (see [Invariants, in Player](player.md#invariants)), and the sets' covers
from where their `cover` says, and the lives' from `i.ytimg.com`.
