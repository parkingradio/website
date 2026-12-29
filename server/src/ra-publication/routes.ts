import { buffer } from 'node:stream/consumers'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { bearerToken } from '../api/bearer.js'
import { ApiError, ById, Ok, zodRoutes } from '../api/schemas.js'
import { NOT_THE_ASSIGNEE, sessionsLimitedTo } from '../team/roles.js'
import type { TeamStore } from '../team/store.js'
import { SentRaEvent, after } from '../sessions/fields.js'
import { NO_SUCH_SESSION_ERROR, sessionBody } from '../sessions/routes.js'
import { Conflict, HAS_RA_EVENT, SESSION_CANCELLED, mayChange } from '../sessions/store.js'
import type { SessionsStore, StoredSession } from '../sessions/store.js'
import type { Photos } from '../images/store.js'
import type { RaEventsReader } from '../ra-events/routes.js'
import { nosniff, sendMissingPhoto, sendNoPhoto } from '../images/photo-form.js'
import { RA_FLYER_MAX_BYTES, RA_FLYER_MAX_DIMENSION, raFlyer } from '../images/processing.js'
import type { SoundCloudApp } from '../radio/soundcloud-app.js'
import type { GoogleLogin } from '../video/google-login.js'
import { raEventInput, raPlayerLinks } from './event.js'
import { signRaPublicationToken, verifyRaPublicationToken } from './token.js'
import type { RaPublication } from './token.js'

declare module 'fastify' {
  interface FastifyRequest {
    // What the token of a request to the endpoints that take one is for, with its team member's email, who changes what
    // it changes.
    raPublication: (RaPublication & { email: string }) | null
  }
}

// What the bookmarklet that creates a session's event on RA gets from the server, from RA's pages, with a token that the
// session's page gets for it, and how it then saves the event as the session's (see docs/design/server/ra-publication.md).
// Not tools of the MCP server, since the token is a secret.

// Whether the request comes from RA's site, or one of its subdomains, e.g. its site in French, https://fr.ra.co: the only
// pages that can read the responses of the endpoints that take the token.
const fromRa = ({ headers: { origin } }: FastifyRequest) => origin !== undefined && /^https:\/\/([a-z0-9-]+\.)*ra\.co$/.test(origin)

// The 409 of the endpoints, which says why the session's event can't be published, or saved, with whether it's because
// the session already has one on RA, so that the bookmarklet doesn't have to tell by its message.
const RaPublicationConflict = ApiError.extend({ hasRaEvent: z.literal(true).optional() }).meta({ id: 'RaPublicationConflict' })
type RaPublicationConflict = z.infer<typeof RaPublicationConflict>

const INVALID_TOKEN: ApiError = { ok: false, error: "The token isn't valid, or has expired" }
const NO_START: ApiError = { ok: false, error: 'The session has no start' }
const CANCELLED: ApiError = { ok: false, error: SESSION_CANCELLED }
const HAS_ONE: RaPublicationConflict = { ok: false, error: HAS_RA_EVENT, hasRaEvent: true }
const PLAYED: ApiError = { ok: false, error: 'This session has been played' }
const ENDED: ApiError = { ok: false, error: 'This session has ended' }

// Why the session's event can't be published on RA, if it can't (see "Which sessions can be published" in
// docs/design/server/ra-publication.md).
function whyNotPublishable(row: StoredSession): RaPublicationConflict | null {
  if (row.raEventId !== null) return HAS_ONE
  if (row.startAt === null) return NO_START
  if (row.status === 'cancelled') return CANCELLED
  if (row.status === 'done') return PLAYED
  // Past from its end on, as `hasEnded` in sessions/store.ts has it.
  if (after(row.startAt, row.durationMinutes).getTime() <= Date.now()) return ENDED
  return null
}

const RaPublishedEvent = z
  .object({
    title: z.string(),
    startTime: z.string().meta({ description: 'Its start, in Québec time without its offset, e.g. "2026-11-20T21:00:00.000"' }),
    endTime: z.string().meta({ description: 'Its end, in Québec time without its offset' }),
    lineup: z.string().meta({
      description:
        "One performer per line: those of its sets that aren't cancelled, in order, each artist once, or else OPEN JAM for a synth meetup, or its title",
    }),
    venueId: z.string().meta({ description: "Parking Radio's venue on RA" }),
    promoterIds: z.array(z.string()).meta({ description: "Parking Radio's promoter page on RA" }),
    content: z.string().meta({ description: "The session's effective description" }),
    promotionalLinks: z
      .array(z.object({ title: z.string(), url: z.string() }))
      .meta({ description: "The event's promotional links on RA: Parking Radio's site and Instagram, each with its title" }),
    playerLinks: z.array(z.object({ sourceId: z.string() })).meta({
      description:
        "The event's media links on RA: Parking Radio's YouTube channel, by its handle, then its SoundCloud account, each left out while it isn't known, so empty while neither is",
    }),
    submissionSource: z.literal('SUBMITEVENTPAGE'),
  })
  .meta({ id: 'RaPublishedEvent', description: "The session's event, as RA's `EventInput`" })

const RaPublicationResponse = z
  .object({
    ok: z.literal(true),
    environment: z.string().meta({ description: "The server's environment, as GET /api/config gives it" }),
    session: z.string().meta({ description: "The session's id" }),
    hasFlyer: z.boolean().meta({ description: 'Whether the session has a flyer, which GET /api/ra-publication/flyer gives' }),
    event: RaPublishedEvent,
  })
  .meta({ id: 'RaPublication' })

type Options = {
  store: SessionsStore
  // Who the tokens' team members are, and the version of their sessions.
  team: Pick<TeamStore, 'findMember'>
  // Where sessions' flyers are kept.
  photos: Pick<Photos, 'read'>
  // The server's environment, which the bookmarklet warns about outside production.
  environment: string
  // Parking Radio's events, read from RA, which are read again once the bookmarklet saved one it created.
  raEvents: Pick<RaEventsReader, 'invalidate'>
  // Where Parking Radio's media links come from: its YouTube channel's handle, with the channel's Google login, and its
  // SoundCloud account, with the SoundCloud app's credentials.
  googleLogin: Pick<GoogleLogin, 'saved'>
  soundcloud: Pick<SoundCloudApp, 'credentials'>
}

export async function raPublicationRoutes(app: FastifyInstance, options: Options) {
  zodRoutes(app).post(
    '/api/admin/sessions/:id/ra-publication',
    {
      config: { access: 'assignee', tool: null },
      schema: {
        summary: "A token for publishing a session's event on Resident Advisor with the bookmarklet, which lasts an hour",
        tags: ['Publishing on RA'],
        params: ById,
        response: { 200: z.object({ ok: z.literal(true), token: z.string() }).meta({ id: 'RaPublicationToken' }), 403: ApiError, 404: ApiError, 409: RaPublicationConflict },
      },
    },
    async (request, reply) => {
      const row = await options.store.get(request.params.id)
      if (!row) return reply.status(404).send(NO_SUCH_SESSION_ERROR)
      // The token isn't checked against the session's assignees again once it's given (see "The token" in
      // docs/design/server/ra-publication.md), so this is the only check, which needs no transaction.
      if (!mayChange(row, sessionsLimitedTo(request.user!))) return reply.status(403).send({ ok: false, error: NOT_THE_ASSIGNEE })
      const refused = whyNotPublishable(row)
      if (refused) return reply.status(409).send(refused)
      const { id: userId, sessionVersion } = request.user!
      return { ok: true as const, token: await signRaPublicationToken({ session: request.params.id, userId, sessionVersion }) }
    },
  )

  await app.register(tokenRoutes, options)
}

// The endpoints that take the token, which the bookmarklet calls from RA's pages.
async function tokenRoutes(app: FastifyInstance, { store, team, photos, environment, raEvents, googleLogin, soundcloud }: Options) {
  app.decorateRequest('raPublication', null)

  // Every response, whether it succeeds or fails, unexpectedly too, is never kept, and RA's pages can read it, without
  // cookies. In onSend, since the error handler removes the headers set before.
  app.addHook('onSend', async (request, reply) => {
    reply.header('cache-control', 'no-store')
    reply.header('vary', 'Origin')
    if (fromRa(request)) reply.header('access-control-allow-origin', request.headers.origin)
  })

  // The token is checked before anything else is read, e.g. a body. It's only valid while its team member's sessions
  // have its version: revoking them, or their choosing a new password, ends it.
  app.addHook('onRequest', async (request, reply) => {
    if (request.method === 'OPTIONS') return
    const token = bearerToken(request)
    const publication = token ? await verifyRaPublicationToken(token) : null
    const user = publication && (await team.findMember(publication.userId))
    if (!publication || !user || user.sessionVersion !== publication.sessionVersion) return reply.code(403).send(INVALID_TOKEN)
    request.raPublication = { ...publication, email: user.email }
  })

  // Browsers ask whether RA's pages may send the token, since it's in a header, and JSON (a preflight). The same answer
  // for every endpoint, whose routes say which method each one takes.
  const preflight = async (request: FastifyRequest, reply: FastifyReply) => {
    if (fromRa(request)) reply.header('access-control-allow-methods', 'GET, PUT').header('access-control-allow-headers', 'Authorization, Content-Type')
    return reply.code(204).send()
  }
  for (const path of ['/api/ra-publication', '/api/ra-publication/flyer', '/api/ra-publication/ra-event']) app.options(path, preflight)

  zodRoutes(app).get(
    '/api/ra-publication',
    {
      schema: {
        summary: "The event that the bookmarklet creates on Resident Advisor for the session of the token in `Authorization: Bearer <token>`",
        tags: ['Publishing on RA'],
        response: { 200: RaPublicationResponse, 403: ApiError, 404: ApiError, 409: RaPublicationConflict },
      },
    },
    async (request, reply) => {
      const row = await store.get(request.raPublication!.session)
      if (!row) return reply.status(404).send(NO_SUCH_SESSION_ERROR)
      // Again, since the session can have changed, or ended, since the token was given.
      const refused = whyNotPublishable(row)
      if (refused) return reply.status(409).send(refused)
      const session = sessionBody(row)
      const [{ login }, soundcloudApp] = await Promise.all([googleLogin.saved(), soundcloud.credentials()])
      const playerLinks = raPlayerLinks({ youtubeHandle: login?.handle, soundcloudUrl: soundcloudApp?.account?.url })
      // It has a start, and so an end, which whyNotPublishable checked.
      const event = raEventInput(session, session.start!, session.end!, playerLinks)
      return { ok: true as const, environment, session: session.id, hasFlyer: session.hasFlyer, event }
    },
  )

  zodRoutes(app).get(
    '/api/ra-publication/flyer',
    {
      schema: {
        summary: "The flyer of the session of the token in `Authorization: Bearer <token>`, as a JPEG within RA's limits, which the bookmarklet uploads to Resident Advisor",
        tags: ['Publishing on RA'],
        response: {
          200: {
            description: `The session's flyer, as a JPEG of at most ${RA_FLYER_MAX_DIMENSION} × ${RA_FLYER_MAX_DIMENSION} pixels and ${RA_FLYER_MAX_BYTES.toLocaleString('en')} bytes. ${nosniff}`,
            content: { 'image/jpeg': { schema: z.instanceof(Buffer).meta({ type: 'string', format: 'binary' }) } },
          },
          403: ApiError,
          404: ApiError,
        },
      },
    },
    async (request, reply) => {
      const row = await store.get(request.raPublication!.session)
      if (!row) return reply.status(404).send(NO_SUCH_SESSION_ERROR)
      if (!row.flyerKey) return sendNoPhoto(reply, 'session')
      const flyer = await photos.read(row.flyerKey)
      if (!flyer) return sendMissingPhoto(reply, row.flyerKey, 'session')
      return reply
        .header('Content-Type', 'image/jpeg')
        .header('X-Content-Type-Options', 'nosniff')
        .send(await raFlyer(await buffer(flyer)))
    },
  )

  zodRoutes(app).put(
    '/api/ra-publication/ra-event',
    {
      schema: {
        summary:
          "Saves the event that the bookmarklet created on Resident Advisor as the `raEvent` of the session of the token in `Authorization: Bearer <token>`, only while it has none, as the token's team member",
        tags: ['Publishing on RA'],
        body: z.object({ raEvent: SentRaEvent }),
        response: { 200: Ok, 403: ApiError, 404: ApiError, 409: RaPublicationConflict },
      },
    },
    async (request, reply) => {
      const { session, email } = request.raPublication!
      try {
        const saved = await store.setRaEvent(session, { raEventId: request.body.raEvent, updatedBy: email, updatedAt: new Date() })
        if (!saved) return reply.status(404).send(NO_SUCH_SESSION_ERROR)
      } catch (error) {
        if (error instanceof Conflict) return reply.status(409).send(HAS_ONE)
        throw error
      }
      // So that the session's page names the event it now has. Only once per session, since it's only saved while the
      // session has none, so that a token can't have RA asked over and over.
      raEvents.invalidate()
      return { ok: true as const }
    },
  )
}
