import { describe, expect, it, vi } from 'vitest'
import { DrizzleQueryError } from 'drizzle-orm'
import { createLogger } from '../core/logger.js'
import { youtubeQuota } from './quota.js'
import type { QuotaUse, YouTubeQuotaStore } from './quota.js'

// Counting what requests to YouTube cost of its daily quota (see "The quota" in docs/design/server/video.md), with a store
// of its own, which has `saved` at first.
function setUp(saved: QuotaUse | null = null, at = '2027-01-05T20:00:00Z') {
  let time = Date.parse(at)
  const load = vi.fn<YouTubeQuotaStore['load']>(async () => saved)
  const save = vi.fn<YouTubeQuotaStore['save']>(async (use) => void (saved = use))
  const lines: string[] = []
  const log = createLogger({ write: (line: string) => lines.push(line) })
  const logged = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>)
  return {
    load: () => youtubeQuota({ store: { load, save }, log, now: () => time }),
    readSaved: load,
    save,
    saved: () => saved,
    goTo: (instant: string) => (time = Date.parse(instant)),
    totals: () => logged().filter(({ msg }) => msg === "A day's use of the YouTube quota, in units").map(({ day, used }) => ({ day, used })),
    warnings: () => logged().filter(({ level }) => level === 40),
    lines,
  }
}

const FAILED = new DrizzleQueryError('insert into "youtube_quota"', ['the-value'], new Error('Connection terminated'))

describe('the quota of YouTube', () => {
  it('saves what requests cost, from the first one ever', async () => {
    const { load, saved } = setUp()
    const quota = await load()
    quota.count(1)
    quota.count(1)
    await quota.saved()
    expect(saved()).toEqual({ day: '2027-01-05', used: 2 })
    quota.count(1)
    await quota.saved()
    expect(saved()).toEqual({ day: '2027-01-05', used: 3 })
  })

  it('adds to what was saved earlier that day, e.g. before the server restarted', async () => {
    const { load, saved, totals } = setUp({ day: '2027-01-05', used: 100 })
    const quota = await load()
    quota.count(1)
    await quota.saved()
    expect(saved()).toEqual({ day: '2027-01-05', used: 101 })
    expect(totals()).toEqual([])
  })

  it("fails to load, rather than starting from 0, when what was saved can't be read", async () => {
    const { load, readSaved } = setUp()
    readSaved.mockRejectedValue(FAILED)
    await expect(load()).rejects.toBe(FAILED)
  })

  it('saves requests counted at once together, and nothing when everything is saved, e.g. when an idle server stops', async () => {
    const { load, save, saved } = setUp({ day: '2027-01-05', used: 100 })
    const quota = await load()
    await quota.saved()
    expect(save).not.toHaveBeenCalled()

    for (let request = 0; request < 40; request++) quota.count(1)
    await quota.saved()
    expect(saved()).toEqual({ day: '2027-01-05', used: 140 })
    expect(save).toHaveBeenCalledOnce()

    await quota.saved()
    expect(save).toHaveBeenCalledOnce()
  })

  it("saves again what's counted while it saves", async () => {
    const { load, save, saved } = setUp()
    const quota = await load()
    save.mockImplementationOnce(async () => quota.count(1))
    quota.count(1)
    await quota.saved()
    await quota.saved()
    expect(saved()).toEqual({ day: '2027-01-05', used: 2 })
  })

  it("goes on counting when the count can't be saved, and saves everything with the next request's", async () => {
    const { load, save, saved, warnings, lines } = setUp({ day: '2027-01-05', used: 100 })
    const quota = await load()
    save.mockRejectedValueOnce(FAILED)
    quota.count(1)
    await vi.waitFor(() => expect(warnings()).toHaveLength(1))
    expect(saved()).toEqual({ day: '2027-01-05', used: 100 })

    quota.count(1)
    await quota.saved()
    expect(saved()).toEqual({ day: '2027-01-05', used: 102 })
    expect(warnings()).toMatchObject([{ msg: 'Failed to save the use of the YouTube quota' }])
    expect(lines.join()).not.toContain('the-value')
  })

  it('tries once more to save what it could not when the server stops', async () => {
    const { load, save, saved, warnings } = setUp()
    const quota = await load()
    save.mockRejectedValueOnce(FAILED)
    quota.count(1)
    await vi.waitFor(() => expect(warnings()).toHaveLength(1))
    await quota.saved()
    expect(saved()).toEqual({ day: '2027-01-05', used: 1 })
  })

  it.each([
    ['in winter, 3:00 in Québec', '2027-01-06T08:00:00Z', '2027-01-05', '2027-01-06'],
    ['in summer, 3:00 in Québec', '2027-07-01T07:00:00Z', '2027-06-30', '2027-07-01'],
    ['the night the clocks go forward, 4:00 in Québec', '2027-03-14T08:00:00Z', '2027-03-13', '2027-03-14'],
    ['the night the clocks go back, 2:00 in Québec', '2027-11-07T07:00:00Z', '2027-11-06', '2027-11-07'],
  ])("starts again from 0 at midnight in Pacific Time, and logs the day's total: %s", async (_, midnight, before, after) => {
    const { load, saved, goTo, totals } = setUp(null, new Date(Date.parse(midnight) - 1000).toISOString())
    const quota = await load()
    quota.count(1)
    goTo(new Date(Date.parse(midnight) - 1).toISOString())
    quota.count(1)
    await quota.saved()
    expect(saved()).toEqual({ day: before, used: 2 })
    expect(totals()).toEqual([])

    goTo(midnight)
    quota.count(1)
    await quota.saved()
    expect(saved()).toEqual({ day: after, used: 1 })
    expect(totals()).toEqual([{ day: before, used: 2 }])
  })

  it('logs the total of an earlier day that was saved before the server restarted, and starts from 0', async () => {
    const { load, saved, totals } = setUp({ day: '2027-01-02', used: 812 })
    const quota = await load()
    quota.count(1)
    quota.count(1)
    await quota.saved()
    expect(saved()).toEqual({ day: '2027-01-05', used: 2 })
    expect(totals()).toEqual([{ day: '2027-01-02', used: 812 }])
  })

  it('counts what each request costs', async () => {
    const { load, saved } = setUp()
    const quota = await load()
    quota.count(5)
    quota.count(1)
    await quota.saved()
    expect(saved()).toEqual({ day: '2027-01-05', used: 6 })
  })

  describe('what is left for the relay', () => {
    // 12:00 in Pacific Time, so 12 hours before the renewal.
    const NOON = '2027-01-05T20:00:00Z'

    it("is what isn't used, nor set aside for the reads of the lives until the renewal, and the rest", async () => {
      const { load, goTo } = setUp({ day: '2027-01-05', used: 1000 }, NOON)
      const quota = await load()
      expect(quota.spare()).toBe(10_000 - 500 - 1000 - 12 * 240)
      quota.count(5)
      expect(quota.spare()).toBe(10_000 - 500 - 1005 - 12 * 240)
      goTo('2027-01-06T01:30:00Z')
      expect(quota.spare()).toBe(10_000 - 500 - 1005 - 6.5 * 240)
    })

    it("doesn't take off what was used on an earlier day, before the first request of the day, and can be below 0", async () => {
      const { load, goTo } = setUp({ day: '2027-01-04', used: 9000 }, NOON)
      const quota = await load()
      expect(quota.spare()).toBe(10_000 - 500 - 12 * 240)
      quota.count(9000)
      expect(quota.spare()).toBeLessThan(0)
      goTo('2027-01-06T08:00:00Z')
      expect(quota.spare()).toBe(10_000 - 500 - 24 * 240)
    })

    it.each([
      ['in winter', '2027-01-05T20:00:00Z', '2027-01-06T08:00:00Z'],
      ['right after it', '2027-01-06T08:00:00Z', '2027-01-07T08:00:00Z'],
      ['the day the clocks go forward', '2027-03-14T09:00:00Z', '2027-03-15T07:00:00Z'],
      ['the day the clocks go back', '2027-11-07T08:00:00Z', '2027-11-08T08:00:00Z'],
    ])('the renewal is the next midnight in Pacific Time: %s', async (_, at, renewal) => {
      const { load } = setUp(null, at)
      expect((await load()).renewal()).toEqual(new Date(renewal))
    })
  })
})
