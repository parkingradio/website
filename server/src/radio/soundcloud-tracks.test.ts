import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import { DrizzleQueryError } from 'drizzle-orm'
import fastifyCookie from '@fastify/cookie'

import { useZodSchemas } from '../api/schemas.js'
import { acceptSessions, sessionCookies } from '../team/test-sessions.js'
import type { SessionsStore, StoredSetWithSession } from '../sessions/store.js'
import { storedSession, storedSet } from '../sessions/test-rows.js'
import type { SoundCloudClient, UserTrack } from './soundcloud.js'
import type { EnteredApp, SoundCloudApp } from './soundcloud-app.js'
import { TRACKS_KEPT_FOR_MS, soundCloudTracksRoutes } from './soundcloud-tracks.js'

// Parking Radio's tracks on SoundCloud, with the sets they're linked to (see "Parking Radio's tracks" in
// docs/design/server/radio.md). That the sets are as the database has them is tested in recordings.db.test.ts.

const NOW = new Date('2026-12-01T12:00:00Z').getTime()
const URL = '/api/admin/radio/soundcloud-tracks'

const track = (id: string, createdAt: string): UserTrack => ({
  id,
  permalinkUrl: `https://soundcloud.com/parkingdotradio/track-${id}?utm_medium=api`,
  title: `TRACK ${id}`,
  createdAt: new Date(createdAt),
  durationMs: 3_600_000,
})
const TRACKS = [track('1', '2026-10-01T12:00:00Z'), track('3', '2026-11-20T12:00:00Z'), track('2', '2026-11-01T12:00:00Z')]

const userTracks = vi.fn<SoundCloudClient['userTracks']>()
// The credentials entered, with their client, which is a new one each time they're entered, or null while none are.
let entered: EnteredApp | null
// Parking Radio's account, as it's entered with the credentials.
const PARKING_RADIO = { urn: 'soundcloud:users:1677037676', url: 'https://soundcloud.com/parkingdotradio' }
// Enters credentials, with `account`, and returns how many times their client has read the tracks.
function enter(clientSecret = 'secret', account: typeof PARKING_RADIO | null = PARKING_RADIO): () => number {
  const read = vi.fn<SoundCloudClient['userTracks']>((...args) => userTracks(...args))
  const client = { userTracks: read } as unknown as SoundCloudClient
  entered = { credentials: { clientId: 'id', clientSecret, account, updatedBy: 'someone@example.com', updatedAt: new Date() }, client }
  return () => read.mock.calls.length
}
const soundcloud = { entered: async () => entered } as unknown as SoundCloudApp
// The sets the database has, with a track or a video.
let recorded: StoredSetWithSession[]
const listSets = vi.fn(async () => recorded)
// What sets took their tracks' new links, by the tracks they were given.
const followTrackLinks = vi.fn<SessionsStore['followTrackLinks']>()

// `logs`, if it's given, gets what the app logs.
async function buildApp(roles: Parameters<typeof acceptSessions>[1] = {}, logs?: string[]) {
  const app = Fastify(logs && { logger: { level: 'info', stream: { write: (line: string) => void logs.push(line) } } })
  useZodSchemas(app)
  await app.register(fastifyCookie)
  acceptSessions(app, roles)
  await app.register(soundCloudTracksRoutes, { soundcloud, sessions: { listSets, followTrackLinks } })
  return app
}

type App = Awaited<ReturnType<typeof buildApp>>

async function list(app: App, query = '', user = 'admin-id') {
  const response = await app.inject({ method: 'GET', url: `${URL}${query}`, cookies: await sessionCookies({ id: user, email: `${user}@example.com`, sessionVersion: 0 }) })
  return { status: response.statusCode, body: response.json() }
}

// The set of Ana, linked to the track `trackId`, in session-1, with its status.
function linkedTo(trackId: string, status: StoredSetWithSession['set']['status'] = 'done'): StoredSetWithSession {
  return { set: { ...storedSet(['Ana'], status), soundcloudTrackId: trackId, soundcloudTrackUrl: `https://soundcloud.com/x/${trackId}` }, session: storedSession() }
}

const ANA_SET = {
  id: 'set-Ana',
  status: 'done',
  performers: [{ id: 'artist-Ana', name: 'Ana' }],
  session: { id: 'session-1', title: 'GUEST MIXES', start: '2026-11-14T21:00:00-05:00' },
}

describe("Parking Radio's tracks on SoundCloud", () => {
  beforeEach(() => {
    process.env.JWT_SECRET = 'test-secret'
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    userTracks.mockReset().mockResolvedValue(TRACKS)
    listSets.mockClear()
    followTrackLinks.mockReset().mockResolvedValue([])
    enter()
    recorded = []
  })

  afterEach(() => {
    vi.useRealTimers()
    delete process.env.JWT_SECRET
  })

  it("lists the account's tracks, the most recent first, with the sets they're linked to, read at each request", async () => {
    const app = await buildApp()
    recorded = [linkedTo('2')]

    expect(await list(app)).toEqual({
      status: 200,
      body: {
        ok: true,
        total: 3,
        tracks: [
          { id: '3', url: 'https://soundcloud.com/parkingdotradio/track-3', title: 'TRACK 3', createdAt: '2026-11-20T07:00:00-05:00', durationMs: 3_600_000, set: null },
          { id: '2', url: 'https://soundcloud.com/parkingdotradio/track-2', title: 'TRACK 2', createdAt: '2026-11-01T07:00:00-05:00', durationMs: 3_600_000, set: ANA_SET },
          { id: '1', url: 'https://soundcloud.com/parkingdotradio/track-1', title: 'TRACK 1', createdAt: '2026-10-01T08:00:00-04:00', durationMs: 3_600_000, set: null },
        ],
      },
    })
    expect(userTracks).toHaveBeenCalledWith('soundcloud:users:1677037676')
    expect(listSets).toHaveBeenCalledWith({ recorded: true })

    // A set given another track since, which isn't read from SoundCloud again.
    recorded = [linkedTo('3', 'cancelled')]
    const { body } = await list(app)
    expect(body.tracks.map(({ set }: { set: { status: string } | null }) => set?.status ?? null)).toEqual(['cancelled', null, null])
    expect(userTracks).toHaveBeenCalledTimes(1)
  })

  it('has the sets whose tracks are at other links take them as the tracks are read, never from tracks kept since', async () => {
    const app = await buildApp()
    const listed = TRACKS.map(({ id }) => ({ id, url: `https://soundcloud.com/parkingdotradio/track-${id}` }))
    const followedFrom = () => followTrackLinks.mock.calls.map(([tracks]) => tracks.map(({ id, url }) => ({ id, url })))

    await list(app)
    expect(followedFrom()).toEqual([listed])
    // Kept, as they were read before a set was given another link, maybe a newer one.
    vi.setSystemTime(NOW + TRACKS_KEPT_FOR_MS - 1)
    await list(app, '?linked=true')
    expect(followedFrom()).toEqual([listed])

    vi.setSystemTime(NOW + TRACKS_KEPT_FOR_MS)
    await list(app)
    expect(followedFrom()).toEqual([listed, listed])
  })

  it("lists the tracks all the same, and logs it without the sets' links, when the sets can't take them", async () => {
    const lines: string[] = []
    const app = await buildApp({}, lines)
    followTrackLinks.mockRejectedValue(new DrizzleQueryError('update "sets" set "soundcloud_track_url" = $1', ['https://soundcloud.com/x/y/s-SeCrEt'], new Error('boom')))

    expect((await list(app)).body.total).toBe(3)
    expect(lines.join('')).toContain("Failed to give sets their tracks' new links on SoundCloud")
    expect(lines.join('')).not.toContain('SeCrEt')
  })

  it("narrows them down to those linked to a set, or not, and to those uploaded in a time range", async () => {
    const app = await buildApp()
    recorded = [linkedTo('2')]
    const ids = async (query: string) => (await list(app, query)).body.tracks.map(({ id }: { id: string }) => id)

    expect(await ids('?linked=true')).toEqual(['2'])
    expect(await ids('?linked=false')).toEqual(['3', '1'])
    expect(await ids('?from=2026-11-01T07:00-05:00')).toEqual(['3', '2'])
    expect(await ids('?to=2026-11-01T07:00-05:00')).toEqual(['1'])
    expect(await ids('?from=2026-10-01T00:00-04:00&to=2026-11-15T00:00-05:00&linked=false')).toEqual(['1'])
    expect((await list(app, '?linked=false&from=2026-12-01T00:00-05:00')).body).toEqual({ ok: true, total: 0, tracks: [] })
  })

  it.each([
    ['?linked=yes', '`linked` must be true or false'],
    ['?linked=true&linked=false', '`linked` must be true or false'],
    ['?from=2026-11-01T07:00Z', '`from` must be a single date and time in Québec time'],
    ['?to=', '`to` must be a single date and time'],
    ['?from=2026-11-01T07:00-05:00&to=2026-11-01T07:00-05:00', '`from` must be before `to`'],
  ])('refuses %s, before SoundCloud is asked', async (query, error) => {
    const app = await buildApp()

    const { status, body } = await list(app, query)

    expect(status).toBe(400)
    expect(body.error).toContain(error)
    expect(userTracks).not.toHaveBeenCalled()
  })

  it('is for the whole team, residents included, who link their sets', async () => {
    const app = await buildApp({ resident: 'resident' })

    expect((await list(app, '', 'resident')).status).toBe(200)
    expect((await app.inject({ method: 'GET', url: URL })).statusCode).toBe(401)
  })

  it('keeps what it read for 2 minutes, then reads it again', async () => {
    const app = await buildApp()
    await list(app)
    vi.setSystemTime(NOW + TRACKS_KEPT_FOR_MS - 1)
    await list(app)
    expect(userTracks).toHaveBeenCalledTimes(1)

    vi.setSystemTime(NOW + TRACKS_KEPT_FOR_MS)
    userTracks.mockResolvedValue([TRACKS[0]])
    expect((await list(app)).body.total).toBe(1)
    expect(userTracks).toHaveBeenCalledTimes(2)
  })

  it('fails with 503 when the tracks cannot be read, which is kept for 2 minutes too', async () => {
    const app = await buildApp()
    userTracks.mockRejectedValue(new Error('SoundCloud responded to /users/soundcloud:users:1/tracks with 500'))

    expect(await list(app)).toEqual({ status: 503, body: { ok: false, error: "SoundCloud's tracks cannot be read right now" } })
    userTracks.mockResolvedValue(TRACKS)
    expect((await list(app)).status).toBe(503)
    expect(userTracks).toHaveBeenCalledTimes(1)

    vi.setSystemTime(NOW + TRACKS_KEPT_FOR_MS)
    expect((await list(app)).status).toBe(200)
  })

  it("fails with 503 when a track's link isn't one, as sets keep them", async () => {
    const app = await buildApp()
    userTracks.mockResolvedValue([...TRACKS, { ...track('4', '2026-11-02T12:00:00Z'), permalinkUrl: 'https://soundcloud.com/parkingdotradio' }])

    expect((await list(app)).status).toBe(503)
  })

  it('shares a read under way between requests', async () => {
    const app = await buildApp()

    const responses = await Promise.all([list(app), list(app), list(app)])

    expect(responses.map(({ status }) => status)).toEqual([200, 200, 200])
    expect(userTracks).toHaveBeenCalledTimes(1)
  })

  it('fails with 503 until the credentials are entered, then reads the tracks right away, and again with other credentials', async () => {
    const app = await buildApp()
    entered = null

    expect(await list(app)).toEqual({ status: 503, body: { ok: false, error: 'The credentials of the SoundCloud app have not been entered yet' } })

    enter()
    expect((await list(app)).status).toBe(200)
    expect(userTracks).toHaveBeenCalledTimes(1)

    // The same credentials, entered again, keep what was read, which is read through their new client from then on.
    const readsOfNewClient = enter()
    expect((await list(app)).status).toBe(200)
    expect(userTracks).toHaveBeenCalledTimes(1)
    vi.setSystemTime(NOW + TRACKS_KEPT_FOR_MS)
    expect((await list(app)).status).toBe(200)
    expect(readsOfNewClient()).toBe(1)

    enter('another-secret')
    expect((await list(app)).status).toBe(200)
    expect(userTracks).toHaveBeenCalledTimes(3)
  })

  it('fails with 503 while the credentials have no account, then reads its tracks, and those of another one', async () => {
    const app = await buildApp()
    enter('secret', null)

    expect(await list(app)).toEqual({ status: 503, body: { ok: false, error: "Parking Radio's SoundCloud account has not been entered yet" } })
    expect(userTracks).not.toHaveBeenCalled()

    enter()
    expect((await list(app)).status).toBe(200)
    // The same account, entered again, e.g. once renamed, keeps what was read.
    enter('secret', { ...PARKING_RADIO, url: 'https://soundcloud.com/parking-radio' })
    expect((await list(app)).status).toBe(200)
    expect(userTracks).toHaveBeenCalledTimes(1)

    enter('secret', { ...PARKING_RADIO, urn: 'soundcloud:users:2' })
    expect((await list(app)).status).toBe(200)
    expect(userTracks).toHaveBeenLastCalledWith('soundcloud:users:2')
    expect(userTracks).toHaveBeenCalledTimes(2)
  })
})
