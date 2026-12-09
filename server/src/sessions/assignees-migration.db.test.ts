import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { migrateDatabase } from '../db/migrate.js'
import { testDatabase } from '../db/test-database.js'
import type { TestDatabase } from '../db/test-database.js'

// The migration that lets a session have several assignees, 0034_several_session_assignees, on sessions as the
// migrations before it left them: each session's assignee, if it had one, becomes its only one.

describe('the migration 0034_several_session_assignees', () => {
  let database: TestDatabase

  beforeAll(async () => {
    database = await testDatabase({ before: '0034_several_session_assignees' })
  })

  afterAll(async () => {
    await database?.drop()
  })

  it("makes each session's assignee its only one, and takes them from it once they're revoked", async () => {
    const db = database.db as NodePgDatabase
    const [{ id: louis }] = (await db.execute<{ id: string }>(sql`insert into users (email, password_hash) values ('louis@example.com', 'hash') returning id`)).rows
    const session = async (name: string, assignee: string | null) =>
      (
        await db.execute<{ id: string }>(
          sql`insert into sessions (created_by, duration_minutes, type, name, assignee_id) values ('seed', 120, 'other', ${name}, ${assignee}) returning id`,
        )
      ).rows[0].id
    const assigned = await session('ASSIGNED', louis)
    await session('UNASSIGNED', null)

    await migrateDatabase(db)
    const assignees = async () => (await db.execute<{ session_id: string; user_id: string }>(sql`select session_id, user_id from session_assignees`)).rows
    expect(await assignees()).toEqual([{ session_id: assigned, user_id: louis }])
    const { rows: columns } = await db.execute(sql`select column_name from information_schema.columns where table_name = 'sessions' and column_name = 'assignee_id'`)
    expect(columns).toEqual([])

    await db.execute(sql`delete from users where id = ${louis}`)
    expect(await assignees()).toEqual([])
    expect((await db.execute(sql`select name from sessions order by name`)).rows).toEqual([{ name: 'ASSIGNED' }, { name: 'UNASSIGNED' }])
  })
})
