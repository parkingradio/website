import { describe, expect, it } from 'vitest'
import { dayStart, instantIn } from '../api/formats.js'
import type { Status } from '../sessions/fields.js'
import type { CalendarSession } from './conflicts.js'
import { availableTime, mergedSpans, unprotectedSessions } from './protected-time.js'
import type { Span } from './protected-time.js'

// The time that's protected for sessions, the sessions outside it, and the available time (see "Protected time" and
// "Availability" in docs/design/server/calendar.md).

// An instant, at a time of a day in Québec.
const at = (day: string, time: string) => instantIn(null, `${day}T${time}:00`)
const span = (from: Date, to: Date) => ({ start: from, end: to })
// A whole-day hold or unavailability, from 00:00 on its first day to 00:00 on the day after its last, which can last
// 23 or 25 hours.
const days = (first: string, next: string) => span(dayStart(first), dayStart(next))

const session = (id: string, start: Date | null, end: Date | null, status: Status = 'planned'): CalendarSession => ({ id, title: id, start, end, status, assigneeIds: [] })

// Monday, November 23, 2026, at noon in Québec, and the 365 days from today.
const NOW = at('2026-11-23', '12:00')
const WINDOW = { from: dayStart('2026-11-23'), to: dayStart('2027-11-23') }
const outside = (sessions: CalendarSession[], holds: Span[] | null, { now = NOW, window = WINDOW, unavailabilities = [] as Span[] } = {}) =>
  unprotectedSessions(sessions, holds, { window, now, unavailabilities }).map(({ id }) => id)

describe('mergedSpans', () => {
  it('makes holds that overlap or follow each other one, whatever their order, and keeps the others apart', () => {
    const ms = (instant: Date, by: number) => new Date(instant.getTime() + by)
    const holds = [
      span(at('2026-11-25', '15:00'), at('2026-11-26', '11:00')),
      // Within the one before.
      span(at('2026-11-25', '20:00'), at('2026-11-25', '22:00')),
      span(at('2026-11-25', '11:00'), at('2026-11-25', '15:00')),
      // 1 ms after the one before ends.
      span(ms(at('2026-11-26', '11:00'), 1), at('2026-11-26', '15:00')),
    ]
    expect(mergedSpans(holds)).toEqual([
      span(at('2026-11-25', '11:00'), at('2026-11-26', '11:00')),
      span(ms(at('2026-11-26', '11:00'), 1), at('2026-11-26', '15:00')),
    ])
    // The holds it's given are left as they are.
    expect(holds[0]).toEqual(span(at('2026-11-25', '15:00'), at('2026-11-26', '11:00')))
  })
})

describe('unprotectedSessions', () => {
  it('protects a session exactly as long as a hold, but not one that goes past it, even by a minute', () => {
    const holds = [span(at('2026-11-25', '11:00'), at('2026-11-25', '15:00'))]
    const sessions = [
      session('exact', at('2026-11-25', '11:00'), at('2026-11-25', '15:00')),
      session('earlier', at('2026-11-25', '10:59'), at('2026-11-25', '15:00')),
      session('later', at('2026-11-25', '11:00'), at('2026-11-25', '15:01')),
    ]
    expect(outside(sessions, holds)).toEqual(['earlier', 'later'])
  })

  it('protects a session across holds that follow each other, of one feed or several, but not across a gap of 1 ms', () => {
    const holds = [
      span(at('2026-11-25', '11:00'), at('2026-11-25', '15:00')),
      span(at('2026-11-25', '15:00'), at('2026-11-26', '11:00')),
      // Another feed's, then a third's.
      span(at('2026-11-26', '11:00'), at('2026-11-26', '13:00')),
      span(at('2026-11-26', '13:00'), at('2026-11-26', '18:00')),
      span(new Date(at('2026-11-26', '18:00').getTime() + 1), at('2026-11-26', '23:00')),
    ]
    const sessions = [
      session('chain', at('2026-11-25', '14:00'), at('2026-11-26', '18:00')),
      session('gap', at('2026-11-26', '17:00'), at('2026-11-26', '19:00')),
    ]
    expect(outside(sessions, holds)).toEqual(['gap'])
  })

  it('protects a session across a whole day of 25 hours, or of 23, and the timed holds that follow them', () => {
    const holds = [
      // November 1, 2026, when the clocks go back, then from 00:00 on the next day.
      days('2026-11-01', '2026-11-02'),
      span(at('2026-11-02', '00:00'), at('2026-11-02', '11:00')),
      // March 14, 2027, when the clocks go forward, then from 00:00 on the next day.
      days('2027-03-14', '2027-03-15'),
      span(at('2027-03-15', '00:00'), at('2027-03-15', '11:00')),
      // From 15:00 on Saturday, November 6, 2027, to 11:00 on the Sunday, when the clocks go back.
      span(at('2027-11-06', '15:00'), at('2027-11-07', '11:00')),
    ]
    const window = { from: dayStart('2026-10-01'), to: dayStart('2027-12-01') }
    const now = at('2026-10-01', '00:00')
    const sessions = [
      session('fall', at('2026-11-01', '22:00'), at('2026-11-02', '02:00')),
      session('spring', at('2027-03-14', '22:00'), at('2027-03-15', '02:00')),
      session('night', at('2027-11-06', '21:00'), at('2027-11-07', '03:00')),
      // Before the overnight hold starts.
      session('before', at('2027-11-06', '14:00'), at('2027-11-06', '16:00')),
    ]
    expect(outside(sessions, holds, { window, now })).toEqual(['before'])
  })

  it('only judges what is left of a session that is going on', () => {
    // From noon, now, to 15:00.
    const holds = [span(at('2026-11-23', '12:00'), at('2026-11-23', '15:00'))]
    const sessions = [
      session('rest-protected', at('2026-11-23', '09:00'), at('2026-11-23', '15:00')),
      session('rest-unprotected', at('2026-11-23', '09:00'), at('2026-11-23', '16:00')),
    ]
    expect(outside(sessions, holds)).toEqual(['rest-unprotected'])
  })

  it('only gives planned sessions with a start that take some of the 365 days, and have not ended', () => {
    const sessions = [
      session('planned', at('2026-11-25', '21:00'), at('2026-11-25', '23:00')),
      session('done', at('2026-11-25', '21:00'), at('2026-11-25', '23:00'), 'done'),
      session('cancelled', at('2026-11-25', '21:00'), at('2026-11-25', '23:00'), 'cancelled'),
      session('undated', null, null),
      // Started yesterday, and still going on.
      session('since-yesterday', at('2026-11-22', '21:00'), at('2026-11-23', '13:00')),
      // Ended this morning, and when it's asked for.
      session('this-morning', at('2026-11-23', '09:00'), at('2026-11-23', '11:00')),
      session('ends-now', at('2026-11-23', '10:00'), at('2026-11-23', '12:00')),
      // Starts when the 365 days end, or just before.
      session('next-year', dayStart('2027-11-23'), at('2027-11-23', '02:00')),
      session('last-day', at('2027-11-22', '23:00'), at('2027-11-23', '01:00')),
    ]
    expect(outside(sessions, [])).toEqual(['since-yesterday', 'planned', 'last-day'])
  })

  it('gives none without a `holds` feed, when nothing is known to be protected or not', () => {
    expect(outside([session('planned', at('2026-11-25', '21:00'), at('2026-11-25', '23:00'))], null)).toEqual([])
  })

  it("doesn't count the time a session overlaps an unavailability against it, with the holds that it follows or overlaps", () => {
    // A stay from 20:00 on November 25 to 11:00 the next day, the time protected from 18:00 to 20:00, and from 10:00 to
    // 13:00 the next day.
    const unavailabilities = [span(at('2026-11-25', '20:00'), at('2026-11-26', '11:00'))]
    const holds = [span(at('2026-11-25', '18:00'), at('2026-11-25', '20:00')), span(at('2026-11-26', '10:00'), at('2026-11-26', '13:00'))]
    const sessions = [
      session('before-hold', at('2026-11-25', '17:00'), at('2026-11-25', '22:00')),
      session('from-hold', at('2026-11-25', '18:00'), at('2026-11-25', '22:00')),
      session('within-stay', at('2026-11-25', '21:00'), at('2026-11-25', '23:00')),
      session('into-hold', at('2026-11-26', '09:00'), at('2026-11-26', '12:00')),
      session('past-hold', at('2026-11-26', '09:00'), at('2026-11-26', '14:00')),
    ]
    expect(outside(sessions, holds, { unavailabilities })).toEqual(['before-hold', 'past-hold'])
    // Without the stay, only the holds count.
    expect(outside(sessions, holds)).toEqual(['before-hold', 'from-hold', 'within-stay', 'into-hold', 'past-hold'])
    // Without the holds, only what's all during the stay is covered.
    expect(outside(sessions, [], { unavailabilities })).toEqual(['before-hold', 'from-hold', 'into-hold', 'past-hold'])
    // Without a `holds` feed, there are none, whatever the unavailabilities.
    expect(outside(sessions, null, { unavailabilities })).toEqual([])
  })

  it('only judges what is left of a session that is going on, which an unavailability that ended by now no longer covers', () => {
    // From 9:00 to 15:00, during a repair from 9:00, and protected from 12:30.
    const sessions = [session('going-on', at('2026-11-23', '09:00'), at('2026-11-23', '15:00'))]
    const holds = [span(at('2026-11-23', '12:30'), at('2026-11-23', '15:00'))]
    expect(outside(sessions, holds, { unavailabilities: [span(at('2026-11-23', '09:00'), at('2026-11-23', '12:30'))] })).toEqual([])
    // A repair that ended by now, at noon, or before, leaves from now to 12:30.
    expect(outside(sessions, holds, { unavailabilities: [span(at('2026-11-23', '09:00'), at('2026-11-23', '12:00'))] })).toEqual(['going-on'])
    expect(outside(sessions, holds, { unavailabilities: [span(at('2026-11-23', '09:00'), at('2026-11-23', '11:30'))] })).toEqual(['going-on'])
  })

  it('covers the part of a night session that a whole-day unavailability takes, as a stay of whole days', () => {
    // Protected from 20:00 on November 25 to midnight, then a stay of the whole of November 26.
    const holds = [span(at('2026-11-25', '20:00'), dayStart('2026-11-26'))]
    const unavailabilities = [days('2026-11-26', '2026-11-27')]
    const sessions = [
      session('into-stay', at('2026-11-25', '22:00'), at('2026-11-26', '02:00')),
      // Past the stay, where nothing is protected.
      session('past-stay', at('2026-11-26', '22:00'), at('2026-11-27', '02:00')),
    ]
    expect(outside(sessions, holds, { unavailabilities })).toEqual(['past-stay'])
  })
})

describe('availableTime', () => {
  const available = (holds: Span[], taking: Span[] = [], window = WINDOW) => availableTime(holds, taking, window)

  it('is the protected time that nothing takes, around and between what takes it', () => {
    const afternoon = [span(at('2026-11-25', '11:00'), at('2026-11-25', '18:00'))]
    expect(available(afternoon)).toEqual(afternoon)
    // A session within the hold, an unavailability that starts before it, and another within that unavailability.
    const taking = [
      span(at('2026-11-25', '15:00'), at('2026-11-25', '16:00')),
      span(at('2026-11-25', '09:00'), at('2026-11-25', '12:00')),
      span(at('2026-11-25', '10:00'), at('2026-11-25', '11:30')),
    ]
    expect(available(afternoon, taking)).toEqual([span(at('2026-11-25', '12:00'), at('2026-11-25', '15:00')), span(at('2026-11-25', '16:00'), at('2026-11-25', '18:00'))])
    // Something that takes all of it, or more, and something that ends when it starts, or starts when it ends.
    expect(available(afternoon, [span(at('2026-11-25', '10:00'), at('2026-11-26', '00:00'))])).toEqual([])
    expect(available(afternoon, [span(at('2026-11-25', '09:00'), at('2026-11-25', '11:00')), span(at('2026-11-25', '18:00'), at('2026-11-25', '20:00'))])).toEqual(afternoon)
  })

  it("is none of the time that isn't protected, even when nothing takes it", () => {
    expect(available([])).toEqual([])
    expect(available([span(at('2026-11-25', '11:00'), at('2026-11-25', '15:00'))], [span(at('2026-11-25', '11:00'), at('2026-11-25', '15:00'))])).toEqual([])
  })

  it('makes holds that overlap or follow each other, of any feeds, one stretch, across midnight too, but not across a gap of 1 ms', () => {
    const holds = [
      // From 15:00 on November 25 to 11:00 on November 27, from two feeds that follow each other at midnight.
      span(at('2026-11-26', '00:00'), at('2026-11-27', '11:00')),
      span(at('2026-11-25', '15:00'), at('2026-11-26', '00:00')),
      span(at('2026-11-25', '20:00'), at('2026-11-26', '02:00')),
      span(new Date(at('2026-11-27', '11:00').getTime() + 1), at('2026-11-27', '15:00')),
    ]
    expect(available(holds)).toEqual([
      span(at('2026-11-25', '15:00'), at('2026-11-27', '11:00')),
      span(new Date(at('2026-11-27', '11:00').getTime() + 1), at('2026-11-27', '15:00')),
    ])
    // A session over midnight cuts it there, and nowhere else.
    expect(available(holds.slice(0, 2), [span(at('2026-11-25', '21:00'), at('2026-11-26', '01:00'))])).toEqual([
      span(at('2026-11-25', '15:00'), at('2026-11-25', '21:00')),
      span(at('2026-11-26', '01:00'), at('2026-11-27', '11:00')),
    ])
  })

  it('is cut at the start and the end of the 365 days, from 00:00 today, what is over today included', () => {
    // From a week before today to a week after the 365 days end.
    const always = [span(at('2026-11-16', '15:00'), at('2027-11-30', '11:00'))]
    expect(available(always)).toEqual([span(WINDOW.from, WINDOW.to)])
    // What takes it before today, and from before the 365 days end to after.
    const taking = [span(at('2026-11-20', '10:00'), at('2026-11-23', '01:00')), span(at('2027-11-22', '21:00'), at('2027-11-23', '01:00'))]
    expect(available(always, taking)).toEqual([span(at('2026-11-23', '01:00'), at('2027-11-22', '21:00'))])
    // Holds that are all before today, or after the 365 days.
    expect(available([span(at('2026-11-22', '11:00'), dayStart('2026-11-23')), span(dayStart('2027-11-23'), at('2027-11-23', '11:00'))])).toEqual([])
  })
})
