import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { errorMessage } from '../api/errors.js'
import { ApiError, Credential, Timestamp, zodRoutes } from '../api/schemas.js'
import { linkSite, parseLink } from '../artists/profile.js'
import type { Queryable } from '../db/connection.js'
import { soundcloudAccount } from '../db/schema.js'
import { NO_CREDENTIALS } from './soundcloud-app.js'
import type { SoundCloudApp } from './soundcloud-app.js'

// Parking Radio's account on SoundCloud, as entered on the admin pages, once SoundCloud found it, and its team endpoints
// (see "Parking Radio's account" in docs/design/server/radio.md).

export type SoundCloudAccount = {
  // SoundCloud's URN for the account, e.g. "soundcloud:users:1", which its tracks are listed by, and its link, as
  // SoundCloud gave it when it was entered, which RA's events link to.
  userUrn: string
  url: string
  // The email of the team member who last changed it, and when.
  updatedBy: string
  updatedAt: Date
}

export type SoundCloudAccountStore = {
  // Null until the account has been entered.
  load(): Promise<SoundCloudAccount | null>
  save(account: SoundCloudAccount): Promise<void>
}

export function soundCloudAccountStore(db: Queryable): SoundCloudAccountStore {
  return {
    async load() {
      const [row] = await db.select().from(soundcloudAccount)
      return row ? { userUrn: row.userUrn, url: row.url, updatedBy: row.updatedBy, updatedAt: row.updatedAt } : null
    },

    async save(account) {
      await db.insert(soundcloudAccount).values(account).onConflictDoUpdate({ target: soundcloudAccount.id, set: account })
    },
  }
}

export const NO_ACCOUNT = "Parking Radio's SoundCloud account has not been entered yet"

// What `GET` and `PUT /api/admin/radio/soundcloud-account` respond.
const SoundCloudAccountResponse = z
  .object({
    ok: z.literal(true),
    account: z
      .object({
        url: z.string().meta({ description: 'Its link, as SoundCloud gave it when it was entered' }),
        updatedBy: z.string(),
        updatedAt: Timestamp,
      })
      .nullable(),
  })
  .meta({ id: 'SoundCloudAccount' })
type SoundCloudAccountResponse = z.infer<typeof SoundCloudAccountResponse>

function accountResponse(account: SoundCloudAccount | null): SoundCloudAccountResponse {
  return { ok: true, account: account && { url: account.url, updatedBy: account.updatedBy, updatedAt: account.updatedAt.toISOString() } }
}

const SOUNDCLOUD = linkSite('soundcloud')

// What's sent for the account: its name, or a link to it, trimmed, and as long as credentials can be.
const SentAccount = Credential.meta({ description: `The account's name, or a link to it. ${Credential.description}` })

export async function soundCloudAccountRoutes(
  app: FastifyInstance,
  { soundcloud, account: store }: { soundcloud: SoundCloudApp; account: SoundCloudAccountStore },
) {
  const api = zodRoutes(app)

  api.get(
    '/api/admin/radio/soundcloud-account',
    {
      config: { access: 'admin', tool: { title: 'Voir le compte SoundCloud' } },
      schema: {
        operationId: 'get_soundcloud_account',
        summary: "Parking Radio's account on SoundCloud, whose tracks are listed, and which its events on RA link to",
        tags: ['Radio'],
        response: { 200: SoundCloudAccountResponse },
      },
    },
    async () => accountResponse(await store.load()),
  )

  // Not a tool: a model reading what the public wrote could be led to point Parking Radio's links at another account (see
  // "Tools" in docs/design/server/mcp.md).
  api.put(
    '/api/admin/radio/soundcloud-account',
    {
      config: { access: 'admin', tool: null },
      schema: {
        summary: "Entering Parking Radio's account on SoundCloud, once SoundCloud finds it",
        tags: ['Radio'],
        body: z.object({ account: SentAccount }),
        response: { 200: SoundCloudAccountResponse, 400: ApiError, 409: ApiError, 503: ApiError },
      },
    },
    async (request, reply) => {
      // Read like an artist's SoundCloud link, but with an error of its own: parseLink's errors are meant for artists, in
      // French, while this endpoint's are in English.
      const name = parseLink(SOUNDCLOUD, request.body.account).value?.toLowerCase()
      if (!name) return reply.status(400).send({ ok: false, error: "Not a SoundCloud account's name or link" })

      // It's found through the SoundCloud app.
      const entered = await soundcloud.entered()
      if (!entered) return reply.status(409).send({ ok: false, error: NO_CREDENTIALS })
      let user
      try {
        user = await entered.client.resolveUser(SOUNDCLOUD.url(name))
      } catch (error) {
        app.log.error(error, "Failed to resolve Parking Radio's account through SoundCloud")
        return reply.status(503).send({ ok: false, error: `The account cannot be resolved through SoundCloud: ${errorMessage(error)}` })
      }
      if (!user) return reply.status(400).send({ ok: false, error: 'SoundCloud shows no account there' })

      const saved = { userUrn: user.urn, url: user.url, updatedBy: request.user!.email, updatedAt: new Date() }
      await store.save(saved)
      request.log.info({ url: saved.url, by: saved.updatedBy }, "Changed Parking Radio's SoundCloud account")
      return accountResponse(saved)
    },
  )
}
