import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import pino from 'pino'
import type { FastifyBaseLogger } from 'fastify'
import { SoundCloudStatusError } from './soundcloud.js'
import type { HlsStream, SoundCloudClient } from './soundcloud.js'
import { trackStreams } from './streams.js'
import type { StreamsByClient } from './streams.js'

// Where to stream tracks from: what's kept of each track's stream, and for how long.

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE

// A stream that lasts `lasts`, a new one each time it's asked for, through `client`, and what's logged, line by line.
function setUp(lasts = 2 * HOUR) {
  let n = 0
  const hlsStream = vi.fn(async (): Promise<HlsStream> => ({ url: `https://cdn.test/${++n}.m3u8`, expiresAt: Date.now() + lasts }))
  const client = { hlsStream } as unknown as SoundCloudClient
  const kept: StreamsByClient = new WeakMap()
  const lines: string[] = []
  const log = pino({}, { write: (line: string) => lines.push(line) }) as unknown as FastifyBaseLogger
  const streams = trackStreams(log, kept)
  return {
    hlsStream,
    lines,
    streams,
    stream: (secret: string | null = 's-SeCrEt') => streams(client, '1', secret),
    keys: () => [...(kept.get(client)?.keys() ?? [])],
  }
}

describe('the streams of tracks', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('forgets a stream, and its secret, once it expires, and gets a new one the next time it is asked for', async () => {
    const { hlsStream, stream, keys } = setUp()
    const first = await stream()
    await vi.advanceTimersByTimeAsync(29 * MINUTE)
    expect(await stream()).toEqual(first)
    expect(keys()).toEqual(['1 s-SeCrEt'])

    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(keys()).toEqual([])
    expect(await stream()).not.toEqual(first)
    expect(hlsStream).toHaveBeenCalledTimes(2)
  })

  it('keeps a failure for 30 seconds, then forgets it, and asks again the next time', async () => {
    const { hlsStream, stream, keys } = setUp()
    hlsStream.mockRejectedValueOnce(new Error('SoundCloud is down'))
    await expect(stream()).rejects.toThrow('SoundCloud is down')
    await vi.advanceTimersByTimeAsync(29 * 1000)
    await expect(stream()).rejects.toThrow('SoundCloud is down')
    expect(hlsStream).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(1000)
    expect(keys()).toEqual([])
    await expect(stream()).resolves.toMatchObject({ url: expect.any(String) })
    expect(hlsStream).toHaveBeenCalledTimes(2)
  })

  it('logs a failure once, as SoundCloud answers, without quoting it', async () => {
    const { hlsStream, stream, lines } = setUp()
    hlsStream.mockRejectedValueOnce(new SoundCloudStatusError('SoundCloud responded to /tracks/soundcloud:tracks:1/streams with 429', 429, { 'retry-after': '30' }))
    await expect(stream()).rejects.toThrow()
    await expect(stream()).rejects.toThrow()
    expect(lines.map((line) => JSON.parse(line))).toEqual([
      expect.objectContaining({
        trackId: '1',
        error: 'SoundCloud responded to /tracks/soundcloud:tracks:1/streams with 429',
        rateLimit: { 'retry-after': '30' },
        // The deployments' alarms count this message (see deployment/main/alerts.tf).
        msg: 'Failed to get the stream of a track from SoundCloud',
      }),
    ])

    await vi.advanceTimersByTimeAsync(30 * 1000)
    hlsStream.mockRejectedValueOnce(new Error('Something quoting https://cdn.test/1.m3u8?secret_token=s-SeCrEt'))
    await expect(stream()).rejects.toThrow()
    expect(lines).toHaveLength(2)
    expect(JSON.parse(lines[1])).toMatchObject({ trackId: '1', error: 'Unexpected error: Error' })
    expect(lines.join('\n')).not.toContain('SeCrEt')
  })

  it('shares a stream request that is in flight', async () => {
    const { hlsStream, stream } = setUp()

    const urls = await Promise.all([stream(), stream(), stream()])

    expect(new Set(urls.map(({ url }) => url)).size).toBe(1)
    expect(hlsStream).toHaveBeenCalledTimes(1)
  })

  it('does not hand out a stream that is about to expire', async () => {
    // A 10 minute track, whose HLS playlist expires 2 minutes after it would have ended.
    const { stream } = setUp(12 * MINUTE)
    const first = await stream()
    await vi.advanceTimersByTimeAsync(9 * MINUTE)
    expect(await stream()).toEqual(first)

    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(await stream()).not.toEqual(first)
  })

  it("asks for a private track's stream again with its new secret, and for a public one's without one", async () => {
    const { hlsStream, stream } = setUp()
    await stream('s-AbC123')
    await stream('s-DeF456')
    await stream(null)

    expect(hlsStream.mock.calls).toEqual([
      ['1', 's-AbC123'],
      ['1', 's-DeF456'],
      ['1', null],
    ])
  })

  it('asks for a stream again through another client, e.g. once other credentials are entered', async () => {
    const { hlsStream, streams, stream } = setUp()
    const first = await stream()
    const other = { hlsStream: vi.fn(async () => ({ url: 'https://cdn.test/other.m3u8', expiresAt: Date.now() + 2 * HOUR })) }

    expect(await streams(other as unknown as SoundCloudClient, '1', 's-SeCrEt')).not.toEqual(first)
    expect(other.hlsStream).toHaveBeenCalledOnce()
    expect(hlsStream).toHaveBeenCalledOnce()
  })
})
