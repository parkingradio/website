import type { Schema } from '../../api/client'
import { normalize } from '../../normalize'
import { QUEBEC_TIME_ZONE, addDays, monthOf, quebecDay } from '../../quebec-time'

// What Programmation does with the public events (see docs/design/client/programmation.md): their categories, what's
// searched, their lineups, and how they're laid out, by month, over the week and in the calendar. The page itself is
// programmation.tsx.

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

// The image a line shows as the event's flyer: its flyer, at its 320-pixel size, or for an event without one that has only
// one set that isn't cancelled, that set's cover, if it has one, and otherwise none, for the placeholder.
type Thumbnail = { kind: 'flyer' | 'cover'; url: string }

export function thumbnailOf(event: PublicEvent): Thumbnail | null {
  if (event.flyer) return { kind: 'flyer', url: event.flyer[320] }
  const sets = event.sets.filter((set) => !set.cancelled)
  return sets.length === 1 && sets[0].cover ? { kind: 'cover', url: sets[0].cover } : null
}

// E.g. "1 passé" or "20 passés".
export const plural = (count: number, word: string) => `${count} ${word}${count > 1 ? 's' : ''}`

const monthFormat = new Intl.DateTimeFormat('fr-CA', { timeZone: QUEBEC_TIME_ZONE, month: 'long', year: 'numeric' })
const weekdayFormat = new Intl.DateTimeFormat('fr-CA', { timeZone: QUEBEC_TIME_ZONE, weekday: 'short' })

// E.g. "mer", the day of the week of `date` in Québec, without the dot Intl writes.
export const weekday = (date: Date) => weekdayFormat.format(date).replace('.', '')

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

// The events of `events` that start on each of `days` ("YYYY-MM-DD"), in Québec, in order of their start, and in their
// order for those that start at the same time: an event that goes on past midnight, or started the day before, is only
// under the day it starts.
export function eventsByDay(events: PublicEvent[], days: string[]): Map<string, PublicEvent[]> {
  const byDay = new Map(days.map((day) => [day, [] as PublicEvent[]]))
  for (const event of events) byDay.get(quebecDay(event.start))?.push(event)
  // Sorting is stable, so it keeps their order for those that start at the same time.
  for (const onDay of byDay.values()) onDay.sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
  return byDay
}

// The 7 days from `today` ("YYYY-MM-DD", in Québec), each with the events of `upcoming` that start that day.
export function weekOf(upcoming: PublicEvent[], today: string): { day: string; events: PublicEvent[] }[] {
  const byDay = eventsByDay(upcoming, Array.from({ length: 7 }, (_, offset) => addDays(today, offset)))
  return [...byDay].map(([day, events]) => ({ day, events }))
}

// The months the calendar shows ("YYYY-MM"): from the month the earliest of `events` starts in, in Québec, to the month
// the latest one starts in, with the month of `today` ("YYYY-MM-DD") always among them.
export function calendarMonths(events: PublicEvent[], today: string): { first: string; last: string } {
  const months = [monthOf(today), ...events.map((event) => monthOf(quebecDay(event.start)))].sort()
  return { first: months[0], last: months.at(-1)! }
}
