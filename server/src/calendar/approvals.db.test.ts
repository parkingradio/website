import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { calendarFeeds, sessions } from '../db/schema.js'
import { testDatabase } from '../db/test-database.js'
import type { TestDatabase } from '../db/test-database.js'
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

const approval = (id: string, endsAt: Date, reason = 'Prévu'): NewApproval => ({ id, sessionId, feedId, endsAt, reason, approvedBy: 'admin@example.com', approvedAt })

beforeAll(async () => {
  database = await testDatabase()
  store = conflictApprovalsStore(database.db)
})

afterAll(async () => {
  await database?.drop()
})

beforeEach(async () => {
  await database.db.execute(sql`truncate sessions, calendar_feeds cascade`)
  ;[{ id: sessionId }] = await database.db
    .insert(sessions)
    .values({ createdBy: 'admin@example.com', startAt: new Date('2026-12-01T00:00:00Z'), durationMinutes: 60, type: 'other', name: 'Session' })
    .returning({ id: sessions.id })
  ;[{ id: feedId }] = await database.db
    .insert(calendarFeeds)
    .values({ name: 'Séjours', kind: 'unavailabilities', link: 'https://example.com/stays.ics', createdBy: 'admin@example.com' })
    .returning({ id: calendarFeeds.id })
})

describe('conflictApprovalsStore', () => {
  it('keeps approvals by their ids, and replaces one that is approved again', async () => {
    expect(await store.approve(approval('a', new Date('2026-12-01T01:00:00Z')), YEAR_BACK)).toBe(true)
    expect(await store.approve(approval('b', new Date('2026-12-01T01:00:00Z')), YEAR_BACK)).toBe(true)
    const later = new Date('2026-11-24T17:00:00Z')
    expect(await store.approve({ ...approval('a', new Date('2026-12-01T01:00:00Z'), 'Autre raison'), approvedBy: 'other@example.com', approvedAt: later }, YEAR_BACK)).toBe(true)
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

  it('only gives those whose conflicts end after a year back, and forgets the others once one is approved', async () => {
    await store.approve(approval('at', YEAR_BACK), new Date(0))
    await store.approve(approval('after', new Date(YEAR_BACK.getTime() + 60_000)), new Date(0))
    expect([...(await store.current(YEAR_BACK)).keys()]).toEqual(['after'])
    expect([...(await store.current(new Date(0))).keys()].sort()).toEqual(['after', 'at'])
    await store.approve(approval('new', new Date('2026-12-01T01:00:00Z')), YEAR_BACK)
    expect([...(await store.current(new Date(0))).keys()].sort()).toEqual(['after', 'new'])
  })

  it('forgets the approvals of a session or a feed that is deleted, and refuses one whose session or feed is gone', async () => {
    await store.approve(approval('a', new Date('2026-12-01T01:00:00Z')), YEAR_BACK)
    await database.db.delete(sessions)
    expect((await store.current(YEAR_BACK)).size).toBe(0)
    expect(await store.approve(approval('b', new Date('2026-12-01T01:00:00Z')), YEAR_BACK)).toBe(false)

    ;[{ id: sessionId }] = await database.db
      .insert(sessions)
      .values({ createdBy: 'admin@example.com', startAt: new Date('2026-12-01T00:00:00Z'), durationMinutes: 60, type: 'other', name: 'Session' })
      .returning({ id: sessions.id })
    await store.approve(approval('c', new Date('2026-12-01T01:00:00Z')), YEAR_BACK)
    await database.db.delete(calendarFeeds)
    expect((await store.current(YEAR_BACK)).size).toBe(0)
    expect(await store.approve(approval('d', new Date('2026-12-01T01:00:00Z')), YEAR_BACK)).toBe(false)
  })
})
