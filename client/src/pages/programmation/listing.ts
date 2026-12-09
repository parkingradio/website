import type { Schema } from '../../api/client'
import { withCancelled } from '../../public-events'

// What Programmation lists: the public events, as the rows it shows.

// An event as a row of the page shows it.
export type Row = {
  id: string
  title: string
  start: string
  end: string
  lineup: string[]
  // The image the row shows as its flyer, or null for the placeholder.
  flyer: string | null
  // The event's page on RA, which its flyer, title and « voir sur RA » link to, or null when it has none.
  url: string | null
}

// What the page lists, in the server's order: the upcoming events the soonest first, and the past ones the most recent
// first.
export type Listing = { upcoming: Row[]; past: Row[] }

// What a synth meetup without performers has as its lineup, as Parking Radio's synth meetups do on RA.
const SYNTH_MEETUP_LINEUP = 'OPEN JAM'

// The event's lineup, as the server gives it, or else OPEN JAM for a synth meetup that isn't cancelled, as the calendar feed
// has it (`description` in server/src/events/calendar.ts). Unlike the lineup of a session's event on RA (`raLineup` in
// server/src/ra-publication/event.ts), other events without one have none, rather than their title.
function lineup(event: Schema<'Event'>): string[] {
  if (event.lineup.length > 0) return event.lineup.map((artist) => artist.name)
  return event.type === 'synth-meetup' && !event.cancelled ? [SYNTH_MEETUP_LINEUP] : []
}

// The public events, the announced sessions. Their flyers come from our server, at their smallest size, for thumbnails,
// at the URL the event gives (see "Public profiles" in docs/design/server/artists.md).
export function eventsListing(data: Schema<'Events'>): Listing {
  const row = (event: Schema<'Event'>): Row => ({
    id: event.id,
    title: withCancelled(event.title, event.cancelled),
    start: event.start,
    end: event.end,
    lineup: lineup(event),
    flyer: event.flyer && event.flyer[320],
    url: event.raEvent,
  })
  return { upcoming: data.upcoming.map(row), past: data.past.map(row) }
}
