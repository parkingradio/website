import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { withoutValues } from '../api/errors.js'
import { DATE_TIME_DESCRIPTION, QUEBEC_TIME_RULE, Timestamp, instantWith } from '../api/formats.js'
import { ApiError, ById, firstIssue, multilineText, objectError, zodRoutes } from '../api/schemas.js'
import type { ArtistsStore } from '../artists/store.js'
import type { CollectivesStore } from '../collectives/store.js'
import { turns } from '../core/turns.js'
import { line, sessionTitle } from '../sessions/fields.js'
import { youtubeVideoUrl } from '../sessions/links.js'
import { ConflictError, Link, NO_SUCH_SET, SessionResponse, conflictBody, sessionBody } from '../sessions/routes.js'
import { mayChange } from '../sessions/store.js'
import type { SessionsStore, StoredSetWithSession } from '../sessions/store.js'
import { NOT_THE_ASSIGNEE, sessionsLimitedTo } from '../team/roles.js'
import { scheduledStart, suggestedStart } from './broadcast-start.js'
import { broadcastDescription, broadcastTitle } from './broadcast-text.js'
import { NOT_CONNECTED } from './channel-videos.js'
import type { GoogleLogin } from './google-login.js'
import { GoogleRefused, GoogleUnavailable, YouTubeRefused } from './google.js'
import { BROADCAST_DEFAULTS, LATENCIES } from './youtube.js'
import type { YouTube } from './youtube.js'

// Creating a set's live on YouTube, as a broadcast, from what the server knows of the set, and deleting it (see
// "Broadcasts" in docs/design/server/video.md). The reads of the lives find out when it has started (see reads.ts). None of
// these endpoints is a tool of the MCP server, since creating one publishes on the channel.

const TITLE_MAX_LENGTH = 100
const DESCRIPTION_MAX_LENGTH = 5000
const TITLE = `The title must be text, from 1 to ${TITLE_MAX_LENGTH} characters`
const DESCRIPTION = `The description must be text, up to ${DESCRIPTION_MAX_LENGTH} characters`
const START = `The start must be a date and time ${QUEBEC_TIME_RULE}, e.g. "2026-11-14T21:00-05:00", from the year 2000 to 2999`
const refusesAngles = [/^[^<>]*$/, "YouTube doesn't take < or >"] as const

// What's chosen for a broadcast besides its text and its start, which its draft suggests.
const BroadcastChoices = {
  latency: z.enum(LATENCIES, { error: `The latency must be one of ${LATENCIES.join(', ')}` }).meta({ description: "How far viewers are behind the studio, as YouTube's API names it" }),
  dvr: z.boolean({ error: 'dvr must be true or false' }).meta({ description: "Whether viewers can go back in it while it's live" }),
}

const BroadcastFields = z
  .strictObject(
    {
      title: line(TITLE_MAX_LENGTH, TITLE)
        .min(1, TITLE)
        .regex(...refusesAngles)
        .meta({ description: 'On a single line, trimmed' }),
      description: multilineText(DESCRIPTION_MAX_LENGTH, DESCRIPTION).regex(...refusesAngles),
      start: instantWith(START).meta({ description: `${DATE_TIME_DESCRIPTION}. Once it has passed, or is less than a minute away, it becomes a minute from then` }),
      ...BroadcastChoices,
    },
    { error: objectError('A broadcast must be an object with its title, its description, its start, its latency and its dvr') },
  )
  .meta({ id: 'BroadcastFields' })

const BroadcastDraft = z
  .object({
    ok: z.literal(true),
    title: z.string().meta({ description: `The title the server suggests, which can be longer than the ${TITLE_MAX_LENGTH} characters that YouTube takes` }),
    description: z.string().meta({ description: 'The description it suggests' }),
    start: Timestamp.meta({ description: "The start it suggests: the session's start, plus the durations of the sets before it, or soon, once that has passed" }),
    ...BroadcastChoices,
    withoutLinks: z.array(z.string()).meta({ description: "The names of the set's performers, then of its takeover's collective, that have no links in their profile" }),
  })
  .meta({ id: 'BroadcastDraft' })

const UncertainBroadcast = ApiError.extend({
  youtubeBroadcast: Link.optional().meta({ description: "The broadcast, only when it was created, but couldn't be saved on the set" }),
}).meta({ id: 'UncertainBroadcast' })

// Why a broadcast isn't deleted once its live has started, or when the set has another one, or it has become its video.
const STARTED = 'The live has started on YouTube, or is about to: it becomes the video of the set, and is not deleted'
const NOT_ITS_BROADCAST = 'The set has another live by now, or this one has become its video: it is not deleted'

// Why a request can't go on, with the status to respond with.
type Refusal = { status: 403 | 404 | 409; error: string }
// Why YouTube didn't do what it was asked, with the status to respond with.
type Failure = { status: 400 | 409 | 503; error: string }

// Why `set` can't be given a broadcast, or null when it can.
function whyNot({ set, session }: StoredSetWithSession): string | null {
  if (set.status !== 'planned') return 'Only a planned set can have a broadcast created'
  if (set.youtubeVideoId !== null) return 'This set already has a YouTube video'
  if (set.youtubeBroadcastId !== null) return 'This set already has a broadcast'
  if (session.startAt === null) return 'The session has no start'
  return null
}

type Options = {
  youtube: Pick<YouTube, 'createBroadcast' | 'deleteBroadcast'>
  login: Pick<GoogleLogin, 'accessToken' | 'saved'>
  sessions: Pick<SessionsStore, 'getSetWithSession' | 'giveBroadcast' | 'removeBroadcast'>
  artists: Pick<ArtistsStore, 'get'>
  collectives: Pick<CollectivesStore, 'get'>
  // The server's environment: broadcasts are only public in production.
  environment: string
}

export async function broadcastRoutes(app: FastifyInstance, { youtube, login, sessions, artists, collectives, environment }: Options) {
  const api = zodRoutes(app)
  // The messages of these routes' schemas are whole sentences, which are sent as they are.
  app.setSchemaErrorFormatter(firstIssue)
  // Creations and deletions are made one at a time, so that each one finds the set as the one before left it.
  const inTurn = turns()

  // The set of `request`, with its session, once it's checked that the team member can change it, or why not.
  async function setToChange(request: FastifyRequest<{ Params: { id: string } }>): Promise<StoredSetWithSession | Refusal> {
    const found = await sessions.getSetWithSession(request.params.id)
    if (!found) return { status: 404, error: NO_SUCH_SET.error }
    if (!mayChange(found.session, sessionsLimitedTo(request.user!))) return { status: 403, error: NOT_THE_ASSIGNEE }
    return found
  }

  // Like `setToChange`, once it's also checked that a broadcast can be created for the set.
  async function setToBroadcast(request: FastifyRequest<{ Params: { id: string } }>): Promise<StoredSetWithSession | Refusal> {
    const found = await setToChange(request)
    const refused = 'error' in found ? null : whyNot(found)
    return refused ? { status: 409, error: refused } : found
  }

  // What `ask` gets from YouTube, which it asks with the channel's access token, or why it got nothing.
  async function askYouTube<T>(ask: (token: string) => Promise<T>): Promise<{ answer: T } | Failure> {
    try {
      const access = await login.accessToken()
      if (!access) return { status: 409, error: NOT_CONNECTED.error }
      return { answer: await ask(access.token) }
    } catch (error) {
      // Only the login is refused with this one, before YouTube is asked anything.
      if (error instanceof GoogleRefused) return { status: 409, error: error.message }
      if (error instanceof YouTubeRefused) return { status: 400, error: error.message }
      if (error instanceof GoogleUnavailable) return { status: 503, error: error.message }
      throw error
    }
  }

  api.get(
    '/api/admin/sets/:id/youtube-broadcast/draft',
    {
      config: { access: 'assignee', tool: null },
      schema: {
        summary: "The title, the description, the start and the settings that the server suggests for a set's broadcast on YouTube, and which of its performers, or its takeover's collective, have no links",
        tags: ['Video'],
        params: ById,
        response: { 200: BroadcastDraft, 403: ApiError, 404: ApiError, 409: ConflictError },
      },
    },
    async (request, reply) => {
      const found = await setToBroadcast(request)
      if ('error' in found) return reply.status(found.status).send(conflictBody(found))
      // Without asking Google whether the login still works, which creating the broadcast does.
      if (!(await login.saved()).login) return reply.status(409).send(conflictBody(NOT_CONNECTED))
      const { set, session } = found
      const profiles = await Promise.all([...set.performers.map(({ id }) => artists.get(id)), session.takeover && collectives.get(session.takeover.id)])
      // Without those deleted since the set was read.
      const credited = profiles.filter((profile) => profile !== null)
      return {
        ok: true as const,
        title: broadcastTitle(set.performers, session.takeover && sessionTitle(session), session.startAt!),
        description: broadcastDescription(credited),
        start: suggestedStart(session.startAt!, session.sets, set.position, new Date()).toISOString(),
        ...BROADCAST_DEFAULTS,
        withoutLinks: credited.filter(({ links }) => Object.keys(links).length === 0).map(({ name }) => name),
      }
    },
  )

  api.post(
    '/api/admin/sets/:id/youtube-broadcast',
    {
      config: { access: 'assignee', tool: null },
      schema: {
        summary: "Creates a set's broadcast on YouTube, which becomes its video once its live has started, and returns its session. A 4xx means that this request created nothing",
        tags: ['Video'],
        params: ById,
        body: BroadcastFields,
        response: { 200: SessionResponse, 400: ApiError, 403: ApiError, 404: ApiError, 409: ConflictError, 503: UncertainBroadcast },
      },
    },
    (request, reply) =>
      inTurn(async () => {
        const found = await setToBroadcast(request)
        if ('error' in found) return reply.status(found.status).send(conflictBody(found))
        const { set } = found
        const created = await askYouTube((token) => {
          const start = scheduledStart(request.body.start, new Date())
          return youtube.createBroadcast(token, { ...request.body, start, privacy: environment === 'production' ? 'public' : 'unlisted' })
        })
        if ('error' in created) return reply.status(created.status).send(conflictBody(created))
        const videoId = created.answer
        const change = { youtubeBroadcastId: videoId, updatedBy: request.user!.email, updatedAt: new Date() }
        let failure: unknown
        const saved = await sessions.giveBroadcast(set.id, change).catch((error: unknown) => {
          failure = withoutValues(error)
          return null
        })
        // Never a 4xx, whatever the reason, e.g. the set being deleted meanwhile, since there's a broadcast, which nothing
        // else keeps track of.
        if (!saved) {
          request.log.error({ err: failure, setId: set.id, videoId }, "Failed to save a set's broadcast, which is on YouTube")
          const youtubeBroadcast = { id: videoId, url: youtubeVideoUrl(videoId) }
          return reply.status(503).send({ ok: false, error: "The broadcast was created on YouTube, but couldn't be saved on the set", youtubeBroadcast })
        }
        request.log.info({ setId: set.id, videoId, by: request.user!.id }, "Created a set's broadcast on YouTube")
        return { ok: true as const, session: sessionBody(saved) }
      }),
  )

  api.delete(
    '/api/admin/sets/:id/youtube-broadcast/:broadcastId',
    {
      config: { access: 'assignee', tool: null },
      schema: {
        summary: "Deletes a set's broadcast, on YouTube too, unless its live has started, and returns the set's session",
        tags: ['Video'],
        params: ById.extend({ broadcastId: z.string().meta({ description: "The broadcast's id, which is its video's" }) }),
        response: { 200: SessionResponse, 400: ApiError, 403: ApiError, 404: ApiError, 409: ConflictError, 503: ApiError },
      },
    },
    (request, reply) =>
      inTurn(async () => {
        const found = await setToChange(request)
        if ('error' in found) return reply.status(found.status).send(conflictBody(found))
        const { set, session } = found
        const videoId = request.params.broadcastId
        // It's already deleted, e.g. by an earlier request.
        if (set.youtubeBroadcastId === null && set.youtubeVideoId !== videoId) return { ok: true as const, session: sessionBody(session) }
        if (set.youtubeBroadcastId !== videoId) return reply.status(409).send(conflictBody({ error: NOT_ITS_BROADCAST }))
        const deleted = await askYouTube((token) => youtube.deleteBroadcast(token, videoId))
        if ('error' in deleted) return reply.status(deleted.status).send(conflictBody(deleted))
        if (deleted.answer === 'started') return reply.status(409).send(conflictBody({ error: STARTED }))
        const about = { setId: set.id, videoId, by: request.user!.id }
        if (deleted.answer === 'deleted') request.log.info(about, "Deleted a set's broadcast on YouTube")
        // It can be one of a channel that was connected before, which is then still on that one.
        else request.log.warn(about, "YouTube doesn't have a set's broadcast, which is only taken off the set")
        // When this fails, the set keeps a broadcast that YouTube doesn't have anymore, which trying again takes off.
        const saved = await sessions.removeBroadcast(set.id, videoId, { updatedBy: request.user!.email, updatedAt: new Date() })
        if (!saved) return reply.status(404).send(NO_SUCH_SET)
        return { ok: true as const, session: sessionBody(saved) }
      }),
  )
}
