import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { calendarFeeds, sessions } from '../db/schema.js'
import { testDatabase } from '../db/test-database.js'
import type { TestDatabase } from '../db/test-database.js'
import { sessionsStore } from '../sessions/store.js'
import { conflictApprovalsStore } from './approvals.js'
import type { ConflictApprovalsStore, NewApproval } from './approvals.js'

// The approvals of the calendar's conflicts, as the database keeps them (see "Approving conflicts" in
// docs/design/server/calendar.md).

let database: TestDatabase
let store: ConflictApprovalsStore
let sessionId: string
let feedId: string

const YEAR_BACK = new Date('2025-11-23T05:00:00Z')
const approvedAt = new Date('2026-11-23T17:00:00Z')
// A stay from 15:00 on December 1st, 2026 to 11:00 on the 3rd, in Québec, during which the session is, from 19:00 to
// 23:00 on the 1st.
const STAY = { start: new Date('2026-12-01T20:00:00Z'), end: new Date('2026-12-03T16:00:00Z') }
const SESSION_START = new Date('2026-12-02T00:00:00Z')

const approval = (id: string, unavailabilityEnd = STAY.end, reason = 'Prévu'): NewApproval => ({
  id,
  sessionId,
  feedId,
  unavailabilityStart: STAY.start,
  unavailabilityEnd,
  reason,
  approvedBy: 'admin@example.com',
  approvedAt,
})

async function addSession(): Promise<string> {
  const [{ id }] = await database.db
    .insert(sessions)
    .values({ createdBy: 'admin@example.com', startAt: SESSION_START, durationMinutes: 240, type: 'other', name: 'Session' })
    .returning({ id: sessions.id })
  return id
}

beforeAll(async () => {
  database = await testDatabase()
  store = conflictApprovalsStore(database.db)
})

afterAll(async () => {
  await database?.drop()
})

beforeEach(async () => {
  await database.db.execute(sql`truncate sessions, calendar_feeds cascade`)
  sessionId = await addSession()
  ;[{ id: feedId }] = await database.db
    .insert(calendarFeeds)
    .values({ name: 'Séjours', kind: 'unavailabilities', link: 'https://example.com/stays.ics', createdBy: 'admin@example.com' })
    .returning({ id: calendarFeeds.id })
})

describe('conflictApprovalsStore', () => {
  it('keeps approvals by their ids, and replaces one that is approved again', async () => {
    expect(await store.approve(approval('a'), YEAR_BACK)).toBe(true)
    expect(await store.approve(approval('b'), YEAR_BACK)).toBe(true)
    const later = new Date('2026-11-24T17:00:00Z')
    expect(await store.approve({ ...approval('a', STAY.end, 'Autre raison'), approvedBy: 'other@example.com', approvedAt: later }, YEAR_BACK)).toBe(true)
    expect(await store.current(YEAR_BACK)).toEqual(
      new Map([
        ['a', { reason: 'Autre raison', approvedBy: 'other@example.com', approvedAt: later }],
        ['b', { reason: 'Prévu', approvedBy: 'admin@example.com', approvedAt }],
      ]),
    )
    await store.remove('a')
    await store.remove('unknown')
    expect([...(await store.current(YEAR_BACK)).keys()]).toEqual(['b'])
  })

  it('only gives those whose unavailabilities end after a year back, and forgets the others once one is approved', async () => {
    await store.approve(approval('at', YEAR_BACK), new Date(0))
    await store.approve(approval('after', new Date(YEAR_BACK.getTime() + 60_000)), new Date(0))
    expect([...(await store.current(YEAR_BACK)).keys()]).toEqual(['after'])
    expect([...(await store.current(new Date(0))).keys()].sort()).toEqual(['after', 'at'])
    await store.approve(approval('new'), YEAR_BACK)
    expect([...(await store.current(new Date(0))).keys()].sort()).toEqual(['after', 'new'])
  })

  it('forgets the approvals of a session or a feed that is deleted, and refuses one whose session or feed is gone', async () => {
    await store.approve(approval('a'), YEAR_BACK)
    await database.db.delete(sessions)
    expect((await store.current(YEAR_BACK)).size).toBe(0)
    expect(await store.approve(approval('b'), YEAR_BACK)).toBe(false)

    sessionId = await addSession()
    await store.approve(approval('c'), YEAR_BACK)
    await database.db.delete(calendarFeeds)
    expect((await store.current(YEAR_BACK)).size).toBe(0)
    expect(await store.approve(approval('d'), YEAR_BACK)).toBe(false)
  })
})

describe("changing a session's times", () => {
  const sessionStore = () => sessionsStore(database.db)
  const update = (changes: { startAt?: Date | null; durationMinutes?: number }) =>
    sessionStore().update(sessionId, { ...changes, updatedBy: 'admin@example.com', updatedAt: new Date() })
  const approved = async () => [...(await store.current(YEAR_BACK)).keys()]
  const at = (hours: number) => new Date(SESSION_START.getTime() + hours * 3_600_000)

  beforeEach(async () => {
    await store.approve(approval('stay'), YEAR_BACK)
  })

  it('keeps its approvals while it still overlaps their unavailabilities, shortened, extended or moved', async () => {
    await update({ durationMinutes: 180 })
    expect(await approved()).toEqual(['stay'])
    await update({ durationMinutes: 600 })
    expect(await approved()).toEqual(['stay'])
    // Starting 12 hours later, still during the stay, until 11:00.
    await update({ startAt: at(12), durationMinutes: 60 })
    expect(await approved()).toEqual(['stay'])
  })

  it('forgets them once it no longer overlaps their unavailabilities, even when it does again, or once it has no start', async () => {
    // Ending when the stay starts.
    await update({ startAt: new Date(STAY.start.getTime() - 3_600_000), durationMinutes: 60 })
    expect(await approved()).toEqual([])
    await update({ startAt: SESSION_START, durationMinutes: 240 })
    expect(await approved()).toEqual([])

    await store.approve(approval('stay'), YEAR_BACK)
    await update({ startAt: null })
    expect(await approved()).toEqual([])
  })

  it("doesn't forget them when other fields change, nor the other sessions' approvals", async () => {
    await sessionStore().update(sessionId, { name: 'Autre', updatedBy: 'admin@example.com', updatedAt: new Date() })
    const other = await sessionStore().create({ startAt: at(30), durationMinutes: 60, type: 'other', name: 'Autre', takeoverId: null, applicationId: null, raEventId: null, description: '', flyer: null, createdBy: 'admin@example.com' }, [])
    const otherApproval = { ...approval('other'), sessionId: other.id }
    await store.approve(otherApproval, YEAR_BACK)
    await update({ startAt: at(-48) })
    expect(await approved()).toEqual(['other'])
  })
})
