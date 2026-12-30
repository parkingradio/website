import type { FastifyBaseLogger } from 'fastify'
import { errorMessage, withoutValues } from '../api/errors.js'
import { pause } from '../core/pause.js'
import type { GoogleLogin } from '../video/google-login.js'
import { GoogleUnavailable, YouTubeRefused, YouTubeTokenRefused } from '../video/google.js'
import type { YouTubeQuota } from '../video/quota.js'
import type { VideoReads } from '../video/reads.js'
import { CHAT_READ_UNITS } from '../video/youtube.js'
import type { Live, YouTube } from '../video/youtube.js'
import type { DiscordCredentials, DiscordCredentialsStore } from './credentials.js'
import { DiscordBusy, DiscordRefused, MessageRefused } from './discord.js'
import type { Discord } from './discord.js'
import type { RelaySetting, RelayStore } from './relay-store.js'
import { isFromDiscord, toDiscord } from './relay-text.js'

// The relay, which copies the messages of the YouTube channel's live's chat to #chat while the team has it connected (see
// "The relay" in docs/design/server/chat.md). It works in turns, each of which posts at most one message, and looks at the
// setting again first, so that disconnecting it takes effect between two messages.

// How long after a turn that had nothing to do the next one starts.
export const TURN_MS = 3_000
// How long after a failure it's tried again.
export const RETRY_MS = 30_000
// Or at least, when Discord says itself how long to wait, which is a failure when it's longer than the second.
const SHORTEST_RETRY_MS = 1_000
export const LONGEST_BUSY_MS = 60_000
// How long after it was read a message can still be posted, so that it isn't e.g. the next day, once Discord takes messages
// again, nor twice: Discord only recognizes one it already has for a few minutes.
export const LONGEST_WAIT_MS = 5 * 60_000
// The live's chat is read as often as would use what's left of the quota in PACE_HOURS, within these limits.
const PACE_HOURS = 3
export const FASTEST_MS = 10_000
export const SLOWEST_MS = 60_000
// In units of the quota: the relay pauses once fewer are left than the first, until the second are. They're apart, so that
// it doesn't pause again right away.
export const PAUSE_BELOW = 25
export const RESUME_FROM = 300

const HOUR_MS = 60 * 60 * 1000
// How long after YouTube says that the quota is used up the chat is read again, or at the renewal if that's sooner: YouTube
// can say so right after what the server takes for the renewal.
export const USED_UP_RETRY_MS = HOUR_MS

export const RELAY_STATES = ['disconnected', 'waiting', 'active', 'paused', 'failing'] as const

// What the relay is doing, when a pause ends at the latest, and why it's failing.
export type RelayStatus = { state: (typeof RELAY_STATES)[number]; pausedUntil: Date | null; error: string | null }

export type Relay = {
  // What the relay is doing, with its setting and the Discord credentials as they're saved.
  status(setting: RelaySetting | null, credentials: DiscordCredentials | null): RelayStatus
  start(): void
  // Stops copying, and cuts short the request under way.
  stop(): void
  // Once it's stopped, and the request under way has ended.
  stopped(): Promise<void>
}

type Options = {
  youtube: Pick<YouTube, 'readChat'>
  login: Pick<GoogleLogin, 'accessToken'>
  reads: Pick<VideoReads, 'live'>
  quota: Pick<YouTubeQuota, 'spare' | 'renewal'>
  discord: Pick<Discord, 'post'>
  credentials: Pick<DiscordCredentialsStore, 'load'>
  store: Pick<RelayStore, 'load'>
  log: FastifyBaseLogger
  now?: () => number
}

// Where the relay is in a live's chat.
type Chat = {
  // The token of the page to read next, or undefined to read the latest messages.
  pageToken?: string
  // When the last message read was sent, and when to read the next page.
  lastSentAt: number
  readAt: number
}

export function chatRelay({ youtube, login, reads, quota, discord, credentials, store, log, now = Date.now }: Options): Relay {
  const stopping = new AbortController()
  const { signal } = stopping
  let running: Promise<void> = Promise.resolve()

  // The messages read that aren't posted yet, the oldest first, as they'll be in #chat.
  let queue: { key: string; text: string; sentAt: number; readAt: number }[] = []
  // When to post the first one, when that has failed.
  let postAt = 0
  // When the setting or the credentials last changed, as of the last turn that read them.
  let changedAt = 0
  // By video, and kept, so that nothing is copied twice when a live is the channel's again, e.g. once YouTube can be read.
  const chats = new Map<string, Chat>()
  // The access token that YouTube refused last, which the login then replaces.
  let refused: string | undefined

  // Whether it was paused for the quota at the last turn that looked, when it last was, or else when the server started, and
  // until when the quota is taken for used up, since YouTube said so.
  let paused = false
  let pausedAt = now()
  let usedUpUntil = 0
  // Why the chat of the live couldn't be read last, and why a message of it couldn't be posted last.
  let unread: string | null = null
  let unposted: string | null = null
  // Whether the last turn failed, e.g. because the setting couldn't be read.
  let failed = false
  // The live whose chat is being copied, and how many of its messages were.
  let copying: { videoId: string; copied: number } | null = null

  function follow(live: Live | null) {
    if (copying?.videoId === live?.id) return
    if (copying) log.info(copying, 'Stopped copying the chat of a YouTube live to Discord')
    copying = live && { videoId: live.id, copied: 0 }
    unread = unposted = null
    postAt = 0
    if (copying) log.info({ videoId: copying.videoId }, 'Copying the chat of a YouTube live to Discord')
  }

  // Whether the quota leaves too little to read the chat now.
  const isShort = () => now() < usedUpUntil || quota.spare() < (paused ? RESUME_FROM : PAUSE_BELOW)

  function mayRead(): boolean {
    const before = paused
    paused = isShort()
    if (paused) pausedAt = now()
    if (paused && !before) log.warn({ until: quota.renewal() }, 'The chat relay is paused, since little is left of the YouTube quota')
    if (before && !paused) log.info('The chat relay is no longer paused for the YouTube quota')
    return !paused
  }

  const pace = () => Math.min(SLOWEST_MS, Math.max(FASTEST_MS, (CHAT_READ_UNITS * PACE_HOURS * HOUR_MS) / quota.spare()))

  // Reads the next page of the live's chat, whose messages after `since` then have to be posted.
  async function read(chatId: string, chat: Chat, since: number) {
    let token: string | undefined
    try {
      const access = await login.accessToken(refused, signal)
      if (!access) {
        // The channel was just disconnected, so there's no live soon.
        chat.readAt = now() + RETRY_MS
        return
      }
      token = access.token
      const { messages, pageToken, waitMs } = await youtube.readChat(token, chatId, { pageToken: chat.pageToken, signal })
      // Without a page's token, the latest messages can be some that were read already.
      const after = chat.pageToken ? since : Math.max(since, chat.lastSentAt)
      const readAt = now()
      for (const message of messages) {
        const sentAt = message.sentAt.getTime()
        chat.lastSentAt = Math.max(chat.lastSentAt, sentAt)
        const text = sentAt > after && !isFromDiscord(message) ? toDiscord(message) : null
        if (text !== null) queue.push({ key: message.id, text, sentAt, readAt })
      }
      chat.pageToken = pageToken
      chat.readAt = now() + Math.max(pace(), waitMs)
      unread = null
    } catch (error) {
      if (signal.aborted) return
      const code = error instanceof YouTubeRefused ? error.code : undefined
      if (code === 'pageTokenInvalid' && chat.pageToken) {
        chat.pageToken = undefined
        return
      }
      if (error instanceof YouTubeTokenRefused) refused = token
      if (error instanceof GoogleUnavailable && error.quotaUsedUp) usedUpUntil = Math.min(now() + USED_UP_RETRY_MS, quota.renewal().getTime())
      chat.readAt = now() + Math.max(pace(), RETRY_MS)
      // As expected at the end of every live, until the reads of the lives find that it's over.
      const why = code === 'liveChatEnded' ? null : errorMessage(error)
      // A warning: it's read again soon.
      if (why !== null && why !== unread) log.warn({ err: withoutValues(error) }, "Failed to read the chat of the YouTube channel's live")
      unread = why
    }
  }

  // Posts the first message of the queue, which then leaves it, unless it has to be posted again later.
  async function post({ botToken, channelId }: DiscordCredentials) {
    try {
      await discord.post(botToken, channelId, queue[0], signal)
      if (copying) copying.copied += 1
    } catch (error) {
      if (signal.aborted) return
      if (!(error instanceof MessageRefused)) {
        const busyMs = error instanceof DiscordBusy ? error.retryMs : undefined
        postAt = now() + (busyMs === undefined ? RETRY_MS : Math.max(busyMs, SHORTEST_RETRY_MS))
        // As expected when there are many messages.
        if (busyMs !== undefined && busyMs <= LONGEST_BUSY_MS) return
        const why = errorMessage(error)
        // An error when someone has to change something on Discord, so that they're alerted, but only once.
        if (why !== unposted) log[error instanceof DiscordRefused ? 'error' : 'warn'](error, 'Failed to post a message of the YouTube chat on Discord')
        unposted = why
        return
      }
      log.warn(error, "Discord refused a message of the YouTube chat, which isn't copied")
    }
    queue.shift()
    unposted = null
  }

  // Does what there's to do now, and gives how long to wait before the next turn.
  async function turn(): Promise<number> {
    const live = reads.live()
    if (!live && queue.length === 0) {
      follow(null)
      return TURN_MS
    }
    const [setting, saved] = await Promise.all([store.load(), credentials.load()])
    if (!setting?.connected || !saved) {
      follow(null)
      queue = []
      return TURN_MS
    }
    const lastChangedAt = Math.max(setting.updatedAt.getTime(), saved.updatedAt.getTime())
    if (lastChangedAt !== changedAt) {
      changedAt = lastChangedAt
      // What Discord answered before doesn't count anymore, e.g. how long to wait.
      postAt = 0
      unposted = null
    }
    // What was said before isn't copied, even once it's read.
    const since = Math.max(pausedAt, changedAt)
    queue = queue.filter(({ sentAt }) => sentAt > since)
    const waiting = queue.length
    queue = queue.filter(({ readAt }) => now() - readAt <= LONGEST_WAIT_MS)
    if (queue.length < waiting) log.warn({ dropped: waiting - queue.length }, 'Dropped messages of the YouTube chat, which waited too long to be posted on Discord')

    if (queue.length > 0) {
      const wait = postAt - now()
      if (wait > 0) return Math.min(wait, TURN_MS)
      await post(saved)
      return 0
    }
    if (!live?.chatId || !mayRead()) {
      follow(null)
      return TURN_MS
    }
    follow(live)
    let chat = chats.get(live.id)
    if (!chat) chats.set(live.id, (chat = { lastSentAt: 0, readAt: 0 }))
    const wait = chat.readAt - now()
    if (wait > 0) return Math.min(wait, TURN_MS)
    await read(live.chatId, chat, since)
    return 0
  }

  return {
    status(setting, saved) {
      const status = (state: RelayStatus['state'], fields: Partial<RelayStatus> = {}): RelayStatus => ({ state, pausedUntil: null, error: null, ...fields })
      const failing = (error: string) => status('failing', { error })
      if (!setting?.connected) return status('disconnected')
      if (!saved) return failing(NO_CREDENTIALS)
      // Even once the live has ended, while some of its messages wait.
      if (unposted !== null && queue.length > 0) return failing(`Messages can't be posted on Discord: ${unposted}`)
      const live = reads.live()
      if (!live) return status('waiting')
      // A live whose chat was read has one: it loses it as it ends.
      if (!live.chatId && !chats.has(live.id)) return failing('The live has no chat on YouTube')
      if (isShort()) return status('paused', { pausedUntil: quota.renewal() })
      if (unread !== null) return failing(`The live's chat can't be read: ${unread}`)
      return status('active')
    },

    start() {
      running = (async () => {
        while (!signal.aborted) {
          let wait = TURN_MS
          try {
            wait = await turn()
            failed = false
          } catch (error) {
            // E.g. the database can't be read: everything stays as it was. A warning, once, since it's tried again soon.
            if (!failed) log.warn({ err: withoutValues(error) }, "The chat relay can't read its setting")
            failed = true
          }
          if (wait > 0) await pause(wait, signal)
        }
        follow(null)
      })()
    },

    stop() {
      stopping.abort()
    },

    stopped() {
      return running
    },
  }
}

export const NO_CREDENTIALS = "The Discord bot and its channel aren't entered yet: an admin has to enter them on the Configuration page"
