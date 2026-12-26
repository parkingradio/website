# Programmation

This page lists all of Parking Radio's events, in the site's own style: the public events, its announced sessions (see
[Events](../server/events.md)), as [`GET /api/events`](../server/events.md#get-apievents) gives them for a time range
from the start of the year 2000 in Québec, about as early as it takes, long before any event: every upcoming event (see
[Upcoming and past](../server/events.md#upcoming-and-past)), so those going on too, the soonest first, and every past
one, the most recent first. It's the page shown while the `nouvelle-programmation` feature flag is on, and
[Programmation (legacy)](programmation-legacy.md) while it's off (see [Features](../server/features.md)).

Until it knows whether the flag is on, the page only says that it's loading, without a title or anything else of either
version's layout (see [Feature flags](architecture.md#feature-flags)). Then, it asks for the events, and until it has
them, only shows its title and that it's loading, and if they can't be loaded, for any reason, its title and that they
couldn't be, with a link to the promoter page on RA (`https://ra.co/promoters/183980`) instead.

Days, months and times are in Québec time, like the rest of the site (see
[Dates, times and durations](architecture.md#dates-times-and-durations)), and the events' times are their start and end,
e.g. "18 h – 22 h". Events are in the server's order, and have no venue or city, since they're always at the studio. A
page left open past midnight follows the day once the browser's tab is shown again, without asking for the events again.

The page takes the whole width of the screen, with margins on its sides. From top to bottom, it shows its header, the
filters, then "cette semaine" and the list of events, or the calendar, as below.

## Header

"Programmation", and under it, the link to the promoter page on RA, "parking.radio sur Resident Advisor ↗", then how
many events each tab has, e.g. "13 à venir · 125 passés", or "1 passé", or, while filtering (see below), how many of the
tab's events the filters keep, e.g. "7 sur 13 événements", or "1 sur 1 événement".

## Filters

Under the header, together:

- On the left, a search field, "artiste / événement", which keeps the events that have each word typed in their title or
  in the name of one of the artists their line shows (see [The list](#the-list)), on its own or in a longer word,
  whatever their case and accents, with "œ" and "æ" the same as "oe" and "ae", and hyphens, apostrophes and dots
  separating words like spaces. A button in the field clears it.
- On the right, the tabs, "à venir", the upcoming events, shown first, "passés", the past ones, and "calendrier", all of
  them, upcoming and past, a month at a time (see [Calendrier](#calendrier)).
- Under them, the categories, each as a button with how many of the tab's events are of it, whatever is searched, e.g.
  "guest mixes 7". There's one for each category that the tab has events of, in this order, from the event's `type` (see
  [Types and names](../server/sessions.md#types-and-names)):

  | Category | `type` |
  |---|---|
  | guest mixes | `guest-mixes` |
  | live | `live-performance` |
  | synth meetups | `synth-meetup` |
  | takeovers | `takeover` |
  | autres | `other`, e.g. a workshop |

  Clicking one selects it, or unselects it. While some are selected, only the events of the categories selected are
  shown, and "tout effacer", after them, unselects them all. A category that's selected stays shown, even when the tab
  has no events of it, so that it can be unselected.

The page is filtering while a word is searched, rather than only spaces or punctuation, or a category is selected.
What's searched and the categories selected stay as they are when changing tabs. In "à venir" and "passés", when the tab
has no events, it says "Rien de prévu pour le moment. Revenez bientôt." or "Aucun événement passé.", whatever the
filters, and when it has some, but none is shown, "Aucun événement à venir pour « <what's searched> ».", or "passé" for
past events, or, without a search, "Aucun événement à venir dans ces catégories.", or "passé" for past events.

On narrow screens like phones, the search field takes the whole width, with the tabs under it, and the categories are a
single row that scrolls sideways, with "tout effacer" after it, always in view.

## Cette semaine

In "à venir", while it's not filtering and has events, even when none is in the week shown: a week at a time, from Sunday
to Saturday, in Québec, one column per day, the current week first.

Above it, its title, "cette semaine", or for another week, its Sunday, e.g. "semaine du 27 décembre" or "semaine du 1er
novembre", then, at the end of the line, "←" and "→" ("semaine précédente" and "semaine suivante" for screen readers),
which work as the calendar's do (see [Calendrier](#calendrier)), from the week the earliest event starts in to the week
the latest one does, the current week always included. The week shown stays as it is when changing tabs, while filtering,
and once the clock goes past midnight into the next one.

Each column has the day of the month, with "auj." for today, which stands out, "demain" for tomorrow, or the day of the
week, e.g. "lun", and then the events that start that day, upcoming and past, or "—" on a grey background when there are
none. The numbers of the days before today, and the past events, are greyed out, as in the calendar. An event that's
still going on isn't greyed out, even under the day before. Each event has its times, its title and its lineup, as in the
list, and, when it's cancelled, it's crossed out, with an "annulé" tag, as in the list too. The upcoming ones are in the
list as well. The box of an event that has an event on RA links to it, the whole box (see
[Boxes linking to RA](#boxes-linking-to-ra)).

On narrow screens like phones, the days scroll sideways, a few at a time, and the boxes aren't links: the lists' lines
have theirs. The row starts at today, or as far as it goes, and in another week, at its Sunday, each time a week shows,
and again when the days' width changes, e.g. when a phone is rotated, without animation, and without scrolling the page.
The fade at the row's start (see [Fades where there's more](architecture.md#fades-where-theres-more)) is no wider than
the days' margin, so that the day it starts at stays whole.

## The list

In "à venir" and "passés", the tab's events that the filters keep, grouped by month, e.g. "octobre 2026", each on
one line, with:

- Its date, e.g. "mer 14", on the first line of its day. The other lines of the day leave it out.
- Its flyer, at its 320-pixel size (see [Photos](../server/artists.md#photos)), or, when it has none and only one of its
  sets isn't cancelled, that set's cover, if it has one (see [Covers](../server/sessions.md#covers)), downloaded once
  it's about to come into view, as a small square thumbnail, cropped from the middle. Otherwise, a plain placeholder.
- Its lineup, the names of its artists in capitals, in bold, separated by "/". They're the event's `lineup` (see
  [Events](../server/events.md#whats-public)), or for a cancelled event, whose `lineup` leaves out its cancelled sets,
  the performers of all of its sets, in the sets' order, then each set's performers' order, each artist once. Without
  any, it's the event's title for a cancelled event, in the same style, "OPEN JAM" for a synth meetup, as on RA, and
  "à confirmer" for the others.
- Its title, in lowercase, as a tag.
- Its times.
- "voir sur RA ↗", a link to its event on RA, when it has one, which opens in a new tab, and which screen readers name
  after the event, e.g. "voir sur RA : SYNTH MEETUPS, samedi 3 octobre 2026".

A cancelled event stays listed, crossed out, with an "annulé" tag. Tags aren't links. On narrow screens like phones,
the title and the times go under the lineup, and the link, on the lineup's line, reads "RA ↗". The flyer goes under the
date, as wide as the date's column, and just as far down on the lines that leave the date out, so that the flyers line
up down the list.

## Calendrier

In "calendrier", in place of "cette semaine" and the list, a month at a time, the events that the filters keep, upcoming
and past, each on the day it starts, in Québec, as in "cette semaine": an event that goes on past midnight is only on
its first day. The header and the categories count all of the tab's events, whichever month is shown.

Above the month, its name, e.g. "décembre 2026", then "←" and "→" ("mois précédent" and "mois suivant" for screen
readers), which show the month before and the one after, even without events, then, at the end of the line,
"s'abonner au calendrier", a link to the calendar feed of the events
(see [`GET /calendar.ics`](../server/events.md#get-calendarics)), `webcal://<site's host>/calendar.ics`, which opens the
calendar app. On narrow screens like phones, the link goes on a line of its own, under the month's name and the arrows.
The months shown go from the month the earliest event starts in, in Québec, to the month the latest one starts in,
today's month always included, whatever the filters. At either end, the arrow that would go further is greyed out and
does nothing, but keeps the focus, and screen readers announce it as unavailable; without any event, both are. Screen
readers announce the month when it changes. The tab first shows the month it is when the page opens, even once the
clock goes past midnight into the next one, and the month shown stays as it is when changing tabs.

The month is a table with the days of the week, "dim" to "sam", then the weeks that have the month's days, from 4 to 6.
Each day has its number, then its events, in order of their start, in the server's order for those that start at the
same time, each with its start time, e.g. "18 h", its title, in lowercase, and its lineup, as in the list, on as many
lines as it takes. A cancelled event is crossed out, with an "annulé" tag, as in the list. The box of an event that has
an event on RA links to it, the whole box (see [Boxes linking to RA](#boxes-linking-to-ra)). Today's
number stands out, as in "cette semaine", and the numbers of the days before it, and the past events, are greyed out.
The days of the months before and after are faded out, with their events. Screen readers name the table by its month,
read each day by its date, e.g. "jeudi 11 décembre 2026", and say which one is today.

When none of the month's own days has an event that the filters keep, the month says so under it, whatever the days of
the months before and after have: "Aucun événement en décembre 2026.", or while filtering, "Aucun événement en décembre
2026 pour « <what's searched> ».", or, without a search, "Aucun événement en décembre 2026 dans ces catégories.".

### On phones

On narrow screens like phones, as for the list, each day has its number and, in place of its events' words, a small
square for each event, in the same order, filled, grey once past, hollow when cancelled. Under the month, its own days'
events are listed, in order of their start, as lines like those of the list (see [The list](#the-list)). Tapping a day,
of the month or of the months before and after, selects it, without scrolling the page: only its events are listed then,
or else "Rien ce jour-là." is, in place of anything else under the month. Tapping it again, or changing the month,
unselects it, and it stays selected when changing tabs, like the month. With the keyboard, the month is one stop: Tab
goes to the selected day, or else to today, when it's in the month's grid, or else to the month's first day; the arrows
move between days, within the grid, and Enter or Space selects the day, or unselects it. Screen readers read each day by
its date and how many events it has, e.g. "jeudi 11 décembre 2026, 2 événements", "…, 1 événement" or "…, aucun
événement", and say which one is today, and which one is selected.

## Boxes linking to RA

In "cette semaine" and the calendar, except on narrow screens like phones, the box of an event that has an event on RA
links to it, as "voir sur RA ↗" does in the list: the whole box is clickable, and opens the event on RA in a new tab.
Screen readers read what the box says, then the link, named as the list's, e.g. "voir sur RA : SYNTH MEETUPS, samedi 3
octobre 2026". The box shows it's clickable: under the pointer, which becomes a hand, it inverts, black, with its words
in white but its title in light grey, past events' grey boxes too. With the keyboard, it's outlined as the page's other
links are. The boxes of events without one on RA aren't links, and tags never are.

## Endpoints

- `GET /api/events`, with `from`, and `GET /api/events/flyers/:image/:size` for the 320-pixel size of each flyer, at the
  URL its event gives, and it links to `GET /calendar.ics`.

The page also loads the covers it shows from where their `cover` says (see [Covers](../server/sessions.md#covers)).
