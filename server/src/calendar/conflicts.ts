import { createHash } from 'node:crypto'
import type { Status } from '../sessions/fields.js'

// The calendar's conflicts: the sessions that overlap unavailabilities (see "Conflicts" in
// docs/design/server/calendar.md).

// A session, as the calendar counts it: one without a start, or that's cancelled, doesn't count. `assigneeId` is the id of
// its assignee, or null when it has none.
export type CalendarSession = { id: string; title: string; start: Date | null; end: Date | null; status: Status; assigneeId: string | null }

// The things on the studio's calendar, as conflicts give them. An unavailability's title is "" when it has none.
export type SessionThing = { kind: 'session'; id: string; title: string; start: Date; end: Date; status: Status }
export type UnavailabilityThing = { kind: 'unavailability'; feedId: string; start: Date; end: Date; wholeDay: boolean; title: string }
export type Thing = SessionThing | UnavailabilityThing

// A session and an unavailability that overlap, from `start` to `end`.
export type Conflict = { start: Date; end: Date; session: SessionThing; unavailability: UnavailabilityThing }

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
// places of their sessions in the order of things (see `thingOrder`), then those of their unavailabilities.
export function conflicts(sessions: CalendarSession[], unavailabilities: UnavailabilityThing[], window: Period): Conflict[] {
  // The overlap of two things takes some of the window exactly when they overlap, and each one takes some of it.
  const things = countedThings(sessions, unavailabilities).filter(takesSomeOf(window)).sort(thingOrder)

  // Going through the things in order, each one overlaps the things before it that haven't ended yet, which started at
  // the same time as it, or before: of those, it's in conflict with the things of the other kind.
  type Placed<T extends Thing> = { thing: T; place: number }
  const found: (Conflict & { places: { session: number; unavailability: number } })[] = []
  const add = (start: Date, session: Placed<SessionThing>, unavailability: Placed<UnavailabilityThing>) => {
    const end = session.thing.end < unavailability.thing.end ? session.thing.end : unavailability.thing.end
    found.push({ start, end, session: session.thing, unavailability: unavailability.thing, places: { session: session.place, unavailability: unavailability.place } })
  }
  const notEnded = <T extends Thing>(going: Placed<T>[], at: Date) => going.filter(({ thing }) => thing.end > at)
  let sessionsGoing: Placed<SessionThing>[] = []
  let unavailabilitiesGoing: Placed<UnavailabilityThing>[] = []
  things.forEach((thing, place) => {
    if (thing.kind === 'session') {
      unavailabilitiesGoing = notEnded(unavailabilitiesGoing, thing.start)
      for (const before of unavailabilitiesGoing) add(thing.start, { thing, place }, before)
      sessionsGoing.push({ thing, place })
    } else {
      sessionsGoing = notEnded(sessionsGoing, thing.start)
      for (const before of sessionsGoing) add(thing.start, before, { thing, place })
      unavailabilitiesGoing.push({ thing, place })
    }
  })
  return found
    .sort((a, b) => byStartThenEnd(a, b) || a.places.session - b.places.session || a.places.unavailability - b.places.unavailability)
    .map(({ start, end, session, unavailability }) => ({ start, end, session, unavailability }))
}

// What a conflict is about: its session, by its id, whatever its times, and its unavailability's feed, start, end, whether
// it takes whole days, and title. Its id is made from it, and its approval is kept by it (see approvals.ts).
export type ConflictSubject = { sessionId: string; unavailability: Omit<UnavailabilityThing, 'kind'> }

// What a conflict is about of its unavailability, as its id is made from it.
const unavailabilityFields = ({ feedId, start, end, wholeDay, title }: ConflictSubject['unavailability']) => [feedId, start.toISOString(), end.toISOString(), wholeDay, title]

// A key that's the same for two unavailabilities exactly when the conflicts of a session with them have the same id.
export const unavailabilityKey = (unavailability: ConflictSubject['unavailability']) => JSON.stringify(unavailabilityFields(unavailability))

// A conflict's id, made from what it's about.
export function conflictId({ sessionId, unavailability }: ConflictSubject): string {
  const about = JSON.stringify([sessionId, ...unavailabilityFields(unavailability)])
  return createHash('sha256').update(about).digest('hex').slice(0, 32)
}
