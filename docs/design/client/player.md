# Player

All pages share a single audio player, a black bar fixed at the bottom of the screen, which plays the radio (see
[Radio](../server/radio.md)). Since the app is a single-page application, it keeps playing while visitors move from
page to page. The radio is called "en ondes" everywhere on the site.

## Playing the radio

The player plays what's on air on the rotation of sets (see
[The rotation of sets](../server/radio.md#the-rotation-of-sets)), at the same position as every other listener: the sets
of the rotation can't be played on their own, from their start. The radio can be paused and played again from the player
or from the system's own controls (e.g. its media keys, or AirPods taken out and put back in), which show the artist,
except while the radio is heard from the radio's picture (see [Sound and picture](#sound-and-picture)): playing it
again joins the radio where it's at by then, rather than where it was paused. When the set it plays ends, it
goes on with the one on air by then. Pressing play doesn't wait for the server to say what's on air, since Safari only
starts sound in answer to a click: it plays what the page last heard was on air, unless that has ended by the browser's
clock, in which case it asks the server first.

The sets are streamed from SoundCloud, in HLS. Browsers that can't play HLS themselves (e.g. Firefox) play it through a
library, which only they load. The player gets the stream of the set on air ahead of time, so that pressing play can
start it right away. When a stream stops working, e.g. because its address expired, the player asks for it again and
picks up where the radio is at. If that keeps failing, or if the browser refuses to play, the player stops.

When the radio is off air (see below for when it is), the bar doesn't show, and the navigation bar's button reads
"hors ondes" and can't be clicked, unless a set is still playing.

### Sound and picture

The radio is heard from SoundCloud, or, while the radio's picture is on, from the picture's own video (see
[The radio's picture](home.md#the-radios-picture)), never both at once. The bar and the navigation bar's button play,
pause and show the radio whichever it's heard from, and the volume is the video's too. The picture goes on from page to
page (see [The floating picture](home.md#the-floating-picture)). Pausing or stopping the radio, from anywhere, turns the
picture off, and so does the floating picture's « × », which leaves the radio playing, from SoundCloud.

Both join the radio where it's at by the clock. While the video is heard, SoundCloud's stream keeps playing, silent, so
that its sound comes back at once when the video stops being heard, and it follows the video's sound, so that it picks
up from the same point rather than jumping: it's put there once the video plays, which isn't heard, then again when it's
more than 0.3 seconds away, at most every 5 seconds. Once heard again, it's only put back where the radio is if it's
more than 2 seconds away. While the video is heard, the stream stopping working doesn't stop the radio: the player asks
for it again once it's to be heard. The bar then shows the radio waiting for the network when the video does, rather
than when SoundCloud's stream does.

While the video is heard, the browser can give the system's controls to YouTube's player, which then shows the video's
own title: pausing the video from them pauses the radio, as pausing it from YouTube's player does.

### Asking what's on air

The player asks what's on air when the page loads, then every 30 seconds, and shortly after the set on air ends, though
never sooner than 10 seconds after its last answer, so that a browser whose clock is ahead doesn't ask again and again.
A set that ends while it plays only makes it ask, within the same limit. While the tab is hidden and the radio isn't
playing, it doesn't ask: it asks once the tab is shown again, or the radio is played, if it was due to ask meanwhile.

It's a radio, so what's on air takes over right away. When the server says another set is on air, or the same set from
another start, the radio, if it plays or is about to, cuts to it, where it's at, rather than finishing what it plays.
When it's the same set, what the player shows of it is updated, e.g. a performer's new name, without stopping the sound.
When the server says the radio is off air, it is, and the player stops. When the server can't be asked, it goes on with
what it last heard until that set ends by the browser's clock, and the radio is off air only from then on.

### The set on air

The artist is the names of the set's performers, in order, separated by " / ", or its session's title when it has no
performers anymore. The event is its session's title, for a takeover only. The date is its session's day, in Québec
time.

## The bar

The bar is a single row, from left to right: the play/pause button, "● en ondes", the artist, the event, if the set has
one (e.g. "qrtz takeover", in a box), a waveform, "rediffusion · " and the date of the session (e.g.
"rediffusion · 19 avril 2026"), and the volume. Its text is in the site's monospace font, except for the artist, in
bold Helvetica. There's no cover and no progress bar. The waveform isn't drawn from the sound: it's a shape of its own
for each set, which scrolls to the left while the radio plays, and stands still, in grey, while it doesn't.

The volume is a speaker button, which mutes or unmutes the sound, and a slider. Its icon shows the level (one or two
waves) or that the sound is muted. Unmuting after sliding the volume down to zero sets it back to half. The browser
remembers the volume for the next visit.

On narrow screens like phones, the bar shows "● en ondes" and the artist, with "rediffusion · " and the date under
them, without the event or the waveform, so that the artist has room, and without the volume: the device's own buttons
set it (and iOS ignores the volume a page sets).

## Navigation bar button

The navigation bar has an "● en ondes · artiste" button, showing who's on air (in lowercase, like the rest of the
navigation bar), which plays or pauses the radio from any page. Where the navigation bar is short of room for it,
between the width at which its links fit on one line and the width at which the whole button fits too, it's only the
red dot (still named in full for screen readers). On phones, it only shows "● en ondes".

## Endpoints

- `GET /api/on-air?upcoming=0`, for what's on air, and `GET /api/radio/sets/:id/stream`, for where to play it from.
