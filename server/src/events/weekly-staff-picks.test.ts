import { describe, expect, it } from 'vitest'
import { weekStart, weeksPicks } from './weekly-staff-picks.js'

// Which staff picks the public is shown each week (see "The week's staff picks" in docs/design/server/events.md), on their
// own. What can be shown, and what's kept, is tested against a real database (see weekly-staff-picks.db.test.ts).

const DAY = 24 * 60 * 60 * 1000
// A Monday at noon, in Québec, and the Mondays after it.
const MONDAY = Date.parse('2026-11-16T12:00:00-05:00')
const week = (weeks: number, days = 0) => new Date(MONDAY + (weeks * 7 + days) * DAY)

// The staff picks `ids`, none of which was ever shown, of which those in `hidden` can't be shown.
function pool(ids: string) {
  const picks = [...ids].map((id) => ({ set: { id, staffPickShownAt: null as Date | null } }))
  const hidden = new Set<string>()
  const add = (id: string) => picks.push({ set: { id, staffPickShownAt: null } })
  // The ids of the week's at `now`, once those that join them are kept, as the store does.
  const ask = (now: Date, random?: () => number) => {
    const chosen = weeksPicks(picks.filter(({ set }) => !hidden.has(set.id)), now, random)
    for (const { set } of chosen.joining) set.staffPickShownAt = now
    return chosen.picks.map(({ set }) => set.id).join('')
  }
  return { hidden, add, ask }
}

// A `random` that breaks ties in the order of the sets, or the other way around.
const inOrder = () => {
  let next = 0
  return () => next++
}
const reversed = () => {
  let next = 0
  return () => next--
}

const without = (ids: string, others: string) => [...ids].filter((id) => !others.includes(id)).join('')

describe('the week', () => {
  it.each([
    ['on a Monday, from 0:00', '2026-11-16T00:00:00-05:00', '2026-11-16T00:00:00-05:00'],
    ['until the end of its Sunday', '2026-11-22T23:59:59.999-05:00', '2026-11-16T00:00:00-05:00'],
    ['from the next Monday on', '2026-11-23T00:00:00-05:00', '2026-11-23T00:00:00-05:00'],
    // A day later in UTC.
    ['by the day in Québec', '2026-11-22T20:00:00-05:00', '2026-11-16T00:00:00-05:00'],
    // The clocks go back on Sunday, November 1st, and forward on Sunday, March 14.
    ['of 169 hours', '2026-11-01T23:59:59-05:00', '2026-10-26T00:00:00-04:00'],
    ['after one of 169 hours', '2026-11-02T00:00:00-05:00', '2026-11-02T00:00:00-05:00'],
    ['of 167 hours', '2027-03-14T23:59:59-04:00', '2027-03-08T00:00:00-05:00'],
    ['after one of 167 hours', '2027-03-15T00:00:00-04:00', '2027-03-15T00:00:00-04:00'],
  ])('starts on Monday at 0:00, in Québec: %s', (_, now, start) => {
    expect(weekStart(new Date(now))).toEqual(new Date(start))
  })
})

describe("the week's staff picks", () => {
  it('are 8, the same all week, in the order they are given in', () => {
    const { ask } = pool('abcdefghijkl')
    expect(ask(week(0), reversed())).toBe('efghijkl')
    expect(ask(week(0, 3), inOrder())).toBe('efghijkl')
    expect(ask(new Date('2026-11-22T23:59:59-05:00'), inOrder())).toBe('efghijkl')
    // Then those never shown, and 4 of the others.
    expect(ask(new Date('2026-11-23T00:00:00-05:00'), inOrder())).toBe('abcdefgh')
    expect(ask(week(1, 3), reversed())).toBe('abcdefgh')
  })

  it('show every one before any returns, as long as none is added, and leave out in turn one of 9', () => {
    const eighteen = pool('abcdefghijklmnopqr')
    const shown = [0, 1].map((at) => eighteen.ask(week(at))).join('')
    expect(new Set(shown).size).toBe(16)
    expect(eighteen.ask(week(2)).split('')).toEqual(expect.arrayContaining(without('abcdefghijklmnopqr', shown).split('')))

    const nine = pool('abcdefghi')
    let left = ''
    for (let at = 0; at < 20; at++) {
      const leftOut = without('abcdefghi', nine.ask(week(at)))
      expect(leftOut).toHaveLength(1)
      expect(leftOut).not.toBe(left)
      left = leftOut
    }
  })

  it('put a new one before those already shown, but only from the next Monday', () => {
    const { ask, add } = pool('abcdefghij')
    expect(ask(week(0), inOrder())).toBe('abcdefgh')
    add('k')
    expect(ask(week(0, 1), inOrder())).toBe('abcdefgh')
    expect(ask(week(1), inOrder())).toBe('abcdeijk')
  })

  it('replace one that cannot be shown anymore with the next in line, until it can be shown again that week', () => {
    const { ask, hidden } = pool('abcdefghijk')
    expect(ask(week(0), inOrder())).toBe('abcdefgh')
    hidden.add('a')
    expect(ask(week(0, 1), inOrder())).toBe('bcdefghi')
    // It takes its place back from i.
    hidden.delete('a')
    expect(ask(week(0, 2), inOrder())).toBe('abcdefgh')
    // Which is the first to come back when another one leaves.
    hidden.add('b')
    expect(ask(week(0, 3), inOrder())).toBe('acdefghi')
    hidden.delete('b')
    // It joined this week, so it's shown again after those that joined before it, however short it was shown.
    expect(ask(week(1), inOrder())).toBe('abcdefjk')
    expect(ask(week(2), inOrder())).toBe('abcdeghi')
  })

  it('take back a place from the last that joined, when several left', () => {
    const { ask, hidden } = pool('abcdefghijkl')
    ask(week(0), inOrder())
    hidden.add('a')
    expect(ask(week(0, 1), inOrder())).toBe('bcdefghi')
    hidden.add('b')
    expect(ask(week(0, 2), inOrder())).toBe('cdefghij')
    // a is back: i stays, even though it's what replaced a, and j, the last that joined, leaves.
    hidden.delete('a')
    expect(ask(week(0, 3), inOrder())).toBe('acdefghi')
    hidden.delete('b')
    expect(ask(week(0, 4), inOrder())).toBe('abcdefgh')
  })

  it('are all of them when there are 8 or fewer, which a new one then joins at once', () => {
    const { ask, add, hidden } = pool('abcdefgh')
    expect(ask(week(0))).toBe('abcdefgh')
    hidden.add('c').add('d')
    expect(ask(week(0, 1))).toBe('abefgh')
    add('i')
    expect(ask(week(0, 2))).toBe('abefghi')
    // c is back, as it was shown this week, then j joins, then there are 8: k waits.
    hidden.delete('c')
    expect(ask(week(0, 3))).toBe('abcefghi')
    add('k')
    expect(ask(week(0, 4))).toBe('abcefghi')
    expect(ask(week(1))).toContain('k')
    expect(pool('').ask(week(0))).toBe('')
  })

  it('go on where they were after weeks when nobody asked for them', () => {
    const { ask } = pool('abcdefghijklmnop')
    expect(ask(week(0), inOrder())).toBe('abcdefgh')
    expect(ask(week(5), inOrder())).toBe('ijklmnop')
  })
})
