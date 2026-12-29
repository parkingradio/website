import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import fastifyCookie from '@fastify/cookie'
import { sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { useZodSchemas } from '../api/schemas.js'
import { multipartBody } from '../api/test-multipart.js'
import { artistsStore } from '../artists/store.js'
import { NO_PHOTOS } from '../images/test-photos.js'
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
// creating one, deleting it, what a set that has one can't do, and its becoming the set's video once it has started, which
// only then is public.
// What's sent to YouTube is tested in youtube.test.ts, and finding out that they have started in reads.test.ts.

const createBroadcast = vi.fn<YouTube['createBroadcast']>()
const deleteBroadcast = vi.fn<YouTube['deleteBroadcast']>()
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
    youtube: { createBroadcast, deleteBroadcast },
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
  deleteBroadcast.mockReset().mockResolvedValue('deleted')
  accessToken.mockReset().mockResolvedValue({ token: 'the-access-token', uploadsPlaylistId: 'UU' })
  saved.mockReset().mockResolvedValue(LOGIN)
  logs.length = 0
})

type Set = { id: string; youtubeVideo: { id: string } | null; youtubeBroadcast: { id: string; url: string } | null; updatedBy: string | null; updatedAt: string | null }
type Session = { id: string; status: string; sets: Set[] }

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

// Its start isn't the session's.
const FIELDS = { title: 'ANA & BRUME', description: 'Une description', start: '2990-01-10T21:30-05:00', latency: 'low', dvr: false }
const broadcastUrl = (id: string) => `/api/admin/sets/${id}/youtube-broadcast`
// Deletes the broadcast of the set `id`, the one it has unless it's another one, `broadcast`.
async function remove(id: string, broadcast?: string, options?: Parameters<typeof send>[3]) {
  return send('DELETE', `${broadcastUrl(id)}/${broadcast ?? (await setWithId(id)).youtubeBroadcast!.id}`, undefined, options)
}
const create = (id: string, options?: Parameters<typeof send>[3]) => send('POST', broadcastUrl(id), FIELDS, options)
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
    expect(body).toMatchObject({ latency: 'normal', dvr: true })
    expect(accessToken).not.toHaveBeenCalled()
  })

  it("starts once the sets before it have lasted, cancelled ones included, with the day the session starts in its title", async () => {
    const { sets } = await addSession({ sets: 3, set: { durationMinutes: 100 }, start: '2990-07-10T21:00-04:00', durationMinutes: 300 })
    await send('PUT', `/api/admin/sets/${sets[0].id}/status`, { status: 'cancelled' })
    const drafts = await Promise.all([sets[1], sets[2]].map(async ({ id }) => (await send('GET', `${broadcastUrl(id)}/draft`)).body))
    expect(drafts.map(({ start }) => start)).toEqual(['2990-07-10T22:40:00-04:00', '2990-07-11T00:20:00-04:00'])
    expect(drafts[1].title).toBe('ANA & BRUME | parking.radio | 2990.07.10')
  })

  it("starts soon once the set's planned time has passed", async () => {
    const { sets } = await addSession({ start: '2020-01-10T21:00-05:00' })
    const before = Date.now()
    const start = Date.parse((await send('GET', `${broadcastUrl(sets[0].id)}/draft`)).body.start)
    expect(start).toBeGreaterThan(before)
    expect(start).toBeLessThanOrEqual(Date.now() + 5 * 60_000)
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
    expect(createBroadcast).toHaveBeenCalledExactlyOnceWith('the-access-token', { ...FIELDS, start: new Date(FIELDS.start), privacy: 'public' })
  })

  it("is only public in production", async () => {
    const { sets } = await addSession()
    await create(sets[0].id, { on: testApp })
    expect(createBroadcast.mock.calls[0][1].privacy).toBe('unlisted')
  })

  it('schedules it in a minute when its start has passed', async () => {
    const { sets } = await addSession()
    const before = Date.now()
    expect((await send('POST', broadcastUrl(sets[0].id), { ...FIELDS, start: '2020-01-10T21:00-05:00' })).status).toBe(200)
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

  it('refuses a title, a description or a latency that YouTube would, needs its start, in Québec time, and its settings, and refuses the others', async () => {
    const { sets } = await addSession()
    for (const fields of [{ title: ' ' }, { title: 'a'.repeat(101) }, { title: 'A < B' }, { description: 'a'.repeat(5001) }, { description: '<3' }, { start: undefined }, { start: null }, { start: '2990-01-10T21:00Z' }, { start: '2990-01-10T21:00-04:00' }, { latency: 'none' }, { latency: undefined }, { dvr: undefined }, { privacy: 'public' }]) {
      expect((await send('POST', broadcastUrl(sets[0].id), { ...FIELDS, ...fields })).status).toBe(400)
    }
    expect(createBroadcast).not.toHaveBeenCalled()
  })

  it("is refused to a resident whom the set's session isn't assigned to, like its draft and deleting it", async () => {
    const as = { id: resident, email: 'resident@example.com', sessionVersion: 0 }
    const { sets } = await addSession()
    expect((await create(sets[0].id, { as })).status).toBe(403)
    expect((await send('GET', `${broadcastUrl(sets[0].id)}/draft`, undefined, { as })).status).toBe(403)
    await create(sets[0].id)
    createBroadcast.mockClear()
    expect((await remove(sets[0].id, undefined, { as })).status).toBe(403)
    expect(createBroadcast).not.toHaveBeenCalled()
    expect(deleteBroadcast).not.toHaveBeenCalled()

    const theirs = await addSession({ start: '2990-01-11T21:00-05:00', assignees: [resident] })
    expect((await create(theirs.sets[0].id, { as })).status).toBe(200)
    expect((await remove(theirs.sets[0].id, undefined, { as })).status).toBe(200)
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

// A set with a broadcast, by their ids.
async function setWithBroadcast(fields?: Parameters<typeof addSession>[0]) {
  const session = await addSession(fields)
  const set = session.sets[0].id
  return { session: session.id, set, broadcast: (await create(set)).body.session.sets[0].youtubeBroadcast.id as string }
}

describe("deleting a set's broadcast", () => {
  it('deletes it on YouTube, then takes it off the set, as a change, after which another one can be created', async () => {
    const { set, broadcast } = await setWithBroadcast()
    await database.db.execute(sql`update sets set updated_by = null`)

    expect(await remove(set)).toMatchObject({ status: 200, body: { session: { sets: [{ youtubeBroadcast: null, youtubeVideo: null, updatedBy: TEST_ADMIN.email }] } } })

    expect(deleteBroadcast).toHaveBeenCalledExactlyOnceWith('the-access-token', broadcast)
    expect((await create(set)).status).toBe(200)
  })

  it("never takes off one whose live has started, which YouTube then keeps, and which becomes the set's video", async () => {
    const { set, broadcast } = await setWithBroadcast()
    deleteBroadcast.mockResolvedValue('started')

    expect(await remove(set)).toMatchObject({ status: 409, body: { error: expect.stringMatching(/^The live has started/), session: null, set: null } })

    expect((await setWithId(set)).youtubeBroadcast).toEqual(watch(broadcast))
    await store.startBroadcasts([broadcast])
    expect((await setWithId(set)).youtubeVideo).toEqual(watch(broadcast))
  })

  it("only deletes the one it's asked about: not another one that the set has by then, nor its video, which it has become", async () => {
    const { set, broadcast: first } = await setWithBroadcast()
    await remove(set)
    const second = (await create(set)).body.session.sets[0].youtubeBroadcast.id
    deleteBroadcast.mockClear()
    const changed = { status: 409, body: { error: expect.stringMatching(/^The set has another live by now/), session: null, set: null } }

    expect(await remove(set, first)).toMatchObject(changed)
    expect((await setWithId(set)).youtubeBroadcast).toEqual(watch(second))

    await store.startBroadcasts([second])
    expect(await remove(set, second)).toMatchObject(changed)
    expect((await setWithId(set)).youtubeVideo).toEqual(watch(second))
    expect(deleteBroadcast).not.toHaveBeenCalled()
  })

  it("does nothing once the set has none, e.g. since an earlier request, whose answer was lost, deleted it", async () => {
    const { set, broadcast } = await setWithBroadcast()
    await remove(set)
    const before = await setWithId(set)
    expect((await remove(set, broadcast)).status).toBe(200)
    expect(deleteBroadcast).toHaveBeenCalledOnce()
    expect(await setWithId(set)).toEqual(before)
  })

  it("takes off one that YouTube doesn't have, warning of it, since another channel can", async () => {
    const { set, broadcast } = await setWithBroadcast()
    deleteBroadcast.mockResolvedValue('gone')
    expect(await remove(set)).toMatchObject({ status: 200, body: { session: { sets: [{ youtubeBroadcast: null }] } } })
    const warned = logs.map((line) => JSON.parse(line)).filter(({ level }) => level === 40)
    expect(warned).toEqual([expect.objectContaining({ setId: set, videoId: broadcast })])
  })

  it.each([
    ['YouTube refuses', 400, () => deleteBroadcast.mockRejectedValueOnce(new YouTubeRefused("YouTube doesn't let it", 'liveBroadcastDeletionNotAllowed'))],
    ["YouTube can't be reached", 503, () => deleteBroadcast.mockRejectedValueOnce(new GoogleUnavailable("YouTube doesn't let it"))],
    ["the login doesn't work anymore", 409, () => accessToken.mockRejectedValueOnce(new GoogleRefused("YouTube doesn't let it", 'invalid_grant'))],
  ])('leaves it to the set, saying why, when %s: %i', async (_, status, fail) => {
    const { set, broadcast } = await setWithBroadcast()
    fail()
    expect(await remove(set)).toMatchObject({ status, body: { ok: false, error: "YouTube doesn't let it" } })
    expect((await setWithId(set)).youtubeBroadcast).toEqual(watch(broadcast))
    expect((await remove(set)).status).toBe(200)
  })

  it("can be tried again when the set can't be saved once it's deleted on YouTube", async () => {
    const { set, broadcast } = await setWithBroadcast()
    const removeBroadcast = vi.spyOn(store, 'removeBroadcast').mockRejectedValueOnce(new Error('The database is down'))
    expect((await remove(set)).status).toBe(500)
    expect((await setWithId(set)).youtubeBroadcast).toEqual(watch(broadcast))

    expect((await remove(set)).status).toBe(200)
    expect((await setWithId(set)).youtubeBroadcast).toBeNull()
    removeBroadcast.mockRestore()
  })

  it("only takes that broadcast off, not another one that the set has by then, without holding the sessions' lock meanwhile", async () => {
    const { set } = await setWithBroadcast()
    deleteBroadcast.mockImplementation(async () => {
      expect((await send('PATCH', `/api/admin/sets/${set}`, { durationMinutes: 45 })).status).toBe(200)
      await database.db.execute(sql`update sets set youtube_broadcast_id = 'anotherOne1' where id = ${set}`)
      return 'deleted'
    })
    expect(await remove(set)).toMatchObject({ status: 200, body: { session: { sets: [{ durationMinutes: 45, youtubeBroadcast: watch('anotherOne1') }] } } })
  })

  it('takes its turn with the creations', async () => {
    const { set, broadcast } = await setWithBroadcast({ sets: 2 })
    const other = ((await send('GET', '/api/admin/sets')).body.sets as Set[]).find(({ id }) => id !== set)!.id
    const calls: string[] = []
    const call = <T>(name: string, answer: T) => async () => {
      calls.push(`${name} starts`)
      await new Promise((resolve) => setTimeout(resolve, 50))
      calls.push(`${name} ends`)
      return answer
    }
    createBroadcast.mockImplementation(call('creation', 'broadcastXY'))
    deleteBroadcast.mockImplementation(call('deletion', 'deleted' as const))

    await Promise.all([remove(set, broadcast), create(other), remove(set, broadcast)])

    expect(calls).toHaveLength(4)
    expect([calls[0].split(' ')[0], calls[2].split(' ')[0]]).toEqual([calls[1].split(' ')[0], calls[3].split(' ')[0]])
  })
})

describe("a set's broadcast, before it starts", () => {
  it("can't be given to another set as its video, whether that one is added, alone or with its session, or changed", async () => {
    const { session, set, broadcast } = await setWithBroadcast({ sets: 2 })
    const taken = { status: 409, body: { error: "This YouTube video is another set's", session: { id: session }, set: { id: set } } }
    const newSet = { performers: [{ id: ana }], durationMinutes: 60, performanceTypes: [], otherPerformanceType: '', genres: [], soundcloudTrack: null, youtubeVideo: watch(broadcast).url, applications: [] }
    const other = ((await send('GET', '/api/admin/sets')).body.sets as Set[]).find(({ id }) => id !== set)!.id

    expect(await send('POST', `/api/admin/sessions/${session}/sets`, newSet)).toMatchObject(taken)
    expect(await send('PATCH', `/api/admin/sets/${other}`, { youtubeVideo: watch(broadcast).url })).toMatchObject(taken)
    const fields = { start: null, durationMinutes: 60, type: 'guest-mixes', takeover: null, application: null, name: '', raEvent: null, description: '', assignees: [], sets: [newSet] }
    const added = await app.inject({ method: 'POST', url: '/api/admin/sessions', ...multipartBody({ session: JSON.stringify(fields) }), cookies: await sessionCookies() })
    expect({ status: added.statusCode, body: added.json() }).toMatchObject({ ...taken, body: { ...taken.body, setIndex: 0 } })

    expect((await setWithId(other)).youtubeVideo).toBeNull()
    expect((await send('GET', '/api/admin/sets')).body.total).toBe(2)
  })
})

describe('a set that has a broadcast', () => {
  // Expects that `answer` is a 409 with the set `id` in the way, and its session.
  function expectInTheWay(answer: Awaited<ReturnType<typeof send>>, { set, session }: { set: string; session: string }) {
    expect(answer).toMatchObject({ status: 409, body: { error: expect.stringMatching(/^This set has a live planned on YouTube/), session: { id: session }, set: { id: set } } })
  }
  const setStatus = (kind: 'sets' | 'sessions', id: string, status: string) => send('PUT', `/api/admin/${kind}/${id}/status`, { status })

  it("can't be cancelled or deleted, nor can its session, until its broadcast is deleted", async () => {
    const blocked = await setWithBroadcast({ sets: 2 })
    const { set, session, broadcast } = blocked
    expectInTheWay(await setStatus('sets', set, 'cancelled'), blocked)
    expectInTheWay(await send('DELETE', `/api/admin/sets/${set}`), blocked)
    expectInTheWay(await setStatus('sessions', session, 'cancelled'), blocked)
    expectInTheWay(await send('DELETE', `/api/admin/sessions/${session}`), blocked)
    expect((await send('GET', `/api/admin/sessions/${session}`)).body.session).toMatchObject({
      status: 'planned',
      sets: [{ status: 'planned', youtubeBroadcast: watch(broadcast) }, { status: 'planned' }],
    })

    await remove(set)
    expect((await setStatus('sets', set, 'cancelled')).status).toBe(200)
    expect((await send('DELETE', `/api/admin/sets/${set}`)).status).toBe(200)
    expect((await setStatus('sessions', session, 'cancelled')).status).toBe(200)
    expect((await send('DELETE', `/api/admin/sessions/${session}`)).status).toBe(200)
  })

  it('can be marked done, and so can its session, and it can be moved', async () => {
    const { set, session, broadcast } = await setWithBroadcast()
    const { id: other } = await addSession({ sets: 0, start: '2990-01-11T21:00-05:00' })
    expect((await setStatus('sets', set, 'done')).status).toBe(200)
    expect((await setStatus('sets', set, 'planned')).status).toBe(200)
    expect((await setStatus('sessions', session, 'done')).status).toBe(200)
    expect((await send('PUT', `/api/admin/sets/${set}/session`, { session: other })).status).toBe(200)
    expect((await setWithId(set)).youtubeBroadcast).toEqual(watch(broadcast))
    // The session it left has nothing in the way anymore, unlike the one it's in.
    expect((await send('DELETE', `/api/admin/sessions/${session}`)).status).toBe(200)
    expectInTheWay(await send('DELETE', `/api/admin/sessions/${other}`), { set, session: other })
  })

  it("can't be given a video by hand, but its broadcast's own once it isn't planned, and can be changed otherwise", async () => {
    const blocked = await setWithBroadcast()
    const { set, broadcast } = blocked
    expectInTheWay(await send('PATCH', `/api/admin/sets/${set}`, { durationMinutes: 30, youtubeVideo: 'dQw4w9WgXcQ' }), blocked)
    expect((await send('PATCH', `/api/admin/sets/${set}`, { durationMinutes: 45, youtubeVideo: null })).status).toBe(200)
    expect(await setWithId(set)).toMatchObject({ durationMinutes: 45, youtubeVideo: null, youtubeBroadcast: watch(broadcast) })

    const giveItsOwn = () => send('PATCH', `/api/admin/sets/${set}`, { youtubeVideo: watch(broadcast).url })
    expectInTheWay(await giveItsOwn(), blocked)
    expect((await (await app.inject({ url: `/api/sets/${set}` })).json()).set.youtubeVideo).toBeNull()

    expect((await setStatus('sets', set, 'done')).status).toBe(200)
    expectInTheWay(await send('PATCH', `/api/admin/sets/${set}`, { youtubeVideo: 'dQw4w9WgXcQ' }), blocked)
    expect((await giveItsOwn()).status).toBe(200)
    expect(await setWithId(set)).toMatchObject({ youtubeVideo: watch(broadcast), youtubeBroadcast: null })
    expect((await setStatus('sets', set, 'cancelled')).status).toBe(200)
  })
})

describe("a set's broadcast", () => {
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
    // As an older image could give it.
    await database.db.execute(sql`update sets set youtube_video_id = ${broadcast} where id = ${other}`)

    expect(await store.startBroadcasts([broadcast])).toEqual([{ setId: set, videoId: broadcast, given: false }])

    expect(await setWithId(set)).toMatchObject({ youtubeVideo: null, youtubeBroadcast: null })
    expect(await setWithId(other)).toMatchObject({ youtubeVideo: watch(broadcast) })
  })

  it("is beside the video of a set that has both, as an older image can leave it, where it can be deleted, until it starts", async () => {
    const { set, broadcast } = await setWithBroadcast()
    const giveBoth = () => database.db.execute(sql`update sets set youtube_video_id = 'dQw4w9WgXcQ', youtube_broadcast_id = ${broadcast} where id = ${set}`)
    await giveBoth()
    expect(await setWithId(set)).toMatchObject({ youtubeVideo: watch('dQw4w9WgXcQ'), youtubeBroadcast: watch(broadcast) })
    expect((await remove(set)).status).toBe(200)
    expect(await setWithId(set)).toMatchObject({ youtubeVideo: watch('dQw4w9WgXcQ'), youtubeBroadcast: null })

    await giveBoth()
    expect(await store.startBroadcasts([broadcast])).toEqual([{ setId: set, videoId: broadcast, given: false }])
    expect(await setWithId(set)).toMatchObject({ youtubeVideo: watch('dQw4w9WgXcQ'), youtubeBroadcast: null })
  })

  it("is asked about while there's room, those of the latest sessions first", async () => {
    const early = await setWithBroadcast({ start: '2990-01-01T21:00-05:00' })
    const late = await setWithBroadcast({ start: '2990-01-03T21:00-05:00' })
    const between = await setWithBroadcast({ start: '2990-01-02T21:00-05:00' })
    expect(await store.pendingBroadcasts(25)).toEqual([late.broadcast, between.broadcast, early.broadcast])
    expect(await store.pendingBroadcasts(2)).toEqual([late.broadcast, between.broadcast])
  })
})
