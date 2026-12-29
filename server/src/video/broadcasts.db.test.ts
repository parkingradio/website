import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import fastifyCookie from '@fastify/cookie'
import { sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { useZodSchemas } from '../api/schemas.js'
import { multipartBody } from '../api/test-multipart.js'
import { artistsStore } from '../artists/store.js'
import { NO_PHOTOS } from '../artists/test-photos.js'
import { collectivesStore } from '../collectives/store.js'
import { artists, collectives, users } from '../db/schema.js'
import { testDatabase } from '../db/test-database.js'
import type { TestDatabase } from '../db/test-database.js'
import { eventsRoutes } from '../events/routes.js'
import { eventsStore } from '../events/store.js'
import { sessionsRoutes } from '../sessions/routes.js'
import { sessionsStore } from '../sessions/store.js'
import type { SessionsStore } from '../sessions/store.js'
import { TEST_ADMIN, acceptSessions, sessionCookies } from '../team/test-sessions.js'
import { broadcastRoutes } from './broadcast-routes.js'
import type { GoogleLogin } from './google-login.js'
import { GoogleRefused, GoogleUnavailable, YouTubeRefused } from './google.js'
import type { YouTube } from './youtube.js'

// Sets' broadcasts (see "Broadcasts" in docs/design/server/video.md), against a real database, with a YouTube of their own:
// creating one, taking it off its set, and its becoming the set's video once it has started, which only then is public.
// What's sent to YouTube is tested in youtube.test.ts, and finding out that they have started in reads.test.ts.

const createBroadcast = vi.fn<YouTube['createBroadcast']>()
const accessToken = vi.fn<GoogleLogin['accessToken']>()
const saved = vi.fn<GoogleLogin['saved']>()
const LOGIN = { login: {}, client: null } as Awaited<ReturnType<GoogleLogin['saved']>>

let database: TestDatabase
let store: SessionsStore
// The server in production, and in another environment.
let app: FastifyInstance
let testApp: FastifyInstance
let resident: string
const logs: string[] = []
// An artist with links, and one without.
let ana: string
let brume: string

async function buildApp(environment: string) {
  const app = Fastify({ logger: { stream: { write: (line: string) => logs.push(line) } } })
  useZodSchemas(app)
  await app.register(fastifyCookie)
  acceptSessions(app, { [resident]: 'resident' })
  await app.register(sessionsRoutes, { store, photos: NO_PHOTOS, resolveTrack: async (link) => `track:${link}` })
  await app.register(eventsRoutes, { store: eventsStore(database.db), photos: NO_PHOTOS })
  await app.register(broadcastRoutes, {
    youtube: { createBroadcast },
    login: { accessToken, saved },
    sessions: store,
    artists: artistsStore(database.db),
    collectives: collectivesStore(database.db),
    environment,
  })
  return app
}

beforeAll(async () => {
  process.env.JWT_SECRET = 'test-secret'
  database = await testDatabase()
  store = sessionsStore(database.db)
  ;[{ id: resident }] = await database.db.insert(users).values({ email: 'resident@example.com', passwordHash: 'hash', role: 'resident' }).returning({ id: users.id })
  const profile = { country: '' as const, city: '', genres: [], bio: '', phone: '' }
  ;[{ id: ana }, { id: brume }] = await database.db
    .insert(artists)
    .values([{ name: 'Ana', links: { soundcloud: 'ana' }, ...profile }, { name: 'Brume', links: {}, ...profile }])
    .returning({ id: artists.id })
  app = await buildApp('production')
  testApp = await buildApp('test')
})

afterAll(async () => {
  await app?.close()
  await testApp?.close()
  await database?.drop()
})

let created = 0
beforeEach(async () => {
  await database.db.execute(sql`truncate sessions cascade`)
  createBroadcast.mockReset().mockImplementation(async () => `broadcast${String(++created).padStart(2, '0')}`)
  accessToken.mockReset().mockResolvedValue({ token: 'the-access-token', uploadsPlaylistId: 'UU' })
  saved.mockReset().mockResolvedValue(LOGIN)
  logs.length = 0
})

type Set = { id: string; youtubeVideo: { id: string } | null; youtubeBroadcast: { id: string; url: string } | null; updatedBy: string | null; updatedAt: string | null }
type Session = { id: string; sets: Set[] }

async function send(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object, { on = app, as = TEST_ADMIN } = {}) {
  const response = await on.inject({ method, url, payload, cookies: await sessionCookies(as) })
  return { status: response.statusCode, body: response.json() }
}

// Adds a session with a set of Ana's and Brume's, or `sets`, announced when it has a start.
const START = '2990-01-10T21:00-05:00'
async function addSession({ sets = 1, set = {}, ...fields }: { sets?: number; set?: object; [field: string]: unknown } = {}): Promise<Session> {
  const newSet = { performers: [{ id: ana }, { id: brume }], durationMinutes: 60, performanceTypes: [], otherPerformanceType: '', genres: [], soundcloudTrack: null, youtubeVideo: null, applications: [], ...set }
  const session = { start: START, durationMinutes: 120, type: 'guest-mixes', takeover: null, application: null, name: '', raEvent: null, description: '', assignees: [], ...fields, sets: Array(sets).fill(newSet) }
  const response = await app.inject({ method: 'POST', url: '/api/admin/sessions', ...multipartBody({ session: JSON.stringify(session) }), cookies: await sessionCookies() })
  expect(response.statusCode, response.body).toBe(200)
  const added: Session = response.json().session
  if (session.start) expect((await send('PUT', `/api/admin/sessions/${added.id}/announced`, { announced: true })).status).toBe(200)
  return added
}

const TEXT = { title: 'ANA & BRUME', description: 'Une description' }
const broadcastUrl = (id: string) => `/api/admin/sets/${id}/youtube-broadcast`
const create = (id: string, options?: Parameters<typeof send>[3]) => send('POST', broadcastUrl(id), TEXT, options)
const setWithId = async (id: string): Promise<Set> => (await send('GET', `/api/admin/sets/${id}`)).body.set
const watch = (id: string) => ({ id, url: `https://www.youtube.com/watch?v=${id}` })

describe("the draft of a set's broadcast", () => {
  it("has its text, and who has no links, without asking Google whether the login works", async () => {
    const [{ id: collective }] = await database.db
      .insert(collectives)
      .values({ name: 'Haute Rive', country: '', city: '', description: '', links: {}, phone: '' })
      .returning({ id: collectives.id })
    const { sets } = await addSession({ type: 'takeover', takeover: collective })

    const { status, body } = await send('GET', `${broadcastUrl(sets[0].id)}/draft`)

    expect(status).toBe(200)
    expect(body.title).toBe('ANA & BRUME | HAUTE RIVE TAKEOVER @ parking.radio | 2990.01.10')
    expect(body.description).toMatch(/^ANA\n• https:\/\/soundcloud\.com\/ana\n\nBRUME\n\nHAUTE RIVE\n\nPARKING\n/)
    expect(body.withoutLinks).toEqual(['Brume', 'Haute Rive'])
    expect(accessToken).not.toHaveBeenCalled()
  })

  it("can't be had while the channel isn't connected, nor for a set that can't have one", async () => {
    const { sets } = await addSession()
    saved.mockResolvedValue({ ...LOGIN, login: null })
    expect(await send('GET', `${broadcastUrl(sets[0].id)}/draft`)).toMatchObject({ status: 409, body: { error: 'The YouTube channel is not connected' } })

    const undated = await addSession({ start: null })
    expect(await send('GET', `${broadcastUrl(undated.sets[0].id)}/draft`)).toMatchObject({ status: 409, body: { error: 'The session has no start' } })
  })
})

describe("creating a set's broadcast", () => {
  it("gives it to the set, as a change, but not as its video", async () => {
    const { sets } = await addSession()

    const { status, body } = await create(sets[0].id)

    expect(status).toBe(200)
    const { id } = body.session.sets[0].youtubeBroadcast
    expect(body.session.sets[0]).toMatchObject({ youtubeBroadcast: watch(id), youtubeVideo: null, updatedBy: TEST_ADMIN.email })
    expect(createBroadcast).toHaveBeenCalledExactlyOnceWith('the-access-token', { ...TEXT, start: new Date(START), privacy: 'public' })
  })

  it("is only public in production", async () => {
    const { sets } = await addSession()
    await create(sets[0].id, { on: testApp })
    expect(createBroadcast.mock.calls[0][1].privacy).toBe('unlisted')
  })

  it('schedules it in a minute once the session has started', async () => {
    const { sets } = await addSession({ start: '2020-01-10T21:00-05:00' })
    const before = Date.now()
    await create(sets[0].id)
    const start = createBroadcast.mock.calls[0][1].start.getTime()
    expect(start).toBeGreaterThanOrEqual(before + 60_000)
    expect(start).toBeLessThan(before + 90_000)
  })

  it.each([
    ["isn't planned", {}, async (id: string) => void (await send('PUT', `/api/admin/sets/${id}/status`, { status: 'cancelled' })), 'Only a planned set can have a broadcast created'],
    ['has a video', { set: { youtubeVideo: 'dQw4w9WgXcQ' } }, async () => {}, 'This set already has a YouTube video'],
    ['has a broadcast', {}, async (id: string) => void (await create(id)), 'This set already has a broadcast'],
    ["is in a session without a start", { start: null }, async () => {}, 'The session has no start'],
  ])('is refused for a set that %s, without asking YouTube', async (_, fields, prepare, error) => {
    const { sets } = await addSession(fields)
    await prepare(sets[0].id)
    createBroadcast.mockClear()

    expect(await create(sets[0].id)).toMatchObject({ status: 409, body: { error, session: null, set: null } })
    expect(createBroadcast).not.toHaveBeenCalled()
  })

  it('refuses a title or a description that YouTube would', async () => {
    const { sets } = await addSession()
    for (const fields of [{ title: ' ' }, { title: 'a'.repeat(101) }, { title: 'A < B' }, { description: 'a'.repeat(5001) }, { description: '<3' }]) {
      expect((await send('POST', broadcastUrl(sets[0].id), { ...TEXT, ...fields })).status).toBe(400)
    }
    expect(createBroadcast).not.toHaveBeenCalled()
  })

  it("is refused to a resident whom the set's session isn't assigned to, like its draft and taking it off", async () => {
    const as = { id: resident, email: 'resident@example.com', sessionVersion: 0 }
    const { sets } = await addSession()
    expect((await create(sets[0].id, { as })).status).toBe(403)
    expect((await send('GET', `${broadcastUrl(sets[0].id)}/draft`, undefined, { as })).status).toBe(403)
    expect((await send('DELETE', broadcastUrl(sets[0].id), undefined, { as })).status).toBe(403)
    expect(createBroadcast).not.toHaveBeenCalled()

    const theirs = await addSession({ start: '2990-01-11T21:00-05:00', assignees: [resident] })
    expect((await create(theirs.sets[0].id, { as })).status).toBe(200)
  })

  it('creates a single one for two requests at once', async () => {
    const { sets } = await addSession()
    const answers = await Promise.all([create(sets[0].id), create(sets[0].id)])
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(createBroadcast).toHaveBeenCalledOnce()
  })

  it.each([
    ['YouTube refuses', 400, new YouTubeRefused("The YouTube channel isn't allowed to stream live", 'liveStreamingNotEnabled')],
    ["YouTube can't be reached", 503, new GoogleUnavailable('Google cannot be reached: ETIMEDOUT')],
  ])('fails with a 4xx only when this request created nothing: %s, %i', async (_, status, error) => {
    const { sets } = await addSession()
    createBroadcast.mockRejectedValue(error)
    expect((await create(sets[0].id)).status).toBe(status)
    expect((await setWithId(sets[0].id)).youtubeBroadcast).toBeNull()
  })

  it("fails with 409 when the login doesn't work anymore, or was disconnected", async () => {
    const { sets } = await addSession()
    accessToken.mockRejectedValueOnce(new GoogleRefused('Google ended the login', 'invalid_grant'))
    expect(await create(sets[0].id)).toMatchObject({ status: 409, body: { error: 'Google ended the login' } })
    accessToken.mockResolvedValueOnce(null)
    expect(await create(sets[0].id)).toMatchObject({ status: 409, body: { error: 'The YouTube channel is not connected' } })
  })

  it.each([
    ['deleted', (id: string) => send('DELETE', `/api/admin/sets/${id}`)],
    ['given a video', (id: string) => send('PATCH', `/api/admin/sets/${id}`, { youtubeVideo: 'dQw4w9WgXcQ' })],
  ])("gives the broadcast, with a 503, and logs it, when it can't be saved since the set was %s meanwhile", async (_, change) => {
    const { sets } = await addSession({ sets: 2 })
    createBroadcast.mockImplementation(async () => {
      expect((await change(sets[0].id)).status).toBe(200)
      return 'broadcastXY'
    })
    const { status, body } = await create(sets[0].id)
    expect(status).toBe(503)
    expect(body.youtubeBroadcast).toEqual(watch('broadcastXY'))
    const logged = logs.map((line) => JSON.parse(line)).filter(({ level }) => level === 50)
    expect(logged).toEqual([expect.objectContaining({ setId: sets[0].id, videoId: 'broadcastXY' })])
  })

  it('still gives it to a set that was cancelled meanwhile, so that the team keeps track of it', async () => {
    const { sets } = await addSession()
    createBroadcast.mockImplementation(async () => {
      await send('PUT', `/api/admin/sets/${sets[0].id}/status`, { status: 'cancelled' })
      return 'broadcastXY'
    })
    expect((await create(sets[0].id)).status).toBe(200)
    expect(await setWithId(sets[0].id)).toMatchObject({ status: 'cancelled', youtubeBroadcast: watch('broadcastXY') })
  })
})

describe("a set's broadcast", () => {
  // A set with a broadcast, by their ids.
  async function setWithBroadcast(fields?: Parameters<typeof addSession>[0]) {
    const session = await addSession(fields)
    const set = session.sets[0].id
    return { session: session.id, set, broadcast: (await create(set)).body.session.sets[0].youtubeBroadcast.id as string }
  }

  it("becomes the set's video once it has started, which only then is public, without counting as a change", async () => {
    const { session, set, broadcast } = await setWithBroadcast()
    const everythingPublic = async () => {
      const urls = ['/api/events', `/api/events?from=${encodeURIComponent('2990-01-01T00:00-05:00')}`, '/api/sets', '/api/sets?recorded=true', `/api/sets/${set}`]
      return (await Promise.all(urls.map(async (url) => (await app.inject({ url })).body))).join('\n')
    }
    const recorded = async (list: string) => ((await send('GET', `${list}?recorded=true`)).body.sets as Set[]).map(({ id }) => id)
    const before = await setWithId(set)
    expect(await everythingPublic()).toContain(session)
    expect(await everythingPublic()).not.toMatch(/broadcast/i)
    expect([await recorded('/api/sets'), await recorded('/api/admin/sets')]).toEqual([[], []])
    expect(await store.pendingBroadcasts(25)).toEqual([broadcast])

    expect(await store.startBroadcasts([broadcast, 'anotherOne1'])).toEqual([{ setId: set, videoId: broadcast, given: true }])

    expect(await setWithId(set)).toEqual({ ...before, youtubeVideo: watch(broadcast), youtubeBroadcast: null })
    expect(await everythingPublic()).toContain(broadcast)
    expect([await recorded('/api/sets'), await recorded('/api/admin/sets')]).toEqual([[set], [set]])
    expect(await store.pendingBroadcasts(25)).toEqual([])
  })

  it("is dropped when it starts once it's another set's video, whose it stays", async () => {
    const { set, broadcast } = await setWithBroadcast({ sets: 2 })
    const other = ((await send('GET', '/api/admin/sets')).body.sets as Set[]).find(({ id }) => id !== set)!.id
    expect((await send('PATCH', `/api/admin/sets/${other}`, { youtubeVideo: broadcast })).status).toBe(200)

    expect(await store.startBroadcasts([broadcast])).toEqual([{ setId: set, videoId: broadcast, given: false }])

    expect(await setWithId(set)).toMatchObject({ youtubeVideo: null, youtubeBroadcast: null })
    expect(await setWithId(other)).toMatchObject({ youtubeVideo: watch(broadcast) })
  })

  it('is dropped once the set is given a video by hand, but not by any other change', async () => {
    const { set, broadcast } = await setWithBroadcast()
    await send('PATCH', `/api/admin/sets/${set}`, { durationMinutes: 45, youtubeVideo: null })
    expect((await setWithId(set)).youtubeBroadcast).toEqual(watch(broadcast))

    await send('PATCH', `/api/admin/sets/${set}`, { youtubeVideo: 'dQw4w9WgXcQ' })
    expect(await setWithId(set)).toMatchObject({ youtubeVideo: watch('dQw4w9WgXcQ'), youtubeBroadcast: null })
    expect(await store.startBroadcasts([broadcast])).toEqual([])
  })

  it("is hidden by the video of a set that has both, as an older image can leave it, which it leaves once it starts", async () => {
    const { set, broadcast } = await setWithBroadcast()
    await database.db.execute(sql`update sets set youtube_video_id = 'dQw4w9WgXcQ' where id = ${set}`)
    expect(await setWithId(set)).toMatchObject({ youtubeVideo: watch('dQw4w9WgXcQ'), youtubeBroadcast: null })
    expect(await store.startBroadcasts([broadcast])).toEqual([{ setId: set, videoId: broadcast, given: false }])
    expect(await setWithId(set)).toMatchObject({ youtubeVideo: watch('dQw4w9WgXcQ'), youtubeBroadcast: null })
  })

  it('is taken off the set, but not the video it has become', async () => {
    const { set, broadcast } = await setWithBroadcast()
    expect(await send('DELETE', broadcastUrl(set))).toMatchObject({ status: 200, body: { session: { sets: [{ youtubeBroadcast: null }] } } })
    expect(await store.startBroadcasts([broadcast])).toEqual([])

    const again = (await create(set)).body.session.sets[0].youtubeBroadcast.id
    await store.startBroadcasts([again])
    expect((await send('DELETE', broadcastUrl(set))).status).toBe(200)
    expect((await setWithId(set)).youtubeVideo).toEqual(watch(again))
  })

  it("is asked about while there's room, those of the latest sessions first", async () => {
    const early = await setWithBroadcast({ start: '2990-01-01T21:00-05:00' })
    const late = await setWithBroadcast({ start: '2990-01-03T21:00-05:00' })
    const between = await setWithBroadcast({ start: '2990-01-02T21:00-05:00' })
    expect(await store.pendingBroadcasts(25)).toEqual([late.broadcast, between.broadcast, early.broadcast])
    expect(await store.pendingBroadcasts(2)).toEqual([late.broadcast, between.broadcast])
  })
})
