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
e.g. "18 h – 22 h". Events are in the server's order, and have no venue or city, since they're always at the studio.

The page takes the whole width of the screen, with margins on its sides. From top to bottom, it shows its header, the
filters, "cette semaine" and the list of events, as below.

## Header

"Programmation", and under it, the link to the promoter page on RA, "parking.radio sur Resident Advisor ↗", then how
many events each tab has, e.g. "13 à venir · 125 passés", or "1 passé", or, while filtering (see below), how many of the
tab's events are shown, e.g. "7 sur 13 événements", or "1 sur 1 événement".

## Filters

Under the header, together:

- On the left, a search field, "artiste / événement", which keeps the events that have each word typed in their title or
  in the name of one of the artists their line shows (see [The list](#the-list)), on its own or in a longer word,
  whatever their case and accents, with "œ" and "æ" the same as "oe" and "ae", and hyphens, apostrophes and dots
  separating words like spaces. A button in the field clears it.
- On the right, the tabs, "à venir", the upcoming events, shown first, and "passés", the past ones.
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
What's searched and the categories selected stay as they are when changing tabs. When the tab has no events, it says
"Rien de prévu pour le moment. Revenez bientôt." or "Aucun événement passé.", whatever the filters, and when it has
some, but none is shown, "Aucun événement à venir pour « <what's searched> ».", or "passé" for past events, or, without
a search, "Aucun événement à venir dans ces catégories.", or "passé" for past events.

On narrow screens like phones, the search field takes the whole width, with the tabs under it, and the categories are a
single row that scrolls sideways, with "tout effacer" after it, always in view.

## Cette semaine

In "à venir", while it's not filtering and has events, even when none is in the next 7 days: "cette semaine", the next
7 days, from today, in Québec, one column per day. Each column has the day of the month, with "auj." for today, which
stands out, "demain" for tomorrow, or the day of the week, e.g. "lun", and then the upcoming events that start that day,
or "—" when there are none, and then the day is greyed out. So an event that started the day before and is still going
on is only in the list. Each event has its times, its title and its lineup, as in the list, and, when it's cancelled,
it's crossed out, with an "annulé" tag, as in the list too. They aren't links, and they're in the list as well. On
narrow screens like phones, the days scroll sideways, a few at a time.

## The list

The tab's events shown, grouped by month, e.g. "octobre 2026", each on one line, with:

- Its date, e.g. "mer 14", on the first line of its day. The other lines of the day leave it out.
- Its flyer, at its 320-pixel size (see [Photos](../server/artists.md#photos)), downloaded once it's about to come into
  view, as a small square thumbnail, cropped from the middle, or a plain placeholder for an event without one.
- Its lineup, the names of its artists in capitals, in bold, separated by "/". They're the event's `lineup` (see
  [Events](../server/events.md#whats-public)), or for a cancelled event, whose `lineup` leaves out its cancelled sets,
  the performers of all of its sets, in the sets' order, then each set's performers' order, each artist once. Without
  any, it's the event's title for a cancelled event, in the same style, "OPEN JAM" for a synth meetup, as on RA, and
  "à confirmer" for the others.
- Its title, in lowercase, as a tag.
- Its times.
- "voir sur RA →", a link to its event on RA, when it has one.

A cancelled event stays listed, crossed out, with an "annulé" tag. Tags aren't links. On narrow screens like phones,
the flyer is left out, the title and the times go under the lineup, and the link, on the lineup's line, reads "RA →".

## Endpoints

- `GET /api/events`, with `from`, and `GET /api/events/flyers/:image/:size` for the 320-pixel size of each flyer, at the
  URL its event gives.
