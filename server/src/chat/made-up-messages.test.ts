import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FastifyBaseLogger } from 'fastify'
import { youTubeStandIn } from '../video/youtube-stand-in.js'
import { ON_DISCORD, ON_YOUTUBE, madeUpMessages } from './made-up-messages.js'
import { discordStandIn } from './stand-in.js'
import { toDiscord, toYouTube } from './relay-text.js'

const MINUTE = 60_000

const info = vi.fn()
const log = { info } as unknown as FastifyBaseLogger

// Both stand-ins, with a live under way, whether or not they're the ones that messages are made up for.
function standIns() {
  const [discord, youtube] = [discordStandIn(), youTubeStandIn()]
  youtube.startLive()
  return { discord, youtube, written: () => [discord.messages().length, youtube.chat()!.length] }
}

describe('the made-up messages', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    info.mockReset()
  })
  afterEach(() => vi.useRealTimers())

  // With the real service on one side, the relay would copy there, in public, what's made up on the other.
  it.each([
    ["the stand-in for Discord is on, with the real YouTube", { discord: true, youtube: false, on: true }],
    ["the stand-in for YouTube is on, with the real Discord", { discord: false, youtube: true, on: true }],
    ['neither stand-in is on', { discord: false, youtube: false, on: true }],
    ['both stand-ins are on, but the messages are turned off', { discord: true, youtube: true, on: false }],
  ])('are never written when %s', async (_, { discord, youtube, on }) => {
    const both = standIns()
    const messages = madeUpMessages({ discord: discord ? both.discord : null, youtube: youtube ? both.youtube : null, on, log })
    messages.start()
    await vi.advanceTimersByTimeAsync(10 * MINUTE)
    expect(both.written()).toEqual([0, 0])
    expect(info).not.toHaveBeenCalled()
    messages.stop()
    await messages.stopped()
  })

  it('are written on both sides when both stand-ins are on, every 4 to 12 seconds, over and over, until they stop', async () => {
    const { discord, youtube, written } = standIns()
    const messages = madeUpMessages({ discord, youtube, on: true, log })
    messages.start()
    expect(info).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(10 * MINUTE)
    for (const count of written()) {
      expect(count).toBeGreaterThanOrEqual(50)
      expect(count).toBeLessThanOrEqual(150)
    }
    const texts = discord.messages().map(({ text }) => text)
    expect(texts.slice(0, ON_DISCORD.length + 1)).toEqual([...ON_DISCORD, ON_DISCORD[0]].map(({ text }) => text))
    expect(discord.messages().filter(({ bot }) => bot === 'other').map(({ author }) => author)).toContain('WidgetBot')

    messages.stop()
    await messages.stopped()
    const before = written()
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(written()).toEqual(before)
  })

  it("are written in #chat without a live, and in YouTube's chat once one starts", async () => {
    const [discord, youtube] = [discordStandIn(), youTubeStandIn()]
    const messages = madeUpMessages({ discord, youtube, on: true, log })
    messages.start()
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(discord.messages().length).toBeGreaterThan(0)
    youtube.startLive()
    expect(youtube.chat()).toEqual([])
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(youtube.chat()!.length).toBeGreaterThan(0)
    messages.stop()
    await messages.stopped()
  })

  it('are all copied by the relay', () => {
    expect(ON_YOUTUBE.map(toDiscord)).not.toContain(null)
    expect(ON_DISCORD.map(toYouTube)).not.toContain(null)
  })
})
