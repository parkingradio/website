# Player

All pages share a single audio player, a black bar fixed at the bottom of the screen, which plays the radio (see
[Radio](../server/radio.md)). Since the app is a single-page application, it keeps playing while visitors move from
page to page.

## Playing the radio

The player plays what's on air on the rotation of sets (see
[The rotation of sets](../server/radio.md#the-rotation-of-sets)), at the same position as every other listener: the sets
of the rotation can't be played on their own, from their start. During a live, it plays the live instead (see
[The live](#the-live)). The radio can be paused and played again from the player or from the system's own controls (e.g.
its media keys, or AirPods taken out and put back in), which show the artist, or the live's title, except while the
radio is heard from the radio's picture (see [Sound and picture](#sound-and-picture)): playing it again joins the radio
where it's at by then, rather than where it was paused. When the set it plays ends, it goes on with the one on air by
then. Pressing play doesn't wait for the server to say what's on air, since Safari only starts sound in answer to a
click: it plays what the page last heard was on air, unless that has ended by the browser's clock, in which case it asks
the server first.

The sets are streamed from SoundCloud, in HLS. Browsers that can't play HLS themselves (e.g. Firefox) play it through a
library, which only they load. The player gets the stream of the set on air ahead of time, so that pressing play can
start it right away. When a stream stops working, e.g. because its address expired, the player asks for it again and
picks up where the radio is at. If that keeps failing, or if the browser refuses to play, the player stops.

When the radio is off air, i.e. there's no live and the rotation is off air (see below for when it is), unless a set is
still playing, the bar only says "● hors ondes", with a grey dot, and its play button greyed out, as it can't be
pressed.

### Sound and picture

The radio is heard from SoundCloud, or, while the radio's picture is on and its player shows (see
[The radio's picture](home.md#the-radios-picture)), from the picture's own video, never both at once, and a live only
from the picture (see [The live](#the-live)). Whichever takes over starts where the radio is by the clock, once the
other has stopped, so there can be a short silence. The bar plays, pauses and shows the radio whichever it's heard from,
and shows it waiting for the network when the video does; the volume is the video's too. The picture goes on from page
to page (see [The floating picture](home.md#the-floating-picture)). Pausing or stopping the radio from anywhere turns
the picture off, the floating picture's « × » included.

While the video is heard, the browser can give the system's controls to YouTube's player, which then shows the video's
own title: pausing the video from them pauses the radio, as pausing it from YouTube's player does. Once the picture is
off, they show the radio again.

### The live

While the server says that the YouTube channel is live (see [The live, in Radio](../server/radio.md#the-live)), the live
is on the radio, rather than the rotation, which the player then doesn't play. YouTube doesn't let a video's sound be
played without its picture, so a live is only ever heard from the radio's picture, at its live point, never from
SoundCloud: playing the live turns the picture on, and the live shows in the home page's box, or floats (see
[The floating picture](home.md#the-floating-picture)). YouTube's player is made on any page as soon as there's a live,
unseen, with the live ready to start, so that pressing play starts it at once, which iPhones require: until it's ready,
e.g. while YouTube's player loads, or if YouTube can't be loaded, play can't be pressed.

- When a live starts while the radio plays from SoundCloud, or is about to, e.g. just after play was pressed, SoundCloud
  stops, and the page tries to start the live without a click: YouTube's player shows first, docked in the home page's
  box while more than half of it is on screen, or else floating, and only then is the live played, with its sound. When
  YouTube doesn't play it, e.g. because the browser only lets it play with its sound after a click, the radio stops, and
  pressing play, or the cover (see [The radio's picture](home.md#the-radios-picture)), starts it.
- When the home page is loaded during a live, that live starts on its own, muted, once it can start docked in the page's
  box (see [The floating picture](home.md#the-floating-picture)), unless the visitor asked for less motion, or has played
  the radio or navigated before then. Only the live on air as the page loads starts so. Muted, it plays as the live
  otherwise does, except that the radio stops once it ends, unless its sound was turned on from the bar (see
  [The bar](#the-bar)). When the browser doesn't let it play even muted, the radio stays stopped, with the live's cover
  in the box.
- When a live starts while the radio is heard from the picture, the picture cuts to the live, with its sound, as it does
  to another set, and so it does when another live becomes the live, e.g. one that started later.
- When a live starts while the radio is paused or stopped, it stays so, and the paused set's stream is dropped, so that
  the system's controls can't play the rotation again.
- Pausing the live, from anywhere, stops it: playing it again joins it at its live point. YouTube's player stopping on
  its own, e.g. once the live has ended, stops the radio too, and the player asks the server what's on air, as it does
  once a set ends.
- While the page is hidden, e.g. for another tab or app, or once the phone locks, the page goes on playing the live,
  rather than turning the picture off as it does for a set's video, and a live that starts then is started all the same,
  as above. When the browser pauses it, or doesn't play it, the radio stops, as with any other pause.
- When the live ends while it plays, the radio goes on with the set on air, as when another set goes on air: from its
  video, with its sound, or from SoundCloud while the video has nothing to show, unless it started muted and still is
  (see above). It stops when the rotation is off air.

### Asking what's on air

The player asks what's on air when the page loads, then every 30 seconds, and shortly after the set on air ends, though
never sooner than 10 seconds after its last answer, so that a browser whose clock is ahead doesn't ask again and again.
A set that ends while it plays only makes it ask, within the same limit. While the tab is hidden and the radio isn't
playing, it doesn't ask: it asks once the tab is shown again, or the radio is played, if it was due to ask meanwhile.

It's a radio, so what's on air takes over right away. When the server says another set is on air, or the same set from
another start, the radio, if it plays or is about to, cuts to it, where it's at, rather than finishing what it plays.
When it's the same set, what the player shows of it is updated, e.g. a performer's new name, without stopping the sound.
When the server says the radio is off air, it is, and the player stops. When the server can't be asked, it goes on with
what it last heard until that set ends by the browser's clock, and the radio is off air only from then on, while a live
it last heard of goes on.

### The set on air

The artist is the names of the set's performers, in order, separated by " / ", or its session's title when it has no
performers anymore. The event is its session's title, for a takeover only. The date is its session's day, in Québec
time.

## The bar

The bar is on every page, always: until the page knows what's on air, it shows empty, hidden from screen readers, so
that nothing moves once it knows.

The bar is a single row, from left to right: the play/pause button, "● rediffusion", since the rotation's sets were
recorded before, the artist, the event, if the set has one (e.g. "qrtz takeover", in a box), a waveform, the date of the
session (e.g. "19 avril 2026"), and the volume. During a live, it's "● live", the live's title on YouTube in place of
the artist, without an event, and when the live started, in Québec time, in place of the date (e.g. "depuis 21 h 04").
Its text is in the site's monospace font, except for the artist, or the live's title, in bold Helvetica. There's no
cover and no progress bar. The waveform isn't drawn from the sound: it's a shape of its own for each set and each live,
which scrolls to the left while the radio plays, and stands still, in grey, while it doesn't. It doesn't scroll for
visitors who asked for less motion.

The volume is a speaker button, which mutes or unmutes the sound, and a slider. Its icon shows the level (one or two
waves) or that the sound is muted. Unmuting after sliding the volume down to zero sets it back to half. The browser
remembers the volume for the next visit. A live that starts muted as the home page loads shows muted, without changing
the volume the browser remembers: turning the sound on from the bar keeps the volume it's set to, and pausing or stopping
the radio goes back to the one the browser remembers.

On narrow screens like phones, the bar shows "● rediffusion" and the artist, with the date under them, or during a live,
"● live" and its title, with when it started under them, without the event or the waveform, so that the artist has room,
and of the volume, only the speaker button: the device's own buttons set the volume (and iOS ignores the volume a page
sets), but not whether the radio is muted.

## Endpoints

- `GET /api/on-air?upcoming=0`, for what's on air, the live included, and `GET /api/radio/sets/:id/stream`, for where to
  play it from.
