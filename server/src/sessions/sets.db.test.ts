import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import Fastify from 'fastify'
import fastifyCookie from '@fastify/cookie'
import { inArray, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { useZodSchemas } from '../api/schemas.js'
import { multipartBody } from '../api/test-multipart.js'
import { acceptSessions, sessionCookies } from '../team/test-sessions.js'
import { artistsRoutes } from '../artists/routes.js'
import { artistsStore } from '../artists/store.js'
import { NO_PHOTOS } from '../artists/test-photos.js'
import { collectivesRoutes } from '../collectives/routes.js'
import { collectivesStore } from '../collectives/store.js'
import { sets, users } from '../db/schema.js'
import { testDatabase } from '../db/test-database.js'
import type { TestDatabase } from '../db/test-database.js'
import { eventsRoutes } from '../events/routes.js'
import { eventsStore } from '../events/store.js'
import { sessionsRoutes } from './routes.js'
import { sessionsStore } from './store.js'

// The sets on their own, against a real database: the team's list, of every set, and the public's, of the sets of the
// events, in the order of their sessions, then in their order within each one, and the filters they take (see
// "GET /api/admin/sets" in docs/design/server/sessions.md, and "Public sets" in events.md). What the public's give of
// each set is tested with the rest of what's public (see events/public.db.test.ts).

const NOBODY = '00000000-0000-4000-8000-000000000000'

let database: TestDatabase
let app: FastifyInstance

beforeAll(async () => {
  process.env.JWT_SECRET = 'test-secret'
  database = await testDatabase()
  app = Fastify()
  useZodSchemas(app)
  await app.register(fastifyCookie)
  acceptSessions(app)
  // Each link is its own track.
  const resolveTrack = async (link: string) => `track:${link}`
  await app.register(sessionsRoutes, { store: sessionsStore(database.db), photos: NO_PHOTOS, resolveTrack })
  await app.register(artistsRoutes, { store: artistsStore(database.db), photos: NO_PHOTOS })
  await app.register(collectivesRoutes, { store: collectivesStore(database.db), photos: NO_PHOTOS })
  await app.register(eventsRoutes, { store: eventsStore(database.db), photos: NO_PHOTOS })
})

afterAll(async () => {
  await app?.close()
  await database?.drop()
})

beforeEach(async () => {
  await database.db.execute(sql`truncate sessions, artists, collectives, users cascade`)
})

// A team member's request, which has to succeed.
async function admin(method: 'GET' | 'PUT' | 'PATCH', url: string, payload?: object) {
  const response = await app.inject({ method, url, payload, cookies: await sessionCookies() })
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}

async function adminForm(url: string, parts: Parameters<typeof multipartBody>[0]) {
  const response = await app.inject({ method: 'POST', url, ...multipartBody(parts), cookies: await sessionCookies() })
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}

async function createArtist(name: string): Promise<string> {
  return (await adminForm('/api/admin/artists', { artist: JSON.stringify({ name, genres: [] }) })).artist.id
}

async function createCollective(name: string, members: string[] = []): Promise<string> {
  const collective = JSON.stringify({ name, members: members.map((id) => ({ id })) })
  return (await adminForm('/api/admin/collectives', { collective })).collective.id
}

function set(performers: string[], fields: object = {}) {
  return {
    performers: performers.map((id) => ({ id })),
    durationMinutes: 60,
    performanceTypes: ['dj'],
    otherPerformanceType: '',
    genres: [],
    soundcloudTrack: null,
    youtubeVideo: null,
    applications: [],
    ...fields,
  }
}

type Session = { id: string; sets: { id: string }[] }

// Adds a session that starts at `start`, or has no start, with `sets`, and announces it when it's told to.
async function createSession(start: string | null, sets: object[] = [], { announced = false, ...fields }: { announced?: boolean; [field: string]: unknown } = {}) {
  const session = JSON.stringify({
    start,
    durationMinutes: 120,
    type: 'guest-mixes',
    takeover: null,
    application: null,
    name: '',
    raEvent: null,
    description: '',
    assignees: [],
    ...fields,
    sets,
  })
  const created: Session = (await adminForm('/api/admin/sessions', { session })).session
  if (announced) await admin('PUT', `/api/admin/sessions/${created.id}/announced`, { announced: true })
  return created
}

const DAY = (day: number) => `2026-01-${String(day).padStart(2, '0')}T21:00-05:00`

// The ids of the sets that the team's list gives with `query`, checking its `total`, and those that the public's gives.
async function teamIds(query = '') {
  const { total, sets } = await admin('GET', `/api/admin/sets${query}`)
  expect(total).toBe(sets.length)
  return sets.map(({ id }: { id: string }) => id)
}
async function publicIds(query = '') {
  const response = await app.inject({ method: 'GET', url: `/api/sets${query}` })
  expect(response.statusCode, response.body).toBe(200)
  return response.json().sets.map(({ id }: { id: string }) => id)
}

describe('GET /api/admin/sets', () => {
  it('gives every set, whatever its status, with a few of its session\'s fields, as the session gives it', async () => {
    const ana = await createArtist('Ana')
    const ondes = await createCollective('Les Ondes', [ana])
    // A team member who has chosen their password, whom the session is assigned to.
    const [louis] = await database.db.insert(users).values({ email: 'louis@example.com', passwordHash: 'hash', role: 'resident' }).returning({ id: users.id })
    const session = await createSession(DAY(10), [set([ana], { soundcloudTrack: 'https://soundcloud.com/parking/a-set' })], {
      type: 'takeover',
      takeover: ondes,
      assignees: [louis.id],
    })
    await admin('PUT', `/api/admin/sets/${session.sets[0].id}/status`, { status: 'cancelled' })
    const undated = await createSession(null, [set([ana])])

    const { ok, total, sets } = await admin('GET', '/api/admin/sets')
    expect({ ok, total }).toEqual({ ok: true, total: 2 })
    const sessions = [(await admin('GET', `/api/admin/sessions/${undated.id}`)).session, (await admin('GET', `/api/admin/sessions/${session.id}`)).session]
    // The sessions without a start first, and the set as the session gives it.
    expect(sets).toEqual(
      sessions.map(({ sets: [set], id, title, start, status, announced, takeover, assignees }) => ({
        ...set,
        session: { id, title, start, status, announced, takeover, assignees },
      })),
    )
    expect(sets[1]).toMatchObject({
      status: 'cancelled',
      soundcloudTrack: { url: 'https://soundcloud.com/parking/a-set' },
      session: {
        title: 'LES ONDES TAKEOVER',
        start: '2026-01-10T21:00:00-05:00',
        status: 'planned',
        announced: false,
        takeover: { id: ondes, name: 'Les Ondes' },
        assignees: [{ id: louis.id, email: 'louis@example.com' }],
      },
    })
    expect(sets[0].session).toMatchObject({ start: null, assignees: [] })

    for (const listed of sets) expect(await admin('GET', `/api/admin/sets/${listed.id.toUpperCase()}`)).toEqual({ ok: true, set: listed })
  })

  it('takes a status, or several', async () => {
    const ana = await createArtist('Ana')
    const session = await createSession(DAY(10), [set([ana]), set([ana]), set([ana])])
    const [planned, done, cancelled] = session.sets.map(({ id }) => id)
    await admin('PUT', `/api/admin/sets/${done}/status`, { status: 'done' })
    await admin('PUT', `/api/admin/sets/${cancelled}/status`, { status: 'cancelled' })
    expect(await teamIds('?status=done')).toEqual([done])
    expect(await teamIds('?status=planned&status=cancelled')).toEqual([planned, cancelled])
  })

  it('leaves out the sets of the sessions without a start from a time range', async () => {
    const ana = await createArtist('Ana')
    await createSession(null, [set([ana])])
    const dated = await createSession(DAY(10), [set([ana])])
    expect(await teamIds(`?from=${encodeURIComponent(DAY(1))}`)).toEqual([dated.sets[0].id])
    expect(await teamIds(`?to=${encodeURIComponent(DAY(20))}`)).toEqual([dated.sets[0].id])
  })

  it('fails with 404 for a set that does not exist', async () => {
    for (const id of [NOBODY, 'not-a-uuid']) {
      const response = await app.inject({ method: 'GET', url: `/api/admin/sets/${id}`, cookies: await sessionCookies() })
      expect(response.statusCode, id).toBe(404)
      expect(response.json()).toEqual({ ok: false, error: 'No such set' })
    }
  })
})

describe('the lists of sets, the team\'s and the public\'s', () => {
  it('have the sets of the sessions without a start first, the most recently added first, then the most recent session first, each session\'s sets in their order', async () => {
    const ana = await createArtist('Ana')
    const older = await createSession(DAY(10), [set([ana]), set([ana])], { announced: true })
    const undated = await createSession(null, [set([ana])])
    const newer = await createSession(DAY(20), [set([ana])], { announced: true })
    const undatedLater = await createSession(null, [set([ana])])
    // A cancelled session can start when another one does, and is then after it when it was added before it.
    const alongside = await createSession(DAY(1), [set([ana])], { announced: true })
    await admin('PUT', `/api/admin/sessions/${alongside.id}/status`, { status: 'cancelled' })
    await admin('PATCH', `/api/admin/sessions/${alongside.id}`, { start: DAY(10) })
    // Moving a set among its session's sets moves it in the lists.
    await admin('PUT', `/api/admin/sets/${older.sets[1].id}/position`, { position: 0 })

    const dated = [newer.sets[0].id, alongside.sets[0].id, older.sets[1].id, older.sets[0].id]
    expect(await teamIds()).toEqual([undatedLater.sets[0].id, undated.sets[0].id, ...dated])
    expect(await publicIds()).toEqual(dated)
  })

  it('take filters, which the sets have to match all of', async () => {
    const [ana, brume, cyan] = [await createArtist('Ana'), await createArtist('Brume'), await createArtist('Cyan')]
    const ondes = await createCollective('Les Ondes', [ana])
    const takeover = await createSession(
      DAY(20),
      [
        // Only a track, which counts as recorded.
        set([ana, brume], { genres: ['techno', 'house'], soundcloudTrack: 'https://soundcloud.com/parking/a-set' }),
        set([cyan], { genres: ['ambient'], youtubeVideo: 'dQw4w9WgXcQ' }),
      ],
      { type: 'takeover', takeover: ondes, announced: true },
    )
    const [both, filmed] = takeover.sets.map(({ id }) => id)
    const other = await createSession(DAY(10), [set([brume], { genres: ['house'] }), set([cyan])], { announced: true })
    const [house, cancelled] = other.sets.map(({ id }) => id)
    await admin('PUT', `/api/admin/sets/${cancelled}/status`, { status: 'cancelled' })
    // Staff picks, though neither has both a track and a video, as when they've lost one since.
    await database.db.update(sets).set({ staffPick: true }).where(inArray(sets.id, [filmed, cancelled]))

    for (const [query, ids] of [
      [`?artist=${brume}`, [both, house]],
      // Whatever the case of their ids.
      [`?artist=${brume.toUpperCase()}`, [both, house]],
      [`?takeover=${ondes}`, [both, filmed]],
      [`?artist=${brume}&takeover=${ondes}`, [both]],
      ['?genre=house', [both, house]],
      ['?genre=ambient&genre=techno', [both, filmed]],
      ['?recorded=true', [both, filmed]],
      ['?recorded=false', [house, cancelled]],
      ['?recorded=false&genre=house', [house]],
      ['?staffPick=true', [filmed, cancelled]],
      ['?staffPick=false', [both, house]],
      ['?staffPick=true&recorded=true', [filmed]],
      // From `from`, included, to `to`, excluded, by their session's start.
      [`?from=${encodeURIComponent(DAY(10))}&to=${encodeURIComponent(DAY(20))}`, [house, cancelled]],
      [`?from=${encodeURIComponent('2026-01-10T21:01-05:00')}`, [both, filmed]],
      // There are no such artists or collectives.
      [`?artist=${NOBODY}`, []],
      ['?artist=not-a-uuid', []],
      [`?takeover=${NOBODY}`, []],
      ['?takeover=not-a-uuid', []],
    ] as const) {
      expect(await teamIds(query), query).toEqual(ids)
      expect(await publicIds(query), query).toEqual(ids)
    }
    expect(await publicIds('?cancelled=true')).toEqual([cancelled])
    expect(await publicIds('?cancelled=false')).toEqual([both, filmed, house])
  })

  it('have the unlisted sets in the team one only, which takes a filter for them', async () => {
    const ana = await createArtist('Ana')
    const { sets: added } = await createSession(DAY(10), [set([ana]), set([ana])], { announced: true })
    const [unlisted, listed] = added.map(({ id }) => id)
    await admin('PUT', `/api/admin/sets/${unlisted}/unlisted`, { unlisted: true })
    expect(await teamIds()).toEqual([unlisted, listed])
    expect(await teamIds('?unlisted=true')).toEqual([unlisted])
    expect(await teamIds('?unlisted=false')).toEqual([listed])
    // Which the public one ignores.
    for (const query of ['', '?unlisted=true', '?unlisted=false']) expect(await publicIds(query), query).toEqual([listed])
  })

  it('only have the public sets in the public one', async () => {
    const ana = await createArtist('Ana')
    const hidden = await createSession(DAY(20), [set([ana], { soundcloudTrack: 'https://soundcloud.com/parking/hidden', youtubeVideo: 'dQw4w9WgXcQ' })])
    const event = await createSession(DAY(10), [set([ana])], { announced: true })
    expect(await teamIds()).toEqual([hidden.sets[0].id, event.sets[0].id])
    expect(await publicIds()).toEqual([event.sets[0].id])
    expect(await publicIds(`?artist=${ana}`)).toEqual([event.sets[0].id])
    // A staff pick too, until its session is announced.
    await admin('PUT', `/api/admin/sets/${hidden.sets[0].id}/staff-pick`, { staffPick: true })
    expect(await teamIds('?staffPick=true')).toEqual([hidden.sets[0].id])
    expect(await publicIds('?staffPick=true')).toEqual([])
    await admin('PUT', `/api/admin/sessions/${hidden.id}/announced`, { announced: true })
    expect(await publicIds('?staffPick=true')).toEqual([hidden.sets[0].id])
  })
})
