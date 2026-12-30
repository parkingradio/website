import type { FastifyBaseLogger } from 'fastify'
import { errorMessage, withoutValues } from '../api/errors.js'
import { pause } from '../core/pause.js'
import type { GoogleLogin } from '../video/google-login.js'
import { GoogleBusy, YouTubeRefused, YouTubeTokenRefused, isQuotaUsedUp } from '../video/google.js'
import type { YouTubeQuota } from '../video/quota.js'
import type { VideoReads } from '../video/reads.js'
import { CHAT_READ_UNITS, ChatMessageRefused } from '../video/youtube.js'
import type { Live, YouTube } from '../video/youtube.js'
import type { DiscordCredentials, DiscordCredentialsStore } from './credentials.js'
import { DiscordBusy, DiscordRefused, MessageRefused } from './discord.js'
import type { Discord } from './discord.js'
import type { RelaySetting, RelayStore } from './relay-store.js'
import { isFromDiscord, isFromYouTube, toDiscord, toYouTube } from './relay-text.js'

// The relay, which copies the messages of the YouTube channel's live's chat to #chat, and those of #chat to the live's
// chat, while the team has it connected (see "The relay" in docs/design/server/chat.md). It works in turns, one way then
// the other, each of which copies at most one message, and looks at the setting again first, so that disconnecting it takes
// effect between two messages.

// How long after a turn that had nothing to do the next one starts, and how often #chat is read.
export const TURN_MS = 3_000
// How long after a failure it's tried again.
export const RETRY_MS = 30_000
// Or at least, when Discord says itself how long to wait, which is a failure when it's longer than the second.
const SHORTEST_RETRY_MS = 1_000
export const LONGEST_BUSY_MS = 60_000
// How long after it was read a message can still be posted, so that it isn't e.g. the next day, once Discord takes messages
// again, nor twice: Discord only recognizes one it already has for a few minutes. And how long after it was sent a message
// of #chat can still be written in the live's chat.
export const LONGEST_WAIT_MS = 5 * 60_000
// The live's chat is read as often as would use what's left of the quota in PACE_HOURS, within these limits.
const PACE_HOURS = 3
export const FASTEST_MS = 10_000
export const SLOWEST_MS = 60_000
// In units of the quota: the relay pauses once fewer are left than the first, until the second are. They're apart, so that
// it doesn't pause again right away. And likewise for writing in the live's chat, which costs much more than reading it, so
// that reading it goes on for a while, about an hour and a half at its slowest, however much there is to write.
export const PAUSE_BELOW = 25
export const RESUME_FROM = 300
export const WRITE_PAUSE_BELOW = 500
export const WRITE_RESUME_FROM = 800

const HOUR_MS = 60 * 60 * 1000
// How long after YouTube says that the quota is used up the chat is read again, or at the renewal if that's sooner: YouTube
// can say so right after what the server takes for the renewal.
export const USED_UP_RETRY_MS = HOUR_MS

export const RELAY_STATES = ['disconnected', 'waiting', 'active', 'limited', 'paused', 'failing'] as const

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
  youtube: Pick<YouTube, 'readChat' | 'writeChat'>
  login: Pick<GoogleLogin, 'accessToken'>
  reads: Pick<VideoReads, 'live'>
  quota: Pick<YouTubeQuota, 'spare' | 'renewal'>
  discord: Pick<Discord, 'post' | 'read'>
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
  // Whether the last read succeeded, without which nothing is written in it.
  readable: boolean
}

// What Discord or YouTube is asked to do again and again: when it can be asked next, and why it failed last, if it did.
type Step = { nextAt: number; error: string | null }
const step = (): Step => ({ nextAt: 0, error: null })

// What pauses while the quota has fewer units left than `below`, until it has `from`: whether it was paused at the last turn
// that looked, and when it last was, or else when the server started.
type Pause = { what: string; below: number; from: number; on: boolean; lastAt: number }

export function chatRelay({ youtube, login, reads, quota, discord, credentials, store, log, now = Date.now }: Options): Relay {
  const stopping = new AbortController()
  const { signal } = stopping
  let running: Promise<void> = Promise.resolve()

  // The messages read that aren't posted yet, the oldest first, as they'll be in #chat.
  let toPost: { key: string; text: string; sentAt: number; readAt: number }[] = []
  // The messages of #chat that aren't written yet, the oldest first, as they'll be in the live's chat, and whether they were
  // refused once already.
  let toWrite: { text: string; sentAt: number; refused: boolean }[] = []
  // Where the relay is in #chat, whatever the live, so that nothing is copied twice when a live follows another.
  let cursor: string | undefined
  // When the setting or the credentials last changed, as of the last turn that read them.
  let changedAt = 0
  // By video, and kept, so that nothing is copied twice when a live is the channel's again, e.g. once YouTube can be read.
  const chats = new Map<string, Chat>()
  // The access token that YouTube refused last, which the login then replaces.
  let refused: string | undefined

  // All of the relay, and writing in the live's chat.
  const relayPause: Pause = { what: 'The chat relay', below: PAUSE_BELOW, from: RESUME_FROM, on: false, lastAt: now() }
  const writePause: Pause = { what: 'Writing in the YouTube chat', below: WRITE_PAUSE_BELOW, from: WRITE_RESUME_FROM, on: false, lastAt: now() }
  // Until when the quota is taken for used up, since YouTube said so.
  let usedUpUntil = 0
  // Why the chat of the live couldn't be read last.
  let unread: string | null = null
  // Posting in #chat, reading it, and writing in the live's chat.
  let [posting, listing, writing] = [step(), step(), step()]
  // Whether the last turn failed, e.g. because the setting couldn't be read.
  let failed = false
  // The live during which messages are being copied, and how many were each way.
  let copying: { videoId: string; toDiscord: number; toYouTube: number } | null = null

  function follow(live: Live | null) {
    if (copying?.videoId === live?.id) return
    if (copying) log.info(copying, 'Stopped copying messages between the chat of a YouTube live and Discord')
    copying = live && { videoId: live.id, toDiscord: 0, toYouTube: 0 }
    unread = null
    ;[posting, listing, writing] = [step(), step(), step()]
    if (copying) log.info({ videoId: copying.videoId }, 'Copying messages between the chat of a YouTube live and Discord')
  }

  // Notes why a step failed, and when it can be tried again. It's logged once, until it works, as an error when someone has
  // to change something on Discord, so that they're alerted.
  function fail(failing: Step, error: unknown, message: string) {
    const busyMs = error instanceof DiscordBusy ? error.retryMs : undefined
    failing.nextAt = now() + (busyMs === undefined ? RETRY_MS : Math.max(busyMs, SHORTEST_RETRY_MS))
    // As expected when there are many messages.
    if (busyMs !== undefined && busyMs <= LONGEST_BUSY_MS) return
    const why = errorMessage(error)
    if (why !== failing.error) log[error instanceof DiscordRefused ? 'error' : 'warn']({ err: withoutValues(error) }, message)
    failing.error = why
  }

  // Keeps what a failed request to YouTube says of the access token it was sent with, and of the quota.
  function learnFrom(error: unknown, token: string | undefined) {
    if (error instanceof YouTubeTokenRefused) refused = token
    if (isQuotaUsedUp(error)) usedUpUntil = Math.min(now() + USED_UP_RETRY_MS, quota.renewal().getTime())
  }

  const isUsedUp = () => now() < usedUpUntil
  // Whether the quota leaves too little now.
  const isShort = ({ on, below, from }: Pause) => isUsedUp() || quota.spare() < (on ? from : below)

  // Pauses, or resumes, as the quota asks, and says whether it's paused.
  function pauseIfShort(pause: Pause): boolean {
    const before = pause.on
    pause.on = isShort(pause)
    if (pause.on) pause.lastAt = now()
    if (pause.on && !before) {
      // The deployments' alarms count writing being paused since little is left (see deployment/main/alerts.tf).
      const why = isUsedUp() ? 'the YouTube quota is used up' : 'little is left of the YouTube quota'
      log.warn({ until: quota.renewal() }, `${pause.what} is paused, since ${why}`)
    }
    if (before && !pause.on) log.info(`${pause.what} is no longer paused for the YouTube quota`)
    return pause.on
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
        if (text !== null) toPost.push({ key: message.id, text, sentAt, readAt })
      }
      chat.pageToken = pageToken
      chat.readAt = now() + Math.max(pace(), waitMs)
      chat.readable = true
      unread = null
    } catch (error) {
      if (signal.aborted) return
      chat.readable = false
      const code = error instanceof YouTubeRefused ? error.code : undefined
      if (code === 'pageTokenInvalid' && chat.pageToken) {
        chat.pageToken = undefined
        return
      }
      learnFrom(error, token)
      chat.readAt = now() + Math.max(pace(), RETRY_MS)
      // As expected at the end of every live, until the reads of the lives find that it's over.
      const why = code === 'liveChatEnded' ? null : errorMessage(error)
      // A warning: it's read again soon.
      if (why !== null && why !== unread) log.warn({ err: withoutValues(error) }, "Failed to read the chat of the YouTube channel's live")
      unread = why
    }
  }

  // Posts the next message to post, unless it has to be posted again later.
  async function post({ botToken, channelId }: DiscordCredentials) {
    try {
      await discord.post(botToken, channelId, toPost[0], signal)
      if (copying) copying.toDiscord += 1
    } catch (error) {
      if (signal.aborted) return
      if (!(error instanceof MessageRefused)) return fail(posting, error, 'Failed to post a message of the YouTube chat on Discord')
      log.warn(error, "Discord refused a message of the YouTube chat, which isn't copied")
    }
    toPost.shift()
    posting.error = null
  }

  // Reads the next messages of #chat, sent after `since`, which then have to be written in the live's chat.
  async function list({ botToken, channelId }: DiscordCredentials, since: number) {
    try {
      const page = await discord.read(botToken, channelId, { cursor, since }, signal)
      cursor = page.cursor
      for (const message of page.messages) {
        const text = isFromYouTube(message) ? null : toYouTube(message)
        if (text !== null) toWrite.push({ text, sentAt: message.sentAt.getTime(), refused: false })
      }
      listing = { nextAt: now() + TURN_MS, error: null }
    } catch (error) {
      if (!signal.aborted) fail(listing, error, "Failed to read Discord's channel")
    }
  }

  // Writes the next message to write in the live's chat. YouTube can't tell that a message is one it already has, so it's
  // only written again, once, when YouTube surely didn't take it, for a reason that isn't the message.
  async function write(chatId: string, chat: Chat) {
    let token: string | undefined
    let message: (typeof toWrite)[number] | undefined
    try {
      const access = await login.accessToken(refused, signal)
      if (!access) {
        // As when reading the chat.
        writing.nextAt = now() + RETRY_MS
        return
      }
      token = access.token
      // Before it's sent, so that nothing can send it again, but what's below. Until then, it waits.
      message = toWrite.shift()!
      await youtube.writeChat(token, chatId, message.text, signal)
      if (copying) copying.toYouTube += 1
      writing.error = null
    } catch (error) {
      if (signal.aborted) return
      if (error instanceof ChatMessageRefused) {
        log.warn(error, "YouTube refused a message of Discord, which isn't copied")
        writing.error = null
        return
      }
      if (error instanceof YouTubeRefused && error.code === 'liveChatEnded') {
        // As expected, like when reading it.
        chat.readable = false
        return
      }
      learnFrom(error, token)
      if (message && !message.refused && (error instanceof GoogleBusy || error instanceof YouTubeTokenRefused)) toWrite.unshift({ ...message, refused: true })
      fail(writing, error, "Failed to write a message of Discord in the chat of the YouTube channel's live")
    }
  }

  // What each way does at its turn, for the live, if any, with the Discord credentials, and what was said after `since`. It
  // gives how long to wait before the next turn.
  type Way = (live: Live | null, saved: DiscordCredentials, since: number) => Promise<number>

  // Does what there's to do now one way.
  async function turn(way: Way): Promise<number> {
    const live = reads.live()
    if (!live) toWrite = []
    if (!live && toPost.length === 0) {
      follow(null)
      return TURN_MS
    }
    const [setting, saved] = await Promise.all([store.load(), credentials.load()])
    if (!setting?.connected || !saved) {
      follow(null)
      toPost = []
      toWrite = []
      return TURN_MS
    }
    const lastChangedAt = Math.max(setting.updatedAt.getTime(), saved.updatedAt.getTime())
    if (lastChangedAt !== changedAt) {
      changedAt = lastChangedAt
      // What Discord answered before doesn't count anymore, e.g. how long to wait.
      ;[posting, listing] = [step(), step()]
    }
    // What was said before isn't copied, even once it's read.
    return way(live, saved, Math.max(relayPause.lastAt, changedAt))
  }

  // Posts the next message of the live's chat in #chat, or once there's none, reads the live's chat.
  const copyToDiscord: Way = async (live, saved, since) => {
    toPost = toPost.filter(({ sentAt }) => sentAt > since)
    const waiting = toPost.length
    toPost = toPost.filter(({ readAt }) => now() - readAt <= LONGEST_WAIT_MS)
    if (toPost.length < waiting) log.warn({ dropped: waiting - toPost.length }, 'Dropped messages of the YouTube chat, which waited too long to be posted on Discord')

    if (toPost.length > 0) {
      const wait = posting.nextAt - now()
      if (wait > 0) return Math.min(wait, TURN_MS)
      await post(saved)
      return 0
    }
    if (!live?.chatId || pauseIfShort(relayPause)) {
      follow(null)
      return TURN_MS
    }
    follow(live)
    let chat = chats.get(live.id)
    if (!chat) chats.set(live.id, (chat = { lastSentAt: 0, readAt: 0, readable: false }))
    const wait = chat.readAt - now()
    if (wait > 0) return Math.min(wait, TURN_MS)
    await read(live.chatId, chat, since)
    return 0
  }

  // Writes the next message of #chat in the live's chat, or once there's none, reads #chat, but only while the live's chat
  // can be read, and the quota leaves enough to write in it.
  const copyToYouTube: Way = async (live, saved, since) => {
    if (!live?.chatId || pauseIfShort(writePause)) return TURN_MS
    const chat = chats.get(live.id)
    if (!chat?.readable) return TURN_MS
    const after = Math.max(since, writePause.lastAt, live.startedAt.getTime(), now() - LONGEST_WAIT_MS)
    toWrite = toWrite.filter(({ sentAt }) => sentAt > after)
    const wait = (toWrite.length > 0 ? writing : listing).nextAt - now()
    if (wait > 0) return Math.min(wait, TURN_MS)
    if (toWrite.length > 0) await write(live.chatId, chat)
    else await list(saved, after)
    return toWrite.length > 0 ? 0 : TURN_MS
  }

  return {
    status(setting, saved) {
      const status = (state: RelayStatus['state'], fields: Partial<RelayStatus> = {}): RelayStatus => ({ state, pausedUntil: null, error: null, ...fields })
      const failing = (error: string) => status('failing', { error })
      if (!setting?.connected) return status('disconnected')
      if (!saved) return failing(NO_CREDENTIALS)
      // Even once the live has ended, while some of its messages wait.
      if (posting.error !== null && toPost.length > 0) return failing(`Messages can't be posted on Discord: ${posting.error}`)
      const live = reads.live()
      if (!live) return status('waiting')
      // A live whose chat was read has one: it loses it as it ends.
      if (!live.chatId && !chats.has(live.id)) return failing('The live has no chat on YouTube')
      if (isShort(relayPause)) return status('paused', { pausedUntil: quota.renewal() })
      if (unread !== null) return failing(`The live's chat can't be read: ${unread}`)
      if (isShort(writePause)) return status('limited')
      if (listing.error !== null) return failing(`Discord's channel can't be read: ${listing.error}`)
      // For a while even when nothing waits, since the message is then lost.
      if (writing.error !== null && (toWrite.length > 0 || now() < writing.nextAt)) return failing(`Messages can't be written in the live's chat: ${writing.error}`)
      return status('active')
    },

    start() {
      running = (async () => {
        while (!signal.aborted) {
          let wait = TURN_MS
          try {
            wait = Math.min(await turn(copyToDiscord), await turn(copyToYouTube))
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
