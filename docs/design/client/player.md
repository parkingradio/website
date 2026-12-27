# Player

All pages share a single audio player, a black bar fixed at the bottom of the screen, which plays the radio (see
[Radio](../server/radio.md)), and recorded sets on their own, with or without their video, from [Archives](archives.md)
or the home page's [℗picks](home.md#picks). Since the app is a single-page application, it keeps playing while visitors
move from page to page.

## States

What's on air is what the server says (see [Asking what's on air](#asking-whats-on-air)): a set of the rotation (see
[The rotation of sets](../server/radio.md#the-rotation-of-sets)), or the live, while the YouTube channel is live, even
while the rotation is off air (see [The live, in Radio](../server/radio.md#the-live)), or neither: the radio is then off
air. During a live, the player doesn't play the rotation, which goes on underneath.

The radio is **stopped**, or it **plays**, loading its sound included, from the server, the network or YouTube. A radio
that plays a set **waits** when it can't be heard, because the set's stream can't be had or stops working, because the
browser refuses to play it while the page is hidden, or because the set has ended and the server can't be reached: it
still plays, without sound, and tries again until it's heard (see [Waiting](#waiting)).

Pausing a set that plays from SoundCloud leaves it **paused** rather than stopped: its stream is kept, so that the
system's controls can play it again, e.g. once AirPods are put back in. The radio's **picture** is the video on YouTube
of the set the radio plays, or else of the set on air, or the live's. It's **on** or **off**, and while it's on, it
**shows**, docked in the home page's box or floating (see [The floating picture](home.md#the-floating-picture)), unless
a set's video has nothing to show at this point of the set: before the point at which it starts, or once it has ended.

Instead of the radio, the player can hold a **set from Archives**, a recorded set that it plays on its own, whether it's
played from Archives or from the home page's ℗picks (see [A set from Archives](#a-set-from-archives)): it **plays**,
loading its sound included, or is **paused**, at its **position**, from its start to its end. It's heard from
SoundCloud, or from its video on YouTube while that's **open** (see [The video of a set from
Archives](#the-video-of-a-set-from-archives)). While it's held, the radio is stopped, but what's on air, the live
included, is still followed. It's held, from page to page, until the radio is played, or the page is reloaded.

The **sound** isn't part of the state: whatever the state, it's muted or not from the bar (see [The bar](#the-bar)), and
the home page can start the live muted (see [Stopped or paused](#stopped-or-paused)).

## Invariants

- The radio is where every other listener is: a set at its position by the clock, its video there, plus where the set's
  track starts in it (see [`GET /api/on-air`](../server/radio.md#get-apion-air)), and the live at its live
  point. The radio's sets can't be played on their own, from their start: only a set from Archives is. A set's video
  more than 2 seconds away, e.g. once it has waited for the network, is put back there, at most once every 10 seconds,
  so that the sound doesn't keep jumping.
- The radio is heard from the picture's video, with its sound, while the picture shows, and from SoundCloud otherwise,
  never both, and a live only from the picture, since YouTube doesn't let a video's sound be played without its picture.
  Whichever takes over starts where the radio is, once the other has stopped, so there can be a short silence.
- A set from Archives is never heard along with the radio, nor from SoundCloud while its video is open.
- The picture is only on while the radio plays, and while the page is hidden, e.g. for another tab or app, or once the
  phone locks, only during a live, which goes on then: YouTube doesn't let a set's video play where it can't be seen.
- The radio's YouTube player is made, unseen, once the home page's box shows, or on any page during a live, with the
  video ready to start at once on a click, which iPhones require: the live's, or a set's from the point at which it
  starts until the set ends by the clock, unless YouTube can't play it. Until it's ready, e.g. while YouTube's player
  loads, or if YouTube can't be loaded, the cover isn't a button, and during a live, play can't be pressed.
- The videos of the sets from Archives have a YouTube player of their own, so that the radio's stays ready. It's made as
  soon as a page shows a set that can be played with its video, so that a click on a cover can start one at once, which
  iPhones require, and kept from page to page, unseen while no video is open. Once it has played, or while its first
  video starts, it goes away when the page is hidden, and is made again once the page is shown. A video opened before
  the player is ready only starts once it is, which the browser can refuse.

## Transitions

```
     +-------------------------- the cover -------------------------+
     |                                                              v
+---------+    play    +--------------------+  the cover  +-------------------+
| stopped | ---------> | a set, picture off | ----------> | a set, picture on |
+---------+            +--------------------+ <---------- +-------------------+
   |   ^           a live starts |            page hidden,    |           ^
   |   | YouTube stops           v            YouTube refuses |           |
   |   |                    +----------+                      |           |
   |   +------------------- | the live | <-- a live starts ---+           |
   +----------------------> |          | ------- the live ends -----------+
     play, cover,           +----------+
     home page loads
```

The lists below decide where the diagram simplifies, e.g. as the live ends. It leaves out pausing, which stops the
radio, or pauses a set heard from SoundCloud; failures, which stop it or have it wait; and another set going on air, or
off air, which takes over right away (see below). An event that a state's list doesn't name changes nothing in it. From
any state, playing a set from Archives stops the radio, dropping a paused set's stream, and the player then holds that
set.

When the server says another set is on air, or the same set from another start, e.g. once the set the radio plays ends,
a radio that plays a set cuts to it, where it's at: from its video while the picture is on, unless it has nothing to
show, and from SoundCloud otherwise. When it's the same set, only what the player shows of it is updated, e.g. a
performer's new name. When the server says the radio is off air, it is, and the radio stops.

### Stopped or paused

- Play, from the bar or the system's controls: the radio plays the set on air from SoundCloud, where the radio is by
  then, rather than where it was paused, or during a live, the live, as the cover does. Pressing play doesn't wait for
  the server to say what's on air, since Safari only starts sound in answer to a click: it plays what the page last
  heard was on air, unless that has ended by the browser's clock, in which case it asks the server first, and stays
  stopped if the server can't be reached. When the set's stream can't be had, the radio waits.
- The cover (see [The radio's picture](home.md#the-radios-picture)): the picture turns on, and the radio plays from it.
- A live starts: the radio stays stopped, dropping a paused set's stream, so that the system's controls can't play it.
- The home page is loaded during a live: it starts that live with the radio muted, once it can start docked in its box.
  - Only the live on air as the page loads starts so, and not if the visitor asked for less motion, or has played the
    radio or a set from Archives, or navigated, before it can.
  - When the browser doesn't let it play even muted, the radio stays stopped, with the live's cover in the box.
  - That mute isn't saved as the visitor's volume, and holds, even once another live becomes the live, until they turn
    the sound on from the bar. Until then, the radio stops when the live ends, and stopping it brings their volume back.

### A set, with the picture off

- Pause, from the bar or the system's controls, or by the browser: the radio is paused.
- The cover: the picture turns on, and the radio plays from it.
- A live starts, even while the page is hidden: SoundCloud stops, and the page starts the live without a click:
  YouTube's player shows first, docked or floating, and only then is the live played, with its sound.
- Its stream can't be had, or stops working (see [Streams](#streams)): the radio waits.
- It ends, and the server can't be reached: the radio waits, until the server says what's on air.
- The browser refuses to play it: the radio stops, or waits while the page is hidden.

### A set, with the picture on

- While the video shows, pause, from the bar, the system's controls, the floating picture's « × », or YouTube's player,
  by a click, or by playing another video in it, e.g. one it suggests once the video ends: the radio stops.
- Its video has nothing to show at this point of the set: the radio is heard from SoundCloud, with the cover in the box,
  until the video can show again, e.g. at its start, or with the next set's video, which the radio goes back to by
  itself. Meanwhile, pausing pauses the radio, and it waits when its stream can't be had, as with the picture off.
- A live starts: the picture cuts to the live, with its sound, as it does to another set.
- The page is hidden: the picture turns off, and the radio goes on from SoundCloud. Coming back shows the cover.
- YouTube doesn't play the video: it was deleted or made private, the browser doesn't let it play, or only without its
  sound while the radio isn't muted, or it hasn't played within 10 seconds of being asked to. The picture turns off, and
  the radio goes on from SoundCloud.

### Waiting

While it waits, the radio tries to play the set on air each time the player asks what's on air (see [Asking what's on
air](#asking-whats-on-air)), whether the server answers or not, unless that set has ended. Once it's heard, it's where
every other listener is, and no longer waits.

- Another set goes on air: the radio cuts to it, and still waits until it's heard.
- The page is shown again: the player asks right away. On a locked phone, where pages may not run while nothing sounds,
  the radio may only come back then.
- It's paused, the cover is clicked, a live starts, or a set from Archives is played: as while the set is heard, and the
  radio no longer waits.
- It's been 4 hours since the sound was lost, whatever the sets meanwhile: the radio stops, rather than trying again. So
  does one that was only loading its sound, e.g. because the phone suspended the page as a set ended.

### The live

- Pause, from anywhere, as for a set's video, the browser included, e.g. while the page is hidden: the radio stops.
- YouTube's player stops on its own, e.g. once the live has ended: the radio stops, and the player asks what's on air.
- YouTube doesn't play it, e.g. because the browser only lets it play with its sound after a click: the radio stops, and
  pressing play, or the cover, starts it.
- Another live becomes the live, e.g. one that started later: the picture cuts to it, as it does to another set.
- The live ends: the radio goes on with the set on air, as when another set goes on air: from its video, with its sound,
  or from SoundCloud while the video has nothing to show, or the page is hidden.
  - It stops instead when the rotation is off air, or when the set on air has already ended by the browser's clock.
  - It stops too while it's still muted from the home page's start (see [Stopped or paused](#stopped-or-paused)).

### A set from Archives

Archives and the home page's ℗picks play a set that has a track on SoundCloud from its start (see [A set, in
Archives](archives.md#a-set)), in place of the one the player held, if any. While the player holds it, the bar's play
and pause, and the system's, are the set's. Playing it, from the bar, Archives, ℗picks or the system's controls, goes on
from its position, from its video if it's open, and otherwise from SoundCloud: only its cover opens its video.

- Pause, from the bar, Archives, ℗picks, the system's controls, or by the browser, e.g. once AirPods are taken out:
  it's paused at its position, its stream kept once it has started, so that the system's controls can play it again.
- Moving through it, from the bar's progress bar or the system's controls: it goes on from there, playing or paused as
  it was.
- It ends: it's paused at its end, its video closed, and playing it again plays it from its start. Nothing plays after
  it.
- The radio is played, from the bar's « écouter la radio » or the home page's cover: the set is dropped, and the
  radio plays as it does from stopped, or from the cover.
- A live starts or ends, another set goes on air, or the radio goes off air: nothing changes for the set, but the
  bar's « écouter la radio » follows (see [The bar](#the-bar)).
- Its stream can't be had (see [Streams](#streams)): the set is paused, and the bar says it can't be played. When the
  server says it can't be played at all, it can't be played again until the page is reloaded, from the bar, Archives or
  ℗picks. Otherwise, e.g. past SoundCloud's daily limit, or when the server can't be reached, it's said to be for
  now, and playing it asks again.
- Its stream stops working while it plays: the player asks for it again, and goes on from where the set was. If that
  keeps failing, the set is paused there, and the bar says it can't be played for now.
- The browser refuses to play it: it's paused, its stream kept.

### The video of a set from Archives

A set that has a track and a video plays with its video from its cover, in Archives or ℗picks, in place of what the
player played. The video floats (see [The floating picture](home.md#the-floating-picture)), and never docks in the home
page's box, and the set is heard from it, with the bar's volume. It has YouTube's own controls, fullscreen included. The
set's position is the video's, less where its track starts in it (its `youtubeVideoOffsetMs`, see
[Links, in Sessions](../server/sessions.md#links)), and at least 0.

- The cover of a set that the player doesn't hold: the video opens, at the set's start.
- The cover of the set that the player holds, its video closed: the video opens, at the set's position, or at its start
  once it has ended. When the video ends before that position, the set plays from SoundCloud instead, or if it can't be,
  the video opens at the set's start.
- The cover, while the video is open, or play and pause, from anywhere, YouTube's controls included: the video plays or
  pauses, and once it has played, stays open.
- Moving through the set, from the bar, the system's controls or YouTube's: the video moves, and so does the set's
  position. Moving past the video's end closes it, and the set goes on from SoundCloud.
- The volume is changed in YouTube's controls: the bar follows, and the browser remembers it.
- Another video is played in it, e.g. one that YouTube suggests: the set is paused, and playing it brings its video
  back.
- « × »: the video closes, and the set is paused.
- The video ends before the set: it closes, and the set goes on from SoundCloud.
- The page is hidden, e.g. for another tab or app, or once the phone locks: the video closes, and the set goes on from
  SoundCloud, or stays paused. Coming back doesn't open it again.
- YouTube can't be loaded, or hasn't been yet: the set plays from SoundCloud, and another click on the cover tries
  again.
- YouTube doesn't play the video, as for the radio's (see [A set, with the picture on](#a-set-with-the-picture-on)): it
  closes, and the set goes on from SoundCloud.
- Another set is played, or the radio is: the video closes, or shows the other set's when that's played from its cover.

The video can be played even when the track can't: the bar only says so, and greys out its play button, once the video
closes.

## Asking what's on air

The player asks what's on air, and the sets of the rotation that go on air within the next 24 hours, which it keeps
along with it, even during a live, since the rotation goes on underneath (see [The live, in
Radio](../server/radio.md#the-live)). It asks when the page loads, then every 30 seconds, and shortly after the set on
air ends, or during a live, the rotation's set on air, though never sooner than 10 seconds after its last answer, so
that a browser whose clock is ahead doesn't ask again and again. A set that ends while it plays only makes it ask,
within the same limit. While the tab is hidden and the radio doesn't play, it doesn't ask: it asks once the tab is shown
again, or the radio is played, if it was due to ask meanwhile. While the radio waits, it always asks once the tab is
shown again, however recent its last answer is. When the server can't be asked, the player goes on with what it last
heard until that set ends by the browser's clock, and the radio is off air only from then on, though one that was
playing waits rather than stopping, while a live it last heard of goes on.

## Streams

The sets are streamed from SoundCloud, in HLS. Browsers that can't play HLS themselves (e.g. Firefox) play it through a
library, which is only loaded when it's needed. So do those that play HLS themselves but fail to load a stream in MP3
(e.g. Chrome), from where the radio, or the set, is at by then. The player gets the stream of the set on air ahead of
time, so that pressing play can start it right away. When a stream can't be had, whatever the reason the server gives,
or stops working, the radio waits (see [Waiting](#waiting)), and each try asks the server for the stream again. The
first try is right away when the stream stopped working, since its address may only have expired, but at most once every
30 seconds.

A set from Archives' stream is only asked for once it's played, never ahead of time, since SoundCloud limits how many
streams the app gets a day (see [Streams, in Radio](../server/radio.md#streams)), so playing it waits for the server.
With its video, it's asked for once the video plays, so that the set can go on from it, e.g. once the page is hidden.
Once its playlist has loaded, it plays to its end even past its `expiresAt`, since its audio stays available a while
longer (see [`GET /api/sets/:id/stream`](../server/events.md#get-apisetsidstream)). Once that has passed, or once it
has stopped working, playing it again starts from a new stream, at its position.

## The set on air

The artist is the names of the set's performers, in order, separated by " / ", or its session's title when it has no
performers anymore. The event is its session's title, for a takeover only. The date is its session's day, in Québec
time. A set from Archives has its artist and its date, and its session is its session's title, whatever the session.

## The bar

The bar is on every page, always: until the page knows what's on air, it shows empty, hidden from screen readers, so
that nothing moves once it knows.

The bar is a single row, from left to right: the play/pause button, "rediffusion", since the rotation's sets were
recorded before, the artist, the event, if the set has one (e.g. "qrtz takeover", in a box), a waveform, the date of the
session (e.g. "19 avril 2026"), and the volume. During a live, it's "● live", the live's title on YouTube in place of
the artist, without an event, and when the live started, in Québec time, in place of the date (e.g. "depuis 21 h 04").
The dot is red, and says that something is live: nothing else has one. It pulses, except for visitors who asked for less
motion.

The bar's text is in the site's monospace font, except for the artist, or the live's title, in bold Helvetica. There's
no cover and no progress bar. The waveform isn't drawn from the sound: it's a shape of its own for each set and each
live, which scrolls to the left while the radio plays and isn't loading its sound (see [States](#states)), and stands
still, in grey, otherwise. It doesn't scroll for visitors who asked for less motion.

While the radio waits, the bar says « la radio reprendra dès que possible » in place of the date, which screen readers
read as it shows. It keeps its pause button, and the rest of what it shows of the set.

While the player holds a set from Archives, the bar is as high, and shows, from left to right: the play/pause button,
the set's cover, or the placeholder (see [Covers, in Sessions](../server/sessions.md#covers)), then, one under the
other, "archives", in a box, in place of "rediffusion", with the artist, then its session, in lowercase, and its
date, then its progress; then « écouter la radio », a button that plays the radio, "soundcloud ↗", a link to its track
that opens in a new tab, and the volume. The waveform isn't shown. On narrow screens, like phones and most tablets held
upright, where the navigation links are behind the navigation bar's menu button (see
[Navigation bar](architecture.md#navigation-bar)), the button only reads « radio », so that the set has room, but screen
readers still name it « écouter la radio ».

Its progress is its position, a progress bar, and its length, in hours, minutes and seconds, without the hours under an
hour, e.g. "4:05" or "1:02:50". The length is the track's, once the stream has loaded, or until then the video's, less
where the track starts in it, once it plays. Until one is known, it doesn't show, and the progress bar can't be moved.
It's a slider, which the arrow keys move by 10 seconds from the position. When the set can't be played, what it
says replaces its progress, and screen readers read it: « ce set ne peut pas être joué », with the play button greyed
out, or « ce set ne peut pas être joué pour le moment ».

During a live, « écouter la radio » is "● live", which can't be pressed until the live is ready, as the play button.
While the radio is off air, it's "hors ondes", and can't be pressed, nor can « écouter la radio » until the page knows
what's on air.

When the radio is off air, unless it still plays, the bar only says "hors ondes", with its play button greyed out, as it
can't be pressed.

The volume is a speaker button, which mutes or unmutes the sound, and a slider. Its icon shows the level (one or two
waves) or that the sound is muted. Unmuting after sliding the volume down to zero sets it back to half. The browser
remembers the volume for the next visit. It's the picture's volume too.

On phones, the bar shows "rediffusion" and the artist, with the date under them, or what replaces it while the radio
waits, or during a live, "● live" and its title, with when it started under them, without the event or the waveform, so
that the artist has room, and of the volume, only the speaker button: the device's own buttons set the volume (and iOS
ignores the volume a page sets), but not whether the radio is muted. With a set from Archives, it only shows its play
button, "archives" and the artist, with its progress under them, « radio » and the speaker button.

The system's controls, e.g. media keys or AirPods, play and pause the radio as the bar does, and show the artist, or the
live's title. While the radio is heard from the picture, the browser can give them to YouTube's player, which then shows
the video's own title, and pausing from them stops the radio. Once the picture is off, they show the radio again. They
show a set from Archives' artist, and where they can, its position, which they move through.

## Endpoints

- `GET /api/on-air?hours=24`, for what's on air, the live included, and what comes next, and `GET /api/sets/:id/stream`,
  for where to play it from.
