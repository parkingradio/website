import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq, sql } from 'drizzle-orm'
import { calendarFeeds, sessions } from '../db/schema.js'
import { testDatabase } from '../db/test-database.js'
import type { TestDatabase } from '../db/test-database.js'
import { sessionsStore } from '../sessions/store.js'
import { conflictApprovalsStore } from './approvals.js'
import type { ConflictApprovalsStore, StoredApproval } from './approvals.js'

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
const STAY = { start: new Date('2026-12-01T20:00:00Z'), end: new Date('2026-12-03T16:00:00Z'), wholeDay: false, title: 'Séjour' }
const SESSION_START = new Date('2026-12-02T00:00:00Z')

// The approval of the session's conflict with the stay, or with another unavailability, as `title` and `end` make it.
const approval = ({ title = STAY.title, end = STAY.end, reason = 'Prévu' } = {}): StoredApproval => ({
  sessionId,
  unavailability: { feedId, ...STAY, title, end },
  reason,
  approvedBy: 'admin@example.com',
  approvedAt,
})

// The titles of the unavailabilities of the approvals the store gives.
const titles = async (since = YEAR_BACK) => (await store.current(since)).map(({ unavailability }) => unavailability.title).sort()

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
  it('keeps approvals by what they are about, and replaces one that is approved again', async () => {
    expect(await store.approve(approval(), YEAR_BACK)).toBe(true)
    expect(await store.approve(approval({ title: 'Autre séjour' }), YEAR_BACK)).toBe(true)
    // The same unavailability, but taking whole days, is another one.
    expect(await store.approve({ ...approval(), unavailability: { ...approval().unavailability, wholeDay: true } }, YEAR_BACK)).toBe(true)
    const later = new Date('2026-11-24T17:00:00Z')
    expect(await store.approve({ ...approval({ reason: 'Autre raison' }), approvedBy: 'other@example.com', approvedAt: later }, YEAR_BACK)).toBe(true)
    expect(await store.current(YEAR_BACK)).toEqual(
      expect.arrayContaining([
        { ...approval({ reason: 'Autre raison' }), approvedBy: 'other@example.com', approvedAt: later },
        approval({ title: 'Autre séjour' }),
      ]),
    )
    expect(await store.current(YEAR_BACK)).toHaveLength(3)
    await store.remove(approval())
    await store.remove(approval({ title: 'Inconnu' }))
    expect(await titles()).toEqual(['Autre séjour', 'Séjour'])
  })

  it('only gives those whose unavailabilities end after a year back, and forgets the others once one is approved', async () => {
    // Sessions that overlap them.
    await database.db.update(sessions).set({ startAt: new Date(YEAR_BACK.getTime() - 3_600_000), durationMinutes: 600 }).where(eq(sessions.id, sessionId))
    const before = { ...STAY, start: new Date(YEAR_BACK.getTime() - 3_600_000) }
    await store.approve({ ...approval({ title: 'at' }), unavailability: { feedId, ...before, end: YEAR_BACK, title: 'at' } }, new Date(0))
    await store.approve({ ...approval({ title: 'after' }), unavailability: { feedId, ...before, end: new Date(YEAR_BACK.getTime() + 60_000), title: 'after' } }, new Date(0))
    expect(await titles()).toEqual(['after'])
    expect(await titles(new Date(0))).toEqual(['after', 'at'])
    await database.db.update(sessions).set({ startAt: SESSION_START, durationMinutes: 240 }).where(eq(sessions.id, sessionId))
    await store.approve(approval(), YEAR_BACK)
    expect(await titles(new Date(0))).toEqual(['Séjour', 'after'])
  })

  it("doesn't approve a conflict whose session no longer overlaps its unavailability", async () => {
    expect(await store.approve(approval({ end: SESSION_START }), YEAR_BACK)).toBe(false)
    await database.db.update(sessions).set({ startAt: null }).where(eq(sessions.id, sessionId))
    expect(await store.approve(approval(), YEAR_BACK)).toBe(false)
    expect(await store.current(YEAR_BACK)).toEqual([])
  })

  it('waits for a change to the session under way, and then only approves while it still overlaps the unavailability', async () => {
    const [changed, committed] = [gate(), gate()]
    // A change that moves the session away, saved once `committed` opens.
    const moving = database.db.transaction(async (tx) => {
      await tx.update(sessions).set({ startAt: new Date(STAY.end.getTime() + 3_600_000) }).where(eq(sessions.id, sessionId))
      changed.open()
      await committed.opened
    })
    try {
      await changed.opened
      let settled = false
      const approving = store.approve(approval(), YEAR_BACK).finally(() => (settled = true))
      // Once it waits for the change, unless it doesn't.
      await until(async () => settled || (await waitingForLock()))
      committed.open()
      await moving
      expect(await approving).toBe(false)
    } finally {
      committed.open()
    }
    expect(await store.current(YEAR_BACK)).toEqual([])
  })

  it('forgets the approvals of a session or a feed that is deleted, and refuses one whose session or feed is gone', async () => {
    await store.approve(approval(), YEAR_BACK)
    await database.db.delete(sessions)
    expect(await store.current(YEAR_BACK)).toEqual([])
    expect(await store.approve(approval(), YEAR_BACK)).toBe(false)

    sessionId = await addSession()
    await store.approve(approval(), YEAR_BACK)
    await database.db.delete(calendarFeeds)
    expect(await store.current(YEAR_BACK)).toEqual([])
    expect(await store.approve(approval(), YEAR_BACK)).toBe(false)
  })
})

describe("changing a session's times", () => {
  const sessionStore = () => sessionsStore(database.db)
  const update = (changes: { startAt?: Date | null; durationMinutes?: number }) =>
    sessionStore().update(sessionId, { ...changes, updatedBy: 'admin@example.com', updatedAt: new Date() }, null)
  const at = (hours: number) => new Date(SESSION_START.getTime() + hours * 3_600_000)

  beforeEach(async () => {
    await store.approve(approval(), YEAR_BACK)
  })

  it('keeps its approvals while it still overlaps their unavailabilities, shortened, extended or moved', async () => {
    await update({ durationMinutes: 180 })
    expect(await titles()).toEqual(['Séjour'])
    await update({ durationMinutes: 600 })
    expect(await titles()).toEqual(['Séjour'])
    // Starting 12 hours later, still during the stay, until 11:00.
    await update({ startAt: at(12), durationMinutes: 60 })
    expect(await titles()).toEqual(['Séjour'])
  })

  it('forgets them once it no longer overlaps their unavailabilities, even when it does again, or once it has no start', async () => {
    // Ending when the stay starts.
    await update({ startAt: new Date(STAY.start.getTime() - 3_600_000), durationMinutes: 60 })
    expect(await titles()).toEqual([])
    await update({ startAt: SESSION_START, durationMinutes: 240 })
    expect(await titles()).toEqual([])

    await store.approve(approval(), YEAR_BACK)
    await update({ startAt: null })
    expect(await titles()).toEqual([])
  })

  it("doesn't forget them when other fields change, nor the other sessions' approvals", async () => {
    await sessionStore().update(sessionId, { name: 'Autre', updatedBy: 'admin@example.com', updatedAt: new Date() }, null)
    const other = await sessionStore().create({ startAt: at(30), durationMinutes: 60, type: 'other', name: 'Autre', takeoverId: null, applicationId: null, raEventId: null, description: '', assigneeId: null, flyer: null, createdBy: 'admin@example.com' }, [])
    await store.approve({ ...approval({ title: 'other' }), sessionId: other.id }, YEAR_BACK)
    await update({ startAt: at(-48) })
    expect(await titles()).toEqual(['other'])
  })
})

// Whether a query waits for a lock that another transaction holds, e.g. a row's.
async function waitingForLock() {
  const { rows } = await database.db.execute<{ waiting: boolean }>(
    sql`select exists (select from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock') as waiting`,
  )
  return rows[0].waiting
}

async function until(condition: () => Promise<boolean>) {
  for (let tries = 0; !(await condition()); tries++) {
    if (tries > 500) throw new Error('Waited too long')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

// A promise, `opened`, that `open` resolves.
function gate() {
  let open!: () => void
  const opened = new Promise<void>((resolve) => (open = resolve))
  return { open, opened }
}
