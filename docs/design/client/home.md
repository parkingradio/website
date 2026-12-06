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

The radio's picture is the video on YouTube of the set the radio plays, or else of the set on air (see
[The rotation of sets](../server/radio.md#the-rotation-of-sets)), at the radio's position: the set's position by the
clock (see [Player](player.md#playing-the-radio)), plus where its track starts in its video (see
[`GET /api/on-air`](../server/radio.md#get-apion-airupcomingn)). During a live, it's the live's video, at its live point
(see [The live, in Player](player.md#the-live)). It looks like a stream, not a video: visitors can't seek it or see how
far it is, since YouTube's controls, its keyboard shortcuts and its fullscreen button are hidden, and clicking it, which
pauses it, stops the radio (see below). It's in a box of the 16:9 format, the page's whole width, but at least 200 px
high, which YouTube asks of its players. For now, the navigation bar and the player's bar can cover part of it, e.g.
the player's bar its bottom on most computers' screens, and the box scrolls under them like the rest of the page. It
can also float, and follow the visitor from page to page (see [The floating picture](#the-floating-picture)).

The radio is heard from one source at a time: from SoundCloud, or from the video, with its own sound, while the picture
is on and YouTube's player shows (see [Player](player.md#sound-and-picture)).

What the box shows:

- Until the page knows what's on air: nothing, in the box's dark background.
- Off air: « hors ondes ».
- While YouTube's player isn't shown: the set's cover, the video's thumbnail on YouTube, or the live's. The cover is a
  play button while the picture is off, once YouTube's player has loaded with the set's video, and while the video has
  something to show at this point of the set: from the point at which it starts, until the set ends by the clock. During
  a live, it's a play button while the picture is off, once YouTube's player has loaded with the live. YouTube's player
  loads with the home page, or on any page during a live, so that a click on the cover starts the video at once, which
  iPhones require. Until then, or when YouTube can't play the video, the cover isn't a button, and the radio plays from
  the player's bar, except a live, which can't be played then.
- While YouTube's player shows: the player, and nothing else in the box: the page draws nothing over it, but the bars
  (see above) and the navigation bar's menu, once it's opened. While it floats, the box shows the set's cover.

Clicking the cover turns the picture on, and plays the radio from the video, where the radio is. SoundCloud stops first
if it was playing: the radio is never heard from both, and there can be a short silence when it goes from one to the
other. Then:

- While the video has nothing to show at this point of the set (before the point at which it starts, or once it has
  ended), the radio is heard from SoundCloud, the box shows the cover and nothing floats, until the video can show
  again, e.g. at its start or with the next set's video, which the radio goes back to by itself.
- When another set goes on air, the picture cuts to its video, with its sound, where the radio is.
- A set's video is kept where the radio is: when it plays more than 2 seconds away, e.g. once it has waited for the
  network, it's put back there, at most once every 10 seconds, so that the sound doesn't keep jumping.

The picture turns off:

- when the radio is paused or stopped from anywhere: the player's bar, the system's controls, the floating picture's
  « × », or YouTube's player (a click in it pauses the video). So does a visitor playing another video from YouTube's
  player, e.g. one it suggests once the video ends: they've taken the player over;
- when the page is hidden, e.g. for another tab or app, or once the phone locks: YouTube doesn't let a video play where
  it can't be seen. The radio goes on from SoundCloud, and coming back shows the cover. A live goes on instead (see
  [The live, in Player](player.md#the-live));
- when YouTube doesn't play the video: it was deleted or made private, the browser doesn't let it play, or only without
  its sound while the radio isn't muted, or it hasn't played within 10 seconds of being asked to. The radio goes on from
  SoundCloud, or stops during a live.

Paused or stopped, the radio plays again from SoundCloud, with the cover in the box, except a live, which plays again
from the picture (see [The live, in Player](player.md#the-live)).

### The floating picture

While YouTube's player shows, on any page but the home page, or on the home page while less than half of the box is on
screen, between the navigation bar and the player's bar, it floats: it's in a small box of its own over the page, which
follows the visitor from page to page, and goes back into the home page's box once more than half of that box is on
screen again. The video goes on from one to the other as it was, without starting again. It never floats while the
picture is off, nor while YouTube's player isn't shown (see above): it floats again once YouTube's player shows again,
e.g. with the next set's video.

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
`www.youtube-nocookie.com`, once the home page shows, or on any page while the channel is live, and the covers from
`i.ytimg.com`.
