import { afterEach, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { migrateDatabase } from '../db/migrate.js'
import { testDatabase } from '../db/test-database.js'
import type { TestDatabase } from '../db/test-database.js'

// The migrations of roles, on the team and the connections as the migrations before each left them:
// 0032_team_roles_and_tools_scope, which gives team members their role, and renames the OAuth scope `admin` to `tools`,
// and 0035_team_roles_without_default, which drops the role's default.

let database: TestDatabase | undefined

afterEach(async () => {
  await database?.drop()
  database = undefined
})

const roles = async (db: NodePgDatabase) => (await db.execute<{ email: string; role: string }>(sql`select email, role from users order by email`)).rows

describe('the migration 0032_team_roles_and_tools_scope', () => {
  it("makes everyone on the team an admin and renames the scope `admin` to `tools`, and, with 0035_team_roles_without_default, takes no team member without a role", async () => {
    database = await testDatabase({ before: '0032_team_roles_and_tools_scope' })
    const db = database.db as NodePgDatabase
    await db.execute(sql`insert into users (email, password_hash) values ('active@example.com', 'hash'), ('invited@example.com', null)`)
    const [{ id }] = (await db.execute<{ id: string }>(sql`select id from users where email = 'active@example.com'`)).rows
    await db.execute(sql`insert into oauth_connections (user_id, client_id, scopes, expires_at, access_token_hash, access_token_expires_at)
      values (${id}, 'claude', '{admin}', now() + interval '1 day', 'hash', now() + interval '1 hour'),
        (${id}, 'claude', '{}', now() + interval '1 day', 'other-hash', now() + interval '1 hour')`)
    await db.execute(sql`insert into oauth_codes (code_hash, user_id, client_id, redirect_uri, code_challenge, scopes, expires_at)
      values ('code-hash', ${id}, 'claude', 'https://claude.ai/api/mcp/auth_callback', 'challenge', '{admin}', now() + interval '10 minutes')`)
    await migrateDatabase(db)

    const scopes = async (table: string) =>
      (await db.execute<{ scopes: string[] }>(sql`select scopes from ${sql.identifier(table)} order by scopes`)).rows.map((row) => row.scopes)
    expect(await scopes('oauth_connections')).toEqual([[], ['tools']])
    expect(await scopes('oauth_codes')).toEqual([['tools']])

    expect(await roles(db)).toEqual([
      { email: 'active@example.com', role: 'admin' },
      { email: 'invited@example.com', role: 'admin' },
    ])
    await expect(db.execute(sql`insert into users (email) values ('no-role@example.com')`)).rejects.toMatchObject({ cause: { code: '23502' } })
    for (const role of ['staff', 'resident']) await db.execute(sql`insert into users (email, role) values (${`${role}@example.com`}, ${role})`)
    await expect(db.execute(sql`insert into users (email, role) values ('owner@example.com', 'owner')`)).rejects.toMatchObject({
      cause: { constraint: 'users_role_check' },
    })
  })
})
