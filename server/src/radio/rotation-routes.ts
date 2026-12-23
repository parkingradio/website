import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { ApiError, Timestamp, Total, firstIssue, objectError, wholeNumber, zodRoutes } from '../api/schemas.js'
import { cached } from '../core/cache.js'
import { PublicSet, publicSet } from '../events/routes.js'
import { setCover, youtubeVideoUrl } from '../sessions/links.js'
import { SetBody, link, sessionReference, soundcloudTrackLink } from '../sessions/routes.js'
import type { StoredSession, StoredSet } from '../sessions/store.js'
import { SKIP_REASONS, fromHead, isOnAir, trackReasons, upcoming } from './rotation.js'
import { RotationRefused } from './rotation-store.js'
import type { Rotation, RotationStore, SetWithTrack } from './rotation-store.js'
import type { SoundCloudApp } from './soundcloud-app.js'
import { trackStreams } from './streams.js'
import type { TrackReads } from './track-reads.js'
import { LiveVideo, liveVideo } from '../video/routes.js'
import type { VideoReads } from '../video/reads.js'

// The radio's rotation of sets: what's on air on it, and the team endpoints that show and change it (see "The rotation of
// sets" in docs/design/server/radio.md). Also where to stream the public sets from, those of the rotation included (see
// `GET /api/sets/:id/stream` in docs/design/server/events.md), which reads their tracks like the rotation's.

// How many of the sets that come next `GET /api/on-air` gives at most, and for how many hours at most.
const MAX_UPCOMING = 1000
const MAX_HOURS = 48
const HOUR_MS = 60 * 60 * 1000
// How long `GET /api/on-air` reuses what it read of the rotation, at most, so that listeners, whose players ask what's on
// air regularly (see docs/design/client/player.md), don't each read it from the database.
export const ON_AIR_REUSE_MS = 5 * 1000
// How long changing the rotation waits for the tracks that are due to be read, e.g. those of the sets it adds, before it
// responds, and asking for a set that can be added, or for a public set's stream, waits for its track.
const READ_NEW_TRACKS_MS = 8 * 1000

const SkipReason = z.enum(SKIP_REASONS).meta({ id: 'RotationSkipReason' })

const DurationMs = z.number().int().positive().meta({ description: "How long it lasts, in milliseconds: its track's length" })

const OnAirNow = z
  .object({
    ok: z.literal(true),
    live: LiveVideo.nullable().meta({ description: "The YouTube channel's live, which is on the radio rather than `current` while there's one, or null" }),
    current: z
      .object({ set: PublicSet, startedAt: Timestamp, durationMs: DurationMs })
      .nullable()
      .meta({ description: 'The set on air of the rotation, which goes on during a live, or null when the rotation is off air' }),
    upcoming: z.array(z.object({ set: PublicSet, startsAt: Timestamp, durationMs: DurationMs })).meta({
      description: 'The sets that come next, each with when it goes on air if nothing changes until then. Empty when the radio is off air',
    }),
  })
  .meta({ id: 'OnAirNow' })

const SetStream = z.object({ ok: z.literal(true), url: z.string(), expiresAt: Timestamp }).meta({ id: 'SetStream' })

// A set of the rotation, or one that can be added to it, as the team endpoints give it.
const RotationCandidate = SetBody.pick({ id: true, performers: true, genres: true, soundcloudTrack: true, youtubeVideo: true, cover: true })
  .extend({ session: z.object({ id: z.string(), title: z.string(), start: Timestamp.nullable() }) })
  .meta({ id: 'RotationCandidate' })
type RotationCandidate = z.infer<typeof RotationCandidate>

// One of them, with what was read of its track: as it is in the rotation, or as it would be once added.
const RotationCandidateWithTrack = RotationCandidate.extend({
  durationMs: z.number().int().positive().nullable().meta({ description: "Its track's length, in milliseconds, as last read, or null when it hasn't been read" }),
  readError: z.string().nullable().meta({ description: 'Why the last read of its track failed, or null' }),
  skipped: z.array(SkipReason).meta({ description: "Why it's skipped, or empty when it isn't" }),
}).meta({ id: 'RotationCandidateWithTrack' })
type RotationCandidateWithTrack = z.infer<typeof RotationCandidateWithTrack>

const RotationSet = RotationCandidateWithTrack.extend({
  startsAt: Timestamp.nullable().meta({
    description: 'When it goes on air next, if nothing changes until then, or, for the set on air, when it went on air. Null when it is skipped, or the radio is off air',
  }),
}).meta({ id: 'RotationSet' })

const RadioRotation = z
  .object({
    ok: z.literal(true),
    updatedBy: z.string().nullable(),
    updatedAt: Timestamp.nullable(),
    current: z.object({ setId: z.string(), startedAt: Timestamp }).nullable().meta({ description: 'The set on air, or null when the radio is off air' }),
    sets: z.array(RotationSet).meta({ description: 'In order, from the play head: the set on air, or, off air, where the radio comes back on air' }),
  })
  .meta({ id: 'RadioRotation' })
type RadioRotation = z.infer<typeof RadioRotation>

// Sets' ids are UUIDs, which are the same whatever their case.
const SetId = z.string().toLowerCase()

const RotationRequest = z.strictObject(
  {
    sets: z
      .array(SetId, { error: '`sets` must be a list of the ids of sets' })
      .meta({ description: 'The ids of the sets, in order, from the play head: the first that is not skipped is on air' }),
  },
  { error: objectError('The rotation must be an object with its `sets`') },
)

const RotationError = ApiError.extend({
  setIndex: z.number().int().nonnegative().optional().meta({ description: 'The place in `sets` of the set the error is about, from 0' }),
  reasons: z.array(SkipReason).optional().meta({ description: "Why the set can't be added to the rotation" }),
}).meta({ id: 'RotationError' })

const UPCOMING_ERROR = `\`upcoming\` must be a whole number from 0 to ${MAX_UPCOMING}`
const HOURS_ERROR = `\`hours\` must be a whole number from 1 to ${MAX_HOURS}`
const NOT_PLAYABLE = { ok: false as const, error: 'Not a public set that can be played' }
const UNAVAILABLE = { ok: false as const, error: 'This set cannot be played right now' }
const NOT_A_CANDIDATE = { ok: false as const, error: 'Not a set that can be added to the rotation' }

// The fields are listed one by one, so that a field added to sets doesn't end up here unless it's added.
function candidate({ set, session }: { set: StoredSet; session: StoredSession }): RotationCandidate {
  return {
    id: set.id,
    performers: set.performers,
    genres: set.genres,
    soundcloudTrack: soundcloudTrackLink(set),
    youtubeVideo: link(set.youtubeVideoId, youtubeVideoUrl),
    cover: setCover(set),
    session: sessionReference(session),
  }
}

// A set of the rotation, or one that can be added to it, with what was read of its track.
function withTrack(entry: SetWithTrack): RotationCandidateWithTrack {
  return { ...candidate(entry), durationMs: entry.durationMs, readError: entry.read?.error ?? null, skipped: [...entry.skipped] }
}

const iso = (time: number) => new Date(time).toISOString()

// The rotation as the team endpoints give it, from its play head, with when each set goes on air next.
function rotationResponse(rotation: Rotation): RadioRotation {
  const { saved } = rotation
  const startsAt = new Map<string, number>()
  if (isOnAir(saved)) {
    startsAt.set(saved.setId, saved.startedAt)
    for (const { entry, startsAt: at } of upcoming(rotation.entries, saved)) startsAt.set(entry.setId, at)
  }
  return {
    ok: true,
    updatedBy: rotation.updatedBy,
    updatedAt: rotation.updatedAt?.toISOString() ?? null,
    current: isOnAir(saved) ? { setId: saved.setId, startedAt: iso(saved.startedAt) } : null,
    sets: fromHead(rotation.entries, saved).map((entry) => ({
      ...withTrack(entry),
      startsAt: startsAt.has(entry.set.id) ? iso(startsAt.get(entry.set.id)!) : null,
    })),
  }
}

type RotationOptions = {
  soundcloud: SoundCloudApp
  store: RotationStore
  reads: TrackReads
  // What's read from YouTube, for the live.
  video: Pick<VideoReads, 'live'>
  // ON_AIR_REUSE_MS, unless a test needs `GET /api/on-air` to follow every change, e.g. with 0.
  onAirReuseMs?: number
  // READ_NEW_TRACKS_MS, unless a test needs requests to stop waiting for a read sooner.
  readWaitMs?: number
}

// When what was read of the rotation, which started being read at `startedAt`, stops being reused: ON_AIR_REUSE_MS
// later, or once the set on air ends, if that's sooner, so that what's on air then moves along as it would have. A failed
// read isn't reused.
function onAirReusedUntil(outcome: PromiseSettledResult<Rotation>, startedAt: number, reuseMs = ON_AIR_REUSE_MS): number {
  if (outcome.status === 'rejected') return 0
  const { saved, entries } = outcome.value
  if (!isOnAir(saved)) return startedAt + reuseMs
  const onAir = entries.find(({ setId }) => setId === saved.setId)!
  return Math.min(startedAt + reuseMs, saved.startedAt + onAir.durationMs!)
}

export async function rotationRoutes(
  app: FastifyInstance,
  { soundcloud, store, reads, video, onAirReuseMs = ON_AIR_REUSE_MS, readWaitMs = READ_NEW_TRACKS_MS }: RotationOptions,
) {
  const api = zodRoutes(app)
  const streams = trackStreams(app.log)
  // What's on air, as `GET /api/on-air` gives it, which can be a few seconds behind changes (see radio.md). Requests made
  // while it's read share the read.
  const onAirNow = cached(
    () => store.onAir(Date.now()),
    (outcome, startedAt) => onAirReusedUntil(outcome, startedAt, onAirReuseMs),
  )
  // The messages of these routes' schemas are whole sentences, which are sent as they are.
  app.setSchemaErrorFormatter(firstIssue)

  api.get(
    '/api/on-air',
    {
      config: { tool: { title: 'Voir ce qui joue à la radio' } },
      schema: {
        operationId: 'get_on_air',
        summary: "What's on the radio: the YouTube channel's live, if any, and the set on air on the rotation of sets, and what comes next",
        tags: ['Radio'],
        querystring: z
          .object({
            upcoming: wholeNumber(z.int({ error: UPCOMING_ERROR }).min(0, UPCOMING_ERROR).max(MAX_UPCOMING, UPCOMING_ERROR))
              .optional()
              .meta({
                description: `How many of the sets that come next to give, from 0 to ${MAX_UPCOMING}, around the rotation as many times as it takes. Without it or \`hours\`, one round. Not with \`hours\``,
              }),
            hours: wholeNumber(z.int({ error: HOURS_ERROR }).min(1, HOURS_ERROR).max(MAX_HOURS, HOURS_ERROR))
              .optional()
              .meta({
                description: `Rather than how many, the sets that come next that start within that many hours from now, from 1 to ${MAX_HOURS}, around the rotation as many times as it takes, but at most ${MAX_UPCOMING} sets. Not with \`upcoming\``,
              }),
          })
          .refine((query) => query.upcoming === undefined || query.hours === undefined, 'Only one of `upcoming` and `hours` can be given'),
        response: { 200: OnAirNow },
      },
    },
    async (request) => {
      const rotation = await onAirNow()
      // Never waits for YouTube, and isn't reused like the rotation: it's what was read last.
      const live = liveVideo(video.live())
      const { saved } = rotation
      if (!isOnAir(saved)) return { ok: true as const, live, current: null, upcoming: [] }
      // What's on air is always a set of the rotation that isn't skipped, which has a length (see `onAirAt`).
      const onAir = rotation.entries.find(({ setId }) => setId === saved.setId)!
      const { hours } = request.query
      const limit = hours === undefined ? { count: request.query.upcoming } : { count: MAX_UPCOMING, until: Date.now() + hours * HOUR_MS }
      return {
        ok: true as const,
        live,
        current: { set: publicSet(onAir), startedAt: iso(saved.startedAt), durationMs: onAir.durationMs! },
        upcoming: upcoming(rotation.entries, saved, limit).map(({ entry, startsAt }) => ({
          set: publicSet(entry),
          startsAt: iso(startsAt),
          durationMs: entry.durationMs!,
        })),
      }
    },
  )

  api.get(
    '/api/sets/:id/stream',
    {
      schema: {
        summary: 'Where to stream a public set from: its track on SoundCloud, private ones included, when it can be played in full',
        tags: ['Events'],
        params: z.object({ id: SetId }),
        response: { 200: SetStream, 404: ApiError, 503: ApiError },
      },
    },
    async (request, reply) => {
      let track = await store.publicTrack(request.params.id)
      if (!track) return reply.status(404).send(NOT_PLAYABLE)
      // Reads its track when it's due, but only waits for it while nothing has been read of it through its link: otherwise,
      // it's streamed as it was last read, as the radio does, and the read goes on.
      if (track.read?.state != null) void reads.readIfDue(track, 0)
      else {
        await reads.readIfDue(track, readWaitMs)
        track = await store.publicTrack(request.params.id)
        if (!track) return reply.status(404).send(NOT_PLAYABLE)
      }
      const [reason] = trackReasons(track.read)
      if (reason === 'unread') return reply.status(503).send(UNAVAILABLE)
      if (reason) return reply.status(404).send(NOT_PLAYABLE)
      const client = await soundcloud.client()
      try {
        // A track that can be played was read through the link its set has, which gives its secret, if it's private.
        const { url, expiresAt } = await streams(client, track.trackId, track.read!.secretToken)
        return { ok: true as const, url, expiresAt: iso(expiresAt) }
      } catch {
        // Which `streams` logs, when SoundCloud doesn't give it.
        return reply.status(503).send(UNAVAILABLE)
      }
    },
  )

  api.get(
    '/api/admin/radio/rotation',
    {
      config: { access: 'staff', tool: { title: 'Voir la rotation de la radio' } },
      schema: {
        operationId: 'get_rotation',
        summary:
          "The radio's rotation of sets, in order, from the set on air, or, off air, from where the radio comes back on air, with when each set goes on air next, and the sets that are skipped, and why",
        tags: ['Radio'],
        response: { 200: RadioRotation },
      },
    },
    async () => rotationResponse(await store.onAir(Date.now())),
  )

  api.put(
    '/api/admin/radio/rotation',
    {
      config: { access: 'staff', tool: { title: 'Changer la rotation de la radio' } },
      schema: {
        operationId: 'update_rotation_sets',
        summary:
          "Makes the radio's rotation of sets these sets, in this order, from the set to have on air: the first that isn't skipped goes on air right away, from its start, unless it's the set already on air, which goes on. So the rotation, as `get_rotation` gives it, changes nothing, and taking out its first set puts the next one on air. Read it again just before changing it: the set on air moves along as sets end, and sending a rotation read before then puts its first set back on air, from its start. Then reads the tracks of the sets it adds that are due to be read, e.g. those not read within the hour by `get_rotation_candidate`, but at most about 20 a minute: the others are `unread`, and skipped, until they're read, in the minutes that follow. That can put the first of them on air then. Returns the rotation",
        tags: ['Radio'],
        body: RotationRequest,
        response: { 200: RadioRotation, 400: RotationError, 409: RotationError },
      },
    },
    async (request, reply) => {
      let changed: Rotation
      try {
        changed = await store.replace(request.body.sets, request.user!.email)
      } catch (error) {
        if (!(error instanceof RotationRefused)) throw error
        const { status, message, setIndex, reasons } = error
        return reply.status(status).send({ ok: false, error: message, setIndex, reasons })
      }
      request.log.info({ sets: request.body.sets.length, by: request.user!.id }, 'Changed the rotation of sets of the radio')
      // Once it's saved, rather than while it holds the sessions' lock (see `replace`).
      await reads.readChanged(changed, readWaitMs)
      return rotationResponse(await store.afterReads(changed, Date.now()))
    },
  )

  api.get(
    '/api/admin/radio/rotation/candidates',
    {
      config: { access: 'staff', tool: { title: "Voir les sets qu'on peut ajouter à la rotation" } },
      schema: {
        operationId: 'list_rotation_candidates',
        summary: "The sets that can be added to the radio's rotation of sets, and aren't in it, the most recent session first",
        tags: ['Radio'],
        response: { 200: z.object({ ok: z.literal(true), total: Total, sets: z.array(RotationCandidate) }) },
      },
    },
    async () => {
      const sets = (await store.candidates()).map(candidate)
      return { ok: true as const, total: sets.length, sets }
    },
  )

  api.get(
    '/api/admin/radio/rotation/candidates/:id',
    {
      config: { access: 'staff', tool: { title: "Voir un set qu'on peut ajouter à la rotation" } },
      schema: {
        operationId: 'get_rotation_candidate',
        summary:
          "A set that can be added to the radio's rotation of sets, as it would be once added: its track's length, and why it would be skipped, if it would. First reads its track from SoundCloud when it's due to be read, e.g. when it hasn't been read within the hour, which can take a few seconds",
        tags: ['Radio'],
        params: z.object({ id: SetId }),
        response: { 200: z.object({ ok: z.literal(true), set: RotationCandidateWithTrack }), 404: ApiError },
      },
    },
    async (request, reply) => {
      const found = await store.candidate(request.params.id)
      if (!found) return reply.status(404).send(NOT_A_CANDIDATE)
      await reads.readIfDue(found.track, readWaitMs)
      // As it is once its track is read, unless it can't be added anymore meanwhile, e.g. because it was just added.
      const read = await store.candidate(request.params.id)
      return read ? { ok: true as const, set: withTrack(read) } : reply.status(404).send(NOT_A_CANDIDATE)
    },
  )
}
