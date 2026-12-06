import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import Fastify from 'fastify'
import fastifyCookie from '@fastify/cookie'
import { eq, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { useZodSchemas } from '../api/schemas.js'
import { multipartBody } from '../api/test-multipart.js'
import { acceptSessions, sessionCookies } from '../team/test-sessions.js'
import { NO_PHOTOS } from '../artists/test-photos.js'
import { sessions } from '../db/schema.js'
import { testDatabase } from '../db/test-database.js'
import type { TestDatabase } from '../db/test-database.js'
import { sessionsRoutes } from './routes.js'
import { sessionsStore } from './store.js'

// What the team notes about sessions, against a real database: only their own endpoint changes them, which doesn't count
// as changing the session, and nothing else changes them (see `notes` in docs/design/server/sessions.md).

let database: TestDatabase
let app: FastifyInstance

async function request(method: 'GET' | 'PUT' | 'PATCH', url: string, payload?: object) {
  return app.inject({ method, url, payload, cookies: await sessionCookies() })
}

async function createSession(): Promise<string> {
  const fields = { start: '2026-11-14T21:00-05:00', durationMinutes: 120, type: 'guest-mixes', takeover: null, application: null, name: '', raEvent: null, description: '', assignee: null }
  const response = await app.inject({ method: 'POST', url: '/api/admin/sessions', ...multipartBody({ session: JSON.stringify(fields) }), cookies: await sessionCookies() })
  expect(response.statusCode).toBe(200)
  expect(response.json().session).toMatchObject({ notes: '', notesUpdatedBy: null, notesUpdatedAt: null })
  return response.json().session.id
}

async function writeNotes(id: string, notes: string) {
  return request('PUT', `/api/admin/sessions/${id}/notes`, { notes })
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
  await database.db.execute(sql`truncate sessions cascade`)
})

describe('PUT /api/admin/sessions/:id/notes', () => {
  it('saves the notes, with their line breaks, and who changed them, but not as a change to the session', async () => {
    const id = await createSession()
    const response = await writeNotes(id, ' Prévoir le modulaire.\r\nDeux micros. ')
    expect(response.statusCode).toBe(200)
    expect(response.json().session).toMatchObject({
      id,
      notes: 'Prévoir le modulaire.\nDeux micros.',
      notesUpdatedBy: 'admin@example.com',
      updatedBy: null,
      updatedAt: null,
      status: 'planned',
      statusUpdatedBy: null,
      announcedUpdatedBy: null,
    })
    const [row] = await database.db.select().from(sessions).where(eq(sessions.id, id))
    expect(row).toMatchObject({ notes: 'Prévoir le modulaire.\nDeux micros.', notesUpdatedBy: 'admin@example.com', updatedBy: null, updatedAt: null })
    expect(row.notesUpdatedAt).toBeInstanceOf(Date)
    expect((await request('GET', `/api/admin/sessions/${id}`)).json().session.notes).toBe('Prévoir le modulaire.\nDeux micros.')

    // Removed, which still says who did it.
    expect((await writeNotes(id, '  ')).json().session).toMatchObject({ notes: '', notesUpdatedBy: 'admin@example.com' })
  })

  it("keeps the notes as they are when the session is changed, announced, or its status is", async () => {
    const id = await createSession()
    await writeNotes(id, 'Deux micros.')
    const kept = { notes: 'Deux micros.', notesUpdatedBy: 'admin@example.com' }
    expect((await request('PATCH', `/api/admin/sessions/${id}`, { name: 'SOIRÉE', description: 'Autre.' })).json().session).toMatchObject(kept)
    expect((await request('PUT', `/api/admin/sessions/${id}/announced`, { announced: true })).json().session).toMatchObject(kept)
    expect((await request('PUT', `/api/admin/sessions/${id}/status`, { status: 'cancelled' })).json().session).toMatchObject(kept)
  })

  it('responds 404 when there is no such session', async () => {
    expect((await writeNotes('00000000-0000-4000-8000-000000000000', 'x')).statusCode).toBe(404)
    expect((await writeNotes('nope', 'x')).statusCode).toBe(404)
  })
})
