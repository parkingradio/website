# Archives

This page lets visitors browse the radio's recorded sets, play them in the [player](player.md), and find them on
SoundCloud: the public sets (see [Public sets](../server/events.md#public-sets)) that are recorded and aren't cancelled,
as [`GET /api/sets`](../server/events.md#get-apisets) gives them, in its order: those of the most recent event first,
and each event's in their order. It's the page shown while the `nouvelles-archives` feature flag is on, and
[Archives (legacy)](archives-legacy.md) while it's off (see [Features](../server/features.md)).

Until it knows whether the flag is on, the page only says that it's loading, without a title or anything else of either
version's layout (see [Feature flags](architecture.md#feature-flags)). Then, it asks for the sets and the week's staff
picks, and until both have answered, only shows its title and that it's loading. If the sets can't be loaded, for any
reason, it shows its title and that they couldn't be, with a link to Parking Radio's account on SoundCloud
(`https://soundcloud.com/parkingdotradio`) instead. If only the staff picks can't be, it shows everything else, without
"℗picks".

The page takes the whole width of the screen, with margins on its sides. From top to bottom, it shows its header, the
filters, "℗picks", then the sets, as below.

## A set

Wherever the page shows a set, it shows:

- Its artist, named as the player names it (see [The set on air, in Player](player.md#the-set-on-air)), in capitals.
- Its event, its session's title, only for a takeover, as the player shows it, in lowercase, as a tag.
- Its date, its session's day, in Québec time (see
  [Dates, times and durations](architecture.md#dates-times-and-durations)).
- Its genres, in their order, by their names on the "Appliquer" form, each a button that selects that genre in the
  filters, or unselects it, and that's pressed while it's selected (see [Filters](#filters)). They're shown like tags,
  but filled, and like the event's tag once their genre is selected. Clicking one moves the focus to that genre's button
  in the filters, or to the search field when the filters don't show it, since filtering hides "℗picks" and changes the
  list under the visitor.
- Its cover (see [Covers, in Sessions](../server/sessions.md#covers)), as a square cropped from its middle, downloaded
  once it's about to come into view, or, when it has none, a plain placeholder.
- In the list, except on narrow screens like phones, "soundcloud ↗", a link to its track on SoundCloud, which opens in a
  new tab, and which screen readers name after the set, with its artist as written rather than in capitals, e.g.
  "soundcloud : Talia, vendredi 13 novembre 2026". A set that has no track has none. Cards, in ℗picks and in the grid,
  have no "soundcloud ↗".

A set that has a track on SoundCloud can be played: the player plays it from its start, as a set from Archives (see
[A set from Archives, in Player](player.md#a-set-from-archives)). A set that has none can't be: its cover, or its
placeholder, is only a picture, which screen readers skip.

- **Its ▶**, only in the list, plays it, without opening its video, and while it plays, is a pause button, which pauses
  it. Screen readers name it after the set, as "soundcloud ↗", e.g. "écouter : Talia, vendredi 13 novembre 2026", or
  "pause : …".
- **Its cover**, when it has a video, is a button which plays it with its video (see
  [The video of a set from Archives, in Player](player.md#the-video-of-a-set-from-archives)), and pauses it while its
  video plays, e.g. "voir la vidéo : Talia, vendredi 13 novembre 2026", or "mettre la vidéo en pause : …". It has a ▶ in
  a screen over it, or pause while the video plays.
- **Its cover, when it has no video**, does as ▶ does. On cards, it's a button, named as ▶ is, with ▶ over it, or pause
  while the set plays. In the list, it's only for a click, without being named apart, nor anything over it.

What's over a cover shows while it's hovered or has the focus, and while the player holds the set, but never on screens
that can't hover, like phones. While the player holds the set, a small equalizer is also shown before its artist, which
moves while it plays, except for visitors who asked for less motion. When the player says the set's track can't be
played at all, what plays it from SoundCloud can't be pressed: its ▶, unless its video is open, or its cover when it has
no video.

## Header

"Archives", and under it, the link to the account on SoundCloud, "parking.radio sur SoundCloud ↗", which opens in a new
tab, then how many sets there are, e.g. "223 sets", or "1 set", or, while filtering (see below), how many of them the
filters keep, e.g. "7 sur 223 sets". Screen readers announce the count when it changes.

## Filters

Under the header, together:

- On the left, a search field, "artiste / genre / date", which keeps the sets that have each word typed in their artist,
  their event, if the page shows it, the name of one of their genres or their date, e.g. "20 novembre 2026", on its own
  or in a longer word, whatever their case and accents, with "œ" and "æ" the same as "oe" and "ae", and hyphens,
  apostrophes and dots separating words like spaces, as on [Programmation](programmation.md#filters). In the date,
  though not in the rest, a number has to be the whole day or the whole year, so that "20" isn't found in "2026", and
  the 1st can also be written "1er". A button in the field clears it, and gives it the focus back.
- On the right, "liste" and "grille", which show the sets as a list, the default, or as a grid (see
  [The sets](#the-sets)), the one shown pressed.
- Under them, the genres the sets have, each as a button with how many sets have it, e.g. "techno 9", pressed while it's
  selected, the most common first, and those that are as common in the order of the "Appliquer" form's list. Clicking
  one selects it, or unselects it. While some are selected, only the sets that have any of them are shown, and "tout
  effacer", after them, unselects them all, and gives the focus to the search field. Only the 12 most common are shown
  at first, and those selected, with "+ N genres" after them, which shows the others, and gives the focus to the first
  of them. A genre that goes away once it's unselected gives the focus to the search field.

The counts are those of all the sets, whatever the filters. The search and the genres combine: only the sets that match
both are shown. The page is filtering while a word is searched, rather than only spaces or punctuation, or a genre is
selected.

On narrow screens like phones, the search field takes the whole width, with "liste" and "grille" under it, and the
genres are all in a single row that scrolls sideways, with "tout effacer" after it, always in view, as Programmation's
categories are.

## ℗picks

While the page isn't filtering, and there are any: "℗picks", written in lowercase, with a smaller ℗ raised against the
word, then the week's staff picks (see [The week's staff picks, in Events](../server/events.md#the-weeks-staff-picks)),
in the server's order, as large cards in a single row, which scrolls sideways. Each card has the set's cover, its
artist, its date, e.g. "19 avril 2026", and its event and genres. The cards' dates line up across the row, and so do
their events and genres, even when an artist takes more lines than the others. They're also among the sets below, where
nothing says which sets are staff picks.

## The sets

The sets that the filters keep, in the server's order, grouped by month, e.g. "novembre 2026", either:

- In "liste": each on one line, with its date, e.g. "mer 14", on the first line of its day, which the other lines of the
  day leave out, then its ▶, if it can be played, its cover, its artist, its event and genres, and "soundcloud ↗". On
  narrow screens like phones, which don't have "soundcloud ↗", the cover goes under the date, as on Programmation, and
  next to them, its ▶ is before its artist, or before the first line of one that takes several, with its event and
  genres under both. The artist of a set that has no ▶ takes its place. ▶ is as small as on wider screens, but taps
  right around it are for it too, so that it's large enough to tap, except on the cover, the event and genres, and the
  other sets' lines.
- In "grille": as cards, as many columns as the width allows, 4 on phones, each with the set's cover, its artist, on up
  to two lines, its date, e.g. "mer 14", and its event and genres, on one line, cut at the card's edge, which doesn't
  scroll. The artist takes two lines' room even when it fits on one, so that the cards' dates, events and genres line
  up across a row.

When there are no sets, the page says "Aucun set pour le moment.", and when the filters keep none of them, which only
happens with a search, since each genre in the filters has sets, "Aucun set pour « <what's searched> ».".

## Endpoints

- `GET /api/sets`, with `recorded=true` and `cancelled=false`.
- `GET /api/weekly-staff-picks`, for "℗picks".
- `GET /api/sets/:id/stream`, through the player, for a set it plays (see [Player](player.md#endpoints)).

The page also loads the covers it shows from where their `cover` says (see [Covers](../server/sessions.md#covers)), and
through the player, YouTube's IFrame Player API from `www.youtube.com`, once it has a set with a video, and YouTube's
player from `www.youtube-nocookie.com`, once one is opened.
