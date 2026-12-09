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
import { sessionAssignees, sessions, users } from '../db/schema.js'
import { testDatabase } from '../db/test-database.js'
import type { TestDatabase } from '../db/test-database.js'
import { sessionsRoutes } from './routes.js'
import { sessionsStore } from './store.js'

// Sessions' assignees, against a real database (see "Assignees" in docs/design/server/sessions.md): only team members
// who have accepted their invite can be assigned, as many as a session needs, and revoking one of them takes them from
// their sessions, even while a session is being given them.

let database: TestDatabase
let app: FastifyInstance

async function request(method: 'GET' | 'PATCH', url: string, payload?: object) {
  return app.inject({ method, url, payload, cookies: await sessionCookies() })
}

async function createSession(fields: object = {}) {
  const session = { start: null, durationMinutes: 120, type: 'guest-mixes', takeover: null, application: null, name: '', raEvent: null, description: '', assignees: [], ...fields }
  return app.inject({ method: 'POST', url: '/api/admin/sessions', ...multipartBody({ session: JSON.stringify(session) }), cookies: await sessionCookies() })
}

// Adds a team member, who has chosen their password unless `invited`, and returns their id.
async function addAdmin(email: string, { invited = false } = {}): Promise<string> {
  const [{ id }] = await database.db
    .insert(users)
    .values({ email, passwordHash: invited ? null : 'hash', role: 'admin' })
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
  it('are team members who have accepted their invite, given with their email, by email, and changing them is a change to the session', async () => {
    const louis = await addAdmin('Louis@example.com')
    const camille = await addAdmin('camille@example.com')
    const added = await createSession({ assignees: [louis.toUpperCase(), camille] })
    expect(added.statusCode, added.body).toBe(200)
    const id = added.json().session.id
    const both = [
      { id: camille, email: 'camille@example.com' },
      { id: louis, email: 'Louis@example.com' },
    ]
    expect(added.json().session).toMatchObject({ assignees: both, updatedBy: null })
    expect((await request('GET', '/api/admin/sessions')).json().sessions[0].assignees).toEqual(both)

    // A change that only sends its assignees is a change to the session.
    const changed = await request('PATCH', `/api/admin/sessions/${id}`, { assignees: [camille] })
    expect(changed.json().session).toMatchObject({ assignees: [{ id: camille, email: 'camille@example.com' }], updatedBy: 'admin@example.com' })
    // A change without them leaves them as they are.
    expect((await request('PATCH', `/api/admin/sessions/${id}`, { name: 'SOIRÉE' })).json().session.assignees).toEqual([{ id: camille, email: 'camille@example.com' }])
    expect((await request('PATCH', `/api/admin/sessions/${id}`, { assignees: [] })).json().session.assignees).toEqual([])
  })

  it('count an id that is there more than once, whatever its case, once', async () => {
    const louis = await addAdmin('louis@example.com')
    const added = await createSession({ assignees: [louis, louis.toUpperCase(), louis] })
    expect(added.statusCode, added.body).toBe(200)
    expect(added.json().session.assignees).toEqual([{ id: louis, email: 'louis@example.com' }])
  })

  it("refuses what isn't a list of team members' ids, the assignee field of a single one, a team member who doesn't exist, or hasn't accepted their invite", async () => {
    const louis = await addAdmin('louis@example.com')
    const invited = await addAdmin('invited@example.com', { invited: true })
    const notAList = "The assignees must be a list of team members' ids"
    for (const [assignees, error] of [
      [null, notAList],
      [louis, notAList],
      [[louis, 1], notAList],
      [['not-an-id'], 'No such team member'],
      [[''], 'No such team member'],
      [[louis, '00000000-0000-4000-8000-000000000000'], 'No such team member'],
      [[louis, invited], 'The assignees must be team members who have accepted their invite'],
    ] as const) {
      const response = await createSession({ assignees })
      expect(response.statusCode, JSON.stringify(assignees)).toBe(400)
      expect(response.json()).toEqual({ ok: false, error })
    }
    const id = (await createSession()).json().session.id
    const refused = await request('PATCH', `/api/admin/sessions/${id}`, { assignees: [louis, invited] })
    expect(refused.statusCode).toBe(400)
    const single = await request('PATCH', `/api/admin/sessions/${id}`, { assignee: louis })
    expect(single.statusCode).toBe(400)
    expect(single.json().error).toMatch(/assignee/)
    expect(await database.db.select({ updatedBy: sessions.updatedBy }).from(sessions)).toEqual([{ updatedBy: null }])
    expect(await database.db.select().from(sessionAssignees)).toEqual([])
  })

  it('are taken from their sessions when they are revoked, which is no change to them, and go with their sessions', async () => {
    const louis = await addAdmin('louis@example.com')
    const camille = await addAdmin('camille@example.com')
    const mine = (await createSession({ assignees: [louis, camille] })).json().session.id
    const theirs = (await createSession({ assignees: [louis], start: '2026-11-14T21:00-05:00' })).json().session.id
    await request('PATCH', `/api/admin/sessions/${mine}`, { name: 'SOIRÉE' })
    const [before] = await database.db.select().from(sessions).where(eq(sessions.id, mine))

    expect(await teamStore(database.db).delete(louis, camille)).toEqual({ email: 'louis@example.com' })
    const [after] = await database.db.select().from(sessions).where(eq(sessions.id, mine))
    expect(after).toEqual(before)
    expect((await request('GET', `/api/admin/sessions/${mine}`)).json().session.assignees).toEqual([{ id: camille, email: 'camille@example.com' }])
    expect((await request('GET', `/api/admin/sessions/${theirs}`)).json().session.assignees).toEqual([])

    await app.inject({ method: 'DELETE', url: `/api/admin/sessions/${mine}`, cookies: await sessionCookies() })
    expect(await database.db.select().from(sessionAssignees)).toEqual([])
  })

  it('are refused, or taken from the session, when they are revoked while it is given them, but never fail otherwise', async () => {
    const admins = teamStore(database.db)
    const stays = await addAdmin('stays@example.com')
    const id = (await createSession()).json().session.id
    const revoker = await addAdmin('revoker@example.com')
    for (let i = 0; i < 20; i++) {
      const admin = await addAdmin(`admin-${i}@example.com`)
      const [assigned] = await Promise.all([request('PATCH', `/api/admin/sessions/${id}`, { assignees: [stays, admin] }), admins.delete(admin, revoker)])
      if (assigned.statusCode === 400) expect(assigned.json()).toEqual({ ok: false, error: 'No such team member' })
      else expect(assigned.statusCode, assigned.body).toBe(200)
      const { assignees } = (await request('GET', `/api/admin/sessions/${id}`)).json().session
      if (assigned.statusCode === 200) expect(assignees).toEqual([{ id: stays, email: 'stays@example.com' }])
      await request('PATCH', `/api/admin/sessions/${id}`, { assignees: [] })
    }
  })
})
