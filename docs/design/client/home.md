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
pause it, seek it or see how far it is, since YouTube's controls, its keyboard shortcuts and its fullscreen button are
hidden. It's in a box of the 16:9 format, but at least 200 px high, which YouTube asks of its players.

The radio is heard in one of three ways: not at all (it's stopped), from SoundCloud (the sound only), or from the
video, while the picture is on. YouTube doesn't let a video be shown with another sound than its own, so while the
picture plays, the radio's sound is the video's, and never both at once (see [Player](player.md#sound-and-picture)).

What the box shows:

- Until the page knows what's on air: nothing, in the box's dark background.
- Off air: « hors ondes ».
- While the picture is off: the set's cover, the video's thumbnail on YouTube, with a play button. Clicking it turns the
  picture on.
- While the picture is on: YouTube's player, and nothing else: nothing is ever drawn over it, as YouTube's terms say.
  Before the point of the set at which its video starts, after its video has ended, or when YouTube can't play it, e.g.
  because it was deleted or made private, it's the set's cover again, in place of the player, until the video starts or
  the next set does.

Under the box, « voir l'image », or « masquer l'image » while the picture is on, turns it on or off. Turning it on while
the radio is stopped also plays the radio, from the video. Then:

- The video joins the radio where it's at, with its sound, and the radio's sound from SoundCloud stops once the video
  plays. Turning the picture off stops the video, and the radio's sound picks up from SoundCloud, where the radio is.
- Pausing or stopping the radio from anywhere else, e.g. the player's bar, the navigation bar's button or the system's
  controls, turns the picture off too: the picture is only ever on while the radio plays.
- The video pausing otherwise, e.g. because the visitor clicked YouTube's player, turns the picture off and stops the
  radio. So does a visitor playing another video from YouTube's player, e.g. one it suggests once the video ends: they've
  taken the player over.
- When another set goes on air, the picture cuts to its video, with its sound, where the radio is.
- The video is kept where the radio is: when it's more than 2 seconds away, e.g. because it waited for the network, it's
  put back there, at most once every 10 seconds, so that the sound doesn't keep jumping.
- Leaving the page turns the picture off, and the radio goes on from SoundCloud.

When the video can't play with its sound, the radio is heard from SoundCloud meanwhile, and the picture waits: the box
shows YouTube's player, with the video ready at the radio's position and YouTube's own play button, and under the box,
« Écouter le stream. ». Clicking that play button plays the video, with its sound, where the radio is. That happens:

- when the browser doesn't let the page start a video with its sound on its own, as Safari does: only a click in
  YouTube's player starts it;
- when less than half of the player is on screen, since YouTube doesn't let a page start a video until more than half of
  it is: the page starts it once it is, e.g. once the visitor scrolls back to it;
- while the tab is hidden, since YouTube doesn't let a video play where it can't be seen: the page starts it again once
  the tab is shown.

## Endpoints

- `GET /api/on-air`, for the rotation banner. The radio's picture shows what the player knows of what's on air (see
  [Player](player.md#asking-whats-on-air)), and asks nothing of its own.

The radio's picture also loads YouTube's IFrame Player API from `www.youtube.com`, YouTube's player from
`www.youtube-nocookie.com`, and the covers from `i.ytimg.com`.
