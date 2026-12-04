import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { testDatabase } from '../db/test-database.js'
import type { TestDatabase } from '../db/test-database.js'
import { oauthCodes, oauthConnections, users } from '../db/schema.js'
import { NoSuchConnection, oauthStore } from '../oauth/store.js'
import { teamStore } from './store.js'
import type { Role } from './roles.js'

// The team's roles, as the database keeps them (see "Roles" in docs/design/server/team.md): inviting with a role,
// changing it, which ends the connections that hold a scope it can't grant, and admins who demote or revoke each other at
// the same time, which can't leave the team without an admin.

let database: TestDatabase

beforeEach(async () => {
  database = await testDatabase()
})

afterEach(async () => {
  await database.drop()
})

async function addMember(email: string, role: Role = 'admin'): Promise<string> {
  const [{ id }] = await database.db.insert(users).values({ email, passwordHash: 'hash', role }).returning({ id: users.id })
  return id
}

const roleOf = async (id: string) => (await database.db.select({ role: users.role }).from(users).where(eq(users.id, id)))[0]?.role
const admins = async () => (await database.db.select({ id: users.id }).from(users).where(eq(users.role, 'admin'))).length

// A code given to `userId` with `scopes`.
function newCode(userId: string, scopes: string[]) {
  return oauthStore(database.db).createCode({
    userId,
    clientId: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
    redirectUri: 'https://claude.ai/api/mcp/auth_callback',
    codeChallenge: 'x'.repeat(43),
    scopes,
    expiresAt: new Date(Date.now() + 600_000),
  })
}

// Exchanges a code, as the token endpoint does, for a connection with `scopes`.
async function exchange(code: string, scopes: string[]) {
  const oauth = oauthStore(database.db)
  const later = new Date(Date.now() + 3_600_000)
  await oauth.useCode(code)
  return oauth.createConnection(code, { accessToken: `access-${code}`, accessTokenExpiresAt: later, refreshToken: `refresh-${code}`, refreshTokenExpiresAt: later, scopes })
}

// A connection of `userId`'s with `scopes`, and a code they were given with them, which wasn't exchanged yet.
async function connect(userId: string, scopes: string[]) {
  await exchange(await newCode(userId, scopes), scopes)
  await newCode(userId, scopes)
}

async function connectionsOf(userId: string) {
  const connections = await database.db.select({ scopes: oauthConnections.scopes }).from(oauthConnections).where(eq(oauthConnections.userId, userId))
  // Those of the codes that weren't exchanged.
  const codes = await database.db.select({ scopes: oauthCodes.scopes, used: oauthCodes.usedAt }).from(oauthCodes).where(eq(oauthCodes.userId, userId))
  return { connections: connections.map(({ scopes }) => scopes).sort(), codes: codes.filter(({ used }) => !used).map(({ scopes }) => scopes).sort() }
}

describe('the team store', () => {
  it('invites with a role, which an invite again replaces until it is accepted, while create-admin keeps it', async () => {
    const team = teamStore(database.db)
    expect(await team.invite('new@example.com', { active: 'refuse', invitedBy: 'admin@example.com', role: 'resident' })).toMatchObject({ invitee: 'new', role: 'resident' })
    expect(await team.invite('NEW@example.com', { active: 'refuse', invitedBy: 'admin@example.com', role: 'staff' })).toMatchObject({ invitee: 'pending', role: 'staff' })
    expect(await team.invite('new@example.com', { active: 'reinvite', invitedBy: null, role: 'admin' })).toMatchObject({ invitee: 'pending', role: 'staff' })
    const active = await addMember('active@example.com', 'resident')
    expect(await team.invite('active@example.com', { active: 'reinvite', invitedBy: null, role: 'admin' })).toMatchObject({ invitee: 'active', role: 'resident' })
    expect(await roleOf(active)).toBe('resident')
    expect((await team.list()).map(({ email, role }) => [email, role])).toEqual([
      ['active@example.com', 'resident'],
      ['new@example.com', 'staff'],
    ])
  })

  it('changes a role, ending the connections and codes that hold a scope it can no longer grant, and no others', async () => {
    const team = teamStore(database.db)
    const admin = await addMember('admin@example.com')
    const member = await addMember('member@example.com')
    const other = await addMember('other@example.com')
    for (const id of [member, other]) await connect(id, ['tools'])

    expect(await team.changeRole(member, 'staff', admin)).toMatchObject({ id: member, email: 'member@example.com', role: 'staff', active: true })
    expect(await connectionsOf(member)).toEqual({ connections: [['tools']], codes: [['tools']] })
    expect(await team.changeRole(member, 'resident', admin)).toMatchObject({ role: 'resident' })
    expect(await connectionsOf(member)).toEqual({ connections: [], codes: [] })
    expect(await connectionsOf(other)).toEqual({ connections: [['tools']], codes: [['tools']] })
    expect(await team.changeRole('00000000-0000-0000-0000-000000000000', 'staff', admin)).toBeNull()
    expect(await team.changeRole('not-a-uuid', 'staff', admin)).toBeNull()
  })

  it("changes the role of a team member who hasn't accepted their invite, which they keep once they do", async () => {
    const team = teamStore(database.db)
    const admin = await addMember('admin@example.com')
    await team.invite('invited@example.com', { active: 'refuse', invitedBy: 'admin@example.com', role: 'admin' })
    const [{ id }] = await database.db.select({ id: users.id }).from(users).where(eq(users.email, 'invited@example.com'))
    expect(await team.changeRole(id, 'resident', admin)).toMatchObject({ email: 'invited@example.com', role: 'resident', active: false })
    // As accepting the invite does.
    await database.db.update(users).set({ passwordHash: 'hash' }).where(eq(users.id, id))
    expect(await roleOf(id)).toBe('resident')
  })

  it("gives a code's connection only the scopes its user can still grant, e.g. after a role change it raced", async () => {
    const admin = await addMember('admin@example.com')
    const code = await newCode(admin, ['tools'])
    // As if the code had been given just after the role changed, rather than ended by the change.
    await database.db.update(users).set({ role: 'resident' }).where(eq(users.id, admin))
    await expect(exchange(code, ['tools'])).rejects.toBeInstanceOf(NoSuchConnection)
    await database.db.update(users).set({ role: 'staff' }).where(eq(users.id, admin))
    expect(await exchange(await newCode(admin, ['tools']), ['tools'])).toEqual(['tools'])
    expect((await connectionsOf(admin)).connections).toEqual([['tools']])
  })

  it('refuses an admin who is no longer one', async () => {
    const team = teamStore(database.db)
    const admin = await addMember('admin@example.com')
    const staff = await addMember('staff@example.com', 'staff')
    expect(await team.changeRole(admin, 'staff', staff)).toBe('forbidden')
    expect(await team.delete(admin, staff)).toBe('forbidden')
    expect(await roleOf(admin)).toBe('admin')
  })

  it('never leaves the team without an admin when two admins demote each other at the same time', async () => {
    const team = teamStore(database.db)
    for (let i = 0; i < 20; i++) {
      const [a, b] = [await addMember(`a-${i}@example.com`), await addMember(`b-${i}@example.com`)]
      const outcomes = await Promise.all([team.changeRole(b, 'staff', a), team.changeRole(a, 'resident', b)])
      expect(outcomes.filter((outcome) => outcome === 'forbidden'), JSON.stringify(outcomes)).toHaveLength(1)
      expect([await roleOf(a), await roleOf(b)]).toContain('admin')
      await database.db.delete(users)
    }
  })

  it('never leaves the team without an admin when an admin is demoted while revoking the one who demotes them', async () => {
    const team = teamStore(database.db)
    for (let i = 0; i < 20; i++) {
      const [a, b] = [await addMember(`a-${i}@example.com`), await addMember(`b-${i}@example.com`)]
      const outcomes = await Promise.all([team.changeRole(b, 'staff', a), team.delete(a, b)])
      expect(outcomes.filter((outcome) => outcome === 'forbidden'), JSON.stringify(outcomes)).toHaveLength(1)
      expect(await admins()).toBe(1)
      await database.db.delete(users)
    }
  })
})
