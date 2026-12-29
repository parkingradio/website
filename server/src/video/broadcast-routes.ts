import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { withoutValues } from '../api/errors.js'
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
import { broadcastDescription, broadcastTitle } from './broadcast-text.js'
import { NOT_CONNECTED } from './channel-videos.js'
import type { GoogleLogin } from './google-login.js'
import { GoogleRefused, GoogleUnavailable, YouTubeRefused } from './google.js'
import type { YouTube } from './youtube.js'

// Creating a set's live on YouTube, as a broadcast, from what the server knows of the set (see "Broadcasts" in
// docs/design/server/video.md). The reads of the lives then find out when it has started (see reads.ts), and taking it off
// the set, which YouTube isn't told, is one of the sets' endpoints (see sessions/routes.ts). None of them is a tool of the
// MCP server, since creating one publishes on the channel.

const TITLE_MAX_LENGTH = 100
const DESCRIPTION_MAX_LENGTH = 5000
const TITLE = `The title must be text, from 1 to ${TITLE_MAX_LENGTH} characters`
const DESCRIPTION = `The description must be text, up to ${DESCRIPTION_MAX_LENGTH} characters`
const refusesAngles = [/^[^<>]*$/, "YouTube doesn't take < or >"] as const

const BroadcastFields = z
  .strictObject(
    {
      title: line(TITLE_MAX_LENGTH, TITLE)
        .min(1, TITLE)
        .regex(...refusesAngles)
        .meta({ description: 'On a single line, trimmed' }),
      description: multilineText(DESCRIPTION_MAX_LENGTH, DESCRIPTION).regex(...refusesAngles),
    },
    { error: objectError('A broadcast must be an object with its title and its description') },
  )
  .meta({ id: 'BroadcastFields' })

const BroadcastDraft = z
  .object({
    ok: z.literal(true),
    title: z.string().meta({ description: `The title the server suggests, which can be longer than the ${TITLE_MAX_LENGTH} characters that YouTube takes` }),
    description: z.string().meta({ description: 'The description it suggests' }),
    withoutLinks: z.array(z.string()).meta({ description: "The names of the set's performers, then of its takeover's collective, that have no links in their profile" }),
  })
  .meta({ id: 'BroadcastDraft' })

const UncertainBroadcast = ApiError.extend({
  youtubeBroadcast: Link.optional().meta({ description: "The broadcast, only when it was created, but couldn't be saved on the set" }),
}).meta({ id: 'UncertainBroadcast' })

// How long after it's created a broadcast is scheduled at the soonest, since YouTube only takes a start in the future.
const SOONEST_START_MS = 60 * 1000

// Why a request can't go on, with the status to respond with.
type Refusal = { status: 403 | 404 | 409; error: string }

// Why `set` can't be given a broadcast, or null when it can.
function whyNot({ set, session }: StoredSetWithSession): string | null {
  if (set.status !== 'planned') return 'Only a planned set can have a broadcast created'
  if (set.youtubeVideoId !== null) return 'This set already has a YouTube video'
  if (set.youtubeBroadcastId !== null) return 'This set already has a broadcast'
  if (session.startAt === null) return 'The session has no start'
  return null
}

type Options = {
  youtube: Pick<YouTube, 'createBroadcast'>
  login: Pick<GoogleLogin, 'accessToken' | 'saved'>
  sessions: Pick<SessionsStore, 'getSetWithSession' | 'giveBroadcast'>
  artists: Pick<ArtistsStore, 'get'>
  collectives: Pick<CollectivesStore, 'get'>
  // The server's environment: broadcasts are only public in production.
  environment: string
}

export async function broadcastRoutes(app: FastifyInstance, { youtube, login, sessions, artists, collectives, environment }: Options) {
  const api = zodRoutes(app)
  // The messages of these routes' schemas are whole sentences, which are sent as they are.
  app.setSchemaErrorFormatter(firstIssue)
  // Creations are made one at a time, so that each one finds the broadcast that the one before gave the same set.
  const inTurn = turns()

  // The set of `request`, with its session, once it's checked that the team member can create its broadcast, or why not.
  async function setToBroadcast(request: FastifyRequest<{ Params: { id: string } }>): Promise<StoredSetWithSession | Refusal> {
    const found = await sessions.getSetWithSession(request.params.id)
    if (!found) return { status: 404, error: NO_SUCH_SET.error }
    if (!mayChange(found.session, sessionsLimitedTo(request.user!))) return { status: 403, error: NOT_THE_ASSIGNEE }
    const refused = whyNot(found)
    return refused ? { status: 409, error: refused } : found
  }

  api.get(
    '/api/admin/sets/:id/youtube-broadcast/draft',
    {
      config: { access: 'assignee', tool: null },
      schema: {
        summary: "The title and the description that a set's broadcast on YouTube would have, and which of its performers, or its takeover's collective, have no links",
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
        const { set, session } = found
        let videoId: string
        try {
          const access = await login.accessToken()
          if (!access) return reply.status(409).send(conflictBody(NOT_CONNECTED))
          const start = new Date(Math.max(session.startAt!.getTime(), Date.now() + SOONEST_START_MS))
          videoId = await youtube.createBroadcast(access.token, { ...request.body, start, privacy: environment === 'production' ? 'public' : 'unlisted' })
        } catch (error) {
          // Only the login is refused with this one, before YouTube is asked anything.
          if (error instanceof GoogleRefused) return reply.status(409).send(conflictBody({ error: error.message }))
          if (error instanceof YouTubeRefused) return reply.status(400).send({ ok: false, error: error.message })
          if (error instanceof GoogleUnavailable) return reply.status(503).send({ ok: false, error: error.message })
          throw error
        }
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
}
