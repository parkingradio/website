import { describe, expect, it } from 'vitest'
import type { CalendarSession } from './conflicts.js'
import { sessionsToCome, unassignedSessions } from './to-come.js'

// The sessions to come, which the sessions outside protected time and those without an assignee are among (see "The
// calendar" in docs/design/server/calendar.md).

const HOUR_MS = 60 * 60 * 1000
const NOW = new Date('2026-11-23T17:00:00Z')
const at = (hours: number) => new Date(NOW.getTime() + hours * HOUR_MS)
const WINDOW = { from: at(-12), to: at(100) }

const session = (id: string, start: number | null, end: number, fields: Partial<CalendarSession> = {}): CalendarSession => ({
  id,
  title: id,
  start: start === null ? null : at(start),
  end: start === null ? null : at(end),
  status: 'planned',
  assigneeIds: [],
  ...fields,
})

describe('sessionsToCome', () => {
  it("are the planned sessions with a start that take some of the window and haven't ended, by start", () => {
    const sessions = [
      session('later', 50, 51),
      session('going-on', -1, 1),
      session('ended', -2, 0),
      session('done', 2, 3, { status: 'done' }),
      session('cancelled', 4, 5, { status: 'cancelled' }),
      session('undated', null, 1),
      session('after-the-window', 100, 101),
      session('assigned', 10, 11, { assigneeIds: ['admin-1'] }),
    ]
    expect(sessionsToCome(sessions, { window: WINDOW, now: NOW }).map(({ id }) => id)).toEqual(['going-on', 'assigned', 'later'])
  })
})

describe('unassignedSessions', () => {
  it('are the sessions to come without any assignee', () => {
    const sessions = [
      session('later', 50, 51),
      session('assigned', 10, 11, { assigneeIds: ['admin-1'] }),
      session('assigned-twice', 20, 21, { assigneeIds: ['admin-1', 'admin-2'] }),
      session('done', 2, 3, { status: 'done' }),
    ]
    expect(unassignedSessions(sessions, { window: WINDOW, now: NOW }).map(({ id }) => id)).toEqual(['later'])
  })
})
