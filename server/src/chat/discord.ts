import { createHash } from 'node:crypto'
import { z } from 'zod'
import { whyUnreachable } from '../api/errors.js'

// A minimal client for Discord's HTTP API (https://discord.com/developers/docs/reference), which checks that a bot can do
// what the server needs in a channel (see "The Discord credentials" in docs/design/server/chat.md), and posts in it and reads
// it, for the relay (see "The relay" there).
//
// The token is only ever sent in the `Authorization` header, never in a URL, which errors and logs could include. Discord's
// messages don't include it either, but it's taken out of every message anyway, and its format is checked before it's sent
// (see `BOT_TOKEN`).
//
// Discord's answers are checked against these schemas rather than trusted, and anything unexpected fails the check with an
// error that says what was wrong.
const API = 'https://discord.com/api/v10'
// Each request's: a check makes four, one after the other.
const REQUEST_TIMEOUT_MS = 10_000
// The form Discord requires for bots' requests: https://discord.com/developers/docs/reference#user-agent.
const USER_AGENT = 'DiscordBot (https://parking.radio, 1)'

// The characters Discord's tokens are made of, and the only ones a token is sent with: Node's fetch refuses a header with a
// line break in it, with an error that quotes the header, token included, and fails on characters past U+00FF too. It
// matches a blank token, so that the routes only say it's too short, but `send` refuses that too.
export const BOT_TOKEN = /^[A-Za-z0-9._-]*$/
export const NOT_A_BOT_TOKEN = "Not a Discord bot's token, which only has letters, digits, '.', '_' and '-'"

// Discord gives the application's flags as a number, `flags`, and as a string, `flags_new`, which can grow past 31 bits.
const Application = z.object({
  flags: z.number().int().nonnegative().optional(),
  flags_new: z.string().regex(/^\d+$/).optional(),
  bot: z.object({ id: z.string().regex(/^\d+$/), username: z.string().min(1) }),
})

// Without a server's id, `guild_id`, for a private conversation.
const Channel = z.object({ type: z.number().int(), name: z.string().nullish(), guild_id: z.string().regex(/^\d+$/).optional() })

const Permissions = z.object({ permissions: z.string().regex(/^\d+$/) })

// A server, which Discord's API calls a guild.
const Guild = z.object({ name: z.string().min(1) })

// A page of the channel's messages, each with its id at least, which says where the next page starts.
const PAGE_SIZE = 100
const MessagesPage = z.array(z.looseObject({ id: z.string().regex(/^\d+$/) }))
// Those that someone wrote, a reply or not, rather than e.g. Discord itself, when someone joins:
// https://discord.com/developers/docs/resources/message#message-object-message-types.
const User = z.object({ id: z.string(), username: z.string() })
const WrittenMessage = z.object({
  id: z.string(),
  type: z.literal([0, 19]),
  content: z.string(),
  author: User.extend({ bot: z.boolean().default(false) }),
  mentions: z.array(User).default([]),
  // Through which it was written, e.g. by WidgetBot.
  webhook_id: z.string().optional(),
})

// Discord's ids have when they were made, in milliseconds since 2015, before their last 22 bits, so they're in order:
// https://discord.com/developers/docs/reference#snowflakes.
const DISCORD_EPOCH = 1_420_070_400_000
const madeAt = (id: string) => new Date(Number(BigInt(id) >> 22n) + DISCORD_EPOCH)
// The last id that can be made at `time`.
const lastIdAt = (time: number) => (BigInt(time + 1 - DISCORD_EPOCH) << 22n) - 1n

// What Discord answers when a request fails: https://discord.com/developers/docs/topics/opcodes-and-status-codes#json.
// With `retry_after`, in seconds, when it refuses requests for now.
const ErrorAnswer = z.object({ message: z.string(), code: z.number().optional(), retry_after: z.number().nonnegative().optional() })

// How long to wait when Discord refuses requests for now without saying for how long.
const DEFAULT_RETRY_MS = 5_000

// The Message Content intent, which lets the bot read messages' text, as an application flag: GATEWAY_MESSAGE_CONTENT, for
// bots on 100 servers or more, which Discord has to approve, or GATEWAY_MESSAGE_CONTENT_LIMITED, which the "Bot" page of
// Discord's developer portal turns on for the others.
const MESSAGE_CONTENT = (1n << 18n) | (1n << 19n)

// A text channel, rather than e.g. a voice channel, a thread or an announcement channel.
const GUILD_TEXT = 0

// Which gives every other permission, whatever the channel's overwrites.
const ADMINISTRATOR = 1n << 3n
// The permissions the bot needs in the channel, by their names on Discord.
const REQUIRED_PERMISSIONS: [string, bigint][] = [
  ['View Channel', 1n << 10n],
  ['Send Messages', 1n << 11n],
  ['Read Message History', 1n << 16n],
  ['Manage Webhooks', 1n << 29n],
]

// For Discord's errors Unknown Channel (10003), when there's no such channel, and Missing Access (50001), when the bot can't
// see it, but also either one when the bot isn't on the channel's server: https://discord.com/developers/docs/topics/opcodes-and-status-codes#json-json-error-codes.
const CHANNEL_NOT_FOUND_CODES = new Set([10003, 50001])
const CHANNEL_NOT_FOUND =
  'Discord finds no channel with this id that the bot can see: check the id, that the bot is on the server of the channel, ' +
  'and that it has View Channel in it'
// Missing Permissions, which posting fails with when the bot can't write in the channel.
const MISSING_PERMISSIONS = 50013

// The credentials were refused: by Discord, e.g. the token, or the bot can't read the channel, or before asking Discord,
// because the token isn't in the format of Discord's tokens (see `BOT_TOKEN`). The message says why, for the team.
export class DiscordRefused extends Error {}

// Discord refused a message for what it is, e.g. because of its links filter, or the server's automatic moderation.
export class MessageRefused extends Error {}

// Discord can't be reached, fails, or refuses requests for now: trying again later is enough.
export class DiscordUnavailable extends Error {}

// Discord refuses requests for now, and asks to wait `retryMs`.
export class DiscordBusy extends DiscordUnavailable {
  constructor(
    message: string,
    readonly retryMs: number,
  ) {
    super(message)
  }
}

// Discord refused a request with a code of its own, whose meaning depends on the request.
class RequestRefused extends Error {
  constructor(
    message: string,
    readonly code: number,
  ) {
    super(message)
  }
}

// What a message is posted with: neither pings, whoever it mentions, nor previews of its links (SUPPRESS_EMBEDS).
const QUIET = { allowed_mentions: { parse: [] }, flags: 1 << 2 }

// What the check learns from Discord: the bot's and the channel's names, and the id and the name of the channel's server.
export type DiscordDetails = { botName: string; channelName: string; serverId: string; serverName: string }

// A message of the channel, with its author's username, when it was sent, and whether a bot wrote it, and which one: the
// server's own, or another.
export type ChannelMessage = { author: string; text: string; sentAt: Date; bot: 'own' | 'other' | null }

export type Discord = {
  // Checks that Discord accepts the token, that the bot has the Message Content intent, and that the channel is a text
  // channel where the bot has the permissions it needs, giving their details. Throws a DiscordRefused when one of them isn't
  // so, a DiscordUnavailable, or another error, e.g. when Discord answers something unexpected.
  check(botToken: string, channelId: string): Promise<DiscordDetails>
  // The address of a page that shows the channel, for the site to embed.
  pageOf(serverId: string, channelId: string): string
  // Posts `text`, Discord's Markdown, in the channel, as the bot, without pinging anyone. Posting it again with the same
  // `key`, e.g. when it isn't known whether it was, posts nothing, for a few minutes. Throws a DiscordRefused when the bot
  // can't post in the channel, a MessageRefused, a DiscordBusy, or another error, e.g. when Discord can't be reached, or
  // `signal` cuts the request short.
  post(botToken: string, channelId: string, message: { key: string; text: string }, signal?: AbortSignal): Promise<void>
  // The next messages that members and bots wrote in the channel, the oldest first, after `since`, and after `cursor`, which
  // is what this gave last. Mentions and custom emojis are written as names in their texts. Throws a DiscordRefused, a
  // DiscordBusy, or another error, like `post`.
  read(botToken: string, channelId: string, from: { cursor?: string; since: number }, signal?: AbortSignal): Promise<{ messages: ChannelMessage[]; cursor: string }>
}

// The id of the last bot that was asked for, by its token.
let lastBot: { botToken: string; id: string } | undefined

async function botIdOf(botToken: string, signal?: AbortSignal): Promise<string> {
  if (lastBot?.botToken !== botToken) {
    const { bot } = await send(botToken, '/applications/@me', '/applications/@me', Application, { signal })
    lastBot = { botToken, id: bot.id }
  }
  return lastBot.id
}

// The text of a message as Discord shows it, for what it writes with ids: the members mentioned, by their usernames, and
// custom emojis. The names of roles and channels would each take another request.
const withNames = (content: string, mentions: z.infer<typeof User>[]) =>
  content
    .replace(/<@!?(\d+)>/g, (_, mentioned) => `@${mentions.find(({ id }) => id === mentioned)?.username ?? 'inconnu'}`)
    .replace(/<@&\d+>/g, '@rôle')
    .replace(/<#\d+>/g, '#salon')
    .replace(/<a?(:\w+:)\d+>/g, '$1')

type SendOptions = { body?: object; signal?: AbortSignal }

// Gets `path`, or posts `body` to it, which errors call `resource`, e.g. "/channels/{channel.id}", so that they don't have
// the request's values.
async function send<T>(botToken: string, path: string, resource: string, schema: z.ZodType<T>, { body, signal }: SendOptions = {}): Promise<T> {
  if (!botToken || !BOT_TOKEN.test(botToken)) throw new DiscordRefused(NOT_A_BOT_TOKEN)
  const redact = (message: string) => message.replaceAll(botToken, '[token]')
  // Fetch's error isn't kept as the cause of this one, since the logs would include it, unredacted.
  const unreachable = (error: unknown) => new DiscordUnavailable(`Discord cannot be reached: ${redact(whyUnreachable(error))}`)
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  let response: Response
  try {
    response = await fetch(`${API}${path}`, {
      headers: { Authorization: `Bot ${botToken}`, 'User-Agent': USER_AGENT, Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }) },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      ...(body && { method: 'POST', body: JSON.stringify(body) }),
    })
  } catch (error) {
    throw unreachable(error)
  }
  if (!response.ok) {
    const answer = ErrorAnswer.safeParse(await response.json().catch(() => null)).data
    const message = redact(answer?.message ?? '').slice(0, 500) || `${response.status}`
    if (response.status === 401) throw new DiscordRefused(`Discord refused this token: ${message}`)
    // Rather than waiting until Discord takes requests again.
    if (response.status === 429) {
      const seconds = answer?.retry_after
      throw new DiscordBusy(`Discord refuses requests for now: ${message}`, seconds === undefined ? DEFAULT_RETRY_MS : seconds * 1000)
    }
    if (answer?.code && CHANNEL_NOT_FOUND_CODES.has(answer.code)) throw new DiscordRefused(CHANNEL_NOT_FOUND)
    const failure = `Discord responded to ${resource} with ${response.status}: ${message}`
    if (response.status >= 500) throw new DiscordUnavailable(failure)
    // Without a code of Discord's, e.g. from what's in front of it, it says nothing of what was sent.
    if (answer?.code) throw new RequestRefused(failure, answer.code)
    throw new Error(failure)
  }
  const unexpected = (problem: string) => new Error(`Unexpected answer from Discord to ${resource}: ${redact(problem)}`)
  let answer: unknown
  try {
    answer = await response.json()
  } catch (error) {
    // Either it isn't JSON, or it was cut short, e.g. since the time to answer ran out.
    throw error instanceof SyntaxError ? unexpected(error.message) : unreachable(error)
  }
  const parsed = schema.safeParse(answer)
  if (!parsed.success) throw unexpected(z.prettifyError(parsed.error))
  return parsed.data
}

export const discord: Discord = {
  async check(botToken, channelId) {
    const application = await send(botToken, '/applications/@me', '/applications/@me', Application)
    const flags = BigInt(application.flags ?? 0) | BigInt(application.flags_new ?? 0)
    if ((flags & MESSAGE_CONTENT) === 0n) {
      throw new DiscordRefused('The bot doesn\'t have the Message Content intent: turn it on in its "Bot" page on Discord\'s developer portal')
    }

    const channel = await send(botToken, `/channels/${channelId}`, '/channels/{channel.id}', Channel)
    if (channel.type !== GUILD_TEXT || !channel.name || !channel.guild_id) throw new DiscordRefused('This channel isn\'t a text channel')

    // The bot's permissions in the channel, with its roles and the channel's overwrites, as Discord works them out.
    const path = `/channels/${channelId}/permissions/member/${application.bot.id}`
    const { permissions: bits } = await send(botToken, path, '/channels/{channel.id}/permissions/member/{user.id}', Permissions)
    const permissions = BigInt(bits)
    const missing = (permissions & ADMINISTRATOR) !== 0n ? [] : REQUIRED_PERMISSIONS.filter(([, bit]) => (permissions & bit) === 0n)
    if (missing.length > 0) {
      throw new DiscordRefused(`The bot doesn't have these permissions in the channel: ${missing.map(([name]) => name).join(', ')}`)
    }

    const server = await send(botToken, `/guilds/${channel.guild_id}`, '/guilds/{guild.id}', Guild)

    return { botName: application.bot.username, channelName: channel.name, serverId: channel.guild_id, serverName: server.name }
  },

  // WidgetBot's: https://docs.widgetbot.io/tutorial/iframes/.
  pageOf: (serverId, channelId) => `https://e.widgetbot.io/channels/${serverId}/${channelId}`,

  async post(botToken, channelId, { key, text }, signal) {
    // At most 25 characters, so a hash, since keys can start alike.
    const nonce = createHash('sha256').update(key).digest('base64url').slice(0, 25)
    const body = { ...QUIET, content: text, nonce, enforce_nonce: true }
    try {
      await send(botToken, `/channels/${channelId}/messages`, '/channels/{channel.id}/messages', z.unknown(), { body, signal })
    } catch (error) {
      if (!(error instanceof RequestRefused)) throw error
      if (error.code === MISSING_PERMISSIONS) throw new DiscordRefused("The bot can't write in the channel: give it Send Messages there, on Discord")
      // Without Discord's message, in case it quotes what was posted.
      throw new MessageRefused(`Discord refused the message, with code ${error.code}`)
    }
  },

  async read(botToken, channelId, { cursor, since }, signal) {
    const botId = await botIdOf(botToken, signal)
    const start = lastIdAt(since)
    const after = cursor && BigInt(cursor) > start ? cursor : String(start)
    const query = new URLSearchParams({ after, limit: String(PAGE_SIZE) })
    const newestFirst = await send(botToken, `/channels/${channelId}/messages?${query}`, '/channels/{channel.id}/messages', MessagesPage, { signal })
    // Only what was asked for, whatever Discord gives, since what's given twice would be copied twice.
    const page = newestFirst.filter(({ id }) => BigInt(id) > BigInt(after)).sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1))
    const written = page.flatMap((message) => WrittenMessage.safeParse(message).data ?? [])
    return {
      messages: written.map(({ id, content, author, mentions, webhook_id }) => ({
        author: author.username,
        text: withNames(content, mentions),
        sentAt: madeAt(id),
        bot: author.id === botId ? 'own' : author.bot || webhook_id ? 'other' : null,
      })),
      cursor: page.at(-1)?.id ?? after,
    }
  },
}
