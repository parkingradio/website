import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import { DrizzleQueryError } from 'drizzle-orm'
import fastifyCookie from '@fastify/cookie'
import { useZodSchemas } from '../api/schemas.js'
import type { InviteOutcome, StoredTeamMember, TeamStore } from './store.js'
import { EmailNotSent } from '../core/email.js'
import type { SendEmail } from '../core/email.js'
import { TEST_ADMIN, acceptSessions, sessionCookies } from './test-sessions.js'
import { teamRoutes } from './routes.js'
import { inQuebecTime } from '../api/formats.js'

// The team members, as the store would list them, and what it says inviting does.
let admins: StoredTeamMember[] = []
let outcome: InviteOutcome
const store: TeamStore = {
  list: async () => admins,
  invite: vi.fn<TeamStore['invite']>(async () => outcome),
  delete: vi.fn<TeamStore['delete']>(async (id) => {
    const deleted = admins.find((admin) => admin.id === id)
    admins = admins.filter((admin) => admin.id !== id)
    return deleted ? { email: deleted.email } : null
  }),
  changeRole: vi.fn<TeamStore['changeRole']>(async (id, role) => {
    const changed = admins.find((admin) => admin.id === id)
    if (changed) changed.role = role
    return changed ?? null
  }),
  sessionVersionAndRole: async () => ({ sessionVersion: 0, role: 'admin' }),
  emailAndSessionVersion: async () => null,
}
const send = vi.fn<SendEmail>(async () => {})

async function buildApp({ canEmail = true, logs }: { canEmail?: boolean; logs?: string[] } = {}) {
  const app = Fastify(logs ? { logger: { stream: { write: (line: string) => logs.push(line) } } } : {})
  useZodSchemas(app)
  await app.register(fastifyCookie)
  acceptSessions(app)
  await app.register(teamRoutes, { store, sendEmail: canEmail ? send : null, origin: 'https://parking.radio' })
  return app
}

type App = Awaited<ReturnType<typeof buildApp>>

async function request(app: App, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) {
  return app.inject({ method, url, payload, cookies: await sessionCookies() })
}

const HOUR_MS = 60 * 60 * 1000

describe('team routes', () => {
  beforeEach(() => {
    process.env.JWT_SECRET = 'test-secret'
    const createdAt = new Date('2026-10-01T12:00:00Z')
    const later = new Date(Date.now() + HOUR_MS)
    const earlier = new Date(Date.now() - HOUR_MS)
    admins = [
      { id: TEST_ADMIN.id, email: TEST_ADMIN.email, role: 'admin', active: true, inviteExpiresAt: null, invitedBy: null, createdAt },
      { id: 'other-id', email: 'other@example.com', role: 'staff', active: true, inviteExpiresAt: null, invitedBy: TEST_ADMIN.email, createdAt },
      // A team member whose password is being reset, e.g. with the create-admin command, is still active.
      { id: 'reset-id', email: 'reset@example.com', role: 'resident', active: true, inviteExpiresAt: later, invitedBy: null, createdAt },
      { id: 'invited-id', email: 'invited@example.com', role: 'staff', active: false, inviteExpiresAt: later, invitedBy: TEST_ADMIN.email, createdAt },
      { id: 'expired-id', email: 'expired@example.com', role: 'admin', active: false, inviteExpiresAt: earlier, invitedBy: TEST_ADMIN.email, createdAt },
      { id: 'cleaned-up-id', email: 'cleaned-up@example.com', role: 'admin', active: false, inviteExpiresAt: null, invitedBy: null, createdAt },
    ]
    outcome = { kind: 'invited', token: 'the-token', invitee: 'new', role: 'admin' }
    vi.clearAllMocks()
  })

  afterEach(() => {
    delete process.env.JWT_SECRET
  })

  it('requires a session, whatever the request', async () => {
    const app = await buildApp()
    const responses = await Promise.all([
      app.inject({ method: 'GET', url: '/api/admin/team-members' }),
      app.inject({ method: 'DELETE', url: '/api/admin/team-members/other-id' }),
      app.inject({ method: 'POST', url: '/api/admin/invite', payload: { email: 'new-admin@example.com' } }),
      app.inject({ method: 'POST', url: '/api/admin/invite', payload: { email: 42 } }),
    ])
    for (const response of responses) {
      expect(response.statusCode).toBe(401)
      expect(response.json()).toEqual({ ok: false, error: 'Unauthorized' })
    }
    expect(store.delete).not.toHaveBeenCalled()
    expect(store.invite).not.toHaveBeenCalled()
  })

  it('refuses changes from another origin, whatever the request', async () => {
    const app = await buildApp()
    const requests = [
      { method: 'DELETE' as const, url: '/api/admin/team-members/other-id' },
      { method: 'POST' as const, url: '/api/admin/invite', payload: { email: 'new-admin@example.com' } },
      { method: 'POST' as const, url: '/api/admin/invite', payload: { email: 42 } },
    ]
    for (const request of requests) {
      const response = await app.inject({ ...request, headers: { 'sec-fetch-site': 'cross-site' }, cookies: await sessionCookies() })
      expect(response.statusCode).toBe(403)
      expect(response.json()).toEqual({ ok: false, error: 'Cross-origin request refused' })
    }
    expect(store.delete).not.toHaveBeenCalled()
    expect(store.invite).not.toHaveBeenCalled()
  })

  describe('GET /api/admin/team-members', () => {
    it('lists every team member, with their role, their status, who invited them, and which one is the team member who asks', async () => {
      const app = await buildApp()
      const response = await request(app, 'GET', '/api/admin/team-members')
      expect(response.statusCode).toBe(200)
      // When invites expire is only said for team members who are invited.
      const expires = inQuebecTime(admins[3].inviteExpiresAt!)
      const createdAt = '2026-10-01T08:00:00-04:00'
      expect(response.json().teamMembers).toEqual([
        { id: TEST_ADMIN.id, email: TEST_ADMIN.email, role: 'admin', status: 'active', inviteExpiresAt: null, invitedBy: null, createdAt, you: true },
        { id: 'other-id', email: 'other@example.com', role: 'staff', status: 'active', inviteExpiresAt: null, invitedBy: TEST_ADMIN.email, createdAt, you: false },
        { id: 'reset-id', email: 'reset@example.com', role: 'resident', status: 'active', inviteExpiresAt: null, invitedBy: null, createdAt, you: false },
        { id: 'invited-id', email: 'invited@example.com', role: 'staff', status: 'invited', inviteExpiresAt: expires, invitedBy: TEST_ADMIN.email, createdAt, you: false },
        { id: 'expired-id', email: 'expired@example.com', role: 'admin', status: 'expired', inviteExpiresAt: null, invitedBy: TEST_ADMIN.email, createdAt, you: false },
        { id: 'cleaned-up-id', email: 'cleaned-up@example.com', role: 'admin', status: 'expired', inviteExpiresAt: null, invitedBy: null, createdAt, you: false },
      ])
      expect(response.json().total).toBe(6)
    })
  })

  describe('DELETE /api/admin/team-members/:id', () => {
    it('revokes a team member, and logs who did', async () => {
      const logs: string[] = []
      const app = await buildApp({ logs })
      const response = await request(app, 'DELETE', '/api/admin/team-members/other-id')
      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({ ok: true })
      expect(store.delete).toHaveBeenCalledWith('other-id', TEST_ADMIN.id)
      const logged = logs.map((line) => JSON.parse(line)).find((line) => line.msg === 'Revoked a team member')
      expect(logged).toMatchObject({ teamMember: 'other@example.com', by: TEST_ADMIN.email })
    })

    it('fails with 403 when the team member who asks is no longer an admin, e.g. since another one changed their role', async () => {
      vi.mocked(store.delete).mockResolvedValueOnce('forbidden')
      const response = await request(await buildApp(), 'DELETE', '/api/admin/team-members/other-id')
      expect(response.statusCode).toBe(403)
      expect(response.json()).toEqual({ ok: false, error: 'Only admins can do this' })
    })

    it('cancels the invite of a team member who has not accepted it', async () => {
      const app = await buildApp()
      expect((await request(app, 'DELETE', '/api/admin/team-members/invited-id')).statusCode).toBe(200)
      expect(admins.map(({ id }) => id)).not.toContain('invited-id')
    })

    it('fails with 409 for the team member who asks, whatever the case of their id', async () => {
      const app = await buildApp()
      for (const id of [TEST_ADMIN.id, TEST_ADMIN.id.toUpperCase()]) {
        const response = await request(app, 'DELETE', `/api/admin/team-members/${id}`)
        expect(response.statusCode).toBe(409)
        expect(response.json()).toEqual({ ok: false, error: "You can't revoke yourself" })
      }
      expect(store.delete).not.toHaveBeenCalled()
    })

    it("fails with 404 for a team member who doesn't exist", async () => {
      const app = await buildApp()
      const response = await request(app, 'DELETE', '/api/admin/team-members/no-such-id')
      expect(response.statusCode).toBe(404)
      expect(response.json()).toEqual({ ok: false, error: 'No such team member' })
    })
  })

  describe('PUT /api/admin/team-members/:id/role', () => {
    it("changes a team member's role, gives them back as they are then, and logs who did", async () => {
      const logs: string[] = []
      const app = await buildApp({ logs })
      const response = await request(app, 'PUT', '/api/admin/team-members/other-id/role', { role: 'resident' })
      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({
        ok: true,
        teamMember: { id: 'other-id', email: 'other@example.com', role: 'resident', status: 'active', inviteExpiresAt: null, invitedBy: TEST_ADMIN.email, createdAt: '2026-10-01T08:00:00-04:00', you: false },
      })
      expect(store.changeRole).toHaveBeenCalledWith('other-id', 'resident', TEST_ADMIN.id)
      const logged = logs.map((line) => JSON.parse(line)).find((line) => line.msg === "Changed a team member's role")
      expect(logged).toMatchObject({ teamMember: 'other@example.com', role: 'resident', by: TEST_ADMIN.email })
      // Including of a team member who hasn't accepted their invite.
      expect((await request(app, 'PUT', '/api/admin/team-members/invited-id/role', { role: 'admin' })).json().teamMember).toMatchObject({ role: 'admin', status: 'invited' })
    })

    it('fails with 409 for the team member who asks, whatever the case of their id, and 404 for one who does not exist', async () => {
      const app = await buildApp()
      for (const id of [TEST_ADMIN.id, TEST_ADMIN.id.toUpperCase()]) {
        const response = await request(app, 'PUT', `/api/admin/team-members/${id}/role`, { role: 'staff' })
        expect(response.statusCode).toBe(409)
        expect(response.json()).toEqual({ ok: false, error: "You can't change your own role" })
      }
      expect(store.changeRole).not.toHaveBeenCalled()
      const response = await request(app, 'PUT', '/api/admin/team-members/no-such-id/role', { role: 'staff' })
      expect(response.statusCode).toBe(404)
      expect(response.json()).toEqual({ ok: false, error: 'No such team member' })
    })

    it("fails with 400 for a role that isn't one, and with 403 when the team member who asks is no longer an admin", async () => {
      const app = await buildApp()
      for (const body of [{}, { role: 'owner' }, { role: null }]) {
        expect((await request(app, 'PUT', '/api/admin/team-members/other-id/role', body)).statusCode).toBe(400)
      }
      expect(store.changeRole).not.toHaveBeenCalled()
      vi.mocked(store.changeRole).mockResolvedValueOnce('forbidden')
      const response = await request(app, 'PUT', '/api/admin/team-members/other-id/role', { role: 'staff' })
      expect(response.statusCode).toBe(403)
      expect(response.json()).toEqual({ ok: false, error: 'Only admins can do this' })
    })
  })

  describe('POST /api/admin/invite', () => {
    it('creates an invite, as invited by the team member who asks, refusing active team members, and emails its link', async () => {
      const app = await buildApp()
      const response = await request(app, 'POST', '/api/admin/invite', { email: 'new-admin@example.com', role: 'staff' })
      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({ ok: true })
      expect(store.invite).toHaveBeenCalledWith('new-admin@example.com', { active: 'refuse', invitedBy: TEST_ADMIN.email, role: 'staff' })
      expect(send).toHaveBeenCalledTimes(1)
      const [email] = send.mock.calls[0]
      expect(email.to).toEqual(['new-admin@example.com'])
      expect(email.text).toContain('https://parking.radio/accept-invite?token=the-token')
    })

    it('fails with 409 for a team member who already accepted their invite', async () => {
      outcome = { kind: 'active' }
      const app = await buildApp()
      const response = await request(app, 'POST', '/api/admin/invite', { email: 'already-admin@example.com', role: 'admin' })
      expect(response.statusCode).toBe(409)
      expect(response.json()).toEqual({ ok: false, error: 'This email address is already that of a team member who accepted their invite' })
      expect(send).not.toHaveBeenCalled()
    })

    it('invites the address trimmed, as it was typed otherwise, up to 200 characters', async () => {
      const app = await buildApp()
      const longest = `${'x'.repeat(200 - '@example.com'.length)}@example.com`
      for (const [sent, invited] of [
        ['  New-Admin@example.com \n', 'New-Admin@example.com'],
        [longest, longest],
      ]) {
        expect((await request(app, 'POST', '/api/admin/invite', { email: sent, role: 'admin' })).statusCode).toBe(200)
        expect(store.invite).toHaveBeenLastCalledWith(invited, { active: 'refuse', invitedBy: TEST_ADMIN.email, role: 'admin' })
        expect(send.mock.lastCall![0].to).toEqual([invited])
      }
    })

    it('fails with 400 for anything but an email address, saying why once', async () => {
      const app = await buildApp()
      const notAnAddress = '`email`: Not an email address'
      const refused: [unknown, string][] = [
        [{}, '`email`: Invalid input: expected string, received undefined'],
        [{ email: ['new-admin@example.com'] }, '`email`: Invalid input: expected string, received array'],
        [null, 'body: Invalid input: expected object, received null'],
        [{ email: '' }, notAnAddress],
        [{ email: '   ' }, notAnAddress],
        [{ email: 'foo' }, notAnAddress],
        [{ email: 'new-admin@example' }, notAnAddress],
        [{ email: 'New Admin <new-admin@example.com>' }, notAnAddress],
        [{ email: 'new-admin@example.com, other@example.com' }, notAnAddress],
        // Too long, whether it looks like an address or not.
        [{ email: `${'x'.repeat(201 - '@example.com'.length)}@example.com` }, notAnAddress],
        [{ email: 'x'.repeat(201) }, notAnAddress],
      ]
      for (const [body, error] of refused) {
        const response = await app.inject({
          method: 'POST',
          url: '/api/admin/invite',
          headers: { 'content-type': 'application/json' },
          // With a role, which isn't what's wrong.
          payload: JSON.stringify(body && typeof body === 'object' && !Array.isArray(body) ? { role: 'admin', ...body } : body),
          cookies: await sessionCookies(),
        })
        expect(response.statusCode).toBe(400)
        expect(response.json()).toEqual({ ok: false, error })
      }
      expect(store.invite).not.toHaveBeenCalled()
    })

    it("fails with 400 without a role, or with one that isn't one", async () => {
      const app = await buildApp()
      for (const role of [undefined, 'owner', null]) {
        const response = await request(app, 'POST', '/api/admin/invite', { email: 'new-admin@example.com', role })
        expect(response.statusCode, String(role)).toBe(400)
        expect(response.json().error).toMatch(/^`role`: /)
      }
      expect(store.invite).not.toHaveBeenCalled()
    })

    it("fails with 500, without replacing any earlier invite, when the server can't send emails", async () => {
      const app = await buildApp({ canEmail: false })
      const response = await request(app, 'POST', '/api/admin/invite', { email: 'new-admin@example.com', role: 'staff' })
      expect(response.statusCode).toBe(500)
      expect(response.json()).toEqual({ ok: false, error: 'Server is not configured to send email' })
      expect(store.invite).not.toHaveBeenCalled()
    })

    it("keeps the invited team member's email out of the logs and the response when the database fails", async () => {
      const cause = Object.assign(new Error('terminating connection due to administrator command'), { code: '57P01' })
      const query = 'insert into "users" ("email") values ($1)'
      vi.mocked(store.invite).mockRejectedValueOnce(new DrizzleQueryError(query, ['new-admin@example.com'], cause))
      const logs: string[] = []
      const app = await buildApp({ logs })
      const response = await request(app, 'POST', '/api/admin/invite', { email: 'new-admin@example.com', role: 'staff' })
      expect(response.statusCode).toBe(500)
      expect(response.json()).toEqual({ ok: false, error: 'Internal server error' })
      expect(logs.join('')).toContain('57P01')
      expect(logs.join('')).not.toContain('new-admin@example.com')
      expect(send).not.toHaveBeenCalled()
    })

    it('still succeeds when the email fails to send', async () => {
      send.mockRejectedValueOnce(new EmailNotSent('MessageRejected'))
      const app = await buildApp()
      const response = await request(app, 'POST', '/api/admin/invite', { email: 'new-admin@example.com', role: 'staff' })
      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({ ok: true })
      expect(store.invite).toHaveBeenCalledTimes(1)
    })
  })
})
