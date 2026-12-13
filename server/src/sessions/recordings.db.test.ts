import { afterAll, beforeAll, expect, it } from 'vitest'
import Fastify from 'fastify'
import fastifyCookie from '@fastify/cookie'
import type { FastifyInstance } from 'fastify'
import { useZodSchemas } from '../api/schemas.js'
import { multipartBody } from '../api/test-multipart.js'
import { acceptSessions, sessionCookies } from '../team/test-sessions.js'
import { artistsRoutes } from '../artists/routes.js'
import { artistsStore } from '../artists/store.js'
import { NO_PHOTOS } from '../artists/test-photos.js'
import { testDatabase } from '../db/test-database.js'
import type { TestDatabase } from '../db/test-database.js'
import { soundCloudStandIn } from '../radio/soundcloud-stand-in.js'
import type { SoundCloudApp } from '../radio/soundcloud-app.js'
import { soundCloudTracksRoutes } from '../radio/soundcloud-tracks.js'
import { STAND_IN_TRACKS } from '../radio/stand-in-tracks.js'
import { channelVideosRoutes } from '../video/channel-videos.js'
import type { VideoReads } from '../video/reads.js'
import { STAND_IN_VIDEOS } from '../video/stand-in-videos.js'
import { youTubeStandIn } from '../video/youtube-stand-in.js'
import { sessionsRoutes } from './routes.js'
import { sessionsStore } from './store.js'

// Parking Radio's tracks and videos, as the stand-ins for SoundCloud and YouTube list them, with the sets they're linked
// to, as the database has them at each request (see "Parking Radio's tracks" in docs/design/server/radio.md, and "The
// channel's videos" in video.md). How they're read and kept, and narrowed down, is tested in soundcloud-tracks.test.ts and
// channel-videos.test.ts.

let database: TestDatabase
let app: FastifyInstance

beforeAll(async () => {
  process.env.JWT_SECRET = 'test-secret'
  database = await testDatabase()
  app = Fastify()
  useZodSchemas(app)
  await app.register(fastifyCookie)
  acceptSessions(app)
  const store = sessionsStore(database.db)
  await app.register(sessionsRoutes, { store, photos: NO_PHOTOS, resolveTrack: (link) => soundCloudStandIn.resolveTrack(link) })
  await app.register(artistsRoutes, { store: artistsStore(database.db), photos: NO_PHOTOS })
  const entered = { credentials: { clientId: 'id', clientSecret: 'secret', updatedBy: 'a', updatedAt: new Date() }, client: soundCloudStandIn }
  const soundcloud = { entered: async () => entered } as unknown as SoundCloudApp
  const account = { userUrn: 'soundcloud:users:1', url: 'https://soundcloud.com/parkingdotradio', updatedBy: 'a', updatedAt: new Date() }
  await app.register(soundCloudTracksRoutes, { soundcloud, account: { load: async () => account }, sessions: store })
  const credentials = { channelId: 'UCvMw4qUIPPwkcZmBRRS0vNA', apiKey: 'key', uploadsPlaylistId: 'UUvMw4qUIPPwkcZmBRRS0vNA', handle: null, updatedBy: 'a', updatedAt: new Date() }
  const reads = { current: async () => ({ credentials, live: null, scheduled: [], error: null }) } as unknown as VideoReads
  await app.register(channelVideosRoutes, { youtube: youTubeStandIn(), reads, sessions: store })
})

afterAll(async () => {
  await app?.close()
  await database?.drop()
})

async function admin(method: 'GET' | 'PUT' | 'PATCH' | 'POST', url: string, payload?: object) {
  const response = await app.inject({ method, url, payload, cookies: await sessionCookies() })
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}

async function adminForm(url: string, parts: Parameters<typeof multipartBody>[0]) {
  const response = await app.inject({ method: 'POST', url, ...multipartBody(parts), cookies: await sessionCookies() })
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}

const set = (performers: string[], soundcloudTrack: string | null, youtubeVideo: string | null) => ({
  performers: performers.map((id) => ({ id })),
  durationMinutes: 60,
  performanceTypes: ['dj'],
  otherPerformanceType: '',
  genres: [],
  soundcloudTrack,
  youtubeVideo,
  applications: [],
})

async function createSession(start: string | null, sets: object[]): Promise<{ id: string; sets: { id: string }[] }> {
  const session = JSON.stringify({ start, durationMinutes: 180, type: 'guest-mixes', takeover: null, application: null, name: '', raEvent: null, description: '', assignees: [], sets })
  return (await adminForm('/api/admin/sessions', { session })).session
}

type Linked = { id: string; set: { id: string; status: string; performers: { name: string }[]; session: { id: string; title: string; start: string | null } } | null }
const linkedOf = (items: Linked[]) => Object.fromEntries(items.filter(({ set }) => set).map(({ id, set }) => [id, set]))

it("gives each track and video the set it's linked to, as the sets are at each request, but never a private or made-up one", async () => {
  const ana = (await adminForm('/api/admin/artists', { artist: JSON.stringify({ name: 'Ana', genres: [] }) })).artist.id
  const bob = (await adminForm('/api/admin/artists', { artist: JSON.stringify({ name: 'Bob', genres: [] }) })).artist.id
  const [first, second, third] = STAND_IN_TRACKS
  const [firstVideo, secondVideo] = STAND_IN_VIDEOS
  const dated = await createSession('2026-11-14T21:00-05:00', [
    set([ana], first.link, firstVideo.id),
    // A track the stand-in makes up, through its private link, and a video YouTube doesn't have.
    set([bob], 'https://soundcloud.com/parkingdotradio/made-up/s-SeCrEt', 'madeUpVideo'),
    // A private link to one of Parking Radio's public tracks.
    set([bob], `${third.link}/s-SeCrEt`, null),
  ])
  const undated = await createSession(null, [set([ana, bob], second.link, secondVideo.id)])
  await admin('PUT', `/api/admin/sets/${undated.sets[0].id}/status`, { status: 'cancelled' })

  const session = { id: dated.id, title: 'GUEST MIXES', start: '2026-11-14T21:00:00-05:00' }
  const ofFirst = { id: dated.sets[0].id, status: 'planned', performers: [{ id: ana, name: 'Ana' }], session }
  const ofSecond = {
    id: undated.sets[0].id,
    status: 'cancelled',
    performers: [{ id: ana, name: 'Ana' }, { id: bob, name: 'Bob' }],
    session: { id: undated.id, title: 'GUEST MIXES', start: null },
  }
  const ofThird = { id: dated.sets[2].id, status: 'planned', performers: [{ id: bob, name: 'Bob' }], session }

  const tracks = await admin('GET', '/api/admin/radio/soundcloud-tracks')
  expect(tracks.total).toBe(STAND_IN_TRACKS.length)
  expect(linkedOf(tracks.tracks)).toEqual({ [first.id]: ofFirst, [second.id]: ofSecond, [third.id]: ofThird })
  const videos = await admin('GET', '/api/admin/video/youtube-videos')
  expect(videos.total).toBe(STAND_IN_VIDEOS.length)
  expect(linkedOf(videos.videos)).toEqual({ [firstVideo.id]: ofFirst, [secondVideo.id]: ofSecond })
  expect((await admin('GET', '/api/admin/radio/soundcloud-tracks?linked=true')).total).toBe(3)

  // Within the time the tracks and videos are kept, the sets are as they are then.
  await admin('PATCH', `/api/admin/sets/${dated.sets[0].id}`, { soundcloudTrack: null, youtubeVideo: secondVideo.id.replace(/^./, 'x') })
  await admin('PATCH', `/api/admin/sets/${undated.sets[0].id}`, { soundcloudTrack: first.link })
  expect(linkedOf((await admin('GET', '/api/admin/radio/soundcloud-tracks')).tracks)).toEqual({ [first.id]: ofSecond, [third.id]: ofThird })
  expect(linkedOf((await admin('GET', '/api/admin/video/youtube-videos')).videos)).toEqual({ [secondVideo.id]: ofSecond })
})
