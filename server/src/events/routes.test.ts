import { afterEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import { useZodSchemas } from '../api/schemas.js'
import type { Photos } from '../artists/store.js'
import { calendarRoutes } from './calendar.js'
import { eventsRoutes } from './routes.js'
import type { EventsStore } from './store.js'

// The public events' routes, without a database: only what's refused before the store is asked, and what the calendar
// feed asks it. What they give is tested against a real database (see public.db.test.ts, and calendar.test.ts for the
// feed itself).

const store: EventsStore = {
  list: vi.fn<EventsStore['list']>(async () => ({ upcoming: [], past: [] })),
  feed: vi.fn<EventsStore['feed']>(async () => []),
  getFlyer: async () => null,
  sets: vi.fn<EventsStore['sets']>(async () => []),
  getSet: async () => null,
  weeklyStaffPicks: async () => [],
}

async function buildApp() {
  const app = Fastify({ logger: false })
  useZodSchemas(app)
  await app.register(eventsRoutes, { store, photos: {} as Photos })
  await app.register(calendarRoutes, { store, siteOrigin: 'https://parking.radio' })
  return app
}

describe('GET /api/events', () => {
  it('takes a time range like the other lists, which it refuses before asking the store', async () => {
    const app = await buildApp()
    const response = await app.inject({ method: 'GET', url: '/api/events?from=2026-11-14T21:00-05:00&to=2026-11-14T21:00-05:00' })
    expect(response.statusCode).toBe(400)
    expect(response.json()).toEqual({ ok: false, error: '`from` must be before `to`' })
    expect(store.list).not.toHaveBeenCalled()

    const ranged = await app.inject({ method: 'GET', url: '/api/events?from=2026-11-14T21:00-05:00' })
    expect(ranged.json()).toEqual({ ok: true, upcoming: [], past: [] })
    expect(store.list).toHaveBeenCalledWith({ from: new Date('2026-11-15T02:00:00Z'), now: expect.any(Date) })
  })
})

describe('GET /api/sets', () => {
  it('gives the store the filters, genres and booleans as such, with a time range', async () => {
    const app = await buildApp()
    for (const [query, filter] of [
      ['', {}],
      ['artist=a&takeover=b', { artist: 'a', takeover: 'b' }],
      ['genre=techno', { genres: ['techno'] }],
      ['genre=techno&genre=house', { genres: ['techno', 'house'] }],
      ['recorded=true&cancelled=false', { recorded: true, cancelled: false }],
      ['staffPick=true&recorded=true', { staffPick: true, recorded: true }],
      ['staffPick=false', { staffPick: false }],
      ['recorded=false&cancelled=true&to=2026-11-14T21:00-05:00', { recorded: false, cancelled: true, to: new Date('2026-11-15T02:00:00Z') }],
      // Only the team's list takes it.
      ['status=done', {}],
    ] as const) {
      const response = await app.inject({ method: 'GET', url: `/api/sets?${query}` })
      expect(response.json(), query).toEqual({ ok: true, sets: [] })
      expect(store.sets, query).toHaveBeenLastCalledWith(filter)
    }
  })

  it('refuses filters given more than once, or that are not among their values, and bad time ranges, before asking the store', async () => {
    const app = await buildApp()
    vi.mocked(store.sets).mockClear()
    for (const [query, error] of [
      ['artist=a&artist=b', 'The artist must be a single id'],
      ['takeover=a&takeover=b', 'The takeover must be a single id'],
      ['genre=nope', '`genre` must be an id of artists\' genres, e.g. "techno"'],
      ['recorded=yes', '`recorded` must be true or false'],
      ['cancelled=maybe', '`cancelled` must be true or false'],
      ['cancelled=true&cancelled=false', '`cancelled` must be true or false'],
      ['staffPick=yes', '`staffPick` must be true or false'],
      ['staffPick=true&staffPick=false', '`staffPick` must be true or false'],
      ['from=2026-11-14T21:00-05:00&to=2026-11-14T21:00-05:00', '`from` must be before `to`'],
    ]) {
      const response = await app.inject({ method: 'GET', url: `/api/sets?${query}` })
      expect(response.statusCode, query).toBe(400)
      expect(response.json(), query).toEqual({ ok: false, error })
    }
    expect(store.sets).not.toHaveBeenCalled()
  })
})

describe('GET /api/sets/:id', () => {
  it('fails with 404 when the store has no such public set', async () => {
    const app = await buildApp()
    const response = await app.inject({ method: 'GET', url: '/api/sets/00000000-0000-4000-8000-000000000000' })
    expect(response.statusCode).toBe(404)
    expect(response.json()).toEqual({ ok: false, error: 'No such set' })
  })
})

describe('GET /calendar.ics', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('is an iCalendar feed, which can be kept for 5 minutes, of the events that end after a year back', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-19T15:30:00Z') })
    const app = await buildApp()
    const response = await app.inject({ method: 'GET', url: '/calendar.ics' })
    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe('text/calendar; charset=utf-8')
    expect(response.headers['cache-control']).toBe('public, max-age=300')
    expect(response.body).toMatch(/^BEGIN:VCALENDAR\r\n[^]*END:VCALENDAR\r\n$/)
    // 00:00 on the day 365 days before today, in Québec (see `yearBack`, which the tests of /sessions.ics go through).
    expect(store.feed).toHaveBeenCalledExactlyOnceWith(new Date('2025-11-19T05:00:00Z'))
  })

  it('answers HEAD, without a body', async () => {
    const app = await buildApp()
    const response = await app.inject({ method: 'HEAD', url: '/calendar.ics' })
    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe('text/calendar; charset=utf-8')
    expect(response.body).toBe('')
  })
})
