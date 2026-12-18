import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import pino from 'pino'
import type { FastifyBaseLogger } from 'fastify'
import type { YouTubeCredentials } from './credentials.js'
import { LIVE_KEPT_FOR_MS, READ_INTERVAL_MS, videoReads } from './reads.js'
import type { Uploads, YouTube } from './youtube.js'

// Reading YouTube on its own, for the video and the lives (see "Reading YouTube" and "Lives" in
// docs/design/server/video.md), with credentials and a YouTube of their own.

const NOW = Date.parse('2026-11-28T20:00:00Z')
const KEY = 'AIza-the-secret-key'
const CREDENTIALS: YouTubeCredentials = {
  channelId: 'UCvMw4qUIPPwkcZmBRRS0vNA',
  apiKey: KEY,
  uploadsPlaylistId: 'UUvMw4qUIPPwkcZmBRRS0vNA',
  handle: '@parkingdotradio',
  updatedBy: 'someone@example.com',
  updatedAt: new Date(NOW - 60 * 60 * 1000),
}
const OTHER_CHANNEL: YouTubeCredentials = {
  ...CREDENTIALS,
  channelId: 'UC_other-channel-0123456',
  uploadsPlaylistId: 'UU_other-channel-0123456',
  updatedAt: new Date(NOW),
}

const LIVE = { id: 'liveVideo01', title: 'NUIT EN DIRECT', startedAt: new Date(NOW - 5 * 60 * 1000) }
const NO_UPLOADS: Uploads = { lives: [], scheduled: [] }
const live = (fields: Partial<typeof LIVE> = {}): Uploads => ({ lives: [{ ...LIVE, ...fields }], scheduled: [] })

function setUp() {
  let entered: YouTubeCredentials | null = CREDENTIALS
  const load = vi.fn(async () => entered)
  const uploads = vi.fn<YouTube['uploads']>(async () => NO_UPLOADS)
  const youtube: YouTube = { channel: vi.fn(), uploads, videos: vi.fn(), hasThumbnail: vi.fn() }
  const lines: string[] = []
  const log = pino({}, { write: (line: string) => lines.push(line) }) as unknown as FastifyBaseLogger
  const reads = videoReads({ youtube, credentials: { load, save: vi.fn() }, log })
  const logged = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>)
  return {
    reads,
    uploads,
    load,
    lines,
    logged,
    enter: (credentials: YouTubeCredentials | null) => (entered = credentials),
  }
}

describe('reading YouTube', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('reads through the credentials entered last when it starts, then every 30 seconds, loading them each time', async () => {
    const { reads, uploads, load } = setUp()
    reads.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(uploads).toHaveBeenCalledExactlyOnceWith(KEY, CREDENTIALS.uploadsPlaylistId, expect.any(AbortSignal))
    expect(await reads.current()).toMatchObject({ credentials: CREDENTIALS, live: null, scheduled: [], error: null })

    await vi.advanceTimersByTimeAsync(READ_INTERVAL_MS - 1)
    expect(uploads).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1)
    expect(uploads).toHaveBeenCalledTimes(2)
    expect(load).toHaveBeenCalledTimes(2)

    reads.stop()
    await reads.stopped()
  })

  it("is null while there are no credentials, without asking YouTube, and reads through them once they're loaded", async () => {
    const { reads, uploads, enter } = setUp()
    enter(null)
    reads.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(await reads.current()).toBeNull()
    expect(uploads).not.toHaveBeenCalled()

    enter(CREDENTIALS)
    await vi.advanceTimersByTimeAsync(READ_INTERVAL_MS)
    expect(await reads.current()).toMatchObject({ credentials: CREDENTIALS, error: null })
    expect(uploads).toHaveBeenCalledOnce()

    reads.stop()
    await reads.stopped()
  })

  it("is undefined until the credentials have been loaded, which it tries when asked, then goes on with those it has when they can't be", async () => {
    const { reads, uploads, load, logged } = setUp()
    load.mockRejectedValueOnce(new Error('connect ECONNREFUSED'))
    expect(await reads.current()).toBeUndefined()
    expect(uploads).not.toHaveBeenCalled()
    expect(logged()).toContainEqual(expect.objectContaining({ msg: 'Failed to load the YouTube credentials from the database' }))

    expect((await reads.current())?.credentials).toEqual(CREDENTIALS)
    expect(uploads).toHaveBeenCalledOnce()

    load.mockRejectedValueOnce(new Error('connect ECONNREFUSED'))
    reads.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(uploads).toHaveBeenCalledTimes(2)
    expect((await reads.current())?.credentials).toEqual(CREDENTIALS)

    reads.stop()
    await reads.stopped()
  })

  it('waits for the first read through the credentials while it is under way, but not for the later ones', async () => {
    const { reads, uploads } = setUp()
    let answer!: (uploads: Uploads) => void
    uploads.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const first = reads.current()
    await vi.advanceTimersByTimeAsync(0)
    answer(live())
    expect((await first)?.live).toEqual(LIVE)

    uploads.mockImplementationOnce(() => new Promise(() => {}))
    reads.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(uploads).toHaveBeenCalledTimes(2)
    expect((await reads.current())?.live).toEqual(LIVE)

    // Without waiting for the read under way, which never ends.
    reads.stop()
  })

  it('goes on with what it read before when a read fails, saying why, until one succeeds, and logs every failure', async () => {
    const { reads, uploads, logged } = setUp()
    uploads.mockResolvedValueOnce({ ...live(), scheduled: [{ id: 'scheduled01', title: 'PROCHAINE NUIT', scheduledStart: new Date(NOW + 1000) }] })
    reads.start()
    await vi.advanceTimersByTimeAsync(0)

    uploads.mockRejectedValue(new Error('YouTube refuses requests for now: Quota exceeded.'))
    await vi.advanceTimersByTimeAsync(2 * READ_INTERVAL_MS)
    expect(await reads.current()).toMatchObject({
      live: LIVE,
      scheduled: [{ id: 'scheduled01' }],
      error: 'YouTube refuses requests for now: Quota exceeded.',
    })
    expect(logged().filter(({ msg }) => msg === 'Failed to read YouTube')).toHaveLength(2)

    uploads.mockResolvedValue(NO_UPLOADS)
    await vi.advanceTimersByTimeAsync(READ_INTERVAL_MS)
    expect(await reads.current()).toMatchObject({ live: null, scheduled: [], error: null })

    reads.stop()
    await reads.stopped()
  })

  it('drops the live once a read fails 5 minutes or more after the last that succeeded, logging it, until a read finds it again', async () => {
    const { reads, uploads, logged } = setUp()
    const lives = () => logged().filter(({ msg }) => String(msg).includes('live')).map(({ msg }) => msg)
    uploads.mockResolvedValueOnce({ ...live(), scheduled: [{ id: 'scheduled01', title: 'PROCHAINE NUIT', scheduledStart: new Date(NOW + 1000) }] })
    reads.start()
    await vi.advanceTimersByTimeAsync(0)

    uploads.mockRejectedValue(new Error('YouTube cannot be reached: ETIMEDOUT'))
    await vi.advanceTimersByTimeAsync(LIVE_KEPT_FOR_MS - READ_INTERVAL_MS)
    expect(await reads.current()).toMatchObject({ live: LIVE, error: 'YouTube cannot be reached: ETIMEDOUT' })
    expect(reads.live()).toEqual(LIVE)

    // The read 5 minutes after the one that succeeded. The scheduled lives are kept.
    await vi.advanceTimersByTimeAsync(READ_INTERVAL_MS)
    expect(await reads.current()).toMatchObject({ live: null, scheduled: [{ id: 'scheduled01' }], error: 'YouTube cannot be reached: ETIMEDOUT' })
    expect(reads.live()).toBeNull()
    expect(lives()).toEqual(['The YouTube channel is live', 'The YouTube channel is no longer live'])

    uploads.mockResolvedValue(live())
    await vi.advanceTimersByTimeAsync(READ_INTERVAL_MS)
    expect(reads.live()).toEqual(LIVE)
    expect(lives()).toEqual(['The YouTube channel is live', 'The YouTube channel is no longer live', 'The YouTube channel is live'])

    reads.stop()
    await reads.stopped()
  })

  it('counts the 5 minutes from the last read that succeeded through the same channel, even with another key since', async () => {
    const { reads, uploads, enter } = setUp()
    uploads.mockResolvedValue(live())
    await reads.current()

    uploads.mockRejectedValue(new Error('YouTube refused this key: API key not valid.'))
    vi.advanceTimersByTime(LIVE_KEPT_FOR_MS - 1)
    const newKey = { ...CREDENTIALS, apiKey: 'AIza-new-key', updatedAt: new Date(NOW) }
    enter(newKey)
    expect((await reads.entered(newKey)).live).toEqual(LIVE)
    vi.advanceTimersByTime(1)
    await reads.refresh()
    expect(reads.live()).toBeNull()
  })

  it('gives the live without waiting for the credentials, or the first read through them: none until then', async () => {
    const { reads, uploads, load } = setUp()
    let loaded!: (credentials: YouTubeCredentials) => void
    load.mockImplementationOnce(() => new Promise((resolve) => (loaded = resolve)))
    let answer!: (uploads: Uploads) => void
    uploads.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const first = reads.current()
    expect(reads.live()).toBeNull()

    loaded(CREDENTIALS)
    await vi.advanceTimersByTimeAsync(0)
    expect(uploads).toHaveBeenCalledOnce()
    expect(reads.live()).toBeNull()

    answer(live())
    await first
    expect(reads.live()).toEqual(LIVE)
  })

  it('takes the live that started last, and the scheduled lives, the soonest first', async () => {
    const { reads, uploads } = setUp()
    const later = { id: 'liveVideo02', title: 'AUTRE DIRECT', startedAt: new Date(NOW - 60 * 1000) }
    const scheduled = (id: string, inMs: number) => ({ id, title: id, scheduledStart: new Date(NOW + inMs) })
    uploads.mockResolvedValue({
      lives: [LIVE, later, { ...LIVE, id: 'liveVideo03', startedAt: new Date(NOW - 60 * 60 * 1000) }],
      scheduled: [scheduled('scheduled03', 3000), scheduled('scheduled01', 1000), scheduled('scheduled02', 2000)],
    })

    const read = await reads.current()

    expect(read?.live).toEqual(later)
    expect(read?.scheduled.map(({ id }) => id)).toEqual(['scheduled01', 'scheduled02', 'scheduled03'])
  })

  it('logs when it starts detecting a live, and when it stops, with when YouTube says it started, but never the key', async () => {
    const { reads, uploads, lines, logged } = setUp()
    const lives = () => logged().filter(({ msg }) => String(msg).includes('live'))
    uploads.mockResolvedValue(live())
    reads.start()
    await vi.advanceTimersByTimeAsync(2 * READ_INTERVAL_MS)
    expect(lives()).toEqual([expect.objectContaining({ msg: 'The YouTube channel is live', videoId: LIVE.id, startedAt: LIVE.startedAt.toISOString() })])

    uploads.mockResolvedValue(live({ id: 'liveVideo02', startedAt: new Date(NOW) }))
    await vi.advanceTimersByTimeAsync(READ_INTERVAL_MS)
    uploads.mockResolvedValue(NO_UPLOADS)
    await vi.advanceTimersByTimeAsync(READ_INTERVAL_MS)
    expect(lives().map(({ msg, videoId }) => [msg, videoId])).toEqual([
      ['The YouTube channel is live', LIVE.id],
      ['The YouTube channel is no longer live', LIVE.id],
      ['The YouTube channel is live', 'liveVideo02'],
      ['The YouTube channel is no longer live', 'liveVideo02'],
    ])
    expect(lines.join('')).not.toContain(KEY)

    reads.stop()
    await reads.stopped()
  })

  it('reads right away through credentials that were entered, going on with what it read for the same channel, and starting over for another', async () => {
    const { reads, uploads, enter, logged } = setUp()
    uploads.mockResolvedValue(live())
    await reads.current()

    uploads.mockRejectedValue(new Error('YouTube refused this key: API key not valid.'))
    const newKey = { ...CREDENTIALS, apiKey: 'AIza-new-key', updatedAt: new Date(NOW) }
    enter(newKey)
    expect(await reads.entered(newKey)).toMatchObject({ credentials: newKey, live: LIVE, error: 'YouTube refused this key: API key not valid.' })
    expect(uploads).toHaveBeenLastCalledWith('AIza-new-key', CREDENTIALS.uploadsPlaylistId, expect.any(AbortSignal))

    enter(OTHER_CHANNEL)
    expect(await reads.entered(OTHER_CHANNEL)).toMatchObject({ credentials: OTHER_CHANNEL, live: null, scheduled: [] })
    expect(logged().at(-2)).toMatchObject({ msg: 'The YouTube channel is no longer live', videoId: LIVE.id })
  })

  it("ignores what an older read gives once other credentials were entered, and credentials loaded before they were", async () => {
    const { reads, uploads, load } = setUp()
    await reads.current()

    let endOldRead!: (uploads: Uploads) => void
    uploads.mockImplementationOnce(() => new Promise((resolve) => (endOldRead = resolve)))
    let endOldLoad!: (credentials: YouTubeCredentials) => void
    load.mockImplementationOnce(() => new Promise((resolve) => (endOldLoad = resolve)))
    reads.start()
    await vi.advanceTimersByTimeAsync(0)
    endOldLoad(CREDENTIALS)
    await vi.advanceTimersByTimeAsync(0)

    uploads.mockResolvedValue(NO_UPLOADS)
    await reads.entered(OTHER_CHANNEL)
    endOldRead(live())
    await vi.advanceTimersByTimeAsync(0)
    expect(await reads.current()).toMatchObject({ credentials: OTHER_CHANNEL, live: null })

    // A load that started before they were entered, which gives the older ones.
    load.mockResolvedValueOnce(CREDENTIALS)
    await vi.advanceTimersByTimeAsync(READ_INTERVAL_MS)
    expect((await reads.current())?.credentials).toEqual(OTHER_CHANNEL)
    expect(uploads).toHaveBeenLastCalledWith(KEY, OTHER_CHANNEL.uploadsPlaylistId, expect.any(AbortSignal))

    reads.stop()
    await reads.stopped()
  })

  it('keeps credentials that were entered while a load that finds none was under way', async () => {
    const { reads, load } = setUp()
    let endLoad!: (credentials: YouTubeCredentials | null) => void
    load.mockImplementationOnce(() => new Promise((resolve) => (endLoad = resolve)))
    reads.start()
    await vi.advanceTimersByTimeAsync(0)

    await reads.entered(CREDENTIALS)
    endLoad(null)
    await vi.advanceTimersByTimeAsync(0)
    expect(await reads.current()).toMatchObject({ credentials: CREDENTIALS, error: null })

    reads.stop()
    await reads.stopped()
  })

  it('reads again when refreshed, with a read that starts after it was asked', async () => {
    const { reads, uploads } = setUp()
    await reads.refresh()
    expect(uploads).not.toHaveBeenCalled()
    await reads.current()

    let endRead!: (uploads: Uploads) => void
    uploads.mockImplementationOnce(() => new Promise((resolve) => (endRead = resolve)))
    reads.start()
    await vi.advanceTimersByTimeAsync(0)
    uploads.mockResolvedValue(live())
    const reading = reads.refresh()
    endRead(NO_UPLOADS)
    await reading
    expect(uploads).toHaveBeenCalledTimes(3)
    expect((await reads.current())?.live).toEqual(LIVE)

    reads.stop()
    await reads.stopped()
  })

  it('cuts the read under way short when it stops, without taking it for a failure', async () => {
    const { reads, uploads, logged } = setUp()
    uploads.mockImplementation(
      (_key, _uploads, signal) => new Promise((_resolve, reject) => signal!.addEventListener('abort', () => reject(signal!.reason))),
    )
    reads.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(uploads).toHaveBeenCalledOnce()

    reads.stop()
    await reads.stopped()
    expect(logged().filter(({ level }) => Number(level) >= 50)).toEqual([])
  })
})
