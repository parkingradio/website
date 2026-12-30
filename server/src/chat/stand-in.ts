import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { zodRoutes } from '../api/schemas.js'
import type { Discord } from './discord.js'

// What the server uses in place of Discord with CHAT_STAND_IN, e.g. in development and in tests, so that nothing reaches
// Discord (see "The chat" in the README). It accepts any credentials, which the routes have checked the format of, and
// keeps what's posted, `posted`, whatever the channel, in memory.
export type DiscordStandIn = Discord & { posted(): string[] }

export function discordStandIn(): DiscordStandIn {
  const messages: string[] = []
  return {
    async check() {
      return { botName: 'stand-in', channelName: 'chat' }
    },
    async post(_botToken, _channelId, { text }) {
      messages.push(text)
    },
    posted: () => messages,
  }
}

// The endpoint that gives what was posted, the oldest first, for tests and developers. Like those of the stand-in for
// YouTube (see video/stand-in-routes.ts), it's only registered when the server uses the stand-in, and never in the OpenAPI
// document.
export async function discordStandInRoutes(app: FastifyInstance, { standIn }: { standIn: DiscordStandIn }) {
  zodRoutes(app).get('/api/chat-stand-in/messages', { schema: { response: { 200: z.object({ ok: z.literal(true), messages: z.array(z.string()) }) } } }, async () => ({
    ok: true as const,
    messages: standIn.posted(),
  }))
}
