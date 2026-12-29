import { describe, expect, it } from 'vitest'
import { scheduledStart, suggestedStart } from './broadcast-start.js'

// When a set's broadcast is scheduled to start (see "Settings" in docs/design/server/video.md).

const SESSION_START = new Date('2026-11-14T21:00-05:00')
// The day before, so that nothing has passed.
const BEFORE = new Date('2026-11-13T12:00-05:00')

describe('suggestedStart', () => {
  // The suggestion at `now` for the set at `position` among sets that last these numbers of minutes.
  const suggested = (durations: (number | null)[], position: number, now = BEFORE) =>
    suggestedStart(
      SESSION_START,
      durations.map((durationMinutes) => ({ durationMinutes })),
      position,
      now,
    )
  const at = (time: string) => new Date(`2026-11-14T${time}-05:00`)

  it("is the session's start for its first set, and once those before it have lasted for the others, whatever comes after", () => {
    expect([0, 1, 2].map((position) => suggested([60, 45, 90], position))).toEqual([at('21:00'), at('22:00'), at('22:45')])
  })

  it('counts a set whose duration is not known for nothing', () => {
    expect(suggested([60, null, 30], 2)).toEqual(at('22:00'))
  })

  it('is in minutes that actually pass, when the clocks change during the session', () => {
    const sets = [{ durationMinutes: 120 }, { durationMinutes: 60 }]
    expect(suggestedStart(new Date('2026-11-01T00:30-04:00'), sets, 1, new Date('2026-10-31T12:00-04:00'))).toEqual(new Date('2026-11-01T01:30-05:00'))
  })

  it.each([
    ['still ahead, even by seconds', '21:59:50', '22:00'],
    ['now', '22:00:00', '22:05'],
    ['just passed', '22:00:01', '22:05'],
    ['long passed, a few seconds before a multiple', '23:04:50', '23:05'],
    ['long passed, on a multiple', '23:05:00', '23:10'],
  ])('is the planned time while it is ahead, then the first multiple of 5 minutes after now: %s', (_, now, start) => {
    expect(suggested([60, 60], 1, at(now))).toEqual(at(start))
  })
})

describe('scheduledStart', () => {
  it.each([
    ['kept while it is at least a minute away', '21:01:00', '21:01:00'],
    ['a minute from now when it is closer', '21:00:59', '21:01:00'],
    ['a minute from now once it has passed', '18:00:00', '21:01:00'],
  ])('is what was asked for, %s', (_, asked, start) => {
    expect(scheduledStart(new Date(`2026-11-14T${asked}-05:00`), SESSION_START)).toEqual(new Date(`2026-11-14T${start}-05:00`))
  })
})
