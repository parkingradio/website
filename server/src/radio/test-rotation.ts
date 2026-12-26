import Fastify from 'fastify'
import fastifyCookie from '@fastify/cookie'
import { sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { useZodSchemas } from '../api/schemas.js'
import { acceptSessions } from '../team/test-sessions.js'
import { artistsRoutes } from '../artists/routes.js'
import { artistsStore } from '../artists/store.js'
import { NO_PHOTOS } from '../artists/test-photos.js'
import { testDatabase } from '../db/test-database.js'
import type { TestDatabase } from '../db/test-database.js'
import { eventsRoutes } from '../events/routes.js'
import { eventsStore } from '../events/store.js'
import { sessionsRoutes } from '../sessions/routes.js'
import { sessionsStore } from '../sessions/store.js'
import { rotationRoutes } from './rotation-routes.js'
import { rotationStore } from './rotation-store.js'
import { NoSoundCloudCredentials } from './soundcloud-app.js'
import type { SoundCloudApp } from './soundcloud-app.js'
import type { SoundCloudClient } from './soundcloud.js'
import { trackReads } from './track-reads.js'
import type { TrackReads } from './track-reads.js'

// For the tests of the rotation of sets against a real database (*.db.test.ts): a database of their own, and an app
// with the routes of the rotation, those of sessions and artists, which its sets are added and changed through, those
// of the events, which give the public sets that it puts on air, and a fake SoundCloud, which reads tracks with
// `readTrack` and `readTracks` while `entered` says that the credentials of the SoundCloud app are entered, and gives their
// streams with `hlsStream`, by default one on cdn.test for each track, which lasts 2 hours. Each link is its own track,
// whose id is `trackIdOf` it, except those that `renamed` has, each with another link to its track. Requests wait for the
// reads of tracks for `readWaitMs`, when it's given. The app logs to `logs`, when it's given.

export type RotationTestApp = { database: TestDatabase; app: FastifyInstance; reads: TrackReads }

export const HLS_STREAM: SoundCloudClient['hlsStream'] = async (trackId) => ({ url: `https://cdn.test/${encodeURIComponent(trackId)}.m3u8`, format: 'aac', expiresAt: Date.now() + 7_200_000 })

// What SoundCloud says of tracks together, as `readTrack` says of each: it leaves out those that are missing.
export const together =
  (readTrack: SoundCloudClient['readTrack']): SoundCloudClient['readTracks'] =>
  async (trackIds) => {
    const read = await Promise.all(trackIds.map(async (id) => [id, await readTrack(id)] as const))
    return new Map(read.filter(([, { state }]) => state !== 'missing'))
  }

export const trackIdOf = (link: string) => `track:${link}`

export async function rotationTestApp(
  { readTrack, readTracks }: Pick<SoundCloudClient, 'readTrack' | 'readTracks'>,
  {
    entered = () => true,
    hlsStream = HLS_STREAM,
    readWaitMs,
    renamed = new Map(),
    logs,
  }: { entered?: () => boolean; hlsStream?: SoundCloudClient['hlsStream']; readWaitMs?: number; renamed?: Map<string, string>; logs?: string[] } = {},
): Promise<RotationTestApp> {
  process.env.JWT_SECRET = 'test-secret'
  const database = await testDatabase()
  const app = Fastify({ logger: logs ? { stream: { write: (line: string) => logs.push(line) } } : false })
  useZodSchemas(app)
  await app.register(fastifyCookie)
  acceptSessions(app)
  const resolveTrack = async (link: string) => trackIdOf(renamed.get(link) ?? link)
  await app.register(sessionsRoutes, { store: sessionsStore(database.db), photos: NO_PHOTOS, resolveTrack })
  await app.register(artistsRoutes, { store: artistsStore(database.db), photos: NO_PHOTOS })
  await app.register(eventsRoutes, { store: eventsStore(database.db), photos: NO_PHOTOS })
  const client = { readTrack, readTracks, hlsStream }
  const soundcloud = {
    client: async () => {
      if (!entered()) throw new NoSoundCloudCredentials()
      return client
    },
  } as unknown as SoundCloudApp
  const store = rotationStore(database.db)
  const reads = trackReads({ store, soundcloud, log: app.log })
  // `GET /api/on-air` follows every change, which the tests check right after it.
  await app.register(rotationRoutes, { soundcloud, store, reads, video: { live: () => null }, onAirReuseMs: 0, readWaitMs })
  return { database, app, reads }
}

// Empties the database of sessions, artists and what was read of tracks, and the rotation, as it is at first.
export async function resetRotation({ database }: RotationTestApp) {
  await database.db.execute(sql`truncate sessions, artists cascade`)
  await database.db.execute(
    sql`update radio_rotation set updated_by = null, updated_at = null, on_air_set_id = null, on_air_track_id = null, on_air_started_at = null, on_air_position = null`,
  )
}
