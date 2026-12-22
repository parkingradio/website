import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import fastifyCookie from '@fastify/cookie'
import { TEST_ADMIN, acceptSessions, sessionCookies } from '../team/test-sessions.js'
import { addDays } from '../api/formats.js'
import { useZodSchemas } from '../api/schemas.js'
import type { SessionsStore, StoredSession } from '../sessions/store.js'
import type { ConflictApprovalsStore, StoredApproval } from './approvals.js'
import { conflictId } from './conflicts.js'
import { conflictsRoutes } from './conflicts-routes.js'
import type { StoredFeed } from './feeds.js'
import type { FeedRead } from './reads.js'
import { FEEDS, LOFT, LOFT_FEED, STAYS, TEAM, UNREAD, event, fakeFeeds, overlaps, session } from './test-calendar.js'

// The calendar's conflicts and their approvals (see "Conflicts" and "Approving conflicts" in
// docs/design/server/calendar.md), with fake stores and reads.

const URL = '/api/admin/calendar/conflicts'
// Monday, November 23, 2026, at noon in Québec: a year back is 00:00 on November 23, 2025.
const NOW = new Date('2026-11-23T17:00:00Z')
const YEAR_BACK = new Date('2025-11-23T05:00:00Z')

let listed: StoredFeed[]
let kept: Map<string, FeedRead>
const { feeds, reads } = fakeFeeds(
  () => listed,
  () => kept,
)

let rows: StoredSession[]
const counted = vi.fn<SessionsStore['counted']>(async (window) => rows.filter((row) => row.status !== 'cancelled' && overlaps(row, window)))
const sessions = { counted } as unknown as SessionsStore

// The approvals, as the store keeps them, by their conflicts' ids, whatever their ends and their sessions' times, which
// the store itself checks.
let approved: Map<string, StoredApproval>
let conflictGone: boolean
const approvals = {
  current: vi.fn<ConflictApprovalsStore['current']>(async () => [...approved.values()]),
  approve: vi.fn<ConflictApprovalsStore['approve']>(async (approval) => {
    if (conflictGone) return false
    approved.set(conflictId(approval), approval)
    return true
  }),
  remove: vi.fn<ConflictApprovalsStore['remove']>(async (subject) => {
    approved.delete(conflictId(subject))
  }),
} satisfies ConflictApprovalsStore

async function buildApp(logs?: string[]) {
  const app = Fastify({ logger: logs ? { stream: { write: (line: string) => logs.push(line) } } : false })
  useZodSchemas(app)
  await app.register(fastifyCookie)
  acceptSessions(app)
  await app.register(conflictsRoutes, { feeds, reads, sessions, approvals })
  return app
}

type App = Awaited<ReturnType<typeof buildApp>>
type ConflictBody = { id: string; start: string; end: string; session: { id: string }; unavailability: { title: string }; approval: unknown }

async function list(app: App, query = '') {
  return app.inject({ method: 'GET', url: query ? `${URL}?${query}` : URL, cookies: await sessionCookies() })
}

async function approve(app: App, id: string, body: unknown) {
  return app.inject({ method: 'PUT', url: `${URL}/${id}/approval`, cookies: await sessionCookies(), payload: body as object })
}

async function unapprove(app: App, id: string) {
  return app.inject({ method: 'DELETE', url: `${URL}/${id}/approval`, cookies: await sessionCookies() })
}

// The ids of the sessions of a list of conflicts, in its order.
const sessionsOf = (conflicts: ConflictBody[]) => conflicts.map(({ session }) => session.id)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  process.env.JWT_SECRET = 'test-secret'
  vi.clearAllMocks()
  rows = []
  kept = new Map()
  listed = FEEDS
  approved = new Map()
  conflictGone = false
  // Every unavailabilities feed is read, without any unavailability unless a test gives it some.
  for (const { id } of FEEDS) kept.set(id, { events: [], readAt: NOW, error: null })
})

afterEach(() => {
  vi.useRealTimers()
  delete process.env.JWT_SECRET
})

describe('GET /api/admin/calendar/conflicts', () => {
  it('gives the conflicts of the year ahead, by start, then end, with their ids, approvals and every feed', async () => {
    rows = [
      // During the whole-day unavailability, and the stay, which follow each other.
      session('birthday', '2026-12-10T00:00:00Z', 120),
      session('stay', '2026-12-11T00:00:00Z', 240),
      // Cancelled: it doesn't count.
      session('cancelled', '2026-12-10T03:00:00Z', 60, 'cancelled'),
      // After the year ahead, and before today.
      session('next-year', '2027-11-24T00:00:00Z', 60),
      session('last-week', '2026-11-16T00:00:00Z', 60, 'done'),
    ]
    kept.set(TEAM, {
      events: [
        event('2026-12-09T05:00:00Z', '2026-12-10T05:00:00Z', 'Anniversaire', true),
        // Overlapping the whole-day one, but no session: unavailabilities don't conflict with each other.
        event('2026-12-09T14:00:00Z', '2026-12-09T20:00:00Z', 'Matériel absent'),
        event('2027-11-23T05:00:00Z', '2027-11-25T05:00:00Z', 'Fermé', true),
        event('2026-11-15T05:00:00Z', '2026-11-17T05:00:00Z', 'Fermé', true),
      ],
      readAt: NOW,
      error: null,
    })
    // Its last read failed: what it read before still counts.
    kept.set(STAYS, { events: [event('2026-12-10T21:00:00Z', '2026-12-12T16:00:00Z', 'Séjour')], readAt: NOW, error: 'It failed' })
    const response = await list(await buildApp())
    expect(response.statusCode).toBe(200)
    const body = response.json()
    expect(body).toMatchObject({ ok: true, from: '2026-11-23', to: '2027-11-22', total: 2 })
    expect(body.feeds.map(({ id, readAt, error }: { id: string; readAt: string; error: string }) => [id, readAt !== null, error])).toEqual([
      [TEAM, true, null],
      [STAYS, true, 'It failed'],
      [UNREAD, true, null],
    ])
    expect(body.conflicts).toEqual([
      {
        id: expect.stringMatching(/^[0-9a-f]{32}$/),
        start: '2026-12-09T19:00:00-05:00',
        end: '2026-12-09T21:00:00-05:00',
        session: { id: 'birthday', title: 'GUEST MIXES', start: '2026-12-09T19:00:00-05:00', end: '2026-12-09T21:00:00-05:00', status: 'planned' },
        unavailability: { feedId: TEAM, start: '2026-12-09T00:00:00-05:00', end: '2026-12-10T00:00:00-05:00', wholeDay: true, title: 'Anniversaire' },
        approval: null,
      },
      {
        id: expect.stringMatching(/^[0-9a-f]{32}$/),
        start: '2026-12-10T19:00:00-05:00',
        end: '2026-12-10T23:00:00-05:00',
        session: { id: 'stay', title: 'GUEST MIXES', start: '2026-12-10T19:00:00-05:00', end: '2026-12-10T23:00:00-05:00', status: 'planned' },
        unavailability: { feedId: STAYS, start: '2026-12-10T16:00:00-05:00', end: '2026-12-12T11:00:00-05:00', wholeDay: false, title: 'Séjour' },
        approval: null,
      },
    ])
    expect(body.conflicts[0].id).not.toBe(body.conflicts[1].id)
    // From 00:00 today to the year ahead's end.
    expect(counted).toHaveBeenCalledExactlyOnceWith({ from: new Date('2026-11-23T05:00:00Z'), to: new Date('2027-11-23T05:00:00Z') })
    expect(approvals.current).toHaveBeenCalledExactlyOnceWith(YEAR_BACK)
  })

  it('gives the conflicts of the days asked for, past ones too, but none that ended before a year back', async () => {
    rows = [
      session('last-month', '2026-10-20T23:00:00Z', 60, 'done'),
      // Within a long stay, which reads still have, since it ends after a year back, but which only overlapped it then.
      session('long-ago', '2025-11-01T23:00:00Z', 60, 'done'),
      session('a-year-ago', '2025-11-23T23:00:00Z', 60, 'done'),
    ]
    kept.set(TEAM, {
      events: [event('2026-10-20T04:00:00Z', '2026-10-21T04:00:00Z', 'Fermé', true), event('2025-10-01T04:00:00Z', '2025-12-01T05:00:00Z', 'Long séjour')],
      readAt: NOW,
      error: null,
    })
    const app = await buildApp()
    expect(sessionsOf((await list(app, 'from=2026-10-01&to=2026-10-31')).json().conflicts)).toEqual(['last-month'])
    expect(sessionsOf((await list(app, 'from=2025-10-01&to=2025-11-30')).json().conflicts)).toEqual(['a-year-ago'])
    // Sessions are only looked for from a year back.
    expect(counted).toHaveBeenLastCalledWith({ from: YEAR_BACK, to: new Date('2025-12-01T05:00:00Z') })
    // Days that all end before a year back have none, without looking.
    counted.mockClear()
    expect((await list(app, 'from=2025-10-01&to=2025-11-22')).json()).toMatchObject({ total: 0, conflicts: [] })
    expect(counted).not.toHaveBeenCalled()
  })

  it('goes from today without `from`, and for 365 days, or to 2999-12-31, without `to`', async () => {
    const app = await buildApp()
    expect((await list(app, 'to=2026-12-31')).json()).toMatchObject({ from: '2026-11-23', to: '2026-12-31' })
    expect((await list(app, 'from=2026-01-01')).json()).toMatchObject({ from: '2026-01-01', to: '2026-12-31' })
    expect((await list(app, 'from=2999-06-01')).json()).toMatchObject({ from: '2999-06-01', to: '2999-12-31' })
  })

  it('gives the approvals of the conflicts with their ids, and only the approved conflicts, or the others, when asked', async () => {
    rows = [session('a', '2026-12-01T00:00:00Z', 60), session('b', '2026-12-02T00:00:00Z', 60)]
    kept.set(TEAM, { events: [event('2026-11-30T05:00:00Z', '2026-12-03T05:00:00Z', 'Fermé', true)], readAt: NOW, error: null })
    const app = await buildApp()
    const [a, b] = (await list(app)).json().conflicts
    const approval = { reason: 'Prévu', approvedBy: 'someone@example.com', approvedAt: new Date('2026-11-20T17:00:00Z') }
    const closed = { feedId: TEAM, start: new Date('2026-11-30T05:00:00Z'), end: new Date('2026-12-03T05:00:00Z'), wholeDay: true, title: 'Fermé' }
    approved.set(a.id, { sessionId: 'a', unavailability: closed, ...approval })
    // An approval of a conflict that isn't there, e.g. while its session is cancelled.
    approved.set('other', { sessionId: 'cancelled', unavailability: closed, ...approval })
    const given = { reason: 'Prévu', approvedBy: 'someone@example.com', approvedAt: '2026-11-20T12:00:00-05:00' }
    expect((await list(app)).json().conflicts.map(({ approval }: ConflictBody) => approval)).toEqual([given, null])
    expect((await list(app, 'approved=true')).json()).toMatchObject({ total: 1, conflicts: [{ id: a.id, approval: given }] })
    expect((await list(app, 'approved=false')).json()).toMatchObject({ total: 1, conflicts: [{ id: b.id, approval: null }] })
  })

  it('gives conflicts with unavailabilities that are the same the same id', async () => {
    rows = [session('a', '2026-12-01T00:00:00Z', 60)]
    const stay = event('2026-11-30T05:00:00Z', '2026-12-03T05:00:00Z', 'Séjour')
    kept.set(STAYS, { events: [stay, stay], readAt: NOW, error: null })
    const [first, second] = (await list(await buildApp())).json().conflicts
    expect(first.id).toMatch(/^[0-9a-f]{32}$/)
    expect(second.id).toBe(first.id)
  })

  it("counts what was read from a feed as its kind's: holds never conflict", async () => {
    rows = [session('upcoming', '2026-12-10T00:00:00Z', 120)]
    kept.set(LOFT, { events: [event('2026-12-09T05:00:00Z', '2026-12-10T05:00:00Z', 'Gardé', true)], readAt: NOW, error: null })
    listed = [LOFT_FEED]
    expect((await list(await buildApp())).json().conflicts).toEqual([])
    listed = [{ ...LOFT_FEED, kind: 'unavailabilities' }]
    expect((await list(await buildApp())).json().conflicts).toHaveLength(1)
  })

  it('refuses days or `approved` given twice, or not as they should be, and more than 400 days', async () => {
    const app = await buildApp()
    const day = (name: string) => `\`${name}\` must be a single day, YYYY-MM-DD, without a time, from 2000-01-01 to 2999-12-31`
    const refused = [
      ['from=2026-11-01&from=2026-11-02', day('from')],
      ['to=2026-11-30&to=2026-12-01', day('to')],
      ['from=2026-11', day('from')],
      ['from=1999-12-31', day('from')],
      ['to=3000-01-01', day('to')],
      ['approved=yes', '`approved` must be true or false'],
      ['approved=true&approved=false', '`approved` must be true or false'],
      ['from=2026-11-30&to=2026-11-29', "`to` can't be before `from`"],
      ['to=2026-11-22', "`to` can't be before `from`"],
      [`from=2026-01-01&to=${addDays('2026-01-01', 400)}`, 'The conflicts can be asked for at most 400 days, `from` and `to` included'],
      [`to=${addDays('2026-11-23', 400)}`, 'The conflicts can be asked for at most 400 days, `from` and `to` included'],
    ] as const
    for (const [query, error] of refused) {
      const response = await list(app, query)
      expect(response.statusCode, query).toBe(400)
      expect(response.json(), query).toEqual({ ok: false, error })
    }
    expect(counted).not.toHaveBeenCalled()
    expect((await list(app, `from=2026-01-01&to=${addDays('2026-01-01', 399)}`)).statusCode).toBe(200)
  })
})

describe('approving conflicts', () => {
  // A session during a stay, whose conflict is approved or not.
  beforeEach(() => {
    rows = [session('a', '2026-12-01T00:00:00Z', 60)]
    kept.set(STAYS, { events: [event('2026-11-30T05:00:00Z', '2026-12-03T05:00:00Z', 'Séjour')], readAt: NOW, error: null })
  })

  const theConflict = async (app: App): Promise<ConflictBody> => (await list(app)).json().conflicts[0]

  it("approves a conflict with its reason, trimmed, as the team member, now, or replaces its approval, which the next lists give", async () => {
    const logs: string[] = []
    const app = await buildApp(logs)
    const { id } = await theConflict(app)
    const response = await approve(app, id, { reason: "  L'artiste est l'invité qui séjourne au studio " })
    expect(response.statusCode).toBe(200)
    const approval = { reason: "L'artiste est l'invité qui séjourne au studio", approvedBy: TEST_ADMIN.email, approvedAt: '2026-11-23T12:00:00-05:00' }
    expect(response.json()).toEqual({ ok: true, conflict: { ...(await theConflict(app)), approval } })
    expect(approvals.approve).toHaveBeenCalledExactlyOnceWith(
      {
        sessionId: 'a',
        unavailability: { feedId: STAYS, start: new Date('2026-11-30T05:00:00Z'), end: new Date('2026-12-03T05:00:00Z'), wholeDay: false, title: 'Séjour' },
        reason: "L'artiste est l'invité qui séjourne au studio",
        approvedBy: TEST_ADMIN.email,
        approvedAt: NOW,
      },
      YEAR_BACK,
    )
    expect((await theConflict(app)).approval).toEqual(approval)

    vi.setSystemTime(new Date('2026-11-24T17:00:00Z'))
    expect((await approve(app, id, { reason: 'Autre raison' })).json().conflict.approval).toEqual({ ...approval, reason: 'Autre raison', approvedAt: '2026-11-24T12:00:00-05:00' })
    const logged = logs.map((line) => JSON.parse(line)).find((line) => line.msg === 'Approved a calendar conflict')
    expect(logged).toMatchObject({ by: TEST_ADMIN.id })
    expect(logs.join('')).not.toContain(TEST_ADMIN.email)
  })

  it('un-approves a conflict, even one that is not approved', async () => {
    const logs: string[] = []
    const app = await buildApp(logs)
    const { id } = await theConflict(app)
    await approve(app, id, { reason: 'Prévu' })
    const response = await unapprove(app, id)
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ ok: true, conflict: await theConflict(app) })
    expect(response.json().conflict.approval).toBeNull()
    expect(approvals.remove).toHaveBeenCalledExactlyOnceWith({ sessionId: 'a', unavailability: { feedId: STAYS, start: new Date('2026-11-30T05:00:00Z'), end: new Date('2026-12-03T05:00:00Z'), wholeDay: false, title: 'Séjour' } })
    expect((await unapprove(app, id)).statusCode).toBe(200)
    const logged = logs.map((line) => JSON.parse(line)).find((line) => line.msg === 'Un-approved a calendar conflict')
    expect(logged).toMatchObject({ by: TEST_ADMIN.id })
    expect(logs.join('')).not.toContain(TEST_ADMIN.email)
  })

  it('approves past conflicts, but not those that ended before a year back', async () => {
    rows = [session('recent', '2026-10-01T00:00:00Z', 60, 'done'), session('old', '2025-11-01T00:00:00Z', 60, 'done')]
    kept.set(STAYS, { events: [event('2025-10-01T04:00:00Z', '2026-12-01T05:00:00Z', 'Très long séjour')], readAt: NOW, error: null })
    const app = await buildApp()
    const [recent] = (await list(app, 'from=2026-09-01&to=2026-10-31')).json().conflicts
    expect((await approve(app, recent.id, { reason: 'Prévu' })).statusCode).toBe(200)
    // The one with the old session, which isn't listed either.
    expect((await list(app, 'from=2025-10-01&to=2025-11-30')).json().conflicts).toEqual([])
    rows = [session('old', '2025-11-01T00:00:00Z', 60, 'done')]
    listed = [FEEDS[1]]
    // Its id, made as the server makes them, from a conflict found a year earlier.
    vi.setSystemTime(new Date('2025-11-15T17:00:00Z'))
    const [old] = (await list(app, 'from=2025-10-31&to=2025-10-31')).json().conflicts
    vi.setSystemTime(NOW)
    expect((await approve(app, old.id, { reason: 'Prévu' })).statusCode).toBe(404)
  })

  it('refuses a reason that is missing, blank, too long or not text, and other fields', async () => {
    const app = await buildApp()
    const { id } = await theConflict(app)
    const refused = [
      [{}, 'The reason must be text'],
      [{ reason: '   ' }, 'The reason must not be blank'],
      [{ reason: 'x'.repeat(501) }, 'The reason must be at most 500 characters'],
      [{ reason: 12 }, 'The reason must be text'],
      [{ reason: 'Prévu', why: 'Prévu' }, 'Unknown field: `why`'],
      [['Prévu'], 'The approval must be an object with its reason'],
    ] as const
    for (const [body, error] of refused) {
      const response = await approve(app, id, body)
      expect(response.statusCode, JSON.stringify(body)).toBe(400)
      expect(response.json(), JSON.stringify(body)).toEqual({ ok: false, error })
    }
    expect((await approve(app, id, { reason: `  ${'x'.repeat(500)}  ` })).statusCode).toBe(200)
  })

  it("fails with 404 for an id that isn't a conflict's, and with 503 while an unavailabilities feed isn't read yet", async () => {
    const app = await buildApp()
    const { id } = await theConflict(app)
    for (const unknown of ['0'.repeat(32), 'not-an-id', id.toUpperCase()]) {
      expect((await approve(app, unknown, { reason: 'Prévu' })).json(), unknown).toEqual({ ok: false, error: 'No such conflict' })
      expect((await unapprove(app, unknown)).statusCode, unknown).toBe(404)
    }
    // A holds feed that isn't read yet doesn't matter.
    listed = [...FEEDS, LOFT_FEED]
    expect((await approve(app, '0'.repeat(32), { reason: 'Prévu' })).statusCode).toBe(404)
    kept.delete(UNREAD)
    const notRead = { ok: false, error: "Some calendar feeds haven't been read yet, so their conflicts aren't known yet" }
    // Whatever the id looks like.
    for (const unknown of ['0'.repeat(32), 'not-an-id']) {
      expect((await approve(app, unknown, { reason: 'Prévu' })).json(), unknown).toEqual(notRead)
      expect((await unapprove(app, unknown)).statusCode, unknown).toBe(503)
    }
    // The conflicts that are known can still be approved.
    expect((await approve(app, id, { reason: 'Prévu' })).statusCode).toBe(200)
    expect(approvals.approve).toHaveBeenCalledOnce()
  })

  it('fails with 404 when the conflict is gone meanwhile, e.g. its session was moved away', async () => {
    const app = await buildApp()
    const { id } = await theConflict(app)
    conflictGone = true
    const response = await approve(app, id, { reason: 'Prévu' })
    expect(response.statusCode).toBe(404)
    expect(response.json()).toEqual({ ok: false, error: 'No such conflict' })
  })

  it('requires a session', async () => {
    const app = await buildApp()
    expect((await app.inject({ method: 'GET', url: URL })).statusCode).toBe(401)
    expect((await app.inject({ method: 'PUT', url: `${URL}/${'0'.repeat(32)}/approval`, payload: { reason: 'x' } })).statusCode).toBe(401)
    expect((await app.inject({ method: 'DELETE', url: `${URL}/${'0'.repeat(32)}/approval` })).statusCode).toBe(401)
  })
})
