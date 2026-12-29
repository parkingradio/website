# Programmation (legacy)

The version of [Programmation](programmation.md) shown while the `nouvelle-programmation` feature flag is off (see
[Features](../server/features.md)). It lists Parking Radio's events, in the site's own style: the public events, its
announced sessions (see [Events](../server/events.md)), as [`GET /api/events`](../server/events.md#get-apievents) gives
them without a time range. Until it knows whether the flag is on, the page only says that it's loading, without a title
(see [Programmation](programmation.md)), and only then asks for the events, and shows the title, the calendar link and
that it's loading, as below, until it has them.

The page has two tabs, "à venir" (upcoming, soonest first) and "passés" (the 20 most recent past events, most recent
first), in the order the server gives them. Events are grouped by month, and a tab without any says so. Days, months and
times are in Québec time, like the rest of the site (see
[Dates, times and durations](architecture.md#dates-times-and-durations)). The name "parking.radio" is always shown in
lowercase, whatever its case in an event's title or lineup. The header links to the promoter page on RA
(`https://ra.co/promoters/183980`).

Each event shows its date, and:

- Its title, or, for a cancelled event, which stays listed, "[CANCELLED] " then its title, the way RA marks its
  cancelled events.
- Its start and end (see [Events](../server/events.md)), but no venue or city, since the events are always at the
  studio.
- Its lineup, the event's `lineup` (see [Events](../server/events.md#whats-public)). A synth meetup without one that
  isn't cancelled shows "OPEN JAM", as on RA, and any other event without one shows no lineup.
- Its flyer, at its 320-pixel size (see [Public sizes](../server/images.md#public-sizes)), downloaded once it's about to
  come into view, and shown as a small square thumbnail, cropped from the middle. Events without a flyer get a plain
  placeholder.

When the event has an event on RA, its flyer, title and a "voir sur RA ↗" button link to it. Otherwise, neither its flyer
nor its title is a link, and there's no button.

If the events can't be loaded, for any reason, the page says so and links to the promoter page instead.

The header also links to the calendar feed of the events (see
[`GET /calendar.ics`](../server/events.md#get-calendarics)), whether the events are loading, loaded, or couldn't be, since
the feed doesn't depend on them: "s'abonner au calendrier", a link to `webcal://<site's host>/calendar.ics`, which opens
the calendar app.

## Endpoints

- `GET /api/events`, and `GET /api/events/flyers/:image/:size` for the 320-pixel size of each flyer, at the URL its event
  gives, and it links to `GET /calendar.ics`.
