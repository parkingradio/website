import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { ApiError, Credential, Ok, Timestamp, zodRoutes } from '../api/schemas.js'
import { logWithRequest } from '../core/logger.js'
import { CannotConnect } from './google-login.js'
import type { GoogleLogin } from './google-login.js'
import { GoogleRefused, GoogleUnavailable, YouTubeRefused } from './google.js'
import type { VideoReads } from './reads.js'

// The Google login with which the server reads the YouTube channel, and the OAuth client it's made with (see "The login
// and its client" in docs/design/server/video.md).

const CLIENT_ID = /^[A-Za-z0-9-]+\.apps\.googleusercontent\.com$/
const ClientRequest = z.object({
  clientId: Credential.regex(CLIENT_ID, "Not a Google OAuth client's ID, which ends with .apps.googleusercontent.com").meta({
    description: `The client's ID, which ends with .apps.googleusercontent.com. ${Credential.description}`,
  }),
  clientSecret: Credential.meta({ description: `The client's secret. ${Credential.description}` }),
})

// What Google sent the browser back with.
const ConnectRequest = z.object({ code: z.string().min(1), state: z.string().min(1) })

// The client's secret and the login's refresh token are never sent back.
const GoogleLoginResponse = z
  .object({
    ok: z.literal(true),
    redirectAddress: z.string().meta({ description: 'The redirect address to enter for the client on Google Cloud' }),
    client: z.object({ clientId: z.string(), updatedBy: z.string(), updatedAt: Timestamp }).nullable().meta({ description: "The OAuth client, or null until it's entered" }),
    login: z
      .object({
        channelId: z.string(),
        handle: z.string().nullable().meta({ description: "The channel's handle when it was connected, e.g. @parkingdotradio, or null when it had none" }),
        connectedBy: z.string(),
        connectedAt: Timestamp,
        error: z.string().nullable().meta({ description: "Why the last read of YouTube through it failed, e.g. because it doesn't work anymore, or null" }),
      })
      .nullable()
      .meta({ description: "The login, or null while the channel isn't connected" }),
  })
  .meta({ id: 'GoogleLogin' })
type GoogleLoginResponse = z.infer<typeof GoogleLoginResponse>

// Waits for `work`, and gives what to respond with when Google, YouTube or the login refuses it, or null when it's done.
// Throws the other errors, e.g. the database's, for the app's error handler, which keeps their values, e.g. a refresh token,
// out of the logs and responses (see `useApiErrors`).
async function failureOf(request: FastifyRequest, work: Promise<void>): Promise<{ status: 400 | 503; body: ApiError } | null> {
  try {
    await work
    return null
  } catch (error) {
    if (error instanceof GoogleUnavailable) return { status: 503, body: { ok: false, error: error.message } }
    if (error instanceof CannotConnect) logWithRequest(request, { error: error.logged })
    if (error instanceof GoogleRefused || error instanceof YouTubeRefused || error instanceof CannotConnect) return { status: 400, body: { ok: false, error: error.message } }
    throw error
  }
}

export async function googleLoginRoutes(app: FastifyInstance, { login, reads }: { login: GoogleLogin; reads: Pick<VideoReads, 'current' | 'refresh'> }) {
  const api = zodRoutes(app)

  // Field by field, so that no secret can end up in it, even before the response's schema leaves it out.
  async function status(): Promise<GoogleLoginResponse> {
    const [{ client, login: connected }, read] = await Promise.all([login.saved(), reads.current()])
    return {
      ok: true,
      redirectAddress: login.redirectAddress,
      client: client && { clientId: client.clientId, updatedBy: client.updatedBy, updatedAt: client.updatedAt.toISOString() },
      login: connected && {
        channelId: connected.channelId,
        handle: connected.handle,
        connectedBy: connected.connectedBy,
        connectedAt: connected.connectedAt.toISOString(),
        error: read?.error ?? null,
      },
    }
  }

  api.get(
    '/api/admin/video/google-login',
    {
      config: { access: 'admin', tool: null },
      schema: {
        summary: "The YouTube channel's Google login, and why it doesn't work, if it doesn't, and the OAuth client it's made with",
        tags: ['Video'],
        response: { 200: GoogleLoginResponse },
      },
    },
    () => status(),
  )

  api.post(
    '/api/admin/video/google-client/check',
    {
      config: { access: 'admin', tool: null },
      schema: {
        summary: 'Whether Google accepts an OAuth client, without saving it',
        tags: ['Video'],
        body: ClientRequest,
        response: { 200: Ok, 400: ApiError, 503: ApiError },
      },
    },
    async (request, reply) => {
      const failed = await failureOf(request, login.checkClient(request.body))
      if (failed) return reply.status(failed.status).send(failed.body)
      return { ok: true as const }
    },
  )

  api.put(
    '/api/admin/video/google-client',
    {
      config: { access: 'admin', tool: null },
      schema: {
        summary: 'Entering the OAuth client that the YouTube channel is connected with',
        tags: ['Video'],
        body: ClientRequest,
        response: { 200: GoogleLoginResponse, 400: ApiError, 503: ApiError },
      },
    },
    async (request, reply) => {
      const failed = await failureOf(request, login.checkClient(request.body))
      if (failed) return reply.status(failed.status).send(failed.body)
      await login.saveClient({ ...request.body, updatedBy: request.user!.email, updatedAt: new Date() })
      request.log.info({ by: request.user!.id }, 'Changed the OAuth client of the Google login')
      await reads.refresh()
      return status()
    },
  )

  api.post(
    '/api/admin/video/google-login/start',
    {
      config: { access: 'admin', tool: null },
      schema: {
        summary: 'Starting to connect the YouTube channel, which gives where to send the browser to log in to Google',
        tags: ['Video'],
        response: {
          200: z.object({ ok: z.literal(true), address: z.string().meta({ description: "Google's page, or with the stand-in, a path of the site" }) }),
          409: ApiError,
        },
      },
    },
    async (request, reply) => {
      const address = await login.begin(request.user!.id)
      if (!address) return reply.status(409).send({ ok: false, error: 'The OAuth client has to be entered first' })
      return { ok: true as const, address }
    },
  )

  api.post(
    '/api/admin/video/google-login',
    {
      config: { access: 'admin', tool: null },
      schema: {
        summary: 'Connecting the YouTube channel, with what Google sent the browser back with',
        tags: ['Video'],
        body: ConnectRequest,
        response: { 200: GoogleLoginResponse, 400: ApiError, 503: ApiError },
      },
    },
    async (request, reply) => {
      const failed = await failureOf(request, login.connect(request.body, request.user!))
      if (failed) return reply.status(failed.status).send(failed.body)
      await reads.refresh()
      return status()
    },
  )

  api.delete(
    '/api/admin/video/google-login',
    {
      config: { access: 'admin', tool: null },
      schema: {
        summary: 'Disconnecting the YouTube channel, which revokes the login at Google',
        tags: ['Video'],
        response: { 200: GoogleLoginResponse, 503: ApiError },
      },
    },
    async (request, reply) => {
      const failed = await failureOf(request, login.disconnect(request.user!))
      // Whatever the reason, the login is still there, and can be disconnected later.
      if (failed) return reply.status(503).send(failed.body)
      await reads.refresh()
      return status()
    },
  )
}
