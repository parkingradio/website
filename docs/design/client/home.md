# Home

This page is the radio's home page. It's the page shown while the `nouvel-accueil` feature flag is on, and
[Home (legacy)](home-legacy.md) while it's off (see [Features](../server/features.md)). Until it knows whether the flag
is on, it shows nothing between the navigation bar and the footer, since the two versions lay out even what they share,
the radio's picture and the chat, differently (see [Feature flags](architecture.md#feature-flags)).

From top to bottom, it shows the band, then the radio's picture and the chat, side by side, then « Aujourd'hui », then
℗picks, then links to À propos and Appliquer.

## The band

Right under the navigation bar, a black band, from edge to edge, lists the artists of the radio's rotation of sets (see
[Radio](../server/radio.md)), from the set on air and once per set, named as the player names them (see
[Player](player.md#the-set-on-air)), in white uppercase bold Helvetica, separated by a wide space only. They scroll from
right to left in a loop, at 45 px per second, except for visitors who asked for less motion. The band goes on during a
live, since the rotation goes on underneath (see [The live, in Radio](../server/radio.md#the-live)). The rotation is read
each time the page is shown. The band shows, empty, while it's read, and goes away if the radio is off air, or if the
rotation can't be read.

## The picture and the chat

Under the band, the radio's picture is on the left, and the chat on its right, as high as the picture, with margins
around them. The picture's column is as wide as the page leaves room for, but no wider than it takes for the picture to
be 60 % of the screen's height, and the chat takes the rest. The chat is at least 320 px wide, or 30 % of the width
between the margins, whichever is wider, but that minimum is never more than 560 px.

On narrow screens, like phones and most tablets held upright, where the navigation links are behind the navigation
bar's menu button (see [Navigation bar](architecture.md#navigation-bar)), the picture goes from edge to edge, right
under the band, and the chat under it, edge to edge too, in a box of the 16:11 format, without its frame.

## The radio's picture

The box shows the radio's picture (see [States, in Player](player.md#states)). It looks like a stream, not a video:
visitors can't seek it or see how far it is, since YouTube's controls, its keyboard shortcuts and its fullscreen button
are hidden, and clicking it, which pauses it, stops the radio (see [Player](player.md#a-set-with-the-picture-on)). The
box is of the 16:9 format, but at least 200 px high, which YouTube asks of its players. On short screens, the navigation
bar and the player's bar can cover part of it, and the box scrolls under them like the rest of the page.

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

The video of a set from Archives floats too, over any page, the home page's box included, and never docks (see [The
video of a set from Archives, in Player](player.md#the-video-of-a-set-from-archives)). Only one of the two shows at a
time, in the same place, and they look and move the same.

The floating picture's video is 356 × 200 px, or on narrow screens like phones, as wide as the screen leaves room for,
8 px from either side, and 200 px high. Above it is a slim bar, which drags it, with « × », which stops the radio, as
pausing it does, or closes the set's video, and pauses the set.

It starts at the bottom right of the screen, above the player's bar. It can be dragged anywhere on the screen, with the
mouse or a finger, but stays 8 px clear of the screen's edges, of the player's bar, and of the navigation bar where it
stays on screen. The browser remembers where it was put, as it does the volume, and keeps it in the same place relative
to the screen when the window changes size. What covers the whole screen on purpose, like the navigation bar's menu on
phones or the Synth Meetups lightbox, covers it while it's open.

## The chat

The chat is the channel of Parking Radio's Discord server that's entered in
[Configuration](admin/configuration.md#chat), shown by WidgetBot (see [The chat on Home, in
Chat](../server/chat.md#the-chat-on-home)), in a frame outlined in black. It lets visitors follow and join the
conversation without leaving the site. When there's no page that shows it, or when the site's configuration can't be
read, its box says « Le chat n'est pas disponible pour le moment. », on a dark background.

## Aujourd'hui

Under the picture and the chat, « Aujourd'hui » lists the sets of the radio's rotation (see [Radio](../server/radio.md))
that go on air within the next 24 hours, from the set on air, in order. It only lists the rotation's sets, not the live,
nor Programmation's events. It's in a frame outlined in black, under a black bar with its title, "AUJOURD'HUI", in
uppercase bold Helvetica. The list is as high as 11 of its rows, however many it has, and scrolls inside the frame,
without a scrollbar, fading out where there's more (see [Fades where there's
more](architecture.md#fades-where-theres-more)). In browsers without the fades, it's half a row shorter, and the row cut
in half at its bottom shows that there's more.

Each row is a set, with, from left to right:

- When it starts, in Québec time, e.g. "20 h 40" (see [Dates, times and
  durations](architecture.md#dates-times-and-durations)). The first row that starts on a later day than the day it is in
  Québec has the day too, abbreviated, e.g. "mer. 0 h 40", with a darker line above it.
- Its artist, named as the player names them (see [The set on air, in Player](player.md#the-set-on-air)), in uppercase
  bold Helvetica.
- Its event, if it has one, in a box, as the player's bar shows it.
- Its date, its session's day, e.g. "27 oct. 2026".
- Its length, e.g. "55 min" or "1 h 03 min".

The artist and the event are each on one line, cut short when they don't fit. The row of the set on air reads
"rediffusion" in place of when it started, as the player's bar does, on a light grey background. The rows have no
play button: the radio is played from the player's bar.

During a live, it lists the rotation as it goes on underneath (see [The live, in Radio](../server/radio.md#the-live)),
from the set on air, which has when it started, like the other rows. Off air, it says « La radio est hors ondes pour le
moment. », with « écouter les archives → », a link to [Archives](archives.md), and the frame is only as high as that.
During a live while the rotation is off air, it doesn't show.

It's what the player knows of what's on air and of what comes next (see [Asking what's on air, in
Player](player.md#asking-whats-on-air)), so it moves along as the player learns of it, as sets end and as the rotation
changes. Until the player knows, the frame shows with its list empty.

On narrow screens, like phones and most tablets held upright, it goes from edge to edge, without its frame's sides,
right under the chat. On phones, where the player's bar shows the set without its event (see [The bar, in
Player](player.md#the-bar)), each row has when it starts, the artist, on as many lines as it takes, with its event under
it, and its length, without the date, and the list is as high as about 9 rows, which are taller.

The list is named « Aujourd'hui » for screen readers, and can be focused, so that it scrolls with the keyboard.

## ℗picks

Under « Aujourd'hui », "℗picks", written as on [Archives](archives.md#picks), shows the week's staff picks (see
[The week's staff picks, in Events](../server/events.md#the-weeks-staff-picks)), in the server's order, as the same
cards, in a single row that scrolls sideways, without a scrollbar. A card shows its set, and plays it, as on Archives
(see [A set, in Archives](archives.md#a-set)), even while the `nouvelles-archives` flag is off, except that its genres
are only tags. The picks are read each time the page is shown. Until they are, the section shows without cards, about as
high as it is with them, so that going back to the page finds it about where it was. If they can't be read, or if there
are none, it goes away.

On the right of the title are "←" and "→", which screen readers name « sets précédents » and « sets suivants », then
« archives → », a link to [Archives](archives.md). The arrows scroll the row by about what it shows, without skipping a
card, smoothly, except for visitors who asked for less motion. At either end of the row, the arrow that leads further is
greyed out and does nothing, but keeps the focus. Both are when all the cards fit.

On narrow screens, like phones and most tablets held upright, the row goes from edge to edge. On phones, there are no
arrows: the row is swiped.

## À propos and Appliquer

The page ends with two links, side by side, each taking half of the page's width, with a black line above them, one
below and one between them: « À propos → », with « le projet parking.radio » next to it, to [À propos](a-propos.md), and
« Appliquer → », with « jouer à parking.radio », to [Appliquer](appliquer.md). The titles are in uppercase bold
Helvetica, and the text next to them in small grey type. The arrow stays with the title, rather than ending the link
(see [Links](architecture.md#links)), since the title is the action, and the small text only describes it. The whole
half is the link, which is white on black when hovered. They always show, whatever the sections above them do.

On narrow screens, like phones and most tablets held upright, they go from edge to edge, and on phones, they're one
under the other.

## Endpoints

- `GET /api/on-air`, for the band. The radio's picture and « Aujourd'hui » show what the player knows of what's on air
  (see [Player](player.md#asking-whats-on-air)), and ask nothing of their own.
- `GET /api/weekly-staff-picks`, for ℗picks.
- `GET /api/sets/:id/stream`, through the player, for a set it plays (see [Player](player.md#endpoints)).

The radio's picture also loads YouTube's IFrame Player API from `www.youtube.com` and YouTube's player from
`www.youtube-nocookie.com`, once it's made, and ℗picks load both as soon as they show a set that can be played with its
video (see [Invariants, in Player](player.md#invariants)). The sets' covers are loaded from where their `cover` says, and
the lives' from `i.ytimg.com`. The chat is loaded from the address in the configuration, on `e.widgetbot.io`.
