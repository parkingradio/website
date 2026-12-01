import { createHash } from 'node:crypto'
import type { Status } from '../sessions/fields.js'

// The calendar's conflicts: the sessions that overlap unavailabilities (see "Conflicts" in
// docs/design/server/calendar.md).

// A session, as the calendar counts it: one without a start, or that's cancelled, doesn't count.
export type CalendarSession = { id: string; title: string; start: Date | null; end: Date | null; status: Status }

// The things on the studio's calendar, as conflicts give them. An unavailability's title is "" when it has none.
export type SessionThing = { kind: 'session'; id: string; title: string; start: Date; end: Date; status: Status }
export type UnavailabilityThing = { kind: 'unavailability'; feedId: string; start: Date; end: Date; wholeDay: boolean; title: string }
export type Thing = SessionThing | UnavailabilityThing

// A session and an unavailability that overlap, from `start` to `end`, in their order.
export type Conflict = { start: Date; end: Date; things: [Thing, Thing] }

export type Period = { from: Date; to: Date }

export const compareStrings = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

// Whether something from `start` to `end` takes some of `period`: one without a start takes none.
export const takesSomeOf =
  ({ from, to }: Period) =>
  ({ start, end }: { start: Date | null; end: Date | null }) =>
    start !== null && end !== null && start < end && end > from && start < to

// By start, then end.
const byStartThenEnd = (a: { start: Date; end: Date }, b: { start: Date; end: Date }) =>
  a.start.getTime() - b.start.getTime() || a.end.getTime() - b.end.getTime()

// The order of things: by start, then end, then sessions before unavailabilities, and sessions by id. Unavailabilities
// that are tied stay in the order they're given in, so that sorting them is stable as long as they're given in a stable
// order, e.g. by feed, then as they were read.
export function thingOrder(a: Thing, b: Thing): number {
  return (
    byStartThenEnd(a, b) ||
    Number(a.kind === 'unavailability') - Number(b.kind === 'unavailability') ||
    (a.kind === 'session' && b.kind === 'session' ? compareStrings(a.id, b.id) : 0)
  )
}

// The things the calendar counts, among `sessions` and `unavailabilities`: the sessions with a start that aren't
// cancelled, done ones too, and the unavailabilities.
export function countedThings(sessions: CalendarSession[], unavailabilities: UnavailabilityThing[]): Thing[] {
  const counted = sessions.flatMap(({ id, title, start, end, status }) =>
    start && end && status !== 'cancelled' ? [{ kind: 'session' as const, id, title, start, end, status }] : [],
  )
  return [...counted, ...unavailabilities]
}

// The conflicts of `sessions` and `unavailabilities` whose overlap takes some of `window`: by start, then end, then the
// places of their two things in the order of things (see `thingOrder`), each conflict's things in that order too.
export function conflicts(sessions: CalendarSession[], unavailabilities: UnavailabilityThing[], window: Period): Conflict[] {
  // The overlap of two things takes some of the window exactly when they overlap, and each one takes some of it.
  const things = countedThings(sessions, unavailabilities).filter(takesSomeOf(window)).sort(thingOrder)

  // Going through the things in order, each one overlaps the things before it that haven't ended yet, which started at
  // the same time as it, or before: of those, it's in conflict with the things of the other kind.
  const found: (Conflict & { places: [number, number] })[] = []
  const going: Record<Thing['kind'], number[]> = { session: [], unavailability: [] }
  things.forEach((thing, place) => {
    const other = thing.kind === 'session' ? 'unavailability' : 'session'
    going[other] = going[other].filter((before) => things[before].end > thing.start)
    for (const before of going[other]) {
      const end = things[before].end < thing.end ? things[before].end : thing.end
      found.push({ start: thing.start, end, things: [things[before], thing], places: [before, place] })
    }
    going[thing.kind].push(place)
  })
  return found
    .sort((a, b) => a.start.getTime() - b.start.getTime() || a.end.getTime() - b.end.getTime() || a.places[0] - b.places[0] || a.places[1] - b.places[1])
    .map(({ start, end, things }) => ({ start, end, things }))
}

// A conflict's session, and its unavailability.
export const sessionOf = ({ things }: Pick<Conflict, 'things'>) => things.find((thing): thing is SessionThing => thing.kind === 'session')!
export const unavailabilityOf = ({ things }: Pick<Conflict, 'things'>) => things.find((thing): thing is UnavailabilityThing => thing.kind === 'unavailability')!

// What a conflict is about: its session, by its id, whatever its times, and its unavailability's feed, start, end, whether
// it takes whole days, and title. Its id is made from it, and its approval is kept by it (see approvals.ts).
export type ConflictSubject = { sessionId: string; unavailability: Omit<UnavailabilityThing, 'kind'> }

export function subjectOf(conflict: Pick<Conflict, 'things'>): ConflictSubject {
  const { feedId, start, end, wholeDay, title } = unavailabilityOf(conflict)
  return { sessionId: sessionOf(conflict).id, unavailability: { feedId, start, end, wholeDay, title } }
}

// A conflict's id, made from what it's about.
export function conflictId({ sessionId, unavailability: { feedId, start, end, wholeDay, title } }: ConflictSubject): string {
  const about = JSON.stringify([sessionId, feedId, start.toISOString(), end.toISOString(), wholeDay, title])
  return createHash('sha256').update(about).digest('hex').slice(0, 32)
}
