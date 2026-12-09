import type { CalendarSession, Period } from './conflicts.js'
import { takesSomeOf } from './conflicts.js'
import { sessionsToCome } from './to-come.js'

// The time that's protected for sessions, from the holds of the `holds` feeds, the sessions outside protected time that
// need settling, and the available time (see "Protected time" and "Availability" in docs/design/server/calendar.md).

export type Span = { start: Date; end: Date }

// The time that `spans` take, e.g. the time that holds protect, as periods that don't overlap or follow each other, by
// start: spans that overlap or follow each other are one.
export function mergedSpans(spans: Span[]): Span[] {
  const merged: Span[] = []
  for (const { start, end } of [...spans].sort((a, b) => a.start.getTime() - b.start.getTime())) {
    const last = merged.at(-1)
    if (last && start <= last.end) {
      if (end > last.end) last.end = end
    } else {
      merged.push({ start, end })
    }
  }
  return merged
}

// The sessions outside protected time, among `sessions`, with `holds` the holds of every `holds` feed, or null without a
// `holds` feed, when there are none, and `unavailabilities` those of every `unavailabilities` feed: the sessions to come
// (see `sessionsToCome`) some of whose time, from their start, or from `now` if that's later, to their end, is neither
// held nor during an unavailability, by start.
export function unprotectedSessions<Session extends CalendarSession>(
  sessions: Session[],
  holds: Span[] | null,
  { window, now, unavailabilities }: { window: Period; now: Date; unavailabilities: Span[] },
): (Session & Span)[] {
  if (holds === null) return []
  const judged = sessionsToCome(sessions, { window, now })
  if (judged.length === 0) return []
  // Only the holds and unavailabilities that can cover some of them: reads keep events from a year back to two years
  // after them.
  const last = Math.max(...judged.map(({ end }) => end.getTime()))
  const periods = mergedSpans([...holds, ...unavailabilities].filter(({ start, end }) => end > now && start.getTime() < last))
  // Since the periods don't overlap or follow each other, what's covered is within a single one of them.
  const isCovered = (start: Date, end: Date) => periods.some((period) => period.start <= start && end <= period.end)
  return judged.filter(({ start, end }) => !isCovered(start > now ? start : now, end))
}

// The available time of `window`: the time `holds` protect, of any feeds, without any of `taking`, as stretches that
// don't overlap or follow each other, by start, cut only at the window's edges. `taking` is what keeps sessions out of
// that time: the sessions that aren't cancelled, with a start, and the unavailabilities.
export function availableTime(holds: Span[], taking: Span[], window: Period): Span[] {
  const { from, to } = window
  // Only what takes some of the window.
  const inWindow = takesSomeOf(window)
  const taken = taking.filter(inWindow).sort((a, b) => a.start.getTime() - b.start.getTime())
  const stretches: Span[] = []
  for (const period of mergedSpans(holds.filter(inWindow))) {
    const end = period.end < to ? period.end : to
    // From when the period is available, as far as what's taken so far goes.
    let availableFrom = period.start > from ? period.start : from
    for (const { start, end: takenUntil } of taken) {
      if (availableFrom >= end || start >= end) break
      if (start > availableFrom) stretches.push({ start: availableFrom, end: start })
      if (takenUntil > availableFrom) availableFrom = takenUntil
    }
    if (availableFrom < end) stretches.push({ start: availableFrom, end })
  }
  return stretches
}
