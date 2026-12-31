import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import fc from 'fast-check'
import { createLogger } from '../core/logger.js'
import { GoogleBusy, GoogleUnavailable, YouTubeRefused, YouTubeTokenRefused } from '../video/google.js'
import { ChatMessageRefused } from '../video/youtube.js'
import type { Live } from '../video/youtube.js'
import { youTubeStandIn } from '../video/youtube-stand-in.js'
import type { DiscordCredentials } from './credentials.js'
import { DiscordBusy } from './discord.js'
import { chatRelay } from './relay.js'
import { discordStandIn } from './stand-in.js'

// That the relay never copies a copy, nor a message twice, whatever happens, and in whatever order: it writes in public.
// The stand-ins for YouTube and Discord give the relay what it wrote itself back, as they do, and fail at random, before or
// after they've done what they're asked, while the server restarts, and the setting, the bot and the live change.

const START = Date.parse('2027-01-05T20:00:00Z')

// What happens, one after the other: someone writes, time passes, the next requests fail, or something changes.
const FAILURES = ['lost', 'busy', 'refused', 'token', 'message', 'page'] as const
const event = fc.oneof(
  // With `prefixed`, someone types what a copy starts with.
  { weight: 4, arbitrary: fc.record({ type: fc.constant('say' as const), bot: fc.boolean(), prefixed: fc.boolean() }) },
  { weight: 4, arbitrary: fc.record({ type: fc.constant('write' as const), prefixed: fc.boolean() }) },
  // parking.relay's, on either side.
  { weight: 2, arbitrary: fc.record({ type: fc.constant('copy' as const), on: fc.constantFrom('discord', 'youtube') }) },
  // Enough of it, too little to write, then to do anything, or to do it again.
  { weight: 1, arbitrary: fc.record({ type: fc.constant('quota' as const), spare: fc.constantFrom(9_000, 9_000, 9_000, 600, 400, 10) }) },
  { weight: 10, arbitrary: fc.record({ type: fc.constant('wait' as const), ms: fc.constantFrom(1, 2_999, 3_000, 10_000, 31_000, 200_000) }) },
  { weight: 3, arbitrary: fc.record({ type: fc.constant('fail' as const), on: fc.constantFrom('readChat', 'writeChat', 'post', 'read'), how: fc.constantFrom(...FAILURES), done: fc.boolean(), times: fc.integer({ min: 1, max: 2 }) }) },
  { weight: 2, arbitrary: fc.record({ type: fc.constant('live' as const), live: fc.constantFrom(0, 1, 0, 1, 0, 1, null) }) },
  { weight: 1, arbitrary: fc.record({ type: fc.constantFrom('restart' as const, 'setting' as const, 'credentials' as const) }) },
)
type Event = typeof event extends fc.Arbitrary<infer T> ? T : never

async function play(events: Event[]) {
  vi.setSystemTime(START)
  const youtube = youTubeStandIn()
  const discord = discordStandIn()
  // Both lives are on at once, so that messages could be copied to either.
  const lives: Live[] = []
  for (const title of ['A', 'B']) {
    youtube.startLive()
    lives.push({ ...(await youtube.uploads('', '')).lives[0], title })
  }
  let live: Live | null = lives[0]
  const setting = { connected: true, updatedBy: 'staff@example.com', updatedAt: new Date(START - 1) }
  const credentials: DiscordCredentials = { botToken: 'token', channelId: '1', botName: 'bot', channelName: 'chat', serverId: '111', serverName: 'Parking Radio', updatedBy: 'admin@example.com', updatedAt: new Date(START - 1) }

  let spare = 9_000
  const failures: Record<string, { how: (typeof FAILURES)[number]; done: boolean }[]> = { readChat: [], writeChat: [], post: [], read: [] }
  // Does what's asked, or fails, without having done it, or, when the answer is only lost, maybe once it's done.
  async function unlessItFails<T>(on: keyof typeof failures, act: () => Promise<T>): Promise<T> {
    const failure = failures[on].shift()
    if (!failure) return act()
    const { how, done } = failure
    if (how === 'lost' && done) await act()
    if (on === 'post' || on === 'read') throw how === 'busy' ? new DiscordBusy('busy', 7_000) : new Error('Discord cannot be reached')
    if (how === 'busy') throw new GoogleBusy('rateLimitExceeded')
    if (how === 'token') throw new YouTubeTokenRefused('token')
    if (how === 'refused') throw new YouTubeRefused('forbidden', 'forbidden')
    if (how === 'message') throw new ChatMessageRefused('message')
    if (how === 'page' && on === 'readChat') throw new YouTubeRefused('page', 'pageTokenInvalid')
    throw new GoogleUnavailable('Google cannot be reached')
  }
  // Discord recognizes a message it already has.
  const posted = new Set<string>()
  const newRelay = () => {
    const relay = chatRelay({
      youtube: {
        readChat: (...args) => unlessItFails('readChat', () => youtube.readChat(...args)),
        writeChat: (...args) => unlessItFails('writeChat', () => youtube.writeChat(...args)),
      },
      login: { accessToken: async () => ({ token: 'token', uploadsPlaylistId: 'UU' }) },
      reads: { live: () => live },
      quota: { spare: () => spare, renewal: () => new Date(START + 24 * 60 * 60_000) },
      discord: {
        post: (token, channel, message) =>
          unlessItFails('post', async () => {
            if (!posted.has(message.key)) await discord.post(token, channel, message)
            posted.add(message.key)
          }),
        read: (...args) => unlessItFails('read', () => discord.read(...args)),
      },
      credentials: { load: async () => ({ ...credentials }) },
      store: { load: async () => ({ ...setting }) },
      log: createLogger({ write() {} }),
    })
    relay.start()
    return relay
  }

  let relay = newRelay()
  let written = 0
  for (const event of events) {
    if (event.type === 'say') discord.write({ author: 'marc', text: `${event.prefixed ? '**[YouTube] Léa** : ' : ''}membre-${++written};`, bot: event.bot })
    if (event.type === 'write') youtube.writeInChat({ author: 'Léa', text: `${event.prefixed ? '[Discord] marc : ' : ''}public-${++written};` })
    if (event.type === 'copy' && event.on === 'discord') discord.write({ author: 'parking.relay', text: `**[YouTube] Léa** : copie-${++written};`, bot: true })
    if (event.type === 'copy' && event.on === 'youtube') await youtube.writeChat('', lives[1].chatId!, `[Discord] marc : copie-${++written};`)
    if (event.type === 'quota') spare = event.spare
    if (event.type === 'wait') await vi.advanceTimersByTimeAsync(event.ms)
    if (event.type === 'fail') failures[event.on].push(...Array.from({ length: event.times }, () => event))
    if (event.type === 'live') live = event.live === null ? null : lives[event.live]
    if (event.type === 'restart') {
      relay.stop()
      await relay.stopped()
      relay = newRelay()
    }
    if (event.type === 'credentials') credentials.updatedAt = new Date()
    // Disconnected, then connected again the next time.
    if (event.type === 'setting') Object.assign(setting, { connected: !setting.connected, updatedAt: new Date() })
  }
  await vi.advanceTimersByTimeAsync(10 * 60_000)
  relay.stop()
  await relay.stopped()
  const chats = await Promise.all(lives.map(({ chatId }) => youtube.readChat('', chatId!)))
  const byChannel = chats.flatMap(({ messages }) => messages.filter(({ byChannel }) => byChannel).map(({ text }) => text))
  return { toDiscord: discord.posted(), toYouTube: byChannel.filter((text) => !/^\[Discord\] marc : copie-\d+;$/.test(text)) }
}

beforeEach(() => void vi.useFakeTimers({ now: START }))
afterEach(() => void vi.useRealTimers())

it('never copies a copy, nor a message twice, whatever fails or changes', async () => {
  const copied = { toDiscord: 0, toYouTube: 0 }
  await fc.assert(
    fc.asyncProperty(fc.array(event, { minLength: 20, maxLength: 80 }), async (events) => {
      const { toDiscord, toYouTube } = await play(events)
      for (const text of toDiscord) expect(text).toMatch(/^\*\*\[YouTube\] Léa\*\* : (\[Discord\] marc : )?public-\d+;$/)
      for (const text of toYouTube) expect(text).toMatch(/^\[Discord\] marc : (\*\*\[YouTube\] Léa\*\* : )?membre-\d+;$/)
      for (const texts of [toDiscord, toYouTube]) expect(texts).toEqual([...new Set(texts)])
      copied.toDiscord += toDiscord.length
      copied.toYouTube += toYouTube.length
    }),
    { numRuns: 300 },
  )
  // It does copy, or there would be nothing to check.
  expect(Math.min(copied.toDiscord, copied.toYouTube)).toBeGreaterThan(100)
}, 60_000)
