import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { ApiError, Timestamp, Total, firstIssue, zodRoutes } from '../api/schemas.js'
import { withoutValues } from '../api/errors.js'
import { cachedFor } from '../core/cache.js'
import { soundcloudTrackLink } from '../sessions/links.js'
import { RecordingSet, linkedSets, recordingsList, recordingsQuery } from '../sessions/recordings.js'
import type { SessionsStore } from '../sessions/store.js'
import type { SoundCloudClient } from './soundcloud.js'
import { NO_CREDENTIALS } from './soundcloud-app.js'
import type { EnteredApp, SoundCloudApp } from './soundcloud-app.js'

// Parking Radio's public tracks on SoundCloud, read through the SoundCloud app, each with the set it's linked to, if any
// (see "Parking Radio's tracks" in docs/design/server/radio.md). Each time they're read from SoundCloud, the sets whose
// tracks are at other links than theirs take them.

// What the tracks fail with while the credentials have no account (see "Parking Radio's account" in
// docs/design/server/radio.md).
const NO_ACCOUNT = "Parking Radio's SoundCloud account has not been entered yet"

// How long the outcome of a read, successful or not, is kept.
export const TRACKS_KEPT_FOR_MS = 2 * 60 * 1000

const SoundCloudTrack = z
  .object({
    id: z.string().meta({ description: "SoundCloud's id for the track, as a set's `soundcloudTrack` has it" }),
    url: z.string().meta({ description: "The track's link, as a set's `soundcloudTrack` has it" }),
    title: z.string(),
    createdAt: Timestamp.meta({ description: 'When it was uploaded to SoundCloud' }),
    durationMs: z.number().int().meta({ description: 'Its length, in milliseconds' }),
    set: RecordingSet,
  })
  .meta({ id: 'SoundCloudTrack' })
type Track = Omit<z.infer<typeof SoundCloudTrack>, 'set'>

const UNAVAILABLE: ApiError = { ok: false, error: "SoundCloud's tracks cannot be read right now" }

// The tracks of the account with the URN `userUrn`, Parking Radio's, read through `client`, with their links reduced as
// sets keep them (see "Links" in docs/design/server/sessions.md): a link that can't be is unexpected.
async function readTracks(client: SoundCloudClient, userUrn: string): Promise<Track[]> {
  return (await client.userTracks(userUrn)).map(({ id, permalinkUrl, title, createdAt, durationMs }) => {
    const url = soundcloudTrackLink(permalinkUrl)
    if (!url) throw new Error(`SoundCloud gave a track whose link isn't one: ${id}`)
    return { id, url, title, createdAt: createdAt.toISOString(), durationMs }
  })
}

export async function soundCloudTracksRoutes(
  app: FastifyInstance,
  { soundcloud, sessions }: { soundcloud: SoundCloudApp; sessions: Pick<SessionsStore, 'listSets' | 'followTrackLinks'> },
) {
  const api = zodRoutes(app)
  // The messages of the time range's schemas are whole sentences, which are sent as they are.
  app.setSchemaErrorFormatter(firstIssue)
  // The sets whose tracks were read at other links than theirs take them, as the tracks are read rather than whenever
  // they're listed, so that a set never takes a link from tracks read before it was given another one. The tracks are
  // listed all the same when the sets can't take them.
  async function followLinks(read: Track[]) {
    try {
      for (const followed of await sessions.followTrackLinks(read)) app.log.info(followed, "A set took its track's new link on SoundCloud")
    } catch (error) {
      // Without the query's values, which have the sets' links, and the secrets of private ones.
      app.log.error({ err: withoutValues(error) }, "Failed to give sets their tracks' new links on SoundCloud")
    }
  }

  // What was read through the credentials entered last, of the account entered with them, or null when it failed, kept
  // for TRACKS_KEPT_FOR_MS: other credentials, or another account, read them again.
  const tracks = cachedFor(
    // Only asked for once the credentials have an account.
    async ({ client, credentials }: EnteredApp) => {
      let read: Track[]
      try {
        read = await readTracks(client, credentials.account!.urn)
      } catch (error) {
        app.log.error(error, "Failed to read Parking Radio's tracks from SoundCloud")
        return null
      }
      await followLinks(read)
      return read
    },
    ({ credentials: a }, { credentials: b }) => a.clientId === b.clientId && a.clientSecret === b.clientSecret && a.account?.urn === b.account?.urn,
    (_, startedAt) => startedAt + TRACKS_KEPT_FOR_MS,
  )

  api.get(
    '/api/admin/radio/soundcloud-tracks',
    {
      config: { access: 'team', tool: { title: 'Voir les pistes SoundCloud' } },
      schema: {
        operationId: 'list_soundcloud_tracks',
        summary:
          "Parking Radio's public tracks on SoundCloud, the most recent first, each with the set it's linked to, if any, or only those that match the filters given: whether they're linked to a set, and when they were uploaded. There are many: narrow them with the filters, e.g. `linked` false and a few months at a time",
        tags: ['Radio'],
        querystring: recordingsQuery('tracks', 'were uploaded'),
        response: { 200: z.object({ ok: z.literal(true), total: Total, tracks: z.array(SoundCloudTrack) }), 503: ApiError },
      },
    },
    async (request, reply) => {
      const entered = await soundcloud.entered()
      if (!entered) return reply.status(503).send({ ok: false, error: NO_CREDENTIALS })
      if (!entered.credentials.account) return reply.status(503).send({ ok: false, error: NO_ACCOUNT })
      const read = await tracks(entered)
      if (!read) return reply.status(503).send(UNAVAILABLE)
      const listed = recordingsList(read, (track) => track.createdAt, await linkedSets(sessions, (set) => set.soundcloudTrackId), request.query)
      return { ok: true as const, total: listed.length, tracks: listed }
    },
  )
}
