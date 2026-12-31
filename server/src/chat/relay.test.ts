import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DrizzleQueryError } from 'drizzle-orm'
import { createLogger } from '../core/logger.js'
import type { GoogleLogin } from '../video/google-login.js'
import { GoogleBusy, GoogleUnavailable, YouTubeRefused, YouTubeTokenRefused } from '../video/google.js'
import { ChatMessageRefused } from '../video/youtube.js'
import type { Live, LiveChatMessage, YouTube } from '../video/youtube.js'
import type { DiscordCredentials } from './credentials.js'
import { DiscordBusy, DiscordRefused, MessageRefused } from './discord.js'
import type { ChannelMessage, Discord } from './discord.js'
import { FASTEST_MS, LONGEST_BUSY_MS, LONGEST_WAIT_MS, PAUSE_BELOW, RESUME_FROM, RETRY_MS, SLOWEST_MS, TURN_MS, USED_UP_RETRY_MS, WRITE_PAUSE_BELOW, WRITE_RESUME_FROM, chatRelay } from './relay.js'
import type { Relay } from './relay.js'
import type { RelaySetting } from './relay-store.js'

// The relay (see "The relay" in docs/design/server/chat.md), with a YouTube, a Discord and a database of its own. What it
// writes on either side is there when it reads it next. The chats of YouTube give their messages page by page, a page's
// token being how many came before it, and so does #chat, whose cursor is likewise.

const START = Date.parse('2027-01-05T20:00:00Z')
const RENEWAL = new Date('2027-01-06T08:00:00Z')
const MINUTE = 60_000
const HOUR = 60 * MINUTE

const LIVE_A: Live = { id: 'liveVideo-A', title: 'A', startedAt: new Date(START + HOUR), chatId: 'chat-A' }
const LIVE_B: Live = { id: 'liveVideo-B', title: 'B', startedAt: new Date(START + 2 * HOUR), chatId: 'chat-B' }

const refusal = (code: string) => new YouTubeRefused(`Google refused: ${code}`, code)

function setUp() {
  // Connected since a day before the server started, unless a test changes it, and the bot entered then too.
  const before = new Date(START - 24 * HOUR)
  const world = {
    live: null as Live | null,
    setting: { connected: true, updatedBy: 'staff@example.com', updatedAt: before } as RelaySetting | null,
    credentials: { botToken: 'the-token', channelId: '123', botName: 'bot', channelName: 'chat', serverId: '111', serverName: 'Parking Radio', updatedBy: 'admin@example.com', updatedAt: before } as DiscordCredentials | null,
    spare: 9_000,
  }
  const chats: Record<string, LiveChatMessage[]> = { 'chat-A': [], 'chat-B': [] }
  let written = 0
  const readChat = vi.fn<YouTube['readChat']>(async (_token, chatId, { pageToken = '0' } = {}) => ({
    messages: chats[chatId].slice(Number(pageToken)),
    pageToken: String(chats[chatId].length),
    waitMs: 0,
  }))
  const add = (chat: string, message: Omit<LiveChatMessage, 'id'>) => chats[chat].push({ id: `message-${++written}`, ...message })
  const writeChat = vi.fn<YouTube['writeChat']>(async (_token, chat, text) => void add(chat, { author: 'Parking Radio', text, sentAt: new Date(), byChannel: true }))
  const channel: ChannelMessage[] = []
  const post = vi.fn<Discord['post']>(async (_token, _channel, { text }) => void channel.push({ author: 'parking.chat', text, sentAt: new Date(), bot: 'own' }))
  const read = vi.fn<Discord['read']>(async (_token, _channel, { cursor = '0', since }) => ({
    messages: channel.slice(Number(cursor)).filter(({ sentAt }) => sentAt.getTime() > since),
    cursor: String(channel.length),
  }))
  const accessToken = vi.fn<GoogleLogin['accessToken']>(async () => ({ token: 'the-access-token', uploadsPlaylistId: 'UU' }))
  const loadSetting = vi.fn(async () => world.setting)
  const lines: string[] = []
  // Another one is the server started again.
  const newRelay = () => chatRelay({
    youtube: { readChat, writeChat },
    login: { accessToken },
    reads: { live: () => world.live },
    quota: { spare: () => world.spare, renewal: () => RENEWAL },
    discord: { post, read },
    credentials: { load: async () => world.credentials },
    store: { load: loadSetting },
    log: createLogger({ write: (line: string) => lines.push(line) }),
  })
  const relay = newRelay()
  return {
    world,
    relay,
    newRelay,
    readChat,
    writeChat,
    post,
    read,
    accessToken,
    loadSetting,
    lines,
    // Has a viewer write `text` now, or at `sentAt`.
    write(text: string, { chat = 'chat-A', byChannel = false, sentAt = Date.now() } = {}) {
      add(chat, { author: 'Léa', text, sentAt: new Date(sentAt), byChannel })
    },
    // Has marc, or a bot, say `text` in #chat now, or at `sentAt`.
    say(text: string, { author = 'marc', bot = null, sentAt = Date.now() }: { author?: string; bot?: ChannelMessage['bot']; sentAt?: number } = {}) {
      channel.push({ author, text, sentAt: new Date(sentAt), bot })
    },
    // Everything that's in #chat, and in a live's chat.
    inDiscord: () => channel.map(({ text }) => text),
    inYouTube: (chat = 'chat-A') => chats[chat].map(({ text }) => text),
    // The texts that the relay tried to write in the live's chats, without marc's name, in order.
    tried: () => writeChat.mock.calls.map(([, , text]) => text.replace('[Discord] marc : ', '')),
    // The texts that Discord took, without their author, in order.
    copied: () => post.mock.calls.flatMap(([, , { text }], call) => (post.mock.settledResults[call]?.type === 'fulfilled' ? [text.replace('**[YouTube] Léa** : ', '')] : [])),
    status: () => relay.status(world.setting, world.credentials),
    logged: (level: number) => lines.map((line) => JSON.parse(line) as { level: number; msg: string }).filter((line) => line.level === level).map(({ msg }) => msg),
  }
}

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

describe('the relay', () => {
  let stop: (() => Promise<void>) | undefined

  // Starts a relay, which the test's end stops.
  function run(relay: Relay) {
    relay.start()
    stop = async () => {
      relay.stop()
      await relay.stopped()
    }
  }

  function started() {
    const set = setUp()
    run(set.relay)
    return set
  }

  // With a live under way whose chat was read once, an hour after the server started.
  async function duringALive() {
    const set = started()
    await pass(HOUR)
    set.world.live = LIVE_A
    await pass(TURN_MS)
    expect(set.readChat).toHaveBeenCalledOnce()
    return set
  }

  beforeEach(() => {
    vi.useFakeTimers({ now: START })
  })

  afterEach(async () => {
    await stop?.()
    stop = undefined
    vi.useRealTimers()
  })

  it('waits for a live, without asking anything of YouTube, Discord or the database', async () => {
    const { status, readChat, writeChat, post, read, accessToken, loadSetting, say } = started()
    say('Allo')
    await pass(HOUR)
    expect(status()).toEqual({ state: 'waiting', pausedUntil: null, error: null })
    for (const asked of [readChat, writeChat, post, read, accessToken, loadSetting]) expect(asked).not.toHaveBeenCalled()
  })

  it('copies the messages of a live, in order, those already in its chat first, and each one once', async () => {
    const { world, write, copied, status, post } = started()
    await pass(HOUR)
    write('En attendant')
    write('Bientôt')
    world.live = LIVE_A
    await pass(TURN_MS)
    expect(copied()).toEqual(['En attendant', 'Bientôt'])
    expect(status().state).toBe('active')

    write('Allo')
    await pass(FASTEST_MS)
    await pass(MINUTE)
    expect(copied()).toEqual(['En attendant', 'Bientôt', 'Allo'])
    expect(post.mock.calls[2]).toEqual(['the-token', '123', expect.objectContaining({ key: 'message-3', text: '**[YouTube] Léa** : Allo' }), expect.any(AbortSignal)])
  })

  it('skips the copies of #chat, but not what else the channel writes, and what has no text to show', async () => {
    const { write, copied } = await duringALive()
    write('[Discord] marc : Salut', { byChannel: true })
    write('Merci!', { byChannel: true })
    write('[Discord] marc : pour rire')
    write('\u200e')
    await pass(FASTEST_MS)
    expect(copied()).toEqual(['Merci!', '[Discord] marc : pour rire'])
  })

  it("only copies what's said since the server started, e.g. during a live", async () => {
    const { world, write, copied } = started()
    write('Avant', { sentAt: START - 1 })
    write('Après', { sentAt: START + 1 })
    world.live = LIVE_A
    await pass(TURN_MS)
    expect(copied()).toEqual(['Après'])
  })

  describe('disconnected, then connected again', () => {
    it('stops within a turn, asks YouTube nothing meanwhile, and only copies what is said since it was connected again', async () => {
      const { world, write, copied, status, readChat } = await duringALive()
      world.setting = { ...world.setting!, connected: false, updatedAt: new Date() }
      expect(status().state).toBe('disconnected')
      write('Pendant')
      const reads = readChat.mock.calls.length
      await pass(5 * MINUTE)
      expect(copied()).toEqual([])
      expect(readChat).toHaveBeenCalledTimes(reads)

      world.setting = { ...world.setting, connected: true, updatedAt: new Date() }
      expect(status().state).toBe('active')
      await pass(1)
      write('Après')
      await pass(FASTEST_MS)
      expect(copied()).toEqual(['Après'])
    })

    it('stops between two messages, and drops those that were left to post', async () => {
      const { world, write, post, copied } = await duringALive()
      for (const text of ['Un', 'Deux', 'Trois']) write(text)
      post.mockImplementationOnce(async () => {
        world.setting = { ...world.setting!, connected: false, updatedAt: new Date() }
      })
      await pass(FASTEST_MS)
      expect(copied()).toEqual(['Un'])

      world.setting = { ...world.setting!, connected: true, updatedAt: new Date() }
      await pass(MINUTE)
      expect(copied()).toEqual(['Un'])
    })
  })

  it('copies to the new channel only what is said since the credentials changed', async () => {
    const { world, write, post } = await duringALive()
    write('Avant')
    await pass(1)
    world.credentials = { ...world.credentials!, botToken: 'new-token', channelId: '456', updatedAt: new Date() }
    await pass(1)
    write('Après')
    await pass(FASTEST_MS)
    expect(post.mock.calls.map(([token, channel, { key }]) => [token, channel, key])).toEqual([['new-token', '456', 'message-2']])
  })

  it('drops what was left to post when the credentials change, rather than posting it to the new channel', async () => {
    const { world, write, post, copied } = await duringALive()
    write('Un')
    write('Deux')
    post.mockImplementationOnce(async () => {
      world.credentials = { ...world.credentials!, channelId: '456', updatedAt: new Date() }
    })
    await pass(FASTEST_MS)
    expect(copied()).toEqual(['Un'])
  })

  it('copies nothing twice when a live is over while an earlier one still is on, and what was said there meanwhile', async () => {
    const { world, write, copied, readChat } = await duringALive()
    write('A1')
    await pass(FASTEST_MS)
    write('B1', { chat: 'chat-B' })
    world.live = LIVE_B
    await pass(TURN_MS)
    write('A2')
    await pass(FASTEST_MS)
    world.live = LIVE_A
    await pass(TURN_MS)
    await pass(MINUTE)
    expect(copied()).toEqual(['A1', 'B1', 'A2'])
    expect(readChat.mock.calls.filter(([, chat, options]) => chat === 'chat-A' && options?.pageToken === undefined)).toHaveLength(1)
  })

  it("keeps the place of the chat it's reading when the live changes meanwhile", async () => {
    const { world, write, copied, readChat } = await duringALive()
    write('A1')
    write('B1', { chat: 'chat-B' })
    const read = readChat.getMockImplementation()!
    readChat.mockImplementationOnce(async (...args) => {
      world.live = LIVE_B
      return read(...args)
    })
    await pass(FASTEST_MS)
    await pass(TURN_MS)
    expect(copied()).toEqual(['A1', 'B1'])
    world.live = LIVE_A
    await pass(MINUTE)
    expect(copied()).toEqual(['A1', 'B1'])
  })

  it('posts what was read even once the live has ended', async () => {
    const { world, write, post, copied } = await duringALive()
    write('Un')
    write('Merci, bonne nuit')
    post.mockImplementationOnce(async () => void (world.live = null))
    await pass(FASTEST_MS)
    expect(copied()).toEqual(['Un', 'Merci, bonne nuit'])
  })

  it('stays as it is while the setting cannot be read, then goes on where it was, without copying anything twice', async () => {
    const { write, copied, loadSetting, logged, lines } = await duringALive()
    write('Un')
    await pass(FASTEST_MS)
    loadSetting.mockRejectedValue(new DrizzleQueryError('select "connected" from "chat_relay"', ['the-value'], new Error('Connection terminated')))
    write('Deux')
    await pass(5 * MINUTE)
    expect(copied()).toEqual(['Un'])
    expect(logged(40)).toEqual(["The chat relay can't read its setting"])
    expect(lines.join('')).not.toContain('the-value')

    loadSetting.mockImplementation(async () => ({ connected: true, updatedBy: 'staff@example.com', updatedAt: new Date(START - HOUR) }))
    await pass(TURN_MS)
    expect(copied()).toEqual(['Un', 'Deux'])
  })

  it('keeps what it has left to post while the setting cannot be read', async () => {
    const { write, copied, post, loadSetting } = await duringALive()
    write('Un')
    write('Deux')
    post.mockImplementationOnce(async () => void loadSetting.mockRejectedValueOnce(new Error('Connection terminated')))
    await pass(FASTEST_MS)
    expect(copied()).toEqual(['Un'])
    await pass(TURN_MS)
    expect(copied()).toEqual(['Un', 'Deux'])
  })

  describe('reading the chat', () => {
    it.each([
      ['every 10 seconds with plenty left', 9_000, 0, FASTEST_MS],
      ['less often as the quota runs low', 2_700, 0, 20_000],
      ['at least every minute', RESUME_FROM, 0, SLOWEST_MS],
      ['no sooner than YouTube asks', 9_000, 45_000, 45_000],
    ])('is done %s', async (_, spare, waitMs, interval) => {
      const { world, readChat } = started()
      world.spare = spare
      world.live = LIVE_A
      readChat.mockResolvedValue({ messages: [], pageToken: '0', waitMs })
      await pass(TURN_MS)
      expect(readChat).toHaveBeenCalledOnce()
      await pass(interval - TURN_MS - 1)
      expect(readChat).toHaveBeenCalledOnce()
      await pass(TURN_MS + 1)
      expect(readChat).toHaveBeenCalledTimes(2)
    })

    it('goes on after a failure, which it says, and logs once, until it works again', async () => {
      const { write, copied, readChat, status, logged } = await duringALive()
      readChat.mockRejectedValueOnce(new GoogleUnavailable('Google cannot be reached: ETIMEDOUT')).mockRejectedValueOnce(new GoogleUnavailable('Google cannot be reached: ETIMEDOUT'))
      write('Allo')
      await pass(FASTEST_MS)
      expect(readChat).toHaveBeenCalledTimes(2)
      expect(status()).toEqual({ state: 'failing', pausedUntil: null, error: "The live's chat can't be read: Google cannot be reached: ETIMEDOUT" })
      await pass(RETRY_MS - TURN_MS)
      expect(readChat).toHaveBeenCalledTimes(2)
      await pass(2 * RETRY_MS)
      expect(copied()).toEqual(['Allo'])
      expect(status().state).toBe('active')
      expect(logged(40)).toEqual(["Failed to read the chat of the YouTube channel's live"])
      expect(logged(50)).toEqual([])
    })

    it("only says that the database can't be read when it can't give the login, without the query", async () => {
      const { accessToken, status } = await duringALive()
      accessToken.mockRejectedValueOnce(new DrizzleQueryError('select "refresh_token" from "youtube_login"', [], new Error('The database is down')))
      await pass(FASTEST_MS)
      expect(status()).toEqual({ state: 'failing', pausedUntil: null, error: "The live's chat can't be read: The database cannot be read right now" })
    })

    it("doesn't call the chat having ended a failure, but reads it again, in case the live goes on", async () => {
      const { write, copied, readChat, status, logged } = await duringALive()
      readChat.mockRejectedValueOnce(refusal('liveChatEnded'))
      write('Re!')
      await pass(FASTEST_MS)
      expect(readChat).toHaveBeenCalledTimes(2)
      expect(status()).toEqual({ state: 'active', pausedUntil: null, error: null })
      expect([...logged(40), ...logged(50)]).toEqual([])
      await pass(RETRY_MS)
      expect(copied()).toEqual(['Re!'])
    })

    it('reads the latest messages when YouTube no longer takes the token of the page, without copying those it had', async () => {
      const { write, copied, readChat, status } = await duringALive()
      write('Un')
      await pass(FASTEST_MS)
      await pass(1)
      write('Deux')
      readChat.mockRejectedValueOnce(refusal('pageTokenInvalid'))
      await pass(FASTEST_MS)
      expect(readChat.mock.lastCall![2]!.pageToken).toBeUndefined()
      expect(copied()).toEqual(['Un', 'Deux'])
      expect(status().state).toBe('active')
    })

    it('says that it fails when the token is not what YouTube refuses, rather than asking again right away', async () => {
      const { readChat, status } = await duringALive()
      readChat.mockRejectedValue(refusal('pageTokenInvalid'))
      await pass(FASTEST_MS)
      expect(readChat).toHaveBeenCalledTimes(3)
      expect(status().state).toBe('failing')
      await pass(RETRY_MS - TURN_MS)
      expect(readChat).toHaveBeenCalledTimes(3)
    })

    it('has the login replace an access token that YouTube refuses', async () => {
      const { readChat, accessToken } = await duringALive()
      readChat.mockRejectedValueOnce(new YouTubeTokenRefused('YouTube refused the access token'))
      await pass(FASTEST_MS)
      expect(accessToken.mock.lastCall![0]).toBeUndefined()
      await pass(RETRY_MS)
      expect(accessToken.mock.lastCall![0]).toBe('the-access-token')
    })

    it("doesn't ask again and again once the channel is disconnected", async () => {
      const { accessToken } = await duringALive()
      accessToken.mockResolvedValue(null)
      await pass(MINUTE)
      expect(accessToken.mock.calls.length).toBeLessThan(5)
    })

    it.each([
      ['has no chat', { ...LIVE_A, chatId: undefined }, false, 'failing', 'The live has no chat on YouTube'],
      ['had one, which it loses as it ends', { ...LIVE_A, chatId: undefined }, true, 'active', null],
    ])('says so when the live %s', async (_, live, hadOne, state, error) => {
      const { world, status } = started()
      world.live = hadOne ? LIVE_A : live
      await pass(TURN_MS)
      world.live = live
      await pass(TURN_MS)
      expect(status()).toEqual({ state, pausedUntil: null, error })
    })
  })

  describe('the quota', () => {
    // The deployments' alarms count this message (see deployment/main/alerts.tf).
    const WRITING_PAUSED = 'Writing in the YouTube chat is paused, since little is left of the YouTube quota'

    it("stops writing in the live's chat long before it pauses, until enough is left, and never copies what was said meanwhile", async () => {
      const { world, write, say, copied, tried, read, status, logged } = await duringALive()
      world.spare = WRITE_PAUSE_BELOW
      say('Avant')
      await pass(TURN_MS)
      world.spare = WRITE_PAUSE_BELOW - 1
      say('Pendant')
      write('Allo')
      await pass(TURN_MS)
      const reads = read.mock.calls.length
      await pass(MINUTE)
      expect(status()).toEqual({ state: 'limited', pausedUntil: null, error: null })
      expect(copied()).toEqual(['Allo'])
      world.spare = WRITE_RESUME_FROM - 1
      await pass(MINUTE)
      expect(status().state).toBe('limited')
      expect(read).toHaveBeenCalledTimes(reads)

      say('Juste avant')
      await pass(TURN_MS)
      world.spare = WRITE_RESUME_FROM
      await pass(TURN_MS)
      expect(status().state).toBe('active')
      say('Après')
      await pass(MINUTE)
      expect(tried()).toEqual(['Avant', 'Après'])
      expect(logged(40)).toEqual([WRITING_PAUSED])
    })

    it("goes on copying YouTube's messages for an hour and a half more while #chat is flooded", async () => {
      const { world, write, say, copied, status, readChat, writeChat } = await duringALive()
      world.spare = 700
      const [reading, writing] = [readChat.getMockImplementation()!, writeChat.getMockImplementation()!]
      readChat.mockImplementation((...args) => ((world.spare -= 5), reading(...args)))
      writeChat.mockImplementation((...args) => ((world.spare -= 20), writing(...args)))
      // Every 2 seconds, someone writes in #chat, and every 5 minutes, on YouTube.
      const spam = async (minutes: number) => {
        for (let second = 0; second < minutes * 60; second += 2) {
          say(`Spam ${second}`)
          if (second % 300 === 0) write(`Public ${second}`)
          await pass(2_000)
        }
      }
      await spam(5)
      const written = writeChat.mock.calls.length
      expect(written).toBeGreaterThan(5)
      expect(status().state).toBe('limited')
      await spam(90)
      expect(writeChat).toHaveBeenCalledTimes(written)
      expect(status().state).toBe('limited')
      expect(copied()).toHaveLength(19)
      await spam(10)
      expect(status().state).toBe('paused')
    })

    it('pauses when little is left, until enough is, and never copies what was said meanwhile', async () => {
      const { world, write, copied, readChat, status, logged } = await duringALive()
      world.spare = PAUSE_BELOW - 1
      write('Pendant')
      await pass(FASTEST_MS)
      expect(status()).toEqual({ state: 'paused', pausedUntil: RENEWAL, error: null })
      world.spare = RESUME_FROM - 1
      await pass(HOUR)
      expect(readChat).toHaveBeenCalledOnce()
      expect(status().state).toBe('paused')

      world.spare = RESUME_FROM
      await pass(TURN_MS)
      expect(status().state).toBe('limited')
      write('Après')
      await pass(SLOWEST_MS + TURN_MS)
      expect(copied()).toEqual(['Après'])
      expect(logged(40)).toEqual(['The chat relay is paused, since little is left of the YouTube quota', WRITING_PAUSED])
      expect(logged(30)).toEqual([
        'Copying messages between the chat of a YouTube live and Discord',
        'Stopped copying messages between the chat of a YouTube live and Discord',
        'The chat relay is no longer paused for the YouTube quota',
        'Copying messages between the chat of a YouTube live and Discord',
      ])
    })

    it("doesn't say that it's still paused once enough is left, when it's connected again after a pause", async () => {
      const { world, status } = await duringALive()
      world.spare = PAUSE_BELOW - 1
      await pass(FASTEST_MS)
      expect(status().state).toBe('paused')
      world.setting = { ...world.setting!, connected: false, updatedAt: new Date() }
      await pass(TURN_MS)
      world.spare = 9_000
      await pass(HOUR)
      world.setting = { ...world.setting, connected: true, updatedAt: new Date() }
      expect(status()).toEqual({ state: 'active', pausedUntil: null, error: null })
    })

    const USED_UP = new GoogleBusy('Google refuses requests for now: quotaExceeded', true)

    it('pauses for an hour when YouTube says that it is used up, whatever the count, e.g. right after the renewal', async () => {
      const { readChat, status, logged } = await duringALive()
      readChat.mockRejectedValueOnce(USED_UP)
      await pass(FASTEST_MS)
      expect(readChat).toHaveBeenCalledTimes(2)
      expect(status()).toEqual({ state: 'paused', pausedUntil: RENEWAL, error: null })
      await pass(USED_UP_RETRY_MS - TURN_MS)
      expect(readChat).toHaveBeenCalledTimes(2)
      await pass(2 * TURN_MS)
      expect(readChat).toHaveBeenCalledTimes(3)
      expect(status().state).toBe('active')
      // Not that little is left, which has an alarm of its own.
      expect(logged(40)).toEqual([
        "Failed to read the chat of the YouTube channel's live",
        'Writing in the YouTube chat is paused, since the YouTube quota is used up',
        'The chat relay is paused, since the YouTube quota is used up',
      ])
    })

    it('pauses until the renewal when that is sooner', async () => {
      const { world, readChat } = started()
      await pass(RENEWAL.getTime() - Date.now() - 10 * MINUTE)
      world.live = LIVE_A
      readChat.mockRejectedValueOnce(USED_UP)
      await pass(10 * MINUTE - 1)
      expect(readChat).toHaveBeenCalledOnce()
      await pass(TURN_MS)
      expect(readChat).toHaveBeenCalledTimes(2)
    })
  })

  describe('posting on Discord', () => {
    it.each([
      ['the bot is refused', new DiscordRefused("The bot can't write in the channel"), 50],
      ["Discord can't be reached", new Error('Discord cannot be reached: ETIMEDOUT'), 40],
    ])('is done again with the same message when %s, which it says, and logs once, without reading YouTube meanwhile', async (_, error, level) => {
      const { write, copied, post, readChat, status, logged } = await duringALive()
      post.mockRejectedValueOnce(error).mockRejectedValueOnce(error)
      write('Un')
      write('Deux')
      await pass(FASTEST_MS)
      expect(status()).toEqual({ state: 'failing', pausedUntil: null, error: `Messages can't be posted on Discord: ${error.message}` })
      await pass(RETRY_MS)
      expect(copied()).toEqual([])
      expect(readChat).toHaveBeenCalledTimes(2)
      await pass(RETRY_MS)
      expect(copied()).toEqual(['Un', 'Deux'])
      expect(post.mock.calls.map(([, , { key }]) => key)).toEqual(['message-1', 'message-1', 'message-1', 'message-2'])
      expect(status().state).toBe('active')
      expect(logged(level)).toEqual(['Failed to post a message of the YouTube chat on Discord'])
    })

    it('waits as long as Discord asks, which is not a failure', async () => {
      const { write, copied, post, status, logged } = await duringALive()
      post.mockRejectedValueOnce(new DiscordBusy('Discord refuses requests for now', 7_000))
      write('Allo')
      await pass(FASTEST_MS)
      expect(status().state).toBe('active')
      await pass(4_000)
      expect(post).toHaveBeenCalledOnce()
      await pass(TURN_MS)
      expect(copied()).toEqual(['Allo'])
      expect(logged(40)).toEqual([])
    })

    it('says that it fails when Discord asks to wait for long', async () => {
      const { write, copied, post, status } = await duringALive()
      post.mockRejectedValueOnce(new DiscordBusy('Discord refuses requests for now', LONGEST_BUSY_MS + 1))
      write('Allo')
      await pass(FASTEST_MS)
      expect(status()).toMatchObject({ state: 'failing', error: "Messages can't be posted on Discord: Discord refuses requests for now" })
      await pass(LONGEST_BUSY_MS + TURN_MS)
      expect(copied()).toEqual(['Allo'])
      expect(status().state).toBe('active')
    })

    it.each<[string, (world: ReturnType<typeof setUp>['world']) => void]>([
      ['the credentials change', (world) => (world.credentials = { ...world.credentials!, botToken: 'new-token', updatedAt: new Date() })],
      ['it is connected again, even right after it was disconnected', (world) => (world.setting = { ...world.setting!, updatedAt: new Date() })],
    ])('forgets a long wait that Discord asked for once %s', async (_, change) => {
      const { world, write, copied, post, status } = await duringALive()
      post.mockRejectedValueOnce(new DiscordBusy('Discord refuses requests for now', HOUR))
      write('Avant')
      await pass(FASTEST_MS)
      expect(status().state).toBe('failing')

      change(world)
      await pass(1)
      write('Après')
      await pass(FASTEST_MS + TURN_MS)
      expect(copied()).toEqual(['Après'])
      expect(status().state).toBe('active')
    })

    it('logs the same failure again when the credentials that replace the others fail too', async () => {
      const { world, write, post, logged } = await duringALive()
      post.mockRejectedValue(new DiscordRefused('Discord refused the token'))
      write('Avant')
      await pass(FASTEST_MS)
      expect(logged(50)).toHaveLength(1)
      world.credentials = { ...world.credentials!, botToken: 'new-token', updatedAt: new Date() }
      await pass(1)
      write('Après')
      await pass(FASTEST_MS + TURN_MS)
      expect(logged(50)).toHaveLength(2)
    })

    it('gives up on messages that waited too long, rather than posting them once the live is over and Discord takes them again', async () => {
      const { world, write, copied, post, status, logged } = await duringALive()
      const refused = new DiscordRefused("The bot can't write in the channel")
      post.mockRejectedValue(refused)
      write('Un')
      await pass(FASTEST_MS)
      world.live = null
      await pass(LONGEST_WAIT_MS - MINUTE)
      expect(status()).toMatchObject({ state: 'failing', error: "Messages can't be posted on Discord: The bot can't write in the channel" })
      await pass(MINUTE + TURN_MS)
      expect(status().state).toBe('waiting')

      const tries = post.mock.calls.length
      await pass(20 * HOUR)
      expect(post).toHaveBeenCalledTimes(tries)

      // The same failure during another live is one of its own.
      world.live = { ...LIVE_B, startedAt: new Date() }
      write('Deux', { chat: 'chat-B' })
      await pass(TURN_MS)
      expect(status().state).toBe('failing')
      expect(logged(50)).toHaveLength(2)
      post.mockResolvedValue()
      await pass(RETRY_MS)
      expect(copied()).toEqual(['Deux'])
    })

    it('goes on with what is said next, during a live, once messages have waited too long', async () => {
      const { write, copied, post, status, lines, logged } = await duringALive()
      post.mockRejectedValue(new Error('Discord cannot be reached: ETIMEDOUT'))
      write('Un')
      write('Un et demi')
      await pass(FASTEST_MS + LONGEST_WAIT_MS + TURN_MS)
      // Nothing waits, so nothing fails.
      expect(status().state).toBe('active')
      write('Deux')
      await pass(MINUTE)
      expect(status().state).toBe('failing')
      post.mockResolvedValue()
      await pass(RETRY_MS)
      expect(copied()).toEqual(['Deux'])
      expect(status().state).toBe('active')
      // How many were dropped is logged, once for them all, but not what they said, nor who did.
      const DROPPED = 'Dropped messages of the YouTube chat, which waited too long to be posted on Discord'
      expect(logged(40)).toEqual(['Failed to post a message of the YouTube chat on Discord', DROPPED])
      expect(lines.map((line) => JSON.parse(line) as object)).toContainEqual(expect.objectContaining({ dropped: 2, msg: DROPPED }))
      expect(lines.join('')).not.toMatch(/Un|Léa/)
    })

    it('goes on with the next message when Discord refuses one', async () => {
      const { write, copied, post, status, logged } = await duringALive()
      post.mockRejectedValueOnce(new MessageRefused('Discord refused the message, with code 240000'))
      write('https://bad.example')
      write('Allo')
      await pass(FASTEST_MS)
      expect(copied()).toEqual(['Allo'])
      expect(status().state).toBe('active')
      expect(logged(40)).toEqual(["Discord refused a message of the YouTube chat, which isn't copied"])
    })
  })

  describe('copying #chat to the live', () => {
    it('writes what members and bots say, in order, by their usernames, and each message once', async () => {
      const { say, inYouTube, writeChat, status } = await duringALive()
      say('Salut!')
      say('Bonsoir de la page d’accueil', { author: 'Visiteur', bot: 'other' })
      await pass(TURN_MS)
      say('Encore')
      await pass(10 * MINUTE)
      expect(inYouTube()).toEqual(['[Discord] marc : Salut!', '[Discord] Visiteur : Bonsoir de la page d’accueil', '[Discord] marc : Encore'])
      expect(writeChat.mock.calls[0]).toEqual(['the-access-token', 'chat-A', '[Discord] marc : Salut!', expect.any(AbortSignal)])
      expect(status()).toEqual({ state: 'active', pausedUntil: null, error: null })
    })

    it('never copies a copy, either way', async () => {
      const { write, say, inYouTube, inDiscord } = await duringALive()
      write('Allo')
      say('Salut')
      // parking.relay's.
      write('[Discord] marc : Ancien', { byChannel: true })
      say('**[YouTube] Léa** : Ancien', { author: 'parking.relay', bot: 'other' })
      // The server's own, whatever it says.
      say('Autre chose', { bot: 'own' })
      await pass(10 * MINUTE)
      expect(inYouTube()).toEqual(['Allo', '[Discord] marc : Ancien', '[Discord] marc : Salut'])
      expect(inDiscord()).toEqual(['Salut', '**[YouTube] Léa** : Ancien', 'Autre chose', '**[YouTube] Léa** : Allo'])
    })

    it("copies what only looks like a copy, since someone wrote it, and skips what has no text to show", async () => {
      const { say, inYouTube } = await duringALive()
      say('**[YouTube] Léa** : pour rire')
      say('\u200b')
      await pass(MINUTE)
      expect(inYouTube()).toEqual(['[Discord] marc : **[YouTube] Léa** : pour rire'])
    })

    it.each<[string, (set: ReturnType<typeof setUp>) => void]>([
      ['it is disconnected', ({ world }) => (world.setting = { ...world.setting!, connected: false, updatedAt: new Date() })],
      ['no live is on', ({ world }) => (world.live = null)],
      ['the live has no chat', ({ world }) => (world.live = { ...LIVE_A, chatId: undefined })],
      ['the quota runs low', ({ world }) => (world.spare = PAUSE_BELOW - 1)],
      ["the live's chat can't be read", ({ readChat }) => readChat.mockRejectedValue(new GoogleUnavailable('Google cannot be reached: ETIMEDOUT'))],
      ["the live's chat has ended", ({ readChat }) => readChat.mockRejectedValue(refusal('liveChatEnded'))],
    ])("neither reads #chat nor writes while %s", async (_, change) => {
      const set = await duringALive()
      const { read, writeChat, say } = set
      change(set)
      await pass(FASTEST_MS + TURN_MS)
      const reads = read.mock.calls.length
      say('Allo')
      await pass(HOUR)
      expect(read).toHaveBeenCalledTimes(reads)
      expect(writeChat).not.toHaveBeenCalled()
    })

    it("doesn't read #chat until the live's chat was read", async () => {
      const { world, readChat, read } = started()
      readChat.mockRejectedValueOnce(new GoogleUnavailable('Google cannot be reached: ETIMEDOUT'))
      world.live = LIVE_A
      await pass(RETRY_MS)
      expect(read).not.toHaveBeenCalled()
      await pass(TURN_MS)
      expect(read).toHaveBeenCalled()
    })

    it('reads #chat every 3 seconds, however much it does the other way', async () => {
      const { write, read, copied } = await duringALive()
      for (let i = 0; i < 50; i++) write(`${i}`)
      const reads = read.mock.calls.length
      await pass(MINUTE)
      expect(copied()).toHaveLength(50)
      expect(read.mock.calls.length - reads).toBeLessThanOrEqual(MINUTE / TURN_MS + 1)
    })

    it("only copies what's said since the live started", async () => {
      const { world, say, inYouTube } = started()
      const startedAt = new Date(START + HOUR)
      say('Avant', { sentAt: startedAt.getTime() })
      say('Après', { sentAt: startedAt.getTime() + 1 })
      await pass(HOUR + MINUTE)
      world.live = { ...LIVE_A, startedAt }
      await pass(MINUTE)
      expect(inYouTube()).toEqual(['[Discord] marc : Après'])
    })

    it("only copies what's said in the last 5 minutes, e.g. once the live's chat can be read again", async () => {
      const { say, inYouTube, readChat } = await duringALive()
      readChat.mockRejectedValue(new GoogleUnavailable('Google cannot be reached: ETIMEDOUT'))
      await pass(FASTEST_MS)
      say('Un')
      await pass(HOUR)
      say('Deux')
      readChat.mockResolvedValue({ messages: [], pageToken: '0', waitMs: 0 })
      await pass(MINUTE)
      expect(inYouTube()).toEqual(['[Discord] marc : Deux'])
    })

    it('stops between two messages once disconnected, and only copies what is said since it was connected again', async () => {
      const { world, say, tried, writeChat } = await duringALive()
      for (const text of ['Un', 'Deux', 'Trois']) say(text)
      writeChat.mockImplementationOnce(async () => void (world.setting = { ...world.setting!, connected: false, updatedAt: new Date() }))
      await pass(MINUTE)
      say('Pendant')
      world.setting = { ...world.setting!, connected: true, updatedAt: new Date() }
      await pass(1)
      say('Après')
      await pass(MINUTE)
      expect(tried()).toEqual(['Un', 'Après'])
    })

    it('reads the new channel once the credentials change, and only copies what is said there since', async () => {
      const { world, say, read, tried } = await duringALive()
      say('Avant')
      world.credentials = { ...world.credentials!, botToken: 'new-token', channelId: '456', updatedAt: new Date() }
      await pass(1)
      say('Après')
      await pass(MINUTE)
      expect(read.mock.lastCall!.slice(0, 2)).toEqual(['new-token', '456'])
      expect(tried()).toEqual(['Après'])
    })

    it('copies nothing again once the server starts again, whether or not it was cut short while writing', async () => {
      const { relay, newRelay, say, tried, writeChat } = await duringALive()
      say('Un')
      await pass(TURN_MS)
      say('Deux')
      writeChat.mockImplementationOnce((_token, _chat, _text, signal) => new Promise((_resolve, reject) => signal!.addEventListener('abort', () => reject(new GoogleUnavailable('aborted')))))
      await pass(TURN_MS)
      relay.stop()
      await relay.stopped()
      await pass(1)

      run(newRelay())
      await pass(1)
      say('Trois')
      await pass(MINUTE)
      expect(tried()).toEqual(['Un', 'Deux', 'Trois'])
    })

    it('writes each message in one live only, when one follows another, and when the first is on again', async () => {
      const { world, say, inYouTube } = await duringALive()
      say('Un')
      await pass(TURN_MS)
      // On since before it was said, e.g. as they overlap.
      world.live = { ...LIVE_B, startedAt: LIVE_A.startedAt }
      await pass(TURN_MS)
      say('Deux')
      await pass(TURN_MS)
      world.live = LIVE_A
      await pass(MINUTE)
      expect(inYouTube()).toEqual(['[Discord] marc : Un'])
      expect(inYouTube('chat-B')).toEqual(['[Discord] marc : Deux'])
    })

    it.each([
      ['YouTube did not answer in time', new GoogleUnavailable('Google cannot be reached: The operation was aborted due to timeout')],
      ['YouTube failed', new GoogleUnavailable('Google refuses requests for now: 503')],
      ['YouTube refuses it for something else', refusal('forbidden')],
    ])("never writes a message again when %s, and goes on with the next ones 30 seconds later", async (_, error) => {
      const { say, tried, writeChat, status, logged } = await duringALive()
      writeChat.mockRejectedValueOnce(error)
      say('Un')
      say('Deux')
      await pass(TURN_MS)
      expect(status()).toEqual({ state: 'failing', pausedUntil: null, error: `Messages can't be written in the live's chat: ${error.message}` })
      await pass(RETRY_MS - TURN_MS)
      expect(tried()).toEqual(['Un'])
      await pass(MINUTE)
      expect(tried()).toEqual(['Un', 'Deux'])
      expect(status().state).toBe('active')
      expect(logged(40)).toEqual(["Failed to write a message of Discord in the chat of the YouTube channel's live"])
    })

    it('no longer says that it fails 30 seconds after a message was lost, when none waits', async () => {
      const { say, writeChat, status } = await duringALive()
      writeChat.mockRejectedValueOnce(new GoogleUnavailable('Google cannot be reached: ETIMEDOUT'))
      say('Un')
      await pass(TURN_MS)
      expect(status().state).toBe('failing')
      await pass(RETRY_MS)
      expect(status().state).toBe('active')
    })

    it.each([
      ['refuses requests for now', new GoogleBusy('Google refuses requests for now: rateLimitExceeded')],
      ['refuses the access token', new YouTubeTokenRefused('YouTube refused the access token')],
    ])('writes a message once more when YouTube %s, and no more, then goes on with the next ones', async (_, error) => {
      const { say, tried, writeChat, status, accessToken } = await duringALive()
      writeChat.mockRejectedValueOnce(error).mockRejectedValueOnce(error)
      say('Un')
      say('Deux')
      await pass(TURN_MS)
      expect(status().state).toBe('failing')
      await pass(RETRY_MS)
      expect(tried()).toEqual(['Un', 'Un'])
      if (error instanceof YouTubeTokenRefused) expect(accessToken.mock.lastCall![0]).toBe('the-access-token')
      await pass(10 * MINUTE)
      expect(tried()).toEqual(['Un', 'Un', 'Deux'])
    })

    it('never writes a message again once it was written after a refusal', async () => {
      const { say, inYouTube, tried, writeChat } = await duringALive()
      writeChat.mockRejectedValueOnce(new GoogleBusy('Google refuses requests for now: rateLimitExceeded'))
      say('Un')
      await pass(10 * MINUTE)
      expect(tried()).toEqual(['Un', 'Un'])
      expect(inYouTube()).toEqual(['[Discord] marc : Un'])
    })

    it('goes on with the next message right away when YouTube refuses one for what it is, which is not a failure', async () => {
      const { say, tried, writeChat, status, logged } = await duringALive()
      writeChat.mockRejectedValueOnce(new ChatMessageRefused('Google refused: INVALID_REQUEST_METADATA'))
      say('Un')
      say('Deux')
      await pass(TURN_MS)
      expect(tried()).toEqual(['Un', 'Deux'])
      expect(status().state).toBe('active')
      expect(logged(40)).toEqual(["YouTube refused a message of Discord, which isn't copied"])
    })

    it("doesn't call the chat having ended a failure, and writes nothing more until it can be read", async () => {
      const { say, tried, writeChat, readChat, status, logged } = await duringALive()
      writeChat.mockRejectedValueOnce(refusal('liveChatEnded'))
      readChat.mockRejectedValueOnce(refusal('liveChatEnded'))
      say('Un')
      say('Deux')
      await pass(FASTEST_MS + TURN_MS)
      expect(tried()).toEqual(['Un'])
      expect(status()).toEqual({ state: 'active', pausedUntil: null, error: null })
      expect(logged(40)).toEqual([])
      await pass(RETRY_MS)
      expect(tried()).toEqual(['Un', 'Deux'])
    })

    it('keeps a message while Google gives no access token, since nothing was sent', async () => {
      const { say, tried, accessToken, status } = await duringALive()
      const failure = new GoogleUnavailable('Google cannot be reached: ETIMEDOUT')
      accessToken.mockRejectedValueOnce(failure)
      say('Un')
      await pass(TURN_MS)
      expect(tried()).toEqual([])
      expect(status()).toMatchObject({ state: 'failing', error: "Messages can't be written in the live's chat: Google cannot be reached: ETIMEDOUT" })
      await pass(RETRY_MS)
      expect(tried()).toEqual(['Un'])
    })

    it('pauses when YouTube says that the quota is used up, and drops what waited', async () => {
      const { say, tried, writeChat, status, logged } = await duringALive()
      writeChat.mockRejectedValueOnce(new GoogleBusy('Google refuses requests for now: quotaExceeded', true))
      say('Un')
      say('Deux')
      await pass(TURN_MS)
      expect(status()).toEqual({ state: 'paused', pausedUntil: RENEWAL, error: null })
      expect(logged(40)).toContain('Writing in the YouTube chat is paused, since the YouTube quota is used up')
      await pass(USED_UP_RETRY_MS + MINUTE)
      expect(status().state).toBe('active')
      expect(tried()).toEqual(['Un'])
    })

    it('reads #chat again from where it was after a failure, which it says, and logs once', async () => {
      const { say, tried, read, status, logged } = await duringALive()
      const error = new DiscordRefused('Discord finds no channel with this id that the bot can see')
      read.mockRejectedValueOnce(error).mockRejectedValueOnce(error)
      say('Un')
      await pass(TURN_MS)
      expect(status()).toEqual({ state: 'failing', pausedUntil: null, error: `Discord's channel can't be read: ${error.message}` })
      await pass(2 * RETRY_MS)
      expect(tried()).toEqual(['Un'])
      expect(status().state).toBe('active')
      expect(logged(50)).toEqual(["Failed to read Discord's channel"])
    })

    it('waits as long as Discord asks before reading #chat again, which is not a failure', async () => {
      const { read, status } = await duringALive()
      read.mockRejectedValueOnce(new DiscordBusy('Discord refuses requests for now', 7_000))
      await pass(TURN_MS)
      const reads = read.mock.calls.length
      expect(status().state).toBe('active')
      await pass(6_000)
      expect(read).toHaveBeenCalledTimes(reads)
      await pass(TURN_MS)
      expect(read.mock.calls.length).toBeGreaterThan(reads)
    })

    it('goes on while messages cannot be posted in #chat', async () => {
      const { write, say, post, tried, status } = await duringALive()
      post.mockRejectedValue(new DiscordRefused("The bot can't write in the channel"))
      write('Allo')
      await pass(FASTEST_MS)
      expect(status().state).toBe('failing')
      say('Un')
      await pass(TURN_MS)
      expect(tried()).toEqual(['Un'])
    })
  })

  it('says that it needs the bot, live or not', async () => {
    const { world, status } = started()
    world.credentials = null
    expect(status()).toEqual({ state: 'failing', pausedUntil: null, error: expect.stringContaining("aren't entered") })
    world.setting = null
    expect(status().state).toBe('disconnected')
  })

  it('stops right away, cutting short what it was doing, without calling it a failure', async () => {
    const { relay, write, post, lines, logged } = await duringALive()
    write('Allo')
    post.mockImplementation((_token, _channel, _message, signal) => new Promise((_resolve, reject) => signal!.addEventListener('abort', () => reject(new Error('aborted')))))
    await pass(FASTEST_MS)
    relay.stop()
    await relay.stopped()
    expect([...logged(40), ...logged(50)]).toEqual([])
    expect(lines.at(-1)).toContain('Stopped copying')
  })

  it.each(['readChat', 'accessToken'] as const)('stops right away while it waits for YouTube: %s', async (request) => {
    const { relay, lines, logged, ...mocks } = await duringALive()
    const until = (signal?: AbortSignal) => new Promise<never>((_resolve, reject) => signal!.addEventListener('abort', () => reject(new GoogleUnavailable('aborted'))))
    if (request === 'readChat') mocks.readChat.mockImplementation((_token, _chat, options) => until(options?.signal))
    else mocks.accessToken.mockImplementation((_refused, signal) => until(signal))
    await pass(FASTEST_MS)
    relay.stop()
    await relay.stopped()
    expect([...logged(40), ...logged(50)]).toEqual([])
    expect(lines.at(-1)).toContain('Stopped copying')
  })

  it('logs when it starts copying the chat of a live, and when it stops, with how many messages, but never the messages', async () => {
    const { world, write, say, lines, post, writeChat } = await duringALive()
    write('Un secret')
    write('Deux')
    post.mockRejectedValueOnce(new MessageRefused('Discord refused the message, with code 50035'))
    for (const text of ['Trois secrets', 'Quatre', 'Cinq']) say(text)
    writeChat.mockRejectedValueOnce(new ChatMessageRefused('Google refused: INVALID_REQUEST_METADATA'))
    await pass(FASTEST_MS)
    world.live = null
    await pass(TURN_MS)
    const logged = lines.map((line) => JSON.parse(line) as Record<string, unknown>)
    expect(logged[0]).toMatchObject({ level: 30, videoId: LIVE_A.id, msg: 'Copying messages between the chat of a YouTube live and Discord' })
    expect(logged.at(-1)).toMatchObject({ level: 30, videoId: LIVE_A.id, toDiscord: 1, toYouTube: 2, msg: 'Stopped copying messages between the chat of a YouTube live and Discord' })
    expect(lines.join('')).not.toMatch(/secret|Deux|Quatre|Cinq|Léa|marc/)
  })
})
