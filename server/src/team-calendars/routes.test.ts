import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import fastifyCookie from '@fastify/cookie'
import { useZodSchemas } from '../api/schemas.js'
import { TEST_ADMIN, acceptSessions, sessionCookies } from '../team/test-sessions.js'
import type { CalendarFeedsStore, StoredFeed } from '../calendar/feeds.js'
import type { CalendarReads, FeedRead } from '../calendar/reads.js'
import type { SessionsStore, StoredSession } from '../sessions/store.js'
import { storedSession } from '../sessions/test-rows.js'
import { teamCalendarsRoutes } from './routes.js'
import type { TeamCalendarsStore } from './store.js'

// The routes of the team's calendars, without a database: what's refused before anything is read, and when the calendar
// of unavailabilities is given (see docs/design/server/team-calendars.md). The tokens and the sessions are tested
// against a real database (see store.db.test.ts), and the calendars themselves in calendars.test.ts.

const TOKEN = 'a'.repeat(64)
// The team member whose token it is.
const ADMIN = 'admin-1'
// A session that only the team member `assigneeId` is assigned to.
const assigned = (id: string, assigneeId: string) => storedSession({ id, assignees: [{ id: assigneeId, email: `${assigneeId}@example.com` }] })

const store = {
  token: vi.fn<TeamCalendarsStore['token']>(async () => TOKEN),
  replace: vi.fn<TeamCalendarsStore['replace']>(async () => TOKEN),
  ownerOf: vi.fn<TeamCalendarsStore['ownerOf']>(async (token) => (token === TOKEN ? ADMIN : null)),
  sessions: vi.fn<TeamCalendarsStore['sessions']>(async () => []),
}

const FEEDS: StoredFeed[] = ['Séjours', 'Airbnb'].map((name, index) => ({
  id: `feed-${index}`,
  name,
  kind: 'unavailabilities',
  link: `https://calendar.example/${name}.ics`,
  createdBy: 'admin@example.com',
  createdAt: new Date('2026-10-01T12:00:00Z'),
  updatedBy: null,
  updatedAt: null,
}))
const feeds = { list: vi.fn(async () => FEEDS) }

// What was read from each feed, by id.
const read = new Map<string, FeedRead>()
const reads = { of: vi.fn(({ id }: Pick<StoredFeed, 'id'>) => read.get(id)) }

// The sessions the store has, which it gives as it would: those that take some of the time it's asked for (see
// calendar.db.test.ts).
let rows: StoredSession[] = []
const overlaps = (row: StoredSession, { from, to }: { from: Date; to: Date }) =>
  row.startAt !== null && row.startAt < to && row.startAt.getTime() + row.durationMinutes * 60_000 > from.getTime()
const sessions = {
  forCalendar: vi.fn<SessionsStore['forCalendar']>(async (range, window) => ({
    given: rows.filter((row) => overlaps(row, range) || (row.status !== 'cancelled' && row.startAt === null)),
    others: rows.filter((row) => row.status !== 'cancelled' && overlaps(row, window) && !overlaps(row, range)),
  })),
}

beforeEach(() => {
  process.env.JWT_SECRET = 'test-secret'
})

afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
  feeds.list.mockImplementation(async () => FEEDS)
  read.clear()
  rows = []
  delete process.env.JWT_SECRET
})

async function buildApp(logs?: string[]) {
  const app = Fastify({ logger: logs ? { stream: { write: (line: string) => logs.push(line) } } : false })
  useZodSchemas(app)
  await app.register(fastifyCookie)
  acceptSessions(app)
  await app.register(teamCalendarsRoutes, {
    store: store as TeamCalendarsStore,
    feeds: feeds as unknown as CalendarFeedsStore,
    reads: reads as unknown as CalendarReads,
    sessions,
    siteOrigin: 'https://parking.radio',
    environment: 'production',
  })
  return app
}

const PATHS = ['/sessions.ics', '/my-sessions.ics', '/unavailabilities.ics', '/availability.ics']

// An event read from a feed.
const span = (start: string, end: string, { title = '', wholeDay = false } = {}) => ({ start: new Date(start), end: new Date(end), wholeDay, title })

describe('the calendars', () => {
  it("refuse requests whose token isn't a team member's, before anything else is read, without quoting the token", async () => {
    const app = await buildApp()
    const other = 'b'.repeat(64)
    for (const path of PATHS) {
      for (const query of ['', '?token=', `?token=${other}`, `?token=${TOKEN}&token=${TOKEN}`, `?other=${TOKEN}`]) {
        const response = await app.inject({ method: 'GET', url: `${path}${query}` })
        expect(response.statusCode, `${path}${query}`).toBe(403)
        expect(response.json()).toEqual({ ok: false, error: "The link's token isn't a team member's" })
        expect(response.headers['cache-control']).toBe('no-store')
        expect(response.body).not.toContain(other)
      }
    }
    expect(store.sessions).not.toHaveBeenCalled()
    expect(feeds.list).not.toHaveBeenCalled()
    expect(sessions.forCalendar).not.toHaveBeenCalled()
  })

  it('give a calendar that is never kept, ignoring other query parameters, also to HEAD requests', async () => {
    const app = await buildApp()
    read.set('feed-0', { events: [], readAt: new Date(), error: null })
    read.set('feed-1', { events: [], readAt: new Date(), error: null })
    for (const path of PATHS) {
      for (const method of ['GET', 'HEAD'] as const) {
        const response = await app.inject({ method, url: `${path}?token=${TOKEN}&other=1` })
        expect(response.statusCode, `${method} ${path}`).toBe(200)
        expect(response.headers['content-type']).toBe('text/calendar; charset=utf-8')
        expect(response.headers['cache-control']).toBe('no-store')
        if (method === 'GET') expect(response.body).toMatch(/^BEGIN:VCALENDAR\r\n[^]*END:VCALENDAR\r\n$/)
      }
    }
  })
})

describe('GET /sessions.ics', () => {
  it('is never kept, even when it fails unexpectedly', async () => {
    const app = await buildApp()
    store.sessions.mockRejectedValueOnce(new Error('The database is gone'))
    const response = await app.inject({ method: 'GET', url: `/sessions.ics?token=${TOKEN}` })
    expect(response.statusCode).toBe(500)
    expect(response.headers['cache-control']).toBe('no-store')
  })

  it('has the sessions that end after a year back, 00:00 on the day 365 days before today, in Québec', async () => {
    const app = await buildApp()
    vi.useFakeTimers({ toFake: ['Date'] })
    for (const [now, since] of [
      ['2026-11-19T15:30:00Z', '2025-11-19T05:00:00Z'],
      // 22:00 on November 19th in Québec, already the 20th in UTC.
      ['2026-11-20T03:00:00Z', '2025-11-19T05:00:00Z'],
      // In summer, when Québec is 4 hours behind UTC.
      ['2026-07-01T12:00:00Z', '2025-07-01T04:00:00Z'],
      // After February 29th, 365 days back isn't the same date.
      ['2028-03-01T17:00:00Z', '2027-03-02T05:00:00Z'],
    ]) {
      vi.setSystemTime(new Date(now))
      store.sessions.mockClear()
      await app.inject({ method: 'GET', url: `/sessions.ics?token=${TOKEN}` })
      expect(store.sessions, now).toHaveBeenCalledExactlyOnceWith(new Date(since))
    }
  })

  it("shows the team member whose token it is as busy during the sessions they're assigned to", async () => {
    const app = await buildApp()
    store.sessions.mockResolvedValueOnce([assigned('session-1', ADMIN), assigned('session-2', 'admin-2')])
    const body = (await app.inject({ method: 'GET', url: `/sessions.ics?token=${TOKEN}` })).body
    expect(body).toMatch(/UID:session-session-1@parking\.radio\r\n(.+\r\n)*?TRANSP:OPAQUE\r\n/)
    expect(body).toMatch(/UID:session-session-2@parking\.radio\r\n(.+\r\n)*?TRANSP:TRANSPARENT\r\n/)
  })
})

describe('GET /my-sessions.ics', () => {
  it('has the sessions of /sessions.ics that the team member whose token it is is assigned to', async () => {
    const app = await buildApp()
    store.sessions.mockResolvedValueOnce([assigned('session-1', ADMIN), assigned('session-2', 'admin-2')])
    const body = (await app.inject({ method: 'GET', url: `/my-sessions.ics?token=${TOKEN}` })).body
    expect(body).toContain('UID:my-session-session-1@parking.radio\r\n')
    expect(body).not.toContain('session-2')
  })
})

describe('GET /unavailabilities.ics', () => {
  const get = async () => (await buildApp()).inject({ method: 'GET', url: `/unavailabilities.ics?token=${TOKEN}` })
  const unavailability = { start: new Date('2026-11-20T14:00:00Z'), end: new Date('2026-11-20T16:00:00Z'), wholeDay: false, title: 'Réparation' }

  it('fails with 503 until a read of every `unavailabilities` feed, with the link it has, has ended since the server started', async () => {
    read.set('feed-0', { events: [unavailability], readAt: new Date(), error: null })
    const response = await get()
    expect(response.statusCode).toBe(503)
    expect(response.headers['cache-control']).toBe('no-store')
    expect(response.json()).toEqual({ ok: false, error: "The calendar feeds of unavailabilities haven't all been read yet, with their links, since the server started" })
  })

  it('gives the unavailabilities once every feed has been read, even when a read failed, with an event about that feed', async () => {
    read.set('feed-0', { events: [unavailability], readAt: new Date(), error: null })
    read.set('feed-1', { events: [], readAt: null, error: "The link's server can't be reached" })
    const response = await get()
    expect(response.statusCode).toBe(200)
    expect(response.body).toContain('SUMMARY:Réparation (Séjours)\r\n')
    expect(response.body).toContain('SUMMARY:[REFRESH ERROR] Airbnb\r\n')
    expect(response.body).not.toContain('calendar.example')
  })

  it("leaves out the `holds` feeds, whose holds aren't unavailabilities, and which it doesn't wait for, even when they fail", async () => {
    const loft: StoredFeed = { ...FEEDS[0], id: 'feed-loft', name: 'Loft', kind: 'holds', link: 'https://calendar.example/loft.ics' }
    feeds.list.mockResolvedValue([...FEEDS, loft])
    read.set('feed-0', { events: [unavailability], readAt: new Date(), error: null })
    read.set('feed-1', { events: [], readAt: new Date(), error: null })
    // Not read yet: no 503.
    let response = await get()
    expect(response.statusCode).toBe(200)
    read.set('feed-loft', { events: [{ ...unavailability, title: 'Gardé' }], readAt: null, error: "The link's server can't be reached" })
    response = await get()
    expect(response.statusCode).toBe(200)
    expect(response.body).toContain('SUMMARY:Réparation (Séjours)\r\n')
    expect(response.body).not.toContain('Gardé')
    expect(response.body).not.toContain('Loft')
  })

  it('counts a feed whose kind changed to `unavailabilities` with what was read from it, and waits for it when it was not read', async () => {
    const changed = (kind: StoredFeed['kind']) => FEEDS.map((feed, index) => (index === 1 ? { ...feed, kind } : feed))
    read.set('feed-0', { events: [unavailability], readAt: new Date(), error: null })
    // A `holds` feed that hasn't been read doesn't count, until it's an `unavailabilities` feed.
    feeds.list.mockResolvedValue(changed('holds'))
    expect((await get()).statusCode).toBe(200)
    feeds.list.mockResolvedValue(changed('unavailabilities'))
    expect((await get()).statusCode).toBe(503)
    // Read as a `holds` feed, what was read counts as unavailabilities.
    read.set('feed-1', { events: [{ ...unavailability, title: 'Gardé' }], readAt: new Date(), error: null })
    const response = await get()
    expect(response.statusCode).toBe(200)
    expect(response.body).toContain('SUMMARY:Gardé (Airbnb)\r\n')
  })

  it('only has the unavailabilities that end after a year back, whole, as far ahead as reads keep them', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    // Thursday, November 19th, 2026, at 10:30 in Québec: a year back is 00:00 on November 19th, 2025.
    vi.setSystemTime(new Date('2026-11-19T15:30:00Z'))
    read.set('feed-0', {
      events: [
        span('2025-11-19T03:00:00Z', '2025-11-19T05:00:00Z', { title: 'Until then' }),
        span('2025-11-19T04:00:00Z', '2025-11-19T05:01:00Z', { title: 'Across' }),
        span('2025-11-18T05:00:00Z', '2025-11-19T05:00:00Z', { title: 'The day before', wholeDay: true }),
        span('2025-11-19T05:00:00Z', '2025-11-20T05:00:00Z', { title: 'That day', wholeDay: true }),
        span('2028-11-01T14:00:00Z', '2028-11-01T16:00:00Z', { title: 'Far ahead' }),
      ],
      readAt: new Date(),
      error: null,
    })
    read.set('feed-1', { events: [], readAt: new Date(), error: null })
    const body = (await get()).body
    expect([...body.matchAll(/\r\nSUMMARY:(.+) \(Séjours\)\r\n/g)].map(([, title]) => title)).toEqual(['Across', 'That day', 'Far ahead'])
    expect(body).toContain('DTSTART:20251119T040000Z\r\n')
  })

  it('gives an empty calendar without any feed', async () => {
    feeds.list.mockResolvedValueOnce([])
    const response = await get()
    expect(response.statusCode).toBe(200)
    expect(response.body).not.toContain('BEGIN:VEVENT')
  })
})

describe('GET /availability.ics', () => {
  // Thursday, November 19th, 2026, at 10:30 in Québec.
  const NOW = new Date('2026-11-19T15:30:00Z')
  const TODAY = new Date('2026-11-19T05:00:00Z')
  const LOFT: StoredFeed = { ...FEEDS[0], id: 'feed-loft', name: 'Loft', kind: 'holds', link: 'https://calendar.example/loft.ics' }
  const get = async () => (await buildApp()).inject({ method: 'GET', url: `/availability.ics?token=${TOKEN}` })
  // The stretches of the calendar, as their DTSTART and DTEND.
  const stretches = (body: string) =>
    [...body.matchAll(/\r\nDTSTART:(\w+)\r\nDTEND:(\w+)\r\nSUMMARY:disponible\r\n/g)].map(([, start, end]) => `${start}–${end}`)
  // Every feed read, the Loft holding `holds`, and Séjours with `unavailabilities`.
  function readAll({ holds = [], unavailabilities = [] }: { holds?: FeedRead['events']; unavailabilities?: FeedRead['events'] } = {}) {
    feeds.list.mockResolvedValue([...FEEDS, LOFT])
    read.set('feed-0', { events: unavailabilities, readAt: NOW, error: null })
    read.set('feed-1', { events: [], readAt: NOW, error: null })
    read.set('feed-loft', { events: holds, readAt: NOW, error: null })
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
  })

  it('gives an empty calendar right away without any `holds` feed, even before the feeds of unavailabilities are read', async () => {
    const response = await get()
    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe('text/calendar; charset=utf-8')
    expect(response.headers['cache-control']).toBe('no-store')
    expect(response.body).toContain('X-WR-CALNAME:Parking Radio · disponibilités\r\n')
    expect(response.body).not.toContain('BEGIN:VEVENT')
    // Not even about a feed whose last read failed.
    read.set('feed-0', { events: [], readAt: null, error: "The link's server can't be reached" })
    expect((await get()).body).not.toContain('BEGIN:VEVENT')
  })

  it('fails with 503 until a read of every feed, of either kind, with the link it has, has ended since the server started', async () => {
    readAll()
    read.delete('feed-loft')
    let response = await get()
    expect(response.statusCode).toBe(503)
    expect(response.headers['cache-control']).toBe('no-store')
    expect(response.json()).toEqual({ ok: false, error: "The calendar feeds haven't all been read yet, with their links, since the server started" })
    readAll()
    read.delete('feed-1')
    expect((await get()).statusCode).toBe(503)
    readAll()
    response = await get()
    expect(response.statusCode).toBe(200)
  })

  it('gives the available time until the end of the year ahead, with stretches across midnight whole, the one across 00:00 today too', async () => {
    readAll({
      holds: [
        span('2026-11-18T23:00:00Z', '2026-11-19T20:00:00Z'),
        span('2026-11-21T02:00:00Z', '2026-11-22T20:00:00Z'),
        span('2027-11-18T05:00:00Z', '2027-11-20T05:00:00Z'),
      ],
    })
    const body = (await get()).body
    // The first from yesterday, across 00:00 today, the second across midnight in one, the last until the year ahead's end.
    expect(stretches(body)).toEqual(['20261118T230000Z–20261119T200000Z', '20261121T020000Z–20261122T200000Z', '20271118T050000Z–20271119T050000Z'])
    // The sessions of the year ahead's days, and those that take the studio from two years back, which the available time
    // is worked out from, so that the stretch going on a year back is whole.
    const yearAhead = { from: TODAY, to: new Date('2027-11-19T05:00:00Z') }
    expect(sessions.forCalendar).toHaveBeenCalledExactlyOnceWith(yearAhead, { from: new Date('2024-11-19T05:00:00Z'), to: yearAhead.to })
    expect(body).toContain('DTSTAMP:20261119T153000Z')
  })

  it('keeps the stretches that end after a year back, 00:00 on November 19th, 2025, whole, and leaves out the others', async () => {
    readAll({ holds: [span('2025-11-18T20:00:00Z', '2025-11-19T20:00:00Z'), span('2025-11-17T14:00:00Z', '2025-11-17T16:00:00Z')] })
    // A done session, a year and a day ago, cuts the stretch across a year back, which starts after it.
    rows = [storedSession({ id: 'done', startAt: new Date('2025-11-18T21:00:00Z'), durationMinutes: 60, status: 'done' })]
    expect(stretches((await get()).body)).toEqual(['20251118T220000Z–20251119T200000Z'])
    // One that ends a year back exactly is left out, while one that ends a minute later is there.
    rows = []
    readAll({ holds: [span('2025-11-18T20:00:00Z', '2025-11-19T05:00:00Z')] })
    expect(stretches((await get()).body)).toEqual([])
    readAll({ holds: [span('2025-11-18T20:00:00Z', '2025-11-19T05:01:00Z')] })
    expect(stretches((await get()).body)).toEqual(['20251118T200000Z–20251119T050100Z'])
  })

  it("is taken by unavailabilities, and by sessions that aren't cancelled, done ones and one going on now too", async () => {
    readAll({
      holds: [span('2026-11-19T05:00:00Z', '2026-11-21T05:00:00Z')],
      unavailabilities: [{ ...span('2026-11-20T14:00:00Z', '2026-11-20T16:00:00Z'), title: 'Réparation' }],
    })
    rows = [
      // Going on now, from 9:00 to 11:00 in Québec.
      storedSession({ id: 'now', startAt: new Date('2026-11-19T14:00:00Z'), durationMinutes: 120, status: 'planned' }),
      storedSession({ id: 'done', startAt: new Date('2026-11-19T20:00:00Z'), durationMinutes: 60, status: 'done' }),
      storedSession({ id: 'cancelled', startAt: new Date('2026-11-20T20:00:00Z'), durationMinutes: 60, status: 'cancelled' }),
      storedSession({ id: 'undated', startAt: null, status: 'planned' }),
    ]
    const body = (await get()).body
    expect(stretches(body)).toEqual([
      '20261119T050000Z–20261119T140000Z',
      '20261119T160000Z–20261119T200000Z',
      '20261119T210000Z–20261120T140000Z',
      '20261120T160000Z–20261121T050000Z',
    ])
    expect(body).not.toContain('Réparation')
  })

  it('has an event about each feed whose last read failed, of either kind, in the order of the feeds', async () => {
    readAll({ holds: [span('2026-11-20T14:00:00Z', '2026-11-20T16:00:00Z')] })
    read.set('feed-0', { events: [], readAt: null, error: "The link's server can't be reached" })
    read.set('feed-loft', { events: [span('2026-11-20T14:00:00Z', '2026-11-20T16:00:00Z')], readAt: NOW, error: 'The link answered with an error (404)' })
    const body = (await get()).body
    // What the Loft gave before its last read failed still protects time.
    expect(stretches(body)).toEqual(['20261120T140000Z–20261120T160000Z'])
    expect([...body.matchAll(/\r\nUID:(availability-feed-[^\r]+)\r\n/g)].map(([, uid]) => uid)).toEqual([
      'availability-feed-feed-0@parking.radio',
      'availability-feed-feed-loft@parking.radio',
    ])
    expect(body).toContain('SUMMARY:[REFRESH ERROR] Séjours\r\n')
    expect(body).toContain('SUMMARY:[REFRESH ERROR] Loft\r\n')
    expect(body).not.toContain('calendar.example')
  })

  it('counts a feed whose kind changed with what was read from it as its new kind', async () => {
    const hold = span('2026-11-20T14:00:00Z', '2026-11-20T16:00:00Z')
    read.set('feed-0', { events: [{ ...hold, title: 'Gardé' }], readAt: NOW, error: null })
    read.set('feed-1', { events: [], readAt: NOW, error: null })
    // Séjours, read as a feed of unavailabilities, is now a `holds` feed: what was read from it are holds.
    feeds.list.mockResolvedValue(FEEDS.map((feed, index) => (index === 0 ? { ...feed, kind: 'holds' } : feed)))
    const body = (await get()).body
    expect(stretches(body)).toEqual(['20261120T140000Z–20261120T160000Z'])
    expect(body).not.toContain('Gardé')
    // Airbnb, not read yet, is now a `holds` feed too: it's waited for.
    read.delete('feed-1')
    feeds.list.mockResolvedValue(FEEDS.map((feed) => ({ ...feed, kind: 'holds' })))
    expect((await get()).statusCode).toBe(503)
  })

  it('is never kept, even when it fails unexpectedly', async () => {
    sessions.forCalendar.mockRejectedValueOnce(new Error('The database is gone'))
    const response = await get()
    expect(response.statusCode).toBe(500)
    expect(response.headers['cache-control']).toBe('no-store')
  })
})

describe('the token', () => {
  it("is the logged-in team member's, and replacing it gives the new one, and logs who did, but not the token", async () => {
    const logs: string[] = []
    const app = await buildApp(logs)
    const cookies = await sessionCookies()
    expect((await app.inject({ method: 'GET', url: '/api/admin/ics-subscription-token', cookies })).json()).toEqual({ ok: true, token: TOKEN })
    expect(store.token).toHaveBeenCalledWith('admin-id')
    store.replace.mockResolvedValueOnce('c'.repeat(64))
    expect((await app.inject({ method: 'POST', url: '/api/admin/ics-subscription-token', cookies })).json()).toEqual({ ok: true, token: 'c'.repeat(64) })
    expect(store.replace).toHaveBeenCalledWith('admin-id')
    const logged = logs.map((line) => JSON.parse(line)).find((line) => line.msg === "Replaced a team member's ICS subscription token")
    expect(logged).toMatchObject({ by: TEST_ADMIN.id })
    expect(logs.join('')).not.toContain(TEST_ADMIN.email)
    expect(logs.join('')).not.toContain('c'.repeat(64))
  })

  it('requires a session', async () => {
    const app = await buildApp()
    for (const method of ['GET', 'POST'] as const) {
      const response = await app.inject({ method, url: '/api/admin/ics-subscription-token' })
      expect(response.statusCode).toBe(401)
    }
    expect(store.token).not.toHaveBeenCalled()
    expect(store.replace).not.toHaveBeenCalled()
  })
})
