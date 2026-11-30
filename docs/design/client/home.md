# Home

This page is the radio's home page. From top to bottom, it shows the pieces below. The radio's picture and the Discord
chat used to be a single custom-built widget (a static HTML/JS page hosted externally, on Cloudflare R2, embedded as an
iframe), whose look they keep.

- **Rotation banner**: lists the artists of the radio's rotation of sets (see [Radio](../server/radio.md)), from the set
  on air and once per set, named as the player names them (see [Player](player.md#the-set-on-air)), scrolling from
  right to left in a loop. The rotation is read each time the page is shown. The banner's band shows, empty, while it's
  read, and goes away if the radio is off air, or if the rotation can't be read.
- **The radio's picture**: the video of the set the radio plays, as if the radio were streamed (see below).
- **Discord chat**: an embedded WidgetBot widget showing a specific text channel from Parking Radio's Discord
  server, letting visitors follow and join the conversation without leaving the site.

## The radio's picture

The radio's picture is the video on YouTube of the set the radio plays, or else of the set on air (see
[The rotation of sets](../server/radio.md#the-rotation-of-sets)), at the radio's position: the set's position by the
clock (see [Player](player.md#playing-the-radio)), plus where its track starts in its video (see
[`GET /api/on-air`](../server/radio.md#get-apion-airupcomingn)). It looks like a stream, not a video: visitors can't
seek it or see how far it is, since YouTube's controls, its keyboard shortcuts and its fullscreen button are hidden, and
clicking it, which pauses it, stops the radio (see below). It's in a box of the 16:9 format, the page's whole width,
but at least 200 px high, which YouTube asks of its players. For now, the navigation bar and the player's bar can cover
part of it, e.g. the player's bar its bottom on most computers' screens, and the box scrolls under them like the rest
of the page. While YouTube's player shows, it follows the visitor: on any other page, or while less than half of the box
is on screen, between the navigation bar and the player's bar, it floats (see
[The floating picture](#the-floating-picture)).

The radio is heard in one of three ways: not at all (it's stopped), from SoundCloud (the sound only), or from the
video, while the picture is on. YouTube doesn't let a video be shown with another sound than its own, so while the
picture plays, the radio's sound is the video's, and never both at once (see [Player](player.md#sound-and-picture)).

What the box shows:

- Until the page knows what's on air: nothing, in the box's dark background.
- Off air: « hors ondes ».
- While the picture is off: the set's cover, the video's thumbnail on YouTube, with a play button.
- While the picture is on: YouTube's player, and nothing else in the box: the page draws nothing over it, but the bars
  (see above) and the navigation bar's menu, once it's opened. While it floats, the box shows the set's cover. Before
  the point of the set at which its video starts, after its video has ended, when YouTube can't play it, e.g. because it
  was deleted or made private, or while YouTube's player hasn't loaded after 4 seconds, e.g. because an ad blocker
  blocks it, it's the set's cover again, in place of the player, until the video starts or the next set does.

Clicking the cover turns the picture on, and also plays the radio if it's stopped, from the video. Nothing turns it off
on its own: it goes off with the radio, as below, or with the floating picture's « × ». Then:

- The video joins the radio where it's at, and its sound comes up as the radio's sound from SoundCloud goes silent,
  once the video plays: until then, it plays silently, so that both aren't heard at once, where the browser lets the
  page set the video's volume (iOS doesn't).
- Pausing or stopping the radio from anywhere, e.g. the player's bar, the navigation bar's button or the system's
  controls, turns the picture off: the picture is only ever on while the radio plays. Playing the radio again from them
  plays it from SoundCloud, with the cover in the box.
- The video pausing otherwise, e.g. because the visitor clicked YouTube's player, turns the picture off and stops the
  radio. So does a visitor playing another video from YouTube's player, e.g. one it suggests once the video ends: they've
  taken the player over.
- When another set goes on air, the picture cuts to its video, with its sound, where the radio is.
- The video is kept where the radio is: when it plays more than 2 seconds away, e.g. once it has waited for the network,
  it's put back there, at most once every 10 seconds, so that the sound doesn't keep jumping.
- Leaving the page, or scrolling the box away, doesn't stop the video: it floats, as it was.

When the video can't play with its sound, the radio is heard from SoundCloud meanwhile, and the picture waits: the box
shows YouTube's player, with the video ready at the radio's position and YouTube's own play button, and under the box,
or in the floating picture's bar, « Écouter le stream. ». Clicking that play button plays the video, with its sound,
where the radio is. That happens:

- when the browser doesn't let the page start a video with its sound on its own, as browsers can, depending on their
  settings: only a click in YouTube's player starts it;
- while the tab is hidden, since YouTube doesn't let a video play where it can't be seen: the page starts it again once
  the tab is shown.

### The floating picture

While YouTube's player shows, on any page but the home page, or on the home page while less than half of the box is on
screen, it floats: it's in a small box of its own over the page, which follows the visitor from page to page, and goes
back into the home page's box once more than half of that box is on screen again. The video goes on from one to the
other as it was, without starting again. It never floats while the picture is off, nor while the set's cover would
show in place of YouTube's player (see above): it floats again once YouTube's player shows again, e.g. with the next
set's video.

The floating picture's video is 356 × 200 px, or on narrow screens like phones, as wide as the screen leaves room for,
8 px from either side, and 200 px high. Above it, a slim bar holds a handle, to move it, and « × », which turns the
picture off: the radio goes on from SoundCloud.

It starts at the bottom right of the screen, above the player's bar. It can be dragged anywhere on the screen by its
bar, with the mouse or a finger, but stays 8 px clear of the screen's edges, of the player's bar, and of the navigation
bar where it stays on screen. The browser remembers where it was put, as it does the volume, and keeps it in the same
place relative to the screen when the window changes size. What covers the whole screen on purpose, like the menu's
drawer on phones or the Synth Meetups lightbox, covers it while it's open.

## Endpoints

- `GET /api/on-air`, for the rotation banner. The radio's picture shows what the player knows of what's on air (see
  [Player](player.md#asking-whats-on-air)), and asks nothing of its own.

The radio's picture also loads YouTube's IFrame Player API from `www.youtube.com`, YouTube's player from
`www.youtube-nocookie.com`, and the covers from `i.ytimg.com`.
