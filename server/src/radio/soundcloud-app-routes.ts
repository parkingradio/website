import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { errorMessage } from '../api/errors.js'
import { ApiError, Credential, Ok, Timestamp, zodRoutes } from '../api/schemas.js'
import type { SoundCloudClient, SoundCloudCredentials } from './soundcloud.js'
import type { SoundCloudApp } from './soundcloud-app.js'
import type { StoredSoundCloudCredentials } from './soundcloud-credentials.js'

// The team endpoints of the SoundCloud app the server reads SoundCloud through (see "The SoundCloud app" in
// docs/design/server/radio.md).

const CredentialsRequest = z.object({ clientId: Credential, clientSecret: Credential })

// What `GET` and `PUT /api/admin/radio/credentials` respond. The secret is never sent back.
const RadioCredentials = z
  .object({
    ok: z.literal(true),
    credentials: z.object({ clientId: z.string(), updatedBy: z.string(), updatedAt: Timestamp }).nullable(),
  })
  .meta({ id: 'RadioCredentials' })
type RadioCredentials = z.infer<typeof RadioCredentials>

function credentialsResponse(credentials: StoredSoundCloudCredentials | null): RadioCredentials {
  return {
    ok: true,
    credentials: credentials && { clientId: credentials.clientId, updatedBy: credentials.updatedBy, updatedAt: credentials.updatedAt.toISOString() },
  }
}

export async function soundCloudAppRoutes(app: FastifyInstance, { soundcloud: soundcloudApp }: { soundcloud: SoundCloudApp }) {
  // The credentials are values of the queries that save them, which the app's error handler keeps out of the logs and
  // responses (see `useApiErrors`).
  const api = zodRoutes(app)

  api.get(
    '/api/admin/radio/credentials',
    {
      config: { access: 'staff', tool: { title: "Voir l'app SoundCloud" } },
      schema: {
        operationId: 'get_soundcloud_app',
        summary: 'The SoundCloud app the server reads SoundCloud through',
        tags: ['Radio'],
        response: { 200: RadioCredentials },
      },
    },
    async () => credentialsResponse(await soundcloudApp.credentials()),
  )

  // The credentials that were sent, with a client that uses them, once SoundCloud accepts them, or the error to respond
  // with.
  async function checkedCredentials(
    credentials: SoundCloudCredentials,
  ): Promise<{ credentials: SoundCloudCredentials; soundcloud: SoundCloudClient } | { status: 400 | 503; error: string }> {
    const soundcloud = soundcloudApp.newClient(credentials)
    try {
      if (!(await soundcloud.checkCredentials())) return { status: 400, error: 'SoundCloud refused these credentials' }
    } catch (error) {
      app.log.error(error, 'Failed to check SoundCloud credentials')
      return { status: 503, error: `The credentials cannot be checked with SoundCloud: ${errorMessage(error)}` }
    }
    return { credentials, soundcloud }
  }

  api.post(
    '/api/admin/radio/credentials/check',
    {
      config: { access: 'admin', tool: null },
      schema: {
        summary: 'Whether SoundCloud accepts credentials, without saving them',
        tags: ['Radio'],
        body: CredentialsRequest,
        response: { 200: Ok, 400: ApiError, 503: ApiError },
      },
    },
    async (request, reply) => {
      const checked = await checkedCredentials(request.body)
      if ('error' in checked) return reply.status(checked.status).send({ ok: false, error: checked.error })
      return { ok: true as const }
    },
  )

  api.put(
    '/api/admin/radio/credentials',
    {
      config: { access: 'admin', tool: null },
      schema: {
        summary: 'Entering the credentials of the SoundCloud app',
        tags: ['Radio'],
        body: CredentialsRequest,
        response: { 200: RadioCredentials, 400: ApiError, 503: ApiError },
      },
    },
    async (request, reply) => {
      // They're checked again, even if they were just checked, so that a typo can't take the radio off air.
      const checked = await checkedCredentials(request.body)
      if ('error' in checked) return reply.status(checked.status).send({ ok: false, error: checked.error })
      const { credentials, soundcloud } = checked

      const saved = { ...credentials, updatedBy: request.user!.email, updatedAt: new Date() }
      // The client already has a token, so it's used rather than one that would ask for another.
      await soundcloudApp.save(saved, soundcloud)
      request.log.info({ clientId: credentials.clientId, by: saved.updatedBy }, 'Changed the credentials of the SoundCloud app of the radio')
      return credentialsResponse(saved)
    },
  )
}
