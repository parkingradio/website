import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { errorMessage } from '../api/errors.js'
import { ApiError, Timestamp, zodRoutes } from '../api/schemas.js'
import { chatAddress } from './address.js'
import type { DiscordCredentials, DiscordCredentialsStore } from './credentials.js'
import { DiscordRefused, DiscordUnavailable } from './discord.js'
import type { Discord } from './discord.js'
import { NO_CREDENTIALS, RELAY_STATES } from './relay.js'
import type { Relay } from './relay.js'
import type { RelaySetting, RelayStore } from './relay-store.js'

// The chat's relay, which the team connects and disconnects (see "The relay" in docs/design/server/chat.md).

const ChatRelay = z
  .object({
    ok: z.literal(true),
    connected: z.boolean().meta({ description: 'Whether the team has it connected' }),
    updatedBy: z.string().nullable().meta({ description: 'Who last connected or disconnected it, or null until someone does' }),
    updatedAt: Timestamp.nullable(),
    state: z.enum(RELAY_STATES).meta({ description: 'What it is doing: disconnected, waiting for a live, copying messages both ways (active), only to Discord (limited) or not at all (paused) for the quota of YouTube, or failing' }),
    pausedUntil: Timestamp.nullable().meta({ description: 'When it resumes at the latest, while it is paused, or null' }),
    error: z.string().nullable().meta({ description: "Why it doesn't copy messages, while it is failing, or null" }),
    chatAddress: z.string().nullable().meta({ description: "The page that shows the Discord channel, as GET /api/config gives it, but for the credentials as they are now" }),
  })
  .meta({ id: 'ChatRelay' })

type RelayRoutesOptions = {
  relay: Pick<Relay, 'status'>
  store: RelayStore
  credentials: Pick<DiscordCredentialsStore, 'load'>
  discord: Pick<Discord, 'check' | 'pageOf'>
}

export async function relayRoutes(app: FastifyInstance, { relay, store, credentials, discord }: RelayRoutesOptions) {
  const api = zodRoutes(app)

  function relayResponse(setting: RelaySetting | null, saved: DiscordCredentials | null): z.infer<typeof ChatRelay> {
    const { state, pausedUntil, error } = relay.status(setting, saved)
    return {
      ok: true,
      connected: setting?.connected ?? false,
      updatedBy: setting?.updatedBy ?? null,
      updatedAt: setting?.updatedAt.toISOString() ?? null,
      state,
      pausedUntil: pausedUntil?.toISOString() ?? null,
      error,
      chatAddress: chatAddress(saved, discord),
    }
  }

  api.get(
    '/api/admin/chat/relay',
    {
      config: { access: 'staff', tool: null },
      schema: {
        summary: "Whether the relay of the YouTube live's chat is connected, who last connected or disconnected it, what it is doing, and the page that shows its Discord channel",
        tags: ['Chat'],
        response: { 200: ChatRelay },
      },
    },
    async () => relayResponse(...(await Promise.all([store.load(), credentials.load()]))),
  )

  // Why the relay can't be connected, if it can't: what it needs on Discord is checked then, rather than found out at the
  // first message of a live.
  async function whyNot(saved: DiscordCredentials | null): Promise<{ status: 409 | 503; error: string } | null> {
    if (!saved) return { status: 409, error: NO_CREDENTIALS }
    try {
      await discord.check(saved.botToken, saved.channelId)
      return null
    } catch (error) {
      if (error instanceof DiscordRefused) return { status: 409, error: error.message }
      app.log[error instanceof DiscordUnavailable ? 'warn' : 'error'](error, 'Failed to check the Discord credentials before connecting the chat relay')
      return { status: 503, error: `What the relay needs can't be checked with Discord: ${errorMessage(error)}` }
    }
  }

  api.put(
    '/api/admin/chat/relay',
    {
      config: { access: 'staff', tool: null },
      schema: {
        summary: "Connecting or disconnecting the relay of the YouTube live's chat",
        tags: ['Chat'],
        body: z.object({ connected: z.boolean() }),
        response: { 200: ChatRelay, 409: ApiError, 503: ApiError },
      },
    },
    async (request, reply) => {
      const { connected } = request.body
      const saved = await credentials.load()
      const refusal = connected ? await whyNot(saved) : null
      if (refusal) return reply.status(refusal.status).send({ ok: false, error: refusal.error })

      const setting = await store.save({ connected, updatedBy: request.user!.email, updatedAt: new Date() })
      request.log.info({ connected, by: request.user!.id }, 'Connected or disconnected the chat relay')
      return relayResponse(setting, saved)
    },
  )
}
