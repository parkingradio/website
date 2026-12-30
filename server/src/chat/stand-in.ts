import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { Ok, zodRoutes } from '../api/schemas.js'
import { standInChatPage } from '../core/stand-in-chat-page.js'
import type { ChannelMessage, Discord } from './discord.js'

// What the server uses in place of Discord with CHAT_STAND_IN, e.g. in development and in tests, so that nothing reaches
// Discord (see "The chat" in the README). It accepts any credentials, which the routes have checked the format of, and
// keeps what's posted, `posted`, and what members and other bots write, whatever the channel, in memory.
export type DiscordStandIn = Discord & {
  posted(): string[]
  // Everything written in the channel, by anyone, the oldest first.
  messages(): readonly ChannelMessage[]
  // Has a member, or another bot, e.g. WidgetBot, write in the channel.
  write(message: { author: string; text: string; bot?: boolean }): void
}

const PAGE = '/api/chat-stand-in/channel'

export function discordStandIn(): DiscordStandIn {
  const messages: ChannelMessage[] = []
  return {
    async check() {
      return { botName: 'stand-in', channelName: 'chat', serverId: '1', serverName: 'serveur simulé' }
    },
    pageOf: () => PAGE,
    async post(_botToken, _channelId, { text }) {
      messages.push({ author: 'stand-in', text, sentAt: new Date(), bot: 'own' })
    },
    // The cursor is how many messages came before.
    async read(_botToken, _channelId, { cursor = '0', since }) {
      return { messages: messages.slice(Number(cursor)).filter(({ sentAt }) => sentAt.getTime() > since), cursor: String(messages.length) }
    },
    posted: () => messages.filter(({ bot }) => bot === 'own').map(({ text }) => text),
    messages: () => messages,
    write({ author, text, bot }) {
      messages.push({ author, text, sentAt: new Date(), bot: bot ? 'other' : null })
    },
  }
}

// The page that shows the channel, which the site embeds in place of WidgetBot's, and the endpoints that give what the
// server posted, the oldest first, and that write in the channel, for tests and developers. Like those of the stand-in for
// YouTube (see video/stand-in-routes.ts), they're only registered when the server uses the stand-in, and never in the
// OpenAPI document.
export async function discordStandInRoutes(app: FastifyInstance, { standIn }: { standIn: DiscordStandIn }) {
  const api = zodRoutes(app)

  api.get('/api/chat-stand-in/messages', { schema: { response: { 200: z.object({ ok: z.literal(true), messages: z.array(z.string()) }) } } }, async () => ({
    ok: true as const,
    messages: standIn.posted(),
  }))

  const message = z.object({ author: z.string(), text: z.string(), bot: z.boolean().default(false) })
  api.post('/api/chat-stand-in/messages', { schema: { body: message, response: { 200: Ok } } }, async (request) => {
    standIn.write(request.body)
    return { ok: true as const }
  })

  standInChatPage(app, PAGE, '#chat simulé', standIn.messages)
}
