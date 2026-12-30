import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DrizzleQueryError } from 'drizzle-orm'
import { createLogger } from '../core/logger.js'
import type { GoogleLogin } from '../video/google-login.js'
import { GoogleUnavailable, YouTubeRefused, YouTubeTokenRefused } from '../video/google.js'
import type { Live, LiveChatMessage, YouTube } from '../video/youtube.js'
import type { DiscordCredentials } from './credentials.js'
import { DiscordBusy, DiscordRefused, MessageRefused } from './discord.js'
import type { Discord } from './discord.js'
import { FASTEST_MS, LONGEST_BUSY_MS, LONGEST_WAIT_MS, PAUSE_BELOW, RESUME_FROM, RETRY_MS, SLOWEST_MS, TURN_MS, USED_UP_RETRY_MS, chatRelay } from './relay.js'
import type { RelaySetting } from './relay-store.js'

// The relay (see "The relay" in docs/design/server/chat.md), with a YouTube, a Discord and a database of its own. The
// chats of YouTube give their messages page by page, a page's token being how many came before it.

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
    credentials: { botToken: 'the-token', channelId: '123', botName: 'bot', channelName: 'chat', updatedBy: 'admin@example.com', updatedAt: before } as DiscordCredentials | null,
    spare: 9_000,
  }
  const chats: Record<string, LiveChatMessage[]> = { 'chat-A': [], 'chat-B': [] }
  let written = 0
  const readChat = vi.fn<YouTube['readChat']>(async (_token, chatId, { pageToken = '0' } = {}) => ({
    messages: chats[chatId].slice(Number(pageToken)),
    pageToken: String(chats[chatId].length),
    waitMs: 0,
  }))
  const post = vi.fn<Discord['post']>(async () => {})
  const accessToken = vi.fn<GoogleLogin['accessToken']>(async () => ({ token: 'the-access-token', uploadsPlaylistId: 'UU' }))
  const loadSetting = vi.fn(async () => world.setting)
  const lines: string[] = []
  const relay = chatRelay({
    youtube: { readChat },
    login: { accessToken },
    reads: { live: () => world.live },
    quota: { spare: () => world.spare, renewal: () => RENEWAL },
    discord: { post },
    credentials: { load: async () => world.credentials },
    store: { load: loadSetting },
    log: createLogger({ write: (line: string) => lines.push(line) }),
  })
  return {
    world,
    relay,
    readChat,
    post,
    accessToken,
    loadSetting,
    lines,
    // Has a viewer write `text` now, or at `sentAt`.
    write(text: string, { chat = 'chat-A', byChannel = false, sentAt = Date.now() } = {}) {
      chats[chat].push({ id: `message-${++written}`, author: 'Léa', text, sentAt: new Date(sentAt), byChannel })
    },
    // The texts that Discord took, without their author, in order.
    copied: () => post.mock.calls.flatMap(([, , { text }], call) => (post.mock.settledResults[call]?.type === 'fulfilled' ? [text.replace('**[YouTube] Léa** : ', '')] : [])),
    status: () => relay.status(world.setting, world.credentials),
    logged: (level: number) => lines.map((line) => JSON.parse(line) as { level: number; msg: string }).filter((line) => line.level === level).map(({ msg }) => msg),
  }
}

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

describe('the relay', () => {
  let stop: (() => Promise<void>) | undefined

  // Starts the relay, which the test's end stops.
  function started() {
    const set = setUp()
    set.relay.start()
    stop = async () => {
      set.relay.stop()
      await set.relay.stopped()
    }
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
    const { status, readChat, post, accessToken, loadSetting } = started()
    await pass(HOUR)
    expect(status()).toEqual({ state: 'waiting', pausedUntil: null, error: null })
    for (const asked of [readChat, post, accessToken, loadSetting]) expect(asked).not.toHaveBeenCalled()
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

  it("skips parking.relay's copies of #chat, but not what else the channel writes, and what has no text to show", async () => {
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
      expect(status().state).toBe('active')
      write('Après')
      await pass(SLOWEST_MS + TURN_MS)
      expect(copied()).toEqual(['Après'])
      expect(logged(40)).toEqual(['The chat relay is paused, since little is left of the YouTube quota'])
      expect(logged(30)).toEqual([
        'Copying the chat of a YouTube live to Discord',
        'Stopped copying the chat of a YouTube live to Discord',
        'The chat relay is no longer paused for the YouTube quota',
        'Copying the chat of a YouTube live to Discord',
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

    const USED_UP = new GoogleUnavailable('Google refuses requests for now: quotaExceeded', true)

    it('pauses for an hour when YouTube says that it is used up, whatever the count, e.g. right after the renewal', async () => {
      const { readChat, status } = await duringALive()
      readChat.mockRejectedValueOnce(USED_UP)
      await pass(FASTEST_MS)
      expect(readChat).toHaveBeenCalledTimes(2)
      expect(status()).toEqual({ state: 'paused', pausedUntil: RENEWAL, error: null })
      await pass(USED_UP_RETRY_MS - TURN_MS)
      expect(readChat).toHaveBeenCalledTimes(2)
      await pass(2 * TURN_MS)
      expect(readChat).toHaveBeenCalledTimes(3)
      expect(status().state).toBe('active')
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
    const { world, write, lines, post } = await duringALive()
    write('Un secret')
    write('Deux')
    post.mockRejectedValueOnce(new MessageRefused('Discord refused the message, with code 50035'))
    await pass(FASTEST_MS)
    world.live = null
    await pass(TURN_MS)
    const logged = lines.map((line) => JSON.parse(line) as Record<string, unknown>)
    expect(logged[0]).toMatchObject({ level: 30, videoId: LIVE_A.id, msg: 'Copying the chat of a YouTube live to Discord' })
    expect(logged.at(-1)).toMatchObject({ level: 30, videoId: LIVE_A.id, copied: 1, msg: 'Stopped copying the chat of a YouTube live to Discord' })
    expect(lines.join('')).not.toMatch(/secret|Deux|Léa/)
  })
})
