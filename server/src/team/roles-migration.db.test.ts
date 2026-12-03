import { afterEach, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { migrateDatabase } from '../db/migrate.js'
import { testDatabase } from '../db/test-database.js'
import type { TestDatabase } from '../db/test-database.js'

// The migration that gives team members their role, 0032_team_roles, on the team as the migrations before it left it.

let database: TestDatabase | undefined

afterEach(async () => {
  await database?.drop()
  database = undefined
})

const roles = async (db: NodePgDatabase) => (await db.execute<{ email: string; role: string }>(sql`select email, role from users order by email`)).rows

describe('the migration 0032_team_roles', () => {
  it('makes everyone on the team an admin, as are those that older servers invite, and refuses other roles', async () => {
    database = await testDatabase({ before: '0032_team_roles' })
    const db = database.db as NodePgDatabase
    await db.execute(sql`insert into users (email, password_hash) values ('active@example.com', 'hash'), ('invited@example.com', null)`)
    await migrateDatabase(db)

    expect(await roles(db)).toEqual([
      { email: 'active@example.com', role: 'admin' },
      { email: 'invited@example.com', role: 'admin' },
    ])
    // As an older server, which doesn't know roles, invites someone.
    await db.execute(sql`insert into users (email) values ('older@example.com')`)
    expect((await roles(db))[2]).toEqual({ email: 'older@example.com', role: 'admin' })
    for (const role of ['staff', 'resident']) await db.execute(sql`insert into users (email, role) values (${`${role}@example.com`}, ${role})`)
    await expect(db.execute(sql`insert into users (email, role) values ('owner@example.com', 'owner')`)).rejects.toMatchObject({
      cause: { constraint: 'users_role_check' },
    })
  })
})
