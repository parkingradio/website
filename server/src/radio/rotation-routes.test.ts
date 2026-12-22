import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import type { FastifyInstance } from 'fastify'
import { useZodSchemas } from '../api/schemas.js'
import { storedSession, storedSet } from '../sessions/test-rows.js'
import { rotationRoutes } from './rotation-routes.js'
import type { Rotation, RotationEntry, RotationStore } from './rotation-store.js'
import type { SoundCloudApp } from './soundcloud-app.js'
import type { TrackReads } from './track-reads.js'
import type { Live } from '../video/youtube.js'

// `GET /api/on-air`, apart from a database: how long it reuses what it read of the rotation, and the live it gives. What
// it gives of the rotation is tested against a real database, in rotation.db.test.ts and rotation-public.db.test.ts.

const NOW = new Date('2026-11-28T20:00:00Z').getTime()
const MINUTE = 60 * 1000

// A rotation of one set, on air since `startedAt`, for an hour.
function rotation(startedAt: number): Rotation {
  const set = storedSet(['Aurore'])
  const entry: RotationEntry = {
    setId: set.id,
    position: 0,
    trackId: '1',
    durationMs: 60 * MINUTE,
    skipped: [],
    set,
    session: storedSession(),
    read: null,
  }
  return { updatedBy: null, updatedAt: null, entries: [entry], saved: { setId: set.id, trackId: '1', startedAt, position: 0 } }
}

let onAir: ReturnType<typeof vi.fn<RotationStore['onAir']>>
let live: Live | null
let app: FastifyInstance

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  onAir = vi.fn<RotationStore['onAir']>(async () => rotation(NOW - 10 * MINUTE))
  live = null
  app = Fastify()
  useZodSchemas(app)
  const store = { onAir } as unknown as RotationStore
  await app.register(rotationRoutes, { soundcloud: {} as SoundCloudApp, store, reads: {} as TrackReads, video: { live: () => live } })
})
afterEach(async () => {
  await app.close()
  vi.useRealTimers()
})

const ask = async (query = '') => (await app.inject({ method: 'GET', url: `/api/on-air${query}` })).statusCode
const later = (ms: number) => vi.setSystemTime(Date.now() + ms)

describe('GET /api/on-air', () => {
  it('reuses what it read of the rotation for a few seconds, whatever is asked of it', async () => {
    expect(await ask()).toBe(200)
    later(4 * 1000)
    expect(await ask('?upcoming=3')).toBe(200)
    expect(onAir).toHaveBeenCalledTimes(1)

    later(1000)
    expect(await ask()).toBe(200)
    expect(onAir).toHaveBeenCalledTimes(2)
    expect(onAir).toHaveBeenLastCalledWith(NOW + 5 * 1000)
  })

  it('shares a read among the requests made while it goes on', async () => {
    expect(await Promise.all([ask(), ask(), ask()])).toEqual([200, 200, 200])
    expect(onAir).toHaveBeenCalledTimes(1)
  })

  it('reads it again once the set on air ends, so that what comes next goes on air', async () => {
    // It ends in 2 seconds.
    onAir.mockResolvedValueOnce(rotation(NOW - 60 * MINUTE + 2 * 1000))
    await ask()
    later(2 * 1000)
    await ask()
    expect(onAir).toHaveBeenCalledTimes(2)
  })

  it("doesn't reuse a read that failed", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    onAir.mockRejectedValueOnce(new Error('The database is unreachable'))
    expect(await ask()).toBe(500)
    expect(await ask()).toBe(200)
    expect(onAir).toHaveBeenCalledTimes(2)
  })

  it("gives the YouTube channel's live as it was read last, without reusing it like the rotation, whether the rotation is on air or not", async () => {
    const body = async () => (await app.inject({ method: 'GET', url: '/api/on-air' })).json()
    expect(await body()).toMatchObject({ live: null, current: { set: {} } })

    live = { id: 'liveVideo01', title: 'NUIT EN DIRECT', startedAt: new Date(NOW - 5 * MINUTE) }
    expect(await body()).toMatchObject({
      live: { id: 'liveVideo01', title: 'NUIT EN DIRECT', startedAt: '2026-11-28T14:55:00-05:00' },
      current: { set: {} },
    })
    expect(onAir).toHaveBeenCalledTimes(1)

    onAir.mockResolvedValueOnce({ ...rotation(NOW), saved: { setId: null, trackId: null, startedAt: null, position: null } } as unknown as Rotation)
    later(5 * 1000)
    expect(await body()).toEqual({ ok: true, live: { id: 'liveVideo01', title: 'NUIT EN DIRECT', startedAt: '2026-11-28T14:55:00-05:00' }, current: null, upcoming: [] })
  })

  it('gives as many of the sets that come next as `upcoming` says, a whole number from 0 to 1000, given once', async () => {
    const get = (query: string) => app.inject({ method: 'GET', url: `/api/on-air${query}` })
    for (const [query, count] of [['?upcoming=0', 0], ['?upcoming=3', 3], ['?upcoming=003', 3], ['?upcoming=1000', 1000]] as const) {
      const response = await get(query)
      expect(response.statusCode, query).toBe(200)
      expect(response.json().upcoming, query).toHaveLength(count)
    }
    for (const query of ['?upcoming=1001', '?upcoming=-1', '?upcoming=1.5', '?upcoming=1e2', '?upcoming=abc', '?upcoming=', '?upcoming=1&upcoming=2']) {
      const response = await get(query)
      expect(response.statusCode, query).toBe(400)
      expect(response.json(), query).toEqual({ ok: false, error: '`upcoming` must be a whole number from 0 to 1000' })
    }
  })

  it('gives the sets that come next that start within as many hours of the request as `hours` says, a whole number from 1 to 48, given once', async () => {
    const get = (query: string) => app.inject({ method: 'GET', url: `/api/on-air${query}` })
    // The set on air ends 50 minutes from now, and comes back every hour, as the rotation's only set.
    for (const [query, count] of [['?hours=1', 1], ['?hours=24', 24], ['?hours=024', 24], ['?hours=48', 48]] as const) {
      const response = await get(query)
      expect(response.statusCode, query).toBe(200)
      const { upcoming } = response.json()
      expect(upcoming, query).toHaveLength(count)
      expect(upcoming[0].startsAt, query).toBe('2026-11-28T15:50:00-05:00')
    }
    // From the request's time, rather than from when the set on air started, which the store here never moves along.
    later(55 * MINUTE)
    const starts = (await get('?hours=1')).json().upcoming.map(({ startsAt }: { startsAt: string }) => startsAt)
    expect(starts).toEqual(['2026-11-28T15:50:00-05:00', '2026-11-28T16:50:00-05:00'])

    for (const query of ['?hours=0', '?hours=49', '?hours=-1', '?hours=1.5', '?hours=abc', '?hours=', '?hours=1&hours=2']) {
      const response = await get(query)
      expect(response.statusCode, query).toBe(400)
      expect(response.json(), query).toEqual({ ok: false, error: '`hours` must be a whole number from 1 to 48' })
    }
    const both = await get('?upcoming=3&hours=24')
    expect(both.statusCode).toBe(400)
    expect(both.json()).toEqual({ ok: false, error: 'Only one of `upcoming` and `hours` can be given' })
  })
})
