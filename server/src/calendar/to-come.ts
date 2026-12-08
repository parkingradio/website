import type { CalendarSession, Period } from './conflicts.js'
import { takesSomeOf } from './conflicts.js'

// The sessions to come: the planned sessions of the year ahead that haven't ended, among which the calendar finds those
// that need settling, e.g. those without an assignee (see "The calendar" in docs/design/server/calendar.md).

// The sessions to come, among `sessions`: those that take some of `window`, the 365 days from today, that are planned,
// have a start, and haven't ended at `now`. By start, which is enough, since planned sessions don't overlap.
export function sessionsToCome<Session extends CalendarSession>(
  sessions: Session[],
  { window, now }: { window: Period; now: Date },
): (Session & { start: Date; end: Date })[] {
  const inWindow = takesSomeOf(window)
  return sessions
    .filter(
      (session): session is Session & { start: Date; end: Date } =>
        session.status === 'planned' && session.start !== null && session.end !== null && session.end > now && inWindow(session),
    )
    .sort((a, b) => a.start.getTime() - b.start.getTime())
}

// The sessions without an assignee, among `sessions`: the sessions to come that have no assignees, by start.
export function unassignedSessions<Session extends CalendarSession>(sessions: Session[], options: { window: Period; now: Date }) {
  return sessionsToCome(sessions, options).filter(({ assigneeIds }) => assigneeIds.length === 0)
}
