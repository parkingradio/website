import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import { eq, inArray, sql } from 'drizzle-orm'
import { useZodSchemas } from '../api/schemas.js'
import { NO_PHOTOS } from '../artists/test-photos.js'
import { sessions, sets } from '../db/schema.js'
import { testDatabase } from '../db/test-database.js'
import type { TestDatabase } from '../db/test-database.js'
import { lockSessions } from '../sessions/store.js'
import { eventsRoutes } from './routes.js'
import { eventsStore } from './store.js'
import type { EventsStore } from './store.js'

// The week's staff picks, against a real database: which ones can be shown, what's kept of the week's, and requests at the
// same time (see "The week's staff picks" in docs/design/server/events.md). Which of them are shown each week is tested on
// its own (see weekly-staff-picks.test.ts).

const DAY = 24 * 60 * 60 * 1000
const MONDAY = Date.parse('2026-11-16T12:00:00-05:00')
const day = (days: number) => () => new Date(MONDAY + days * DAY)

let database: TestDatabase
let store: EventsStore

beforeAll(async () => {
  database = await testDatabase()
  store = eventsStore(database.db)
})

afterAll(async () => {
  await database?.drop()
})

beforeEach(async () => {
  await database.db.execute(sql`truncate sessions cascade`)
})

// Adds an announced session with `count` staff picks that can be shown, and returns their ids, in their order.
let added = 0
async function addPicks(count: number): Promise<string[]> {
  const startAt = new Date(Date.parse('2026-01-01T21:00:00-05:00') + ++added * DAY)
  const [{ id: sessionId }] = await database.db
    .insert(sessions)
    .values({ createdBy: 'admin@example.com', startAt, durationMinutes: 60, type: 'guest-mixes', name: '', announced: true, status: 'done' })
    .returning({ id: sessions.id })
  const rows = await database.db
    .insert(sets)
    .values(
      Array.from({ length: count }, (_, position) => {
        const name = `${added}-${position}`
        return {
          ...{ createdBy: 'admin@example.com', sessionId, position, performanceTypes: [], otherPerformanceType: '', genres: [], status: 'done' as const },
          ...{ soundcloudTrackId: name, soundcloudTrackUrl: `https://soundcloud.com/parking/${name}`, youtubeVideoId: name.padStart(11, '_') },
          ...{ staffPick: true, staffPickUpdatedBy: 'admin@example.com' },
        }
      }),
    )
    .returning({ id: sets.id, position: sets.position })
  return rows.sort((a, b) => a.position - b.position).map(({ id }) => id)
}

const change = (id: string, changes: Partial<typeof sets.$inferInsert>) => database.db.update(sets).set(changes).where(eq(sets.id, id))
const ask = async (now: () => Date) => (await store.weeklyStaffPicks(now)).map(({ set }) => set.id)
// When each set last joined a week's, by its id, for those that did.
async function shownAt(): Promise<Map<string, Date>> {
  const rows = await database.db.select({ id: sets.id, at: sets.staffPickShownAt }).from(sets)
  return new Map(rows.flatMap(({ id, at }) => (at ? [[id, at] as const] : [])))
}

describe("the week's staff picks", () => {
  it('are kept, the most recent event first, until the next week, which starts with those never shown', async () => {
    const all = [...(await addPicks(5)), ...(await addPicks(7))]
    const newestFirst = [...all.slice(5), ...all.slice(0, 5)]
    const first = await ask(day(0))
    expect(first).toHaveLength(8)
    expect(first).toEqual(newestFirst.filter((id) => first.includes(id)))
    expect(await shownAt()).toEqual(new Map(first.map((id) => [id, day(0)()])))
    expect(await ask(day(6))).toEqual(first)
    expect(await shownAt()).toEqual(new Map(first.map((id) => [id, day(0)()])))

    const second = await ask(day(7))
    expect(second).toHaveLength(8)
    expect(second).toEqual(expect.arrayContaining(all.filter((id) => !first.includes(id))))
  })

  it.each([
    ['un-picked', (id: string) => change(id, { staffPick: false }), (id: string) => change(id, { staffPick: true })],
    ['cancelled', (id: string) => change(id, { status: 'cancelled' }), (id: string) => change(id, { status: 'done' })],
    ['without a track', (id: string) => change(id, { soundcloudTrackId: null, soundcloudTrackUrl: null }), (id: string) => change(id, { soundcloudTrackId: 'new', soundcloudTrackUrl: 'https://soundcloud.com/parking/new' })],
    ['without a video', (id: string) => change(id, { youtubeVideoId: null }), (id: string) => change(id, { youtubeVideoId: 'newnewnewne' })],
    ['unlisted', (id: string) => change(id, { unlisted: true }), (id: string) => change(id, { unlisted: false })],
    ['un-announced', (id: string) => announce(id, false), (id: string) => announce(id, true)],
  ])('leave out one that is %s, which another replaces, until it is back', async (_, hide, show) => {
    // Its own session, so that un-announcing it leaves the others.
    const [first] = await addPicks(1)
    const others = await addPicks(7)
    expect((await ask(day(0))).sort()).toEqual([first, ...others].sort())
    const [next] = await addPicks(1)
    expect(await ask(day(1))).not.toContain(next)
    await hide(first)
    expect((await ask(day(2))).sort()).toEqual([next, ...others].sort())
    await show(first)
    expect((await ask(day(3))).sort()).toEqual([first, ...others].sort())
  })

  it('replace one that is deleted', async () => {
    const all = await addPicks(9)
    const [deleted] = await ask(day(0))
    await database.db.delete(sets).where(eq(sets.id, deleted))
    expect((await ask(day(1))).sort()).toEqual(all.filter((id) => id !== deleted).sort())
  })

  it('are only written when one joins them, not even locked otherwise', async () => {
    await addPicks(3)
    await ask(day(0))
    const transaction = vi.spyOn(database.db, 'transaction')
    // As many as there are, though fewer than 8.
    expect(await ask(day(1))).toHaveLength(3)
    expect(transaction).not.toHaveBeenCalled()
    await ask(day(7))
    expect(transaction).toHaveBeenCalledTimes(1)
    transaction.mockRestore()
  })

  it('are the same 8 for requests at the same time, chosen at a time taken once nothing else can change them', async () => {
    const all = await addPicks(20)
    const clock = vi.fn(day(0))
    let release!: () => void
    const released = new Promise<void>((resolve) => (release = resolve))
    let locked!: () => void
    const isLocked = new Promise<void>((resolve) => (locked = resolve))
    // As a change to a set would.
    const holding = database.db.transaction(async (tx) => {
      await lockSessions(tx)
      locked()
      await released
      await tx.update(sets).set({ staffPick: false }).where(inArray(sets.id, all.slice(0, 5)))
    })
    await isLocked
    const asking = Promise.all(Array.from({ length: 5 }, () => ask(clock)))
    try {
      // Each one has seen that there are picks to choose, and waits for the lock.
      await vi.waitFor(async () => {
        const { rows } = await database.db.execute(
          sql`select count(*)::int as waiting from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())`,
        )
        expect(rows[0].waiting).toBe(5)
      }, 5000)
      expect(clock).toHaveBeenCalledTimes(5)
    } finally {
      release()
      await holding
    }
    const [first, ...others] = await asking
    expect(clock).toHaveBeenCalledTimes(10)
    expect(first).toHaveLength(8)
    for (const other of others) expect(other).toEqual(first)
    expect([...(await shownAt()).keys()].sort()).toEqual([...first].sort())
    expect(first.filter((id) => all.slice(0, 5).includes(id))).toEqual([])
  })
})

async function announce(id: string, announced: boolean) {
  await database.db
    .update(sessions)
    .set({ announced })
    .where(inArray(sessions.id, database.db.select({ id: sets.sessionId }).from(sets).where(eq(sets.id, id))))
}

describe('GET /api/weekly-staff-picks', () => {
  it('gives them to anyone, as the public sets they are, without who made them staff picks', async () => {
    const app = Fastify()
    useZodSchemas(app)
    await app.register(eventsRoutes, { store, photos: NO_PHOTOS })
    expect((await app.inject({ method: 'GET', url: '/api/weekly-staff-picks' })).json()).toEqual({ ok: true, sets: [] })
    const [id] = await addPicks(1)
    const response = await app.inject({ method: 'GET', url: '/api/weekly-staff-picks' })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ ok: true, sets: [(await app.inject({ method: 'GET', url: `/api/sets/${id}` })).json().set] })
    expect(response.json().sets[0]).toMatchObject({ id, staffPick: true })
    expect(Object.keys(response.json().sets[0]).filter((field) => field.startsWith('staffPick'))).toEqual(['staffPick'])
    await app.close()
  })
})
