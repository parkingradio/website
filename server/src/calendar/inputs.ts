import { YEAR_DAYS, addDays, dayStart, quebecDay, yearBack } from '../api/formats.js'
import { after, sessionTitle } from '../sessions/fields.js'
import type { SessionWithoutSets, SessionsStore } from '../sessions/store.js'
import { conflicts, countedThings } from './conflicts.js'
import type { CalendarSession, Conflict, Period, UnavailabilityThing } from './conflicts.js'
import type { CalendarEvent } from './events.js'
import type { CalendarFeedsStore, StoredFeed } from './feeds.js'
import type { FeedKind } from './fields.js'
import type { CalendarReads, FeedRead } from './reads.js'
import { availableTime } from './protected-time.js'

// What the studio's calendar is worked out from (see "The calendar" in docs/design/server/calendar.md), which
// GET /api/admin/calendar, its conflicts' endpoints and the team's calendar of available time take from here, so that
// they agree.

// A session, as the calendar counts it.
function calendarSession(row: SessionWithoutSets): CalendarSession {
  const { id, startAt: start, durationMinutes, status } = row
  return { id, title: sessionTitle(row), start, end: start && after(start, durationMinutes), status, assigneeIds: row.assignees.map(({ id }) => id) }
}

type Sources = { feeds: CalendarFeedsStore; reads: CalendarReads; sessions: Pick<SessionsStore, 'forCalendar'> }

// A feed, with what was read from it, if anything.
type FeedWithRead = { feed: StoredFeed; read: FeedRead | undefined }

// Every feed, with what was read from it, if anything (see `CalendarReads.of`), taken once, so that its status and its
// events are from the same read, that of the feed as it is now, whose kind says what its events are, and the
// unavailabilities that those reads give, in the order of the feeds, then as they were read, which ties keep (see
// `thingOrder` in conflicts.ts).
async function feedsWithReads({ feeds, reads }: Pick<Sources, 'feeds' | 'reads'>) {
  const withReads: FeedWithRead[] = (await feeds.list()).map((feed) => ({ feed, read: reads.of(feed) }))
  const eventsOf = <Item>(kind: FeedKind, item: (feedId: string, event: CalendarEvent) => Item) =>
    withReads.filter(({ feed }) => feed.kind === kind).flatMap(({ feed, read }) => (read?.events ?? []).map((event) => item(feed.id, event)))
  const unavailabilities: UnavailabilityThing[] = eventsOf('unavailabilities', (feedId, event) => ({ kind: 'unavailability' as const, feedId, ...event }))
  return { withReads, eventsOf, unavailabilities }
}

// The conflicts the server has at `now`, those that end after a year back (see "Conflicts" in
// docs/design/server/calendar.md), whose two things overlap during some of `period`, or of any time without it, in their
// order, with every feed and what was read from it, as `calendarInputs` gives them, and whether some `unavailabilities`
// feed hasn't been read with the link it has yet, so that its conflicts aren't known.
export async function conflictInputs(
  { feeds, reads, sessions }: { feeds: CalendarFeedsStore; reads: CalendarReads; sessions: Pick<SessionsStore, 'counted'> },
  { now, period }: { now: Date; period?: Period },
): Promise<{ withReads: FeedWithRead[]; unread: boolean; found: Conflict[] }> {
  const { withReads, unavailabilities } = await feedsWithReads({ feeds, reads })
  const unread = withReads.some(({ feed, read }) => feed.kind === 'unavailabilities' && read === undefined)
  // A conflict's overlap takes some of the window, from a year back, exactly when it ends after a year back. Without
  // `period`, it goes as far as unavailabilities do, since there's no conflict without one.
  const since = yearBack(now)
  const from = period && period.from > since ? period.from : since
  const to = period?.to ?? unavailabilities.reduce((latest, { end }) => (end > latest ? end : latest), from)
  if (from >= to) return { withReads, unread, found: [] }
  const window = { from, to }
  const counted = (await sessions.counted(window)).map(calendarSession)
  return { withReads, unread, found: conflicts(counted, unavailabilities, window) }
}

// What the calendar of the time from `range.from` to `range.to`, or of the year ahead without `range`, is worked out from
// at `now`, with the available time from `since` rather than from 00:00 today when it's given:
// - `today`, in Québec, and `window`, the year ahead, from 00:00 on it;
// - every feed, with what was read from it, if anything (see `CalendarReads.of`), taken once, so that its status and its
//   events are from the same read, that of the feed as it is now, whose kind says what its events are;
// - the unavailabilities and the holds that those reads give, in the order of the feeds, then as they were read, which
//   ties keep (see `thingOrder` in conflicts.ts), the holds being null without a `holds` feed, when nothing is known to
//   be protected or not;
// - the sessions `forCalendar` gives: `given`, and every one the calendar counts, as it counts them (`counted`);
// - and `available`, the available time of the year ahead, or, with `since`, that from `since` to the year ahead's end,
//   with the stretch going on at `since` whole, from all of these.
// Without `range`, `forCalendar` gives the year ahead's sessions with their sets, which only `given` has and its callers
// then don't need: loading them costs little, as /sessions.ics loads more.
export async function calendarInputs({ feeds, reads, sessions }: Sources, { now, range, since }: { now: Date; range?: Period; since?: Date }) {
  const today = quebecDay(now)
  const window: Period = { from: dayStart(today), to: dayStart(addDays(today, YEAR_DAYS)) }
  // With `since`, the available time is worked out from a year before it, so that the stretch going on then has its own
  // start, unless protected time goes on from even further back, which doesn't matter for a calendar's oldest stretch.
  const availableWindow: Period = since === undefined ? window : { from: dayStart(addDays(quebecDay(since), -YEAR_DAYS)), to: window.to }
  const [{ withReads, eventsOf, unavailabilities }, { given, others }] = await Promise.all([
    feedsWithReads({ feeds, reads }),
    sessions.forCalendar(range ?? window, availableWindow),
  ])
  const holds = withReads.some(({ feed }) => feed.kind === 'holds') ? eventsOf('holds', (_feedId, event) => event) : null
  const counted = [...given, ...others].map(calendarSession)
  const stretches = availableTime(holds ?? [], countedThings(counted, unavailabilities), availableWindow)
  const available = since === undefined ? stretches : stretches.filter(({ end }) => end > since)
  return { today, window, withReads, unavailabilities, holds, given, counted, available }
}
