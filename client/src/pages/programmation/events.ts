import type { Schema } from '../../api/client'
import { addDays, formatMonthName, monthOf, quebecDay } from '../../quebec-time'
import { hasEachWord } from '../../public-lists'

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
    return hasEachWord([event.title, ...artistsOf(event)], words)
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
export function thumbnailOf(event: PublicEvent): string | null {
  if (event.flyer) return event.flyer[320]
  const sets = event.sets.filter((set) => !set.cancelled)
  return sets.length === 1 ? sets[0].cover : null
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

// The 7 days of the week that starts on `sunday` ("YYYY-MM-DD"), each with the events of `events` that start that day.
export function weekOf(events: PublicEvent[], sunday: string): { day: string; events: PublicEvent[] }[] {
  const byDay = eventsByDay(events, Array.from({ length: 7 }, (_, offset) => addDays(sunday, offset)))
  return [...byDay].map(([day, events]) => ({ day, events }))
}

// The classes of what stands for `event` in a day, of the week or of the calendar: `base`, if any, whether it's past, i.e.
// one of `past`, the ids of the past events, and whether it's cancelled.
export function eventClasses(event: PublicEvent, past: ReadonlySet<string>, base?: string): string | undefined {
  return [base, past.has(event.id) && 'past', event.cancelled && 'cancelled'].filter(Boolean).join(' ') || undefined
}

// The name of the week that starts on `sunday` ("YYYY-MM-DD"), other than the current one, e.g. "semaine du 27 décembre",
// or "semaine du 1er novembre", which Intl writes "1 novembre".
export function weekName(sunday: string): string {
  const day = Number(sunday.slice(8))
  return `semaine du ${day === 1 ? '1er' : day} ${formatMonthName(monthOf(sunday))}`
}

// The first and last days ("YYYY-MM-DD") among those that `events` start on, in Québec, and `today`. The calendar goes
// from the first one's month to the last one's, and the week from the first one's week to the last one's.
export function daySpan(events: PublicEvent[], today: string): { first: string; last: string } {
  const days = [today, ...events.map((event) => quebecDay(event.start))].sort()
  return { first: days[0], last: days.at(-1)! }
}
