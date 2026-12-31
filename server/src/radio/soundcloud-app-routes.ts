import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { errorMessage } from '../api/errors.js'
import { ApiError, Credential, Ok, Timestamp, zodRoutes } from '../api/schemas.js'
import { linkSite, parseLink } from '../artists/profile.js'
import type { SoundCloudClient, SoundCloudCredentials, SoundCloudUser } from './soundcloud.js'
import { soundCloudFailure, soundCloudLevel } from './soundcloud-app.js'
import type { SoundCloudApp } from './soundcloud-app.js'
import type { StoredSoundCloudCredentials } from './soundcloud-credentials.js'

// The team endpoints of the SoundCloud app the server reads SoundCloud through, which is entered with Parking Radio's
// account (see "The SoundCloud app" and "Parking Radio's account" in docs/design/server/radio.md).

const CredentialsRequest = z.object({
  clientId: Credential,
  clientSecret: Credential,
  account: Credential.meta({ description: `Parking Radio's account: its name, or a link to it. ${Credential.description}` }),
})

const SOUNDCLOUD = linkSite('soundcloud')

// What `GET` and `PUT /api/admin/radio/credentials` respond. The secret is never sent back.
const RadioCredentials = z
  .object({
    ok: z.literal(true),
    credentials: z
      .object({
        clientId: z.string(),
        account: z
          .string()
          .nullable()
          .meta({ description: "Parking Radio's account's link, or null when it isn't known" }),
        updatedBy: z.string(),
        updatedAt: Timestamp,
      })
      .nullable(),
  })
  .meta({ id: 'RadioCredentials' })
type RadioCredentials = z.infer<typeof RadioCredentials>

function credentialsResponse(credentials: StoredSoundCloudCredentials | null): RadioCredentials {
  return {
    ok: true,
    credentials: credentials && {
      clientId: credentials.clientId,
      account: credentials.account?.url ?? null,
      updatedBy: credentials.updatedBy,
      updatedAt: credentials.updatedAt.toISOString(),
    },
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
        summary: "The SoundCloud app the server reads SoundCloud through, and Parking Radio's account",
        tags: ['Radio'],
        response: { 200: RadioCredentials },
      },
    },
    async () => credentialsResponse(await soundcloudApp.credentials()),
  )

  // The credentials that were sent, with the account found through them, and a client that uses them, once SoundCloud
  // accepts them and finds the account, or the error to respond with.
  async function checkedCredentials({
    account: sent,
    ...credentials
  }: z.infer<typeof CredentialsRequest>): Promise<
    { credentials: SoundCloudCredentials; account: SoundCloudUser; soundcloud: SoundCloudClient } | { status: 400 | 503; error: string }
  > {
    // Read like an artist's SoundCloud link, but with an error of its own: parseLink's errors are meant for artists, in
    // French, while this endpoint's are in English.
    const name = parseLink(SOUNDCLOUD, sent).value?.toLowerCase()
    if (!name) return { status: 400, error: "Not a SoundCloud account's name or link" }
    const soundcloud = soundcloudApp.newClient(credentials)
    try {
      if (!(await soundcloud.checkCredentials())) return { status: 400, error: 'SoundCloud refused these credentials' }
      // Through the token it was just given.
      const account = await soundcloud.resolveUser(SOUNDCLOUD.url(name))
      if (!account) return { status: 400, error: 'SoundCloud shows no account there' }
      return { credentials, account, soundcloud }
    } catch (error) {
      app.log[soundCloudLevel(error)](soundCloudFailure(error), 'Failed to check SoundCloud credentials')
      return { status: 503, error: `The credentials cannot be checked with SoundCloud: ${errorMessage(error)}` }
    }
  }

  api.post(
    '/api/admin/radio/credentials/check',
    {
      config: { access: 'admin', tool: null },
      schema: {
        summary: "Whether SoundCloud accepts credentials and finds Parking Radio's account, without saving them",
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
        summary: "Entering the credentials of the SoundCloud app, with Parking Radio's account",
        tags: ['Radio'],
        body: CredentialsRequest,
        response: { 200: RadioCredentials, 400: ApiError, 503: ApiError },
      },
    },
    async (request, reply) => {
      // They're checked again, even if they were just checked, so that a typo can't take the radio off air.
      const checked = await checkedCredentials(request.body)
      if ('error' in checked) return reply.status(checked.status).send({ ok: false, error: checked.error })
      const { credentials, account, soundcloud } = checked

      const saved = { ...credentials, account, updatedBy: request.user!.email, updatedAt: new Date() }
      // The client already has a token, so it's used rather than one that would ask for another.
      await soundcloudApp.save(saved, soundcloud)
      request.log.info({ clientId: credentials.clientId, account: account.url, by: request.user!.id }, 'Changed the credentials of the SoundCloud app of the radio')
      return credentialsResponse(saved)
    },
  )
}
