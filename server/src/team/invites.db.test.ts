import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import type { FastifyInstance } from 'fastify'
import fastifyCookie from '@fastify/cookie'
import { eq, sql } from 'drizzle-orm'
import { useZodSchemas } from '../api/schemas.js'
import { invites, users } from '../db/schema.js'
import { testDatabase } from '../db/test-database.js'
import type { TestDatabase } from '../db/test-database.js'
import { authRoutes } from './auth-routes.js'
import { verifyPassword } from './auth.js'
import { INVITE_TTL_MS, teamStore } from './store.js'

// Looking an invite up and accepting it, against a real database: both take an invite while it can be used, and refuse
// it, with `invalidInvite`, once it was used, replaced by a newer invite, cancelled by revoking its team member, or has
// expired, so that they never disagree (see "Invites" in docs/design/server/team.md).

const INVALID_INVITE = { ok: false, error: 'Invalid or expired invite link', invalidInvite: true }

let database: TestDatabase
let app: FastifyInstance

beforeEach(async () => {
  database = await testDatabase()
  app = Fastify()
  useZodSchemas(app)
  await app.register(fastifyCookie)
  await app.register(authRoutes, { db: database.db, verifyTurnstile: async () => ({ success: true }) })
})

afterEach(async () => {
  vi.useRealTimers()
  await app.close()
  await database.drop()
})

const lookUp = (token: string) => app.inject({ method: 'GET', url: `/api/auth/invite?token=${encodeURIComponent(token)}` })
const accept = (token: string, password = 'new-password-123') =>
  app.inject({ method: 'POST', url: '/api/auth/accept-invite', payload: { token, password } })

// Invites `email`, as an admin does, and returns the invite's token.
async function invite(email: string): Promise<string> {
  const outcome = await teamStore(database.db).invite(email, { active: 'refuse', invitedBy: null, role: 'staff' })
  if (outcome.kind !== 'invited') throw new Error(`Unexpected outcome: ${outcome.kind}`)
  return outcome.token
}

const passwordHashOf = async (email: string) =>
  (await database.db.select({ passwordHash: users.passwordHash }).from(users).where(sql`lower(${users.email}) = lower(${email})`))[0]
    ?.passwordHash ?? null
const inviteCount = async () => (await database.db.select({ id: invites.id }).from(invites)).length

// Both endpoints refuse `token`, and accepting it changes nothing.
async function expectRefused(token: string) {
  const before = { invites: await inviteCount(), passwords: await database.db.select({ hash: users.passwordHash }).from(users) }
  const lookedUp = await lookUp(token)
  expect(lookedUp.statusCode).toBe(400)
  expect(lookedUp.json()).toEqual(INVALID_INVITE)
  const accepted = await accept(token)
  expect(accepted.statusCode).toBe(400)
  expect(accepted.json()).toEqual(INVALID_INVITE)
  expect(await inviteCount()).toBe(before.invites)
  expect(await database.db.select({ hash: users.passwordHash }).from(users)).toEqual(before.passwords)
}

describe('an invite that can be used', () => {
  it('is looked up, as often as asked, by the address as it was first invited, and can then be accepted', async () => {
    await invite('Invited@Example.com')
    const token = await invite('invited@example.com')

    for (let i = 0; i < 2; ++i) {
      const response = await lookUp(token)
      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({ ok: true, email: 'Invited@Example.com' })
    }

    expect((await accept(token)).statusCode).toBe(200)
    expect(await verifyPassword('new-password-123', (await passwordHashOf('invited@example.com'))!)).toBe(true)
  })

  it('is accepted by only one of two requests at once, and the other is refused', async () => {
    const token = await invite('invited@example.com')

    const responses = await Promise.all([accept(token, 'first-password'), accept(token, 'second-password')])

    expect(responses.map((response) => response.statusCode).sort()).toEqual([200, 400])
    expect(responses.find((response) => response.statusCode === 400)!.json()).toEqual(INVALID_INVITE)
    const hash = (await passwordHashOf('invited@example.com'))!
    const matches = await Promise.all(['first-password', 'second-password'].map((password) => verifyPassword(password, hash)))
    expect(matches.filter(Boolean)).toHaveLength(1)
    expect(responses[matches.indexOf(true)].statusCode).toBe(200)
  })

  it("leaves the team member's other invites when accepted, e.g. one sent at the same time", async () => {
    const token = await invite('invited@example.com')
    const [{ userId, expiresAt }] = await database.db.select().from(invites)
    await database.db.insert(invites).values({ userId, tokenHash: 'other-invite', expiresAt })

    expect((await accept(token)).statusCode).toBe(200)

    expect(await database.db.select({ tokenHash: invites.tokenHash }).from(invites)).toEqual([{ tokenHash: 'other-invite' }])
  })
})

describe("an invite that can't be used", () => {
  it('is refused once used', async () => {
    const token = await invite('invited@example.com')
    expect((await accept(token)).statusCode).toBe(200)

    await expectRefused(token)
  })

  it('is refused once replaced by a newer invite, which can be used', async () => {
    const first = await invite('invited@example.com')
    const second = await invite('INVITED@example.com')

    await expectRefused(first)
    expect((await lookUp(second)).json()).toEqual({ ok: true, email: 'invited@example.com' })
  })

  it('is refused once its team member is revoked', async () => {
    const [{ id: adminId }] = await database.db.insert(users).values({ email: 'admin@example.com', passwordHash: 'hash', role: 'admin' }).returning()
    const token = await invite('invited@example.com')
    const [{ id }] = await database.db.select({ id: users.id }).from(users).where(eq(users.email, 'invited@example.com'))
    // Its id as it's saved, whatever the case of the one given.
    expect(await teamStore(database.db).delete(id.toUpperCase(), adminId)).toEqual({ id })

    await expectRefused(token)
  })

  it('is refused from the instant it expires, by both, and is left as it is', async () => {
    const now = new Date('2026-12-05T12:00:00Z').getTime()
    vi.useFakeTimers({ toFake: ['Date'], now })
    const token = await invite('invited@example.com')

    vi.setSystemTime(now + INVITE_TTL_MS - 1)
    expect((await lookUp(token)).statusCode).toBe(200)

    vi.setSystemTime(now + INVITE_TTL_MS)
    await expectRefused(token)
    expect(await passwordHashOf('invited@example.com')).toBeNull()
  })

  it("is refused when it's no invite's token, or empty", async () => {
    await invite('invited@example.com')

    for (const token of ['not-a-token', '']) await expectRefused(token)
  })
})
