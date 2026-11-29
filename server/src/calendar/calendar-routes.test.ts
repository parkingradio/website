import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import fastifyCookie from '@fastify/cookie'
import { acceptSessions, sessionCookies } from '../admins/test-sessions.js'
import { addDays } from '../api/formats.js'
import { useZodSchemas } from '../api/schemas.js'
import type { Status } from '../sessions/fields.js'
import type { SessionsStore, StoredSession } from '../sessions/store.js'
import { adminCalendarRoutes } from './calendar-routes.js'
import type { CalendarFeedsStore, StoredFeed } from './feeds.js'
import type { FeedKind } from './fields.js'
import type { CalendarReads, FeedRead } from './reads.js'

// The studio's calendar (see "The calendar" in docs/design/server/calendar.md), with fake stores and reads.

const URL = '/api/admin/calendar'
// Monday, November 23, 2026, at noon in Québec.
const NOW = new Date('2026-11-23T17:00:00Z')

const TEAM = '6f1c3c8e-1b7a-4c1e-9d3f-2a1b0c9d8e7f'
const STAYS = '0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d'
const UNREAD = '1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e'
const LOFT = '2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f'
const BLOCKED = '3d4e5f6a-7b8c-4d9e-8f1a-2b3c4d5e6f7a'

const feed = (id: string, name: string, link: string, createdAt: string, kind: FeedKind = 'unavailabilities'): StoredFeed => ({
  id,
  name,
  kind,
  link,
  createdBy: 'someone@example.com',
  createdAt: new Date(createdAt),
  updatedBy: null,
  updatedAt: null,
})
// The guests' stays, titled by the platform they were booked on.
const FEEDS: StoredFeed[] = [
  feed(TEAM, "Calendrier de l'équipe", 'https://example.com/team.ics', '2026-11-01T12:00:00Z'),
  feed(STAYS, 'Séjours', 'https://example.com/stays.ics', '2026-11-02T12:00:00Z'),
  feed(UNREAD, 'Autre', 'https://example.com/other.ics', '2026-11-03T12:00:00Z'),
]
// The time the loft's calendar keeps for sessions, from two feeds.
const HOLDS_FEEDS: StoredFeed[] = [
  feed(LOFT, 'Loft', 'https://example.com/loft.ics', '2026-11-04T12:00:00Z', 'holds'),
  feed(BLOCKED, 'Bloqué', 'https://example.com/blocked.ics', '2026-11-05T12:00:00Z', 'holds'),
]
let listed: StoredFeed[]
const feeds = { list: vi.fn(async () => listed), withLink: vi.fn(), get: vi.fn(), add: vi.fn(), update: vi.fn(), remove: vi.fn() } satisfies CalendarFeedsStore

const event = (start: string, end: string, title: string, wholeDay = false) => ({ start: new Date(start), end: new Date(end), wholeDay, title })

let kept: Map<string, FeedRead>
const reads: CalendarReads = {
  of: vi.fn(({ id }: { id: string }) => kept.get(id)),
  read: vi.fn(),
  added: vi.fn(),
  changed: vi.fn(),
  removed: vi.fn(),
  refresh: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  stopped: async () => {},
}

// A session, as the store keeps it.
function session(id: string, startAt: string | null, durationMinutes: number, status: Status = 'planned', createdAt = '2026-10-01T12:00:00Z'): StoredSession {
  return {
    id,
    createdAt: new Date(createdAt),
    createdBy: 'admin@example.com',
    startAt: startAt === null ? null : new Date(startAt),
    durationMinutes,
    type: 'guest-mixes',
    name: '',
    takeoverId: null,
    applicationId: null,
    raEventId: null,
    description: '',
    flyerKey: null,
    flyerType: null,
    updatedBy: null,
    updatedAt: null,
    status,
    statusUpdatedBy: null,
    statusUpdatedAt: null,
    announced: false,
    announcedUpdatedBy: null,
    announcedUpdatedAt: null,
    takeover: null,
    application: null,
    sets: [],
  }
}

let rows: StoredSession[]
const overlaps = (row: StoredSession, { from, to }: { from: Date; to: Date }) =>
  row.startAt !== null && row.startAt < to && row.startAt.getTime() + row.durationMinutes * 60_000 > from.getTime()
// As the store has it, in any order, since the route orders them (see calendar.db.test.ts).
const forCalendar = vi.fn<SessionsStore['forCalendar']>(async (range, window) => ({
  given: rows.filter((row) => overlaps(row, range) || (row.status !== 'cancelled' && row.startAt === null)),
  others: rows.filter((row) => row.status !== 'cancelled' && overlaps(row, window) && !overlaps(row, range)),
}))
const sessions = { forCalendar } as unknown as SessionsStore

async function buildApp() {
  const app = Fastify()
  useZodSchemas(app)
  await app.register(fastifyCookie)
  acceptSessions(app)
  await app.register(adminCalendarRoutes, { feeds, reads, sessions })
  return app
}

type App = Awaited<ReturnType<typeof buildApp>>

async function calendar(app: App, query: string) {
  return app.inject({ method: 'GET', url: `${URL}?${query}`, cookies: await sessionCookies() })
}

describe('GET /api/admin/calendar', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    process.env.JWT_SECRET = 'test-secret'
    vi.clearAllMocks()
    rows = []
    kept = new Map()
    listed = FEEDS
  })

  afterEach(() => {
    vi.useRealTimers()
    delete process.env.JWT_SECRET
  })

  it('gives the sessions and the unavailabilities of the days, the feeds, and what needs settling', async () => {
    rows = [
      // Started the day before, and still going on at 00:00 on the first day, which takes the day of 25 hours.
      session('overnight', '2026-11-01T03:00:00Z', 180),
      session('cancelled', '2026-11-14T02:00:00Z', 120, 'cancelled'),
      session('done', '2026-11-10T00:00:00Z', 120, 'done'),
      // Ends when the first day starts.
      session('before', '2026-10-31T23:00:00Z', 300),
      // Starts when the day after the last one does.
      session('after', '2026-12-01T05:00:00Z', 60),
      session('undated-old', null, 60, 'planned', '2026-09-01T12:00:00Z'),
      session('undated-new', null, 60, 'planned', '2026-10-01T12:00:00Z'),
      session('undated-cancelled', null, 60, 'cancelled'),
      // In the next 365 days, overlapping a whole-day unavailability.
      session('upcoming', '2026-12-10T00:00:00Z', 120),
    ]
    kept.set(TEAM, {
      events: [
        event('2026-10-31T20:00:00Z', '2026-11-01T04:00:00Z', 'Avant'),
        event('2026-11-10T01:00:00Z', '2026-11-10T03:00:00Z', 'Réparation'),
        event('2026-12-09T05:00:00Z', '2026-12-10T05:00:00Z', 'Anniversaire', true),
        // Overlapping the whole-day one, but not the session: unavailabilities don't conflict with each other.
        event('2026-12-09T14:00:00Z', '2026-12-09T20:00:00Z', 'Matériel absent'),
      ],
      readAt: new Date('2026-11-23T16:50:00Z'),
      error: null,
    })
    // Its last read failed: it gives what it read before.
    kept.set(STAYS, {
      events: [event('2026-11-20T21:00:00Z', '2026-11-22T16:00:00Z', 'Airbnb')],
      readAt: new Date('2026-11-23T16:35:00Z'),
      error: "The link can't be read: its server fails (503)",
    })
    const app = await buildApp()
    const response = await calendar(app, 'from=2026-11-01&to=2026-11-30')
    expect(response.statusCode).toBe(200)

    // From 00:00 on November 1, in summer time, to 00:00 on December 1, in winter time, and the 365 days from today.
    expect(forCalendar).toHaveBeenCalledExactlyOnceWith(
      { from: new Date('2026-11-01T04:00:00Z'), to: new Date('2026-12-01T05:00:00Z') },
      { from: new Date('2026-11-23T05:00:00Z'), to: new Date('2027-11-23T05:00:00Z') },
    )
    const body = response.json()
    expect(body.ok).toBe(true)
    expect(body.today).toBe('2026-11-23')
    // With their links, which tools leave out (see mcp/tools.ts).
    const given = (id: string, createdAt: string) => {
      const { name, link } = FEEDS.find((feed) => feed.id === id)!
      return { id, name, kind: 'unavailabilities', link, createdBy: 'someone@example.com', createdAt, updatedBy: null, updatedAt: null }
    }
    expect(body.feeds).toEqual([
      { ...given(TEAM, '2026-11-01T07:00:00-05:00'), readAt: '2026-11-23T11:50:00-05:00', error: null },
      { ...given(STAYS, '2026-11-02T07:00:00-05:00'), readAt: '2026-11-23T11:35:00-05:00', error: "The link can't be read: its server fails (503)" },
      { ...given(UNREAD, '2026-11-03T07:00:00-05:00'), readAt: null, error: null },
    ])
    expect(body.sessions.map(({ id }: { id: string }) => id)).toEqual(['overnight', 'done', 'cancelled'])
    expect(body.sessions[0]).toMatchObject({ id: 'overnight', start: '2026-10-31T23:00:00-04:00', end: '2026-11-01T01:00:00-05:00', title: 'GUEST MIXES', sets: [] })
    // Not the one that ends when the first day starts.
    expect(body.unavailabilities).toEqual([
      { feedId: TEAM, start: '2026-11-09T20:00:00-05:00', end: '2026-11-09T22:00:00-05:00', wholeDay: false, title: 'Réparation' },
      { feedId: STAYS, start: '2026-11-20T16:00:00-05:00', end: '2026-11-22T11:00:00-05:00', wholeDay: false, title: 'Airbnb' },
    ])
    // Only those of the next 365 days: not the done session's, which is before today.
    expect(body.conflicts).toEqual([
      {
        start: '2026-12-09T19:00:00-05:00',
        end: '2026-12-09T21:00:00-05:00',
        things: [
          { kind: 'unavailability', feedId: TEAM, start: '2026-12-09T00:00:00-05:00', end: '2026-12-10T00:00:00-05:00', wholeDay: true, title: 'Anniversaire' },
          { kind: 'session', id: 'upcoming', title: 'GUEST MIXES', start: '2026-12-09T19:00:00-05:00', end: '2026-12-09T21:00:00-05:00', status: 'planned' },
        ],
      },
    ])
    expect(body.undatedSessions.map(({ id }: { id: string }) => id)).toEqual(['undated-new', 'undated-old'])
    // Without a `holds` feed, there's no available time, and nothing is known to be outside protected time.
    expect(body.availability).toEqual([])
    expect(body.unprotectedSessions).toEqual([])

    // Whatever the days asked for, the conflicts and the sessions without a date are the same.
    const other = (await calendar(app, 'from=2030-01-01&to=2030-01-01')).json()
    expect(other).toMatchObject({ today: '2026-11-23', sessions: [], unavailabilities: [], conflicts: body.conflicts, undatedSessions: body.undatedSessions })
    expect(reads.of).toHaveBeenCalledTimes(2 * FEEDS.length)
  })

  it("doesn't give the holds of the `holds` feeds, nor their titles, which are neither unavailabilities nor in conflicts, but protect time", async () => {
    listed = [...FEEDS, ...HOLDS_FEEDS]
    rows = [
      session('in-hold', '2026-11-28T01:00:00Z', 120),
      // From 14:00 to 15:00 on November 28, which only the feed whose last read failed protects.
      session('in-failed-feed', '2026-11-28T19:00:00Z', 60),
    ]
    kept.set(TEAM, { events: [event('2026-11-28T00:00:00Z', '2026-11-28T02:00:00Z', 'Réparation')], readAt: NOW, error: null })
    kept.set(LOFT, {
      events: [
        // Ends when the first day starts.
        event('2026-11-26T20:00:00Z', '2026-11-27T05:00:00Z', 'Nuit bloquée'),
        event('2026-11-27T20:00:00Z', '2026-11-28T16:00:00Z', 'Nuit bloquée'),
        // Starts when the day after the last one does.
        event('2026-11-29T05:00:00Z', '2026-11-30T05:00:00Z', 'Après'),
      ],
      readAt: NOW,
      error: null,
    })
    // Its last read failed: it gives what it read before, a whole day that overlaps the loft's hold.
    kept.set(BLOCKED, { events: [event('2026-11-28T05:00:00Z', '2026-11-29T05:00:00Z', 'Invité : Jean Tremblay', true)], readAt: NOW, error: 'It failed' })
    const body = (await calendar(await buildApp(), 'from=2026-11-27&to=2026-11-28')).json()
    expect(body.feeds.map(({ id, kind }: { id: string; kind: string }) => [id, kind])).toEqual([
      [TEAM, 'unavailabilities'],
      [STAYS, 'unavailabilities'],
      [UNREAD, 'unavailabilities'],
      [LOFT, 'holds'],
      [BLOCKED, 'holds'],
    ])
    expect(body).not.toHaveProperty('holds')
    // The time they protect, of both feeds, around the repair and the sessions.
    expect(body.availability).toEqual([
      { start: '2026-11-27T15:00:00-05:00', end: '2026-11-27T19:00:00-05:00' },
      { start: '2026-11-27T22:00:00-05:00', end: '2026-11-28T14:00:00-05:00' },
      { start: '2026-11-28T15:00:00-05:00', end: '2026-11-30T00:00:00-05:00' },
    ])
    expect(body.unavailabilities.map(({ feedId }: { feedId: string }) => feedId)).toEqual([TEAM])
    // Only the session and the repair conflict: holds overlap them, and each other, without conflicting.
    expect(body.conflicts.map(({ things }: { things: { kind: string }[] }) => things.map(({ kind }) => kind))).toEqual([['unavailability', 'session']])
    // What the feed whose last read failed read before still protects sessions.
    expect(body.unprotectedSessions).toEqual([])
    expect(JSON.stringify(body)).not.toContain('Nuit bloquée')
    expect(JSON.stringify(body)).not.toContain('Jean Tremblay')
  })

  it("gives the available time that takes some of the days, whole, around the sessions that aren't cancelled and the unavailabilities", async () => {
    listed = [...FEEDS, ...HOLDS_FEEDS]
    kept.set(LOFT, {
      events: [
        // From 15:00 on November 26 to 00:00, then whole days to 11:00 on November 30.
        event('2026-11-26T20:00:00Z', '2026-11-27T05:00:00Z', ''),
        event('2026-11-27T05:00:00Z', '2026-11-30T05:00:00Z', '', true),
        // From 11:00 to 15:00 on December 5, after the days asked for.
        event('2026-12-05T16:00:00Z', '2026-12-05T20:00:00Z', ''),
      ],
      readAt: NOW,
      error: null,
    })
    // Another feed's hold, which follows the loft's, and whose last read failed: it gives what it read before.
    kept.set(BLOCKED, { events: [event('2026-11-30T05:00:00Z', '2026-11-30T16:00:00Z', '')], readAt: NOW, error: 'It failed' })
    // A repair from 10:00 to 12:00 on November 28.
    kept.set(TEAM, { events: [event('2026-11-28T15:00:00Z', '2026-11-28T17:00:00Z', 'Réparation')], readAt: NOW, error: null })
    rows = [
      // From 21:00 on November 26 to 1:00, done, which counts.
      session('done', '2026-11-27T02:00:00Z', 240, 'done'),
      // Cancelled, which doesn't.
      session('cancelled', '2026-11-29T02:00:00Z', 120, 'cancelled'),
    ]
    const body = (await calendar(await buildApp(), 'from=2026-11-28&to=2026-11-29')).json()
    // Not the stretch that ends when the first day starts, nor the one after the days, and the last one whole.
    expect(body.availability).toEqual([
      { start: '2026-11-27T01:00:00-05:00', end: '2026-11-28T10:00:00-05:00' },
      { start: '2026-11-28T12:00:00-05:00', end: '2026-11-30T11:00:00-05:00' },
    ])
    // Before the done session, but not after it, the next day.
    expect((await calendar(await buildApp(), 'from=2026-11-26&to=2026-11-26')).json().availability).toEqual([{ start: '2026-11-26T15:00:00-05:00', end: '2026-11-26T21:00:00-05:00' }])
  })

  it('gives the available time of the next 365 days only, from 00:00 today, what is over today included', async () => {
    listed = HOLDS_FEEDS
    // From a week before today to a week after the 365 days.
    kept.set(LOFT, { events: [event('2026-11-16T05:00:00Z', '2027-11-30T05:00:00Z', '', true)], readAt: NOW, error: null })
    const body = (await calendar(await buildApp(), 'from=2026-11-20&to=2027-11-26')).json()
    expect(body.availability).toEqual([{ start: '2026-11-23T00:00:00-05:00', end: '2027-11-23T00:00:00-05:00' }])
    expect((await calendar(await buildApp(), 'from=2026-11-20&to=2026-11-22')).json().availability).toEqual([])
  })

  it('gives the planned sessions of the next 365 days that are outside protected time, by start, whatever the days asked for', async () => {
    listed = [...FEEDS, ...HOLDS_FEEDS]
    kept.set(LOFT, {
      events: [
        // 11:00 to 15:00 on November 25, then 15:00 to 11:00 the next day, which follow each other.
        event('2026-11-25T16:00:00Z', '2026-11-25T20:00:00Z', ''),
        event('2026-11-25T20:00:00Z', '2026-11-26T16:00:00Z', ''),
        // From 10:00 today to 13:00.
        event('2026-11-23T15:00:00Z', '2026-11-23T18:00:00Z', ''),
        // A day in March, months later.
        event('2027-03-20T04:00:00Z', '2027-03-21T04:00:00Z', '', true),
      ],
      readAt: NOW,
      error: null,
    })
    // Another feed's hold, which follows the loft's on November 26, from 11:00 to 13:00.
    kept.set(BLOCKED, { events: [event('2026-11-26T16:00:00Z', '2026-11-26T18:00:00Z', '')], readAt: NOW, error: null })
    rows = [
      // Within the two holds of November 25 that follow each other, from 14:00 to 16:00.
      session('across-holds', '2026-11-25T19:00:00Z', 120),
      // Within the holds of two feeds, from 10:00 to 12:00 on November 26.
      session('across-feeds', '2026-11-26T15:00:00Z', 120),
      // From 12:00 to 14:00 on November 26: its last hour isn't protected.
      session('partly', '2026-11-26T17:00:00Z', 120),
      // From 9:00 today to 12:00, which is now: it has ended.
      session('ends-now', '2026-11-23T14:00:00Z', 180),
      // In March, months after the days asked for, and outside protected time.
      session('later', '2027-04-01T00:00:00Z', 60),
      // In March, within the whole-day hold.
      session('in-march', '2027-03-20T18:00:00Z', 60),
      // Done, cancelled, ended, or without a start: none of them count.
      session('done', '2026-12-01T00:00:00Z', 60, 'done'),
      session('cancelled', '2026-12-02T00:00:00Z', 60, 'cancelled'),
      session('ended', '2026-11-23T15:00:00Z', 60),
      session('undated', null, 60),
      // Starts when the 365 days end.
      session('next-year', '2027-11-23T05:00:00Z', 60),
    ]
    const body = (await calendar(await buildApp(), 'from=2026-11-23&to=2026-11-23')).json()
    expect(body.unprotectedSessions).toEqual([
      { id: 'partly', title: 'GUEST MIXES', start: '2026-11-26T12:00:00-05:00', end: '2026-11-26T14:00:00-05:00' },
      { id: 'later', title: 'GUEST MIXES', start: '2027-03-31T20:00:00-04:00', end: '2027-03-31T21:00:00-04:00' },
    ])
    // The same, whatever the days asked for.
    expect((await calendar(await buildApp(), 'from=2030-01-01&to=2030-01-01')).json().unprotectedSessions).toEqual(body.unprotectedSessions)
  })

  it('only judges what is left of a session that is going on, from the same instant as today', async () => {
    listed = HOLDS_FEEDS
    // From 12:00 today, now, to 15:00, but not from 9:00.
    kept.set(LOFT, { events: [event('2026-11-23T17:00:00Z', '2026-11-23T20:00:00Z', '')], readAt: NOW, error: null })
    rows = [
      // From 9:00 to 15:00: what's left of it is protected.
      session('rest-protected', '2026-11-23T14:00:00Z', 360),
      // From 9:00 to 16:00: what's left of it isn't all protected.
      session('rest-unprotected', '2026-11-23T14:00:00Z', 420),
    ]
    const body = (await calendar(await buildApp(), 'from=2026-11-23&to=2026-11-23')).json()
    expect(body.unprotectedSessions.map(({ id }: { id: string }) => id)).toEqual(['rest-unprotected'])
  })

  it("gives every session outside protected time while a `holds` feed hasn't been read, and none without a `holds` feed", async () => {
    rows = [session('upcoming', '2026-12-10T00:00:00Z', 120)]
    listed = [...FEEDS, HOLDS_FEEDS[0]]
    expect((await calendar(await buildApp(), 'from=2026-11-23&to=2026-11-23')).json().unprotectedSessions.map(({ id }: { id: string }) => id)).toEqual([
      'upcoming',
    ])
    listed = FEEDS
    expect((await calendar(await buildApp(), 'from=2026-11-23&to=2026-11-23')).json().unprotectedSessions).toEqual([])
  })

  it("counts what was read from a feed as its kind's, as it is when the calendar is asked for", async () => {
    rows = [session('upcoming', '2026-12-10T00:00:00Z', 120)]
    kept.set(LOFT, { events: [event('2026-12-09T05:00:00Z', '2026-12-10T05:00:00Z', 'Gardé', true)], readAt: NOW, error: null })
    listed = [HOLDS_FEEDS[0]]
    const asHolds = (await calendar(await buildApp(), 'from=2026-12-09&to=2026-12-09')).json()
    expect(asHolds).toMatchObject({ unavailabilities: [], conflicts: [], unprotectedSessions: [] })
    expect(asHolds.availability).toEqual([
      { start: '2026-12-09T00:00:00-05:00', end: '2026-12-09T19:00:00-05:00' },
      { start: '2026-12-09T21:00:00-05:00', end: '2026-12-10T00:00:00-05:00' },
    ])
    listed = [{ ...HOLDS_FEEDS[0], kind: 'unavailabilities' }]
    const asUnavailabilities = (await calendar(await buildApp(), 'from=2026-12-09&to=2026-12-09')).json()
    expect(asUnavailabilities).toMatchObject({ availability: [], unprotectedSessions: [] })
    expect(asUnavailabilities.unavailabilities).toEqual([{ feedId: LOFT, start: '2026-12-09T00:00:00-05:00', end: '2026-12-10T00:00:00-05:00', wholeDay: true, title: 'Gardé' }])
    expect(asUnavailabilities.conflicts).toHaveLength(1)
  })

  it('gives the sessions by start', async () => {
    rows = [
      session('b', '2026-11-23T20:00:00Z', 60, 'cancelled', '2026-10-02T12:00:00Z'),
      session('c', '2026-11-23T20:00:00Z', 60, 'cancelled', '2026-10-01T12:00:00Z'),
      session('a', '2026-11-23T20:00:00Z', 60, 'planned', '2026-10-02T12:00:00Z'),
      session('z', '2026-11-23T18:00:00Z', 60),
    ]
    kept.set(STAYS, { events: [event('2026-11-23T05:00:00Z', '2026-11-24T05:00:00Z', '', true)], readAt: NOW, error: null })
    const body = (await calendar(await buildApp(), 'from=2026-11-23&to=2026-11-23')).json()
    expect(body.sessions.map(({ id }: { id: string }) => id)).toEqual(['z', 'c', 'a', 'b'])
    const stay = { feedId: STAYS, start: '2026-11-23T00:00:00-05:00', end: '2026-11-24T00:00:00-05:00', wholeDay: true, title: '' }
    expect(body.unavailabilities).toEqual([stay])
    expect(body.conflicts.map(({ things }: { things: { kind: string; id?: string }[] }) => things.map(({ kind, id }) => id ?? kind))).toEqual([['unavailability', 'z'], ['unavailability', 'a']])
    expect(body.conflicts[0].things[0]).toEqual({ kind: 'unavailability', ...stay })
  })

  it('counts the conflicts from today in Québec, from 00:00', async () => {
    // 23:30 on November 23 in Québec, which is already the 24th in UTC.
    vi.setSystemTime(new Date('2026-11-24T04:30:00Z'))
    rows = [session('this-morning', '2026-11-23T14:00:00Z', 60), session('yesterday', '2026-11-22T14:00:00Z', 60)]
    kept.set(TEAM, { events: [event('2026-11-22T05:00:00Z', '2026-11-24T05:00:00Z', 'Fermé', true)], readAt: NOW, error: null })
    const body = (await calendar(await buildApp(), 'from=2026-11-23&to=2026-11-23')).json()
    expect(body.today).toBe('2026-11-23')
    expect(forCalendar.mock.calls[0][1]).toEqual({ from: new Date('2026-11-23T05:00:00Z'), to: new Date('2027-11-23T05:00:00Z') })
    expect(body.conflicts.map(({ things }: { things: { id?: string }[] }) => things[1].id)).toEqual(['this-morning'])
  })

  it('refuses days that are missing, given twice, or not days from 2000 to 2999, and more than 400 days', async () => {
    const app = await buildApp()
    const day = (name: string) => `\`${name}\` must be a single day, YYYY-MM-DD, without a time, from 2000-01-01 to 2999-12-31`
    const refused = [
      ['to=2026-11-30', day('from')],
      ['from=2026-11-01', day('to')],
      ['from=2026-11-01&from=2026-11-02&to=2026-11-30', day('from')],
      ['from=2026-11-01&to=2026-11-30&to=2026-12-01', day('to')],
      ['from=2026-11&to=2026-11-30', day('from')],
      ['from=2026-11-01T00:00-04:00&to=2026-11-30', day('from')],
      ['from=2026-02-30&to=2026-03-01', day('from')],
      ['from=1999-12-31&to=2000-01-01', day('from')],
      ['from=2999-12-31&to=3000-01-01', day('to')],
      ['from=2026-11-30&to=2026-11-29', "`to` can't be before `from`"],
      [`from=2026-01-01&to=${addDays('2026-01-01', 400)}`, 'The calendar has at most 400 days, `from` and `to` included'],
    ] as const
    for (const [query, error] of refused) {
      const response = await calendar(app, query)
      expect(response.statusCode, query).toBe(400)
      expect(response.json(), query).toEqual({ ok: false, error })
    }
    expect(forCalendar).not.toHaveBeenCalled()
    for (const query of [`from=2026-01-01&to=${addDays('2026-01-01', 399)}`, 'from=2000-01-01&to=2000-01-01', 'from=2999-12-31&to=2999-12-31']) {
      expect((await calendar(app, query)).statusCode, query).toBe(200)
    }
  })

  it('requires a session', async () => {
    const app = await buildApp()
    expect((await app.inject({ method: 'GET', url: `${URL}?from=2026-11-01&to=2026-11-30` })).statusCode).toBe(401)
  })
})
