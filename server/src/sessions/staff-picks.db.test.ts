import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import Fastify from 'fastify'
import fastifyCookie from '@fastify/cookie'
import { sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { useZodSchemas } from '../api/schemas.js'
import { multipartBody } from '../api/test-multipart.js'
import { acceptSessions, sessionCookies } from '../team/test-sessions.js'
import { NO_PHOTOS } from '../artists/test-photos.js'
import { artists } from '../db/schema.js'
import { testDatabase } from '../db/test-database.js'
import type { TestDatabase } from '../db/test-database.js'
import { sessionsRoutes } from './routes.js'
import { sessionsStore } from './store.js'

// The team's staff picks, against a real database: any set with both a track and a video can be made one, whatever its
// status or its session's, and making it one, or not, says who did and when, without counting as changing the set (see
// "Staff picks" in docs/design/server/sessions.md). Which sets the lists give with `staffPick` is tested with their other filters (see
// sets.db.test.ts), and what the public sees of it with the rest of what's public (see events/public.db.test.ts, and
// events/weekly-staff-picks.db.test.ts for those of the week).

const STAFF = { id: 'staff-id', email: 'staff-id@example.com', sessionVersion: 0 }

let database: TestDatabase
let app: FastifyInstance

// A team member's request, the admin's unless it's `as` another one, which has to succeed.
async function request(method: 'GET' | 'PUT' | 'PATCH', url: string, payload?: object, as?: typeof STAFF) {
  const response = await app.inject({ method, url, payload, cookies: await sessionCookies(as) })
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}

// A session with two sets of an artist, each with its own track and video.
let added = 0
const links = () => ({ soundcloudTrack: `https://soundcloud.com/parking/set-${++added}`, youtubeVideo: `video${String(added).padStart(6, '0')}` })
async function createSession(start = '2026-11-14T21:00-05:00') {
  const [artist] = await database.db.insert(artists).values({ name: 'Ana', country: 'CA', city: 'Québec', genres: [], bio: '', links: {}, phone: '' }).returning({ id: artists.id })
  const set = { performers: [{ id: artist.id }], durationMinutes: 60, performanceTypes: [], otherPerformanceType: '', genres: [], applications: [] }
  const session = { start, durationMinutes: 120, type: 'guest-mixes', takeover: null, application: null, name: '', raEvent: null, description: '', assignees: [], sets: [{ ...set, ...links() }, { ...set, ...links() }] }
  const response = await app.inject({ method: 'POST', url: '/api/admin/sessions', ...multipartBody({ session: JSON.stringify(session) }), cookies: await sessionCookies() })
  expect(response.statusCode, response.body).toBe(200)
  return response.json().session as { id: string; sets: { id: string }[] }
}

async function pick(id: string, staffPick: boolean, as?: typeof STAFF) {
  return (await request('PUT', `/api/admin/sets/${id}/staff-pick`, { staffPick }, as)).session
}

async function setWithId(id: string) {
  return (await request('GET', `/api/admin/sets/${id}`)).set
}

beforeAll(async () => {
  process.env.JWT_SECRET = 'test-secret'
  database = await testDatabase()
  app = Fastify()
  useZodSchemas(app)
  await app.register(fastifyCookie)
  acceptSessions(app, { [STAFF.id]: 'staff' })
  await app.register(sessionsRoutes, { store: sessionsStore(database.db), photos: NO_PHOTOS, resolveTrack: async (link) => `track:${link}` })
})

afterAll(async () => {
  await app?.close()
  await database?.drop()
})

beforeEach(async () => {
  await database.db.execute(sql`truncate sessions, artists cascade`)
})

describe('PUT /api/admin/sets/:id/staff-pick', () => {
  it("makes a set a staff pick, or not, saying who did each time, even when it doesn't change, but not as a change to the set", async () => {
    const { id, sets } = await createSession()
    expect(await setWithId(sets[0].id)).toMatchObject({ staffPick: false, staffPickUpdatedBy: null, staffPickUpdatedAt: null })

    const picked = await pick(sets[0].id, true, STAFF)
    expect(picked.id).toBe(id)
    expect(picked.sets[0]).toMatchObject({ staffPick: true, staffPickUpdatedBy: 'staff-id@example.com', updatedBy: null, updatedAt: null, statusUpdatedBy: null })
    // Only that set.
    expect(picked.sets[1]).toMatchObject({ staffPick: false, staffPickUpdatedBy: null })
    // Nor is it a change to its session.
    expect(picked).toMatchObject({ updatedBy: null, statusUpdatedBy: null })
    const { staffPickUpdatedAt } = picked.sets[0]

    // Again, which says it again.
    const again = (await pick(sets[0].id, true)).sets[0]
    expect(again).toMatchObject({ staffPick: true, staffPickUpdatedBy: 'admin@example.com' })
    expect(again.staffPickUpdatedAt >= staffPickUpdatedAt).toBe(true)

    expect((await pick(sets[0].id, false)).sets[0]).toMatchObject({ staffPick: false, staffPickUpdatedBy: 'admin@example.com', updatedBy: null })
    expect(await setWithId(sets[0].id)).toMatchObject({ staffPick: false, staffPickUpdatedBy: 'admin@example.com' })
  })

  it("makes any set with its links a staff pick, whatever its status or its session's, and keeps it one as they change, and when it's moved", async () => {
    const { id, sets } = await createSession()
    await request('PUT', `/api/admin/sessions/${id}/status`, { status: 'cancelled' })
    expect((await pick(sets[0].id, true)).sets[0]).toMatchObject({ status: 'cancelled', staffPick: true })
    await request('PUT', `/api/admin/sessions/${id}/status`, { status: 'planned' })
    await request('PUT', `/api/admin/sets/${sets[0].id}/status`, { status: 'done' })
    await request('PATCH', `/api/admin/sets/${sets[0].id}`, { durationMinutes: 30 })

    // Moved to another session, it stays one.
    const other = await createSession('2026-11-21T21:00-05:00')
    const moved = await request('PUT', `/api/admin/sets/${sets[0].id}/session`, { session: other.id })
    expect(moved.session.sets[2]).toMatchObject({ id: sets[0].id, status: 'done', durationMinutes: 30, staffPick: true, staffPickUpdatedBy: 'admin@example.com' })
  })

  it.each([['a track', { soundcloudTrack: null }], ['a video', { youtubeVideo: null }]])('refuses a set without %s, even one that is a staff pick already, which it stays until it is un-picked', async (_, removed) => {
    const { sets } = await createSession()
    const refused = async (id: string) => {
      const response = await app.inject({ method: 'PUT', url: `/api/admin/sets/${id}/staff-pick`, payload: { staffPick: true }, cookies: await sessionCookies() })
      expect(response.statusCode).toBe(409)
      expect(response.json()).toEqual({ ok: false, error: 'A set needs a SoundCloud track and a YouTube video to be made a staff pick', session: null, set: null })
    }
    await request('PATCH', `/api/admin/sets/${sets[1].id}`, removed)
    await refused(sets[1].id)
    expect(await setWithId(sets[1].id)).toMatchObject({ staffPick: false, staffPickUpdatedBy: null })

    await pick(sets[0].id, true, STAFF)
    await request('PATCH', `/api/admin/sets/${sets[0].id}`, removed)
    await refused(sets[0].id)
    expect(await setWithId(sets[0].id)).toMatchObject({ staffPick: true, staffPickUpdatedBy: STAFF.email })
    expect((await pick(sets[0].id, false)).sets[0]).toMatchObject({ staffPick: false, staffPickUpdatedBy: 'admin@example.com' })
  })

  it('responds 404 when there is no such set', async () => {
    for (const id of ['00000000-0000-4000-8000-000000000000', 'nope']) {
      const response = await app.inject({ method: 'PUT', url: `/api/admin/sets/${id}/staff-pick`, payload: { staffPick: true }, cookies: await sessionCookies() })
      expect(response.statusCode, id).toBe(404)
      expect(response.json()).toEqual({ ok: false, error: 'No such set' })
    }
  })
})
