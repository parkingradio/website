import type { Schema } from '../../api/client'
import { normalize } from '../../normalize'
import { QUEBEC_TIME_ZONE, addDays, quebecDay } from '../../quebec-time'

// What Programmation does with the public events (see docs/design/client/programmation.md): their categories, what's
// searched, their lineups, and how they're laid out, by month and over the week. The page itself is programmation.tsx.

export type PublicEvent = Schema<'Event'>

// What Programmation asks `GET /api/events` for: every event, past ones included, those from the start of 2000 in
// Québec, about as early as it takes, long before any event (see "Upcoming and past" in docs/design/server/events.md).
export const EVERY_EVENT = { from: '2000-01-01T00:00-05:00' }
export type Category = Schema<'SessionType'>

// The categories, from the events' types, in the order the page shows them, by their names there. A Record, so that a new
// type can't be left out.
export const CATEGORIES: Record<Category, string> = {
  'guest-mixes': 'guest mixes',
  'live-performance': 'live',
  'synth-meetup': 'synth meetups',
  takeover: 'takeovers',
  other: 'autres',
}

// The categories that the page shows for `events`, those of one of them, or `selected`, in order, with how many of
// `events` are of each.
export function categoriesOf(events: PublicEvent[], selected: ReadonlySet<Category>): { category: Category; count: number }[] {
  return (Object.keys(CATEGORIES) as Category[])
    .map((category) => ({ category, count: events.filter((event) => event.type === category).length }))
    .filter(({ category, count }) => count > 0 || selected.has(category))
}

// The words searched for, as they're compared (see normalize), none for a search of only spaces.
export function searchedWords(search: string): string[] {
  return normalize(search).split(' ').filter(Boolean)
}

// The names of the artists a line shows for the event: those of its lineup, or for a cancelled event, whose lineup leaves
// out its cancelled sets, the performers of all of its sets, in their order, each artist once, like its lineup.
function artistsOf(event: PublicEvent): string[] {
  if (!event.cancelled) return event.lineup.map((artist) => artist.name)
  const performers = new Map(event.sets.flatMap((set) => set.performers).map((artist) => [artist.id, artist.name]))
  return [...performers.values()]
}

// The events of `categories`, or of any category when there are none, that have each of `words` in their title or in the
// name of one of the artists their line shows, on its own or in a longer word.
export function filtered(events: PublicEvent[], words: string[], categories: ReadonlySet<Category>): PublicEvent[] {
  return events.filter((event) => {
    if (categories.size > 0 && !categories.has(event.type)) return false
    const fields = [event.title, ...artistsOf(event)].map(normalize)
    return words.every((word) => fields.some((field) => field.includes(word)))
  })
}

// What a line shows as the event's lineup: the names of its artists (see artistsOf), or without any, its title for a
// cancelled event, OPEN JAM for a synth meetup, as on RA, and otherwise « à confirmer ».
export type Lineup = { kind: 'names'; names: string[] } | { kind: 'to-confirm' }

export function lineupOf(event: PublicEvent): Lineup {
  const artists = artistsOf(event)
  if (artists.length > 0) return { kind: 'names', names: artists }
  if (event.cancelled) return { kind: 'names', names: [event.title] }
  return event.type === 'synth-meetup' ? { kind: 'names', names: ['OPEN JAM'] } : { kind: 'to-confirm' }
}

const monthFormat = new Intl.DateTimeFormat('fr-CA', { timeZone: QUEBEC_TIME_ZONE, month: 'long', year: 'numeric' })

// A month of the list, e.g. "octobre 2026", with its events, each with whether it's the first of its day, which shows the
// date.
type Month = { month: string; lines: { event: PublicEvent; firstOfDay: boolean }[] }

// `events`, in their order, grouped by month.
export function byMonth(events: PublicEvent[]): Month[] {
  const months: Month[] = []
  let previousDay: string | null = null
  for (const event of events) {
    const month = monthFormat.format(new Date(event.start))
    const day = quebecDay(event.start)
    if (months.at(-1)?.month !== month) months.push({ month, lines: [] })
    months.at(-1)!.lines.push({ event, firstOfDay: day !== previousDay })
    previousDay = day
  }
  return months
}

// The 7 days from `today` ("YYYY-MM-DD", in Québec), each with the events of `upcoming` that start that day, in their
// order: an event that started the day before is only under that day.
export function weekOf(upcoming: PublicEvent[], today: string): { day: string; events: PublicEvent[] }[] {
  return Array.from({ length: 7 }, (_, offset) => {
    const day = addDays(today, offset)
    return { day, events: upcoming.filter((event) => quebecDay(event.start) === day) }
  })
}
