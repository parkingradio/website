import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import fastifyCookie from '@fastify/cookie'
import { eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { useZodSchemas } from '../api/schemas.js'
import { multipartBody } from '../api/test-multipart.js'
import { acceptSessions, sessionCookies } from '../team/test-sessions.js'
import { artistsRoutes } from '../artists/routes.js'
import { artistsStore } from '../artists/store.js'
import { NO_PHOTOS } from '../artists/test-photos.js'
import { videoThumbnails } from '../db/schema.js'
import { testDatabase } from '../db/test-database.js'
import type { TestDatabase } from '../db/test-database.js'
import { CHECK_AGAIN_AFTER_MS, coverChecks, coversStore } from './covers.js'
import type { CoversStore } from './covers.js'
import { sessionsRoutes } from './routes.js'
import { sessionsStore } from './store.js'

// Sets' covers against a real database (see "Covers" in docs/design/server/sessions.md): what YouTube answers about their
// videos' thumbnails is kept by video, and read with the sets, and which videos are due to be checked again.

// YouTube has the thumbnails of the videos whose id starts with "has", and can't tell about those that start with "unk".
const hasThumbnail = vi.fn(async (videoId: string) => {
  if (videoId.startsWith('unk')) throw new Error('YouTube responded to a thumbnail with 503')
  return videoId.startsWith('has')
})

let database: TestDatabase
let store: CoversStore
let app: FastifyInstance

beforeAll(async () => {
  process.env.JWT_SECRET = 'test-secret'
  database = await testDatabase()
  store = coversStore(database.db)
  app = Fastify()
  useZodSchemas(app)
  await app.register(fastifyCookie)
  acceptSessions(app)
  const checks = coverChecks({ store, youtube: { hasThumbnail }, log: app.log })
  await app.register(sessionsRoutes, { store: sessionsStore(database.db), photos: NO_PHOTOS, resolveTrack: async () => null, checkCovers: checks.check })
  await app.register(artistsRoutes, { store: artistsStore(database.db), photos: NO_PHOTOS })
})

afterAll(async () => {
  await app?.close()
  await database?.drop()
})

async function admin(method: 'GET' | 'PATCH', url: string, payload?: object) {
  const response = await app.inject({ method, url, payload, cookies: await sessionCookies() })
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}

async function adminForm(url: string, parts: Parameters<typeof multipartBody>[0]) {
  const response = await app.inject({ method: 'POST', url, ...multipartBody(parts), cookies: await sessionCookies() })
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}

describe("sets' covers", () => {
  it("gives a set its video's thumbnail once YouTube has it, as answered for the video, and checks it again in time", async () => {
    const artist = (await adminForm('/api/admin/artists', { artist: JSON.stringify({ name: 'Ana', genres: [] }) })).artist.id
    const set = (youtubeVideo: string | null) => ({
      performers: [{ id: artist }],
      durationMinutes: 60,
      performanceTypes: [],
      otherPerformanceType: '',
      genres: [],
      soundcloudTrack: null,
      youtubeVideo,
      applications: [],
    })
    const sets = [set('has00000001'), set('not00000001'), set('unk00000001'), set(null)]
    const fields = { start: null, durationMinutes: 240, type: 'guest-mixes', takeover: null, application: null, name: '', raEvent: null, description: '' }
    const created = (await adminForm('/api/admin/sessions', { session: JSON.stringify({ ...fields, assignees: [], sets }) })).session
    const covers = (sets: { cover: string | null }[]) => sets.map(({ cover }) => cover)
    const cover = (videoId: string) => `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`

    // As the sets are saved, all of them together.
    expect(covers(created.sets)).toEqual([cover('has00000001'), null, null, null])
    expect((await admin('GET', `/api/admin/sessions/${created.id}`)).session.sets).toEqual(created.sets)

    // Due once their answer is an hour old, or while there's none.
    const now = Date.now()
    expect(await store.due(new Date(now - CHECK_AGAIN_AFTER_MS))).toEqual(['unk00000001'])
    expect((await store.due(new Date(now))).sort()).toEqual(['has00000001', 'not00000001', 'unk00000001'])

    // An answer is about its video, whichever set has it.
    await database.db.update(videoThumbnails).set({ found: true }).where(eq(videoThumbnails.videoId, 'not00000001'))
    expect(covers((await admin('GET', `/api/admin/sessions/${created.id}`)).session.sets)).toEqual([cover('has00000001'), cover('not00000001'), null, null])
    // A set given a video is saved with its answer.
    const { session: changed } = await admin('PATCH', `/api/admin/sets/${created.sets[3].id}`, { youtubeVideo: 'has00000002' })
    expect(covers(changed.sets)).toEqual([cover('has00000001'), cover('not00000001'), null, cover('has00000002')])
  })
})
