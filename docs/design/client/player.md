# Player

All pages share a single audio player, a black bar fixed at the bottom of the screen, which plays the radio (see
[Radio](../server/radio.md)). Since the app is a single-page application, it keeps playing while visitors move from
page to page. Its states, and what changes them, are below: the rest of this document, and the pages', use their words.

## States

- **On air**, as the server says (see [Asking what's on air](#asking-whats-on-air)): a **set** of the rotation (see
  [The rotation of sets](../server/radio.md#the-rotation-of-sets)), the **live**, while the YouTube channel is live,
  even while the rotation is off air (see [The live, in Radio](../server/radio.md#the-live)), or **off air**, when
  neither is. During a live, the rotation goes on underneath, but the player doesn't play it.
- **The radio**: **stopped**, or **on**, and then **waiting** for its sound, from the server, the network or YouTube,
  e.g. as it starts, or not.
- **Heard from**, while it's on: **SoundCloud** (see [Streams](#streams)), or **the picture**, with its video's sound.
- **The picture**: the video on YouTube of the set the radio is on, or else of the set on air, or the live's. It's
  **off**, or on, and then **docked** in the home page's box, **floating** over the page, or **away**, while a set's
  video has nothing to show at this point of the set: before the point at which it starts, or once it has ended. It's
  **shown** while it's docked or floating, whether or not the page is hidden.
- **The sound**: **with sound**, **muted** from the bar, its volume at zero included, or **started muted** by the muted
  start (see [The live](#the-live)), until the sound is turned on from the bar, or the radio stops.

The transitions go between these states:

- **stopped**, or **paused** once the radio is paused while streaming: its stream is kept, so that the system can play
  it again, e.g. once AirPods are put back in, but it's stopped in every other way;
- **streaming**: on, a set heard from SoundCloud, the picture off;
- **showing**: on, a set heard from the picture, which is shown;
- **away**: on, the picture away, a set heard from SoundCloud;
- **watching**: on, the live heard from the picture, which is shown;
- **started muted**: watching, with the sound started muted.

## Invariants

- The radio is always at the position every other listener hears (**where the radio is**): a set at its position by
  the clock, its video at that position plus where the set's track starts in it (see
  [`GET /api/on-air`](../server/radio.md#get-apion-airupcomingn)), and the live at its live point. The sets of the
  rotation can't be played on their own, from their start. When a set's video plays more than 2 seconds away, e.g. once
  it has waited for the network, it's put back there, at most once every 10 seconds, so that the sound doesn't keep
  jumping.
- It's never heard from both: while it's on, it's heard from the picture while that's shown, and from SoundCloud
  otherwise. Whichever takes over starts where the radio is, once the other has stopped, so there can be a short
  silence.
- A live is only heard from the picture, since YouTube doesn't let a video's sound be played without its picture.
- The picture is only on while the radio is on: whatever stops the radio turns it off.
- Shown, the picture is docked while more than half of the home page's box is on screen, between the navigation bar
  and the player's bar, and floats otherwise (see [The floating picture](home.md#the-floating-picture)), going from one
  to the other, and from page to page, without starting again.
- While the page is hidden, e.g. for another tab or app, or once the phone locks, the picture is only on during a live:
  YouTube doesn't let a set's video play where it can't be seen.
- YouTube's player is made, unseen, once the home page shows, or on any page during a live, with the video **ready** to
  start at once on a click, which iPhones require: the live's, or a set's from the point at which it starts until the
  set ends by the clock, unless YouTube can't play it.
- The bar plays, pauses and shows the radio whatever it's heard from, and shows it waiting. Its volume is the
  picture's too.

## Transitions

Rows are the states above; the sound only matters for the muted start. Each cell is the state that the event leads to:
a dash is for an event that changes nothing, an empty cell for one that can't happen, a number for a note under the
table, and a « ? » for a case that this document doesn't decide yet. The events are:

- **play**: from the bar, or the system's controls, e.g. media keys, or AirPods put back in;
- **cover**: a click on the cover in the home page's box, while it's a button (see
  [The radio's picture](home.md#the-radios-picture));
- **pause**: from the bar, the system's controls (see [The bar](#the-bar)), e.g. AirPods taken out, the browser, e.g.
  while the page is hidden, the floating picture's « × », or YouTube's player: a click in it, which pauses its video,
  or the visitor playing another video in it, e.g. one it suggests once the video ends;
- **another set**: the server says another set is on air, or the same set from another start, e.g. once the set that
  the radio is on ends (see [Asking what's on air](#asking-whats-on-air));
- **goes off air**, **live starts**, **another live** (e.g. one that started later) and **live ends**, as the server
  says;
- **nothing to show** and **shows again**: the set's video has nothing to show at this point of the set, e.g. once it
  has ended, or has again, e.g. at its start;
- **hidden**: the page is hidden. Showing it again changes nothing;
- **refused**: YouTube doesn't play the video: it was deleted or made private, the browser doesn't let it play, or only
  without its sound while the sound isn't muted, or it hasn't played within 10 seconds of being asked to;
- **stream fails**: SoundCloud's stream keeps failing, or the browser refuses to play it (see [Streams](#streams));
- **muted start** (see [The live](#the-live)), and **sound on**: the sound turned on from the bar.

### A set on air

| | play | cover | pause | another set | goes off air | live starts | nothing to show | shows again | hidden | refused | stream fails |
|---|---|---|---|---|---|---|---|---|---|---|---|
| **stopped** or paused | streaming ¹ | showing | | — | — | stopped ² | — | — | — | | |
| **streaming** | | showing | paused | streaming | stopped | watching ³ | — | — | — | | stopped |
| **showing** | | | stopped | showing or away | stopped | watching ³ | away | | streaming | streaming | |
| **away** | | | ? | showing or away | stopped | watching ³ | | showing | streaming | streaming | stopped |

1. Where the radio is by then, rather than where it was paused. Pressing play doesn't wait for the server to say what's
   on air, since Safari only starts sound in answer to a click: it plays what the page last heard was on air, unless
   that has ended by the browser's clock, in which case it asks the server first.
2. A paused set's stream is dropped, so that the system's controls can't play the rotation again.
3. Without a click, even while the page is hidden: YouTube's player shows first, then plays the live, with its sound,
   or, if it's shown, the picture cuts to it, as it does to another set.

### The live

The live can only be played once it's ready: until then, e.g. while YouTube's player loads, or if YouTube can't be
loaded, play can't be pressed.

When the home page is loaded during a live, that live starts on its own, muted, once it can start docked in the page's
box (the **muted start**), unless the visitor asked for less motion, or has played the radio or navigated before then.
Only the live on air as the page loads starts so. YouTube's player shows first, then plays it, as when a live starts
without a click. When the browser doesn't let it play even muted, the radio stays stopped, with the live's cover in the
box.

| | play or cover | pause | stops on its own | another live | live ends | hidden | refused | muted start | sound on |
|---|---|---|---|---|---|---|---|---|---|
| **stopped** | watching | | | — | — | — | | started muted | — |
| **watching** | | stopped | stopped ⁴ | watching ³ | showing or away ⁵ | — | stopped | | — |
| **started muted** | | stopped | stopped ⁴ | started muted ? | stopped | — | stopped | | watching |

4. YouTube's player stops on its own, e.g. once the live has ended: the player asks the server what's on air, as it
   does once a set ends.
5. As for another set, or streaming while the page is hidden, or stopped when the rotation is off air. When the set the
   server says is on air has already ended by the browser's clock: ?.

## Asking what's on air

The player asks what's on air when the page loads, then every 30 seconds, and shortly after the set on air ends, though
never sooner than 10 seconds after its last answer, so that a browser whose clock is ahead doesn't ask again and again.
A set that ends while the radio is on only makes it ask, within the same limit. While the page is hidden and the radio
isn't on, it doesn't ask: it asks once the page is shown again, or the radio is played, if it was due to ask meanwhile.

It's a radio, so what's on air takes over right away. When the server says another set is on air, or the same set from
another start, the radio, if it's on, cuts to it, where it's at, rather than finishing the one it's on. When it's the
same set, what the player shows of it is updated, e.g. a performer's new name, without stopping the sound. When the
server says the radio is off air, it is, and the radio stops. When the server can't be asked, it goes on with what it
last heard until that set ends by the browser's clock, and the radio is off air only from then on, while a live it last
heard of goes on.

## Streams

The sets are streamed from SoundCloud, in HLS. Browsers that can't play HLS themselves (e.g. Firefox) play it through a
library, which only they load. The player gets the stream of the set on air ahead of time, so that pressing play can
start it right away. When a stream stops working, e.g. because its address expired, the player asks for it again and
picks up where the radio is at. If that keeps failing, or if the browser refuses to play, the radio stops.

## The set on air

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
which scrolls to the left while the radio is on and not waiting, and stands still, in grey, otherwise. It doesn't scroll
for visitors who asked for less motion.

When the radio is off air, i.e. there's no live and the rotation is off air (see
[Asking what's on air](#asking-whats-on-air)), unless the radio is still on with a set, the bar only says
"● hors ondes", with a grey dot, and its play button greyed out, as it can't be pressed.

The volume is a speaker button, which mutes or unmutes the sound, and a slider. Its icon shows the level (one or two
waves) or that the sound is muted. Unmuting after sliding the volume down to zero sets it back to half. The browser
remembers the volume set from the bar, and only that, for the next visit. While the sound is started muted, the bar
shows it muted, without changing the volume the browser remembers: turning the sound on from the bar keeps the volume
it's set to, and once the radio stops, it's back to the one the browser remembers.

On narrow screens like phones, the bar shows "● rediffusion" and the artist, with the date under them, or during a live,
"● live" and its title, with when it started under them, without the event or the waveform, so that the artist has room,
and of the volume, only the speaker button: the device's own buttons set the volume (and iOS ignores the volume a page
sets), but not whether the radio is muted.

The system's controls show the artist, or the live's title, as the bar does. While the radio is heard from the picture,
the browser can give them to YouTube's player, which then shows the video's own title, until the picture is off.

## Endpoints

- `GET /api/on-air?upcoming=0`, for what's on air, the live included, and `GET /api/radio/sets/:id/stream`, for where to
  play it from.
