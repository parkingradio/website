import type { CalendarSession, Period } from './conflicts.js'
import { takesSomeOf } from './conflicts.js'
import { sessionsToCome } from './to-come.js'

// The time that's protected for sessions, from the holds of the `holds` feeds, the sessions outside it, and the
// available time (see "Protected time" and "Availability" in docs/design/server/calendar.md).

export type Span = { start: Date; end: Date }

// The time that `holds` take, of any feeds, as periods that don't overlap or follow each other, by start: holds that
// overlap or follow each other are one.
export function protectedTime(holds: Span[]): Span[] {
  const merged: Span[] = []
  for (const { start, end } of [...holds].sort((a, b) => a.start.getTime() - b.start.getTime())) {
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
// `holds` feed, when there are none, and `approved` the times of the unavailabilities of each session's approved
// conflicts, by its id, which count as protected for it alone: the sessions to come (see `sessionsToCome`) that aren't
// within protected time from their start, or from `now` if that's later, to their end, by start.
export function unprotectedSessions<Session extends CalendarSession>(
  sessions: Session[],
  holds: Span[] | null,
  { window, now, approved }: { window: Period; now: Date; approved: Map<string, Span[]> },
): (Session & Span)[] {
  if (holds === null) return []
  const judged = sessionsToCome(sessions, { window, now })
  if (judged.length === 0) return []
  // Only the holds that can protect some of them: reads keep holds from a year back to two years after them.
  const last = Math.max(...judged.map(({ end }) => end.getTime()))
  const periods = protectedTime(holds.filter(({ start, end }) => end > now && start.getTime() < last))
  // Since the periods don't overlap or follow each other, what's protected is within a single one of them.
  const isWithin = (within: Span[], start: Date, end: Date) => within.some((period) => period.start <= start && end <= period.end)
  return judged.filter(({ id, start, end }) => {
    const from = start > now ? start : now
    const own = approved.get(id)
    const within = own ? protectedTime([...periods, ...own]) : periods
    return !isWithin(within, from, end)
  })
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
  for (const period of protectedTime(holds.filter(inWindow))) {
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
