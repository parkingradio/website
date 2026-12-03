import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import Fastify from 'fastify'
import fastifyCookie from '@fastify/cookie'
import { eq, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { useZodSchemas } from '../api/schemas.js'
import { multipartBody } from '../api/test-multipart.js'
import { teamStore } from '../team/store.js'
import { acceptSessions, sessionCookies } from '../team/test-sessions.js'
import { NO_PHOTOS } from '../artists/test-photos.js'
import { sessions, users } from '../db/schema.js'
import { testDatabase } from '../db/test-database.js'
import type { TestDatabase } from '../db/test-database.js'
import { sessionsRoutes } from './routes.js'
import { sessionsStore } from './store.js'

// Sessions' assignees, against a real database (see "Assignees" in docs/design/server/sessions.md): only a team member
// who has accepted their invite can be assigned, and revoking them leaves their sessions without an assignee, even
// while a session is being given them.

let database: TestDatabase
let app: FastifyInstance

async function request(method: 'GET' | 'PATCH', url: string, payload?: object) {
  return app.inject({ method, url, payload, cookies: await sessionCookies() })
}

async function createSession(fields: object = {}) {
  const session = { start: null, durationMinutes: 120, type: 'guest-mixes', takeover: null, application: null, name: '', raEvent: null, description: '', assignee: null, ...fields }
  return app.inject({ method: 'POST', url: '/api/admin/sessions', ...multipartBody({ session: JSON.stringify(session) }), cookies: await sessionCookies() })
}

// Adds a team member, who has chosen their password unless `invited`, and returns their id.
async function addAdmin(email: string, { invited = false } = {}): Promise<string> {
  const [{ id }] = await database.db
    .insert(users)
    .values({ email, passwordHash: invited ? null : 'hash' })
    .returning({ id: users.id })
  return id
}

beforeAll(async () => {
  process.env.JWT_SECRET = 'test-secret'
  database = await testDatabase()
  app = Fastify()
  useZodSchemas(app)
  await app.register(fastifyCookie)
  acceptSessions(app)
  await app.register(sessionsRoutes, { store: sessionsStore(database.db), photos: NO_PHOTOS, resolveTrack: async () => null })
})

afterAll(async () => {
  await app?.close()
  await database?.drop()
})

beforeEach(async () => {
  await database.db.execute(sql`truncate sessions, users cascade`)
})

describe('assignees', () => {
  it('are team members who have accepted their invite, given with their email, and changing them is a change to the session', async () => {
    const louis = await addAdmin('Louis@example.com')
    const added = await createSession({ assignee: louis.toUpperCase() })
    expect(added.statusCode, added.body).toBe(200)
    const id = added.json().session.id
    expect(added.json().session).toMatchObject({ assignee: { id: louis, email: 'Louis@example.com' }, updatedBy: null })

    const camille = await addAdmin('camille@example.com')
    const changed = await request('PATCH', `/api/admin/sessions/${id}`, { assignee: camille })
    expect(changed.json().session).toMatchObject({ assignee: { id: camille, email: 'camille@example.com' }, updatedBy: 'admin@example.com' })
    expect((await request('GET', '/api/admin/sessions')).json().sessions[0].assignee).toEqual({ id: camille, email: 'camille@example.com' })
    expect((await request('PATCH', `/api/admin/sessions/${id}`, { assignee: '' })).json().session.assignee).toBeNull()
  })

  it("refuses a team member who doesn't exist, or hasn't accepted their invite, when a session is added or changed", async () => {
    const invited = await addAdmin('invited@example.com', { invited: true })
    for (const [assignee, error] of [
      ['not-an-id', 'No such team member'],
      ['00000000-0000-4000-8000-000000000000', 'No such team member'],
      [invited, 'The assignee must be a team member who has accepted their invite'],
    ]) {
      const response = await createSession({ assignee })
      expect(response.statusCode, assignee).toBe(400)
      expect(response.json()).toEqual({ ok: false, error })
    }
    const id = (await createSession()).json().session.id
    const refused = await request('PATCH', `/api/admin/sessions/${id}`, { assignee: invited })
    expect(refused.statusCode).toBe(400)
    expect(await database.db.select({ assigneeId: sessions.assigneeId, updatedBy: sessions.updatedBy }).from(sessions)).toEqual([{ assigneeId: null, updatedBy: null }])
  })

  it('are taken from their sessions when they are revoked, which is no change to them', async () => {
    const louis = await addAdmin('louis@example.com')
    const camille = await addAdmin('camille@example.com')
    const mine = (await createSession({ assignee: louis })).json().session.id
    const theirs = (await createSession({ assignee: camille, start: '2026-11-14T21:00-05:00' })).json().session.id
    await request('PATCH', `/api/admin/sessions/${mine}`, { name: 'SOIRÉE' })
    const [before] = await database.db.select().from(sessions).where(eq(sessions.id, mine))

    expect(await teamStore(database.db).delete(louis, camille)).toEqual({ email: 'louis@example.com' })
    const [after] = await database.db.select().from(sessions).where(eq(sessions.id, mine))
    expect(after).toEqual({ ...before, assigneeId: null })
    expect((await request('GET', `/api/admin/sessions/${theirs}`)).json().session.assignee).toEqual({ id: camille, email: 'camille@example.com' })
  })

  it('are refused, or taken from the session, when they are revoked while it is given them, but never fail otherwise', async () => {
    const admins = teamStore(database.db)
    const id = (await createSession()).json().session.id
    const revoker = await addAdmin('revoker@example.com')
    for (let i = 0; i < 20; i++) {
      const admin = await addAdmin(`admin-${i}@example.com`)
      const [assigned] = await Promise.all([request('PATCH', `/api/admin/sessions/${id}`, { assignee: admin }), admins.delete(admin, revoker)])
      if (assigned.statusCode === 400) expect(assigned.json()).toEqual({ ok: false, error: 'No such team member' })
      else expect(assigned.statusCode, assigned.body).toBe(200)
      expect((await request('GET', `/api/admin/sessions/${id}`)).json().session.assignee).toBeNull()
    }
  })
})
