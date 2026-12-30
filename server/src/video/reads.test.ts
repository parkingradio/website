import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DrizzleQueryError } from 'drizzle-orm'
import { createLogger } from '../core/logger.js'
import type { GoogleLogin } from './google-login.js'
import { GoogleBusy, GoogleRefused, GoogleUnavailable, YouTubeRefused, YouTubeTokenRefused } from './google.js'
import { IDLE_READ_INTERVAL_MS, LIVE_KEPT_FOR_MS, READ_INTERVAL_MS, videoReads } from './reads.js'
import type { SessionsStore } from '../sessions/store.js'
import { MAX_PENDING } from './youtube.js'
import type { ScheduledLive, Uploads, YouTube } from './youtube.js'

// Reading YouTube on its own, for the lives (see "Reading YouTube" and "Lives" in docs/design/server/video.md), with a
// login and a YouTube of their own.

const NOW = Date.parse('2026-11-28T20:00:00Z')
const TOKEN = 'the-access-token'
const ACCESS = { token: TOKEN, uploadsPlaylistId: 'UUvMw4qUIPPwkcZmBRRS0vNA' }

const LIVE = { id: 'liveVideo01', title: 'NUIT EN DIRECT', startedAt: new Date(NOW - 5 * 60 * 1000) }
const NO_UPLOADS: Uploads = { lives: [], scheduled: [], started: [] }
const live = (fields: Partial<typeof LIVE> = {}): Uploads => ({ lives: [{ ...LIVE, ...fields }], scheduled: [], started: [] })
const scheduledIn = (ms: number): ScheduledLive => ({ id: 'scheduled01', title: 'PROCHAINE NUIT', scheduledStart: new Date(NOW + ms) })
const ENDED = new GoogleRefused('Google ended the login', 'invalid_grant')

function setUp() {
  const accessToken = vi.fn<GoogleLogin['accessToken']>(async () => ACCESS)
  const uploads = vi.fn<YouTube['uploads']>(async () => NO_UPLOADS)
  const pendingBroadcasts = vi.fn<SessionsStore['pendingBroadcasts']>(async () => [])
  const startBroadcasts = vi.fn<SessionsStore['startBroadcasts']>(async () => [])
  const lines: string[] = []
  const log = createLogger({ write: (line: string) => lines.push(line) })
  const reads = videoReads({ youtube: { uploads }, login: { accessToken }, sessions: { pendingBroadcasts, startBroadcasts }, log })
  const logged = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>)
  return { reads, uploads, accessToken, pendingBroadcasts, startBroadcasts, lines, logged, errors: () => logged().filter(({ level }) => level === 50) }
}
type SetUp = ReturnType<typeof setUp>

describe('reading YouTube', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('reads with an access token of the login when it starts, then every 5 minutes while nothing is expected', async () => {
    const { reads, uploads, accessToken } = setUp()
    reads.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(uploads).toHaveBeenCalledExactlyOnceWith(TOKEN, ACCESS.uploadsPlaylistId, { pending: [], signal: expect.any(AbortSignal) })
    expect(await reads.current()).toEqual({ live: null, scheduled: [], error: null })

    await vi.advanceTimersByTimeAsync(IDLE_READ_INTERVAL_MS - 1)
    expect(uploads).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1)
    expect(uploads).toHaveBeenCalledTimes(2)
    expect(accessToken).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(IDLE_READ_INTERVAL_MS)
    expect(uploads).toHaveBeenCalledTimes(3)

    reads.stop()
    await reads.stopped()
  })

  it.each([
    ['the channel is live', ({ uploads }: SetUp) => uploads.mockResolvedValue(live())],
    ['a live is scheduled, however far away', ({ uploads }: SetUp) => uploads.mockResolvedValue({ ...NO_UPLOADS, scheduled: [scheduledIn(365 * 24 * 60 * 60 * 1000)] })],
    ['a live is scheduled, and its time has passed', ({ uploads }: SetUp) => uploads.mockResolvedValue({ ...NO_UPLOADS, scheduled: [scheduledIn(-60 * 60 * 1000)] })],
    ["a set has a broadcast, which isn't among the scheduled lives", ({ pendingBroadcasts }: SetUp) => pendingBroadcasts.mockResolvedValue(['broadcast01'])],
  ])('reads every 30 seconds while %s, then every 5 minutes again', async (_, expectLive) => {
    const set = setUp()
    const { reads, uploads, pendingBroadcasts } = set
    expectLive(set)
    reads.start()
    await vi.advanceTimersByTimeAsync(0)
    for (let read = 2; read <= 4; read++) {
      await vi.advanceTimersByTimeAsync(READ_INTERVAL_MS)
      expect(uploads).toHaveBeenCalledTimes(read)
    }

    uploads.mockResolvedValue(NO_UPLOADS)
    await vi.advanceTimersByTimeAsync(READ_INTERVAL_MS)
    pendingBroadcasts.mockResolvedValue([])
    expect(uploads).toHaveBeenCalledTimes(5)
    await vi.advanceTimersByTimeAsync(IDLE_READ_INTERVAL_MS - 1)
    expect(uploads).toHaveBeenCalledTimes(5)
    await vi.advanceTimersByTimeAsync(1)
    expect(uploads).toHaveBeenCalledTimes(6)

    reads.stop()
    await reads.stopped()
  })

  it('reads every 30 seconds once a read fails while nothing was expected, until one succeeds, then every 5 minutes again', async () => {
    const { reads, uploads, logged } = setUp()
    reads.start()
    await vi.advanceTimersByTimeAsync(0)

    uploads.mockRejectedValue(new GoogleUnavailable('Google cannot be reached: ETIMEDOUT'))
    await vi.advanceTimersByTimeAsync(IDLE_READ_INTERVAL_MS)
    expect(uploads).toHaveBeenCalledTimes(2)
    // As often as the deployments' alarm needs (see deployment/main/alerts.tf).
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000)
    expect(uploads).toHaveBeenCalledTimes(12)
    expect(logged().filter(({ msg }) => msg === 'Failed to read YouTube')).toHaveLength(11)

    uploads.mockResolvedValue(NO_UPLOADS)
    await vi.advanceTimersByTimeAsync(READ_INTERVAL_MS)
    expect(uploads).toHaveBeenCalledTimes(13)
    await vi.advanceTimersByTimeAsync(IDLE_READ_INTERVAL_MS - 1)
    expect(uploads).toHaveBeenCalledTimes(13)
    await vi.advanceTimersByTimeAsync(1)
    expect(uploads).toHaveBeenCalledTimes(14)

    reads.stop()
    await reads.stopped()
  })

  it('reads within 30 seconds of a broadcast being created for a set while nothing was expected', async () => {
    const { reads, uploads, pendingBroadcasts } = setUp()
    reads.start()
    await vi.advanceTimersByTimeAsync(READ_INTERVAL_MS + 1)
    expect(uploads).toHaveBeenCalledOnce()

    pendingBroadcasts.mockResolvedValue(['broadcast01'])
    await vi.advanceTimersByTimeAsync(READ_INTERVAL_MS)
    expect(uploads).toHaveBeenCalledTimes(2)
    expect(uploads.mock.lastCall![2]).toMatchObject({ pending: ['broadcast01'] })

    reads.stop()
    await reads.stopped()
  })

  it("reads while the database can't say whether a live is expected, which fails, and goes on once it can", async () => {
    const { reads, uploads, pendingBroadcasts, logged } = setUp()
    reads.start()
    await vi.advanceTimersByTimeAsync(0)

    pendingBroadcasts.mockRejectedValue(new DrizzleQueryError('select from "sets"', [], new Error('connect ECONNREFUSED')))
    await vi.advanceTimersByTimeAsync(2 * READ_INTERVAL_MS)
    expect(await reads.current()).toMatchObject({ error: 'The database cannot be read right now' })
    expect(logged().filter(({ msg }) => msg === 'Failed to read YouTube')).toHaveLength(2)
    expect(uploads).toHaveBeenCalledOnce()

    pendingBroadcasts.mockResolvedValue([])
    await vi.advanceTimersByTimeAsync(READ_INTERVAL_MS)
    expect(await reads.current()).toMatchObject({ error: null })
    expect(uploads).toHaveBeenCalledTimes(2)

    reads.stop()
    await reads.stopped()
  })

  it.each([
    ['finds a live', ({ uploads }: SetUp) => uploads.mockResolvedValue(live())],
    ['fails', ({ uploads }: SetUp) => uploads.mockRejectedValue(new GoogleUnavailable('Google cannot be reached: ETIMEDOUT'))],
  ])('reads again within 30 seconds when the read once the login changed %s, while nothing was expected', async (_, change) => {
    const set = setUp()
    const { reads, uploads } = set
    reads.start()
    await vi.advanceTimersByTimeAsync(READ_INTERVAL_MS + 1)
    change(set)
    await reads.refresh()
    expect(uploads).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(READ_INTERVAL_MS)
    expect(uploads).toHaveBeenCalledTimes(3)

    reads.stop()
    await reads.stopped()
  })

  it("is null while the channel isn't connected, without asking YouTube, and reads it once it is", async () => {
    const { reads, uploads, accessToken } = setUp()
    accessToken.mockResolvedValue(null)
    expect(await reads.current()).toBeNull()
    expect(reads.live()).toBeNull()
    expect(uploads).not.toHaveBeenCalled()

    accessToken.mockResolvedValue(ACCESS)
    uploads.mockResolvedValue(live())
    await reads.refresh()
    expect(await reads.current()).toEqual({ live: LIVE, scheduled: [], error: null })
  })

  it('drops the live once the channel is disconnected, even when a read was under way', async () => {
    const { reads, uploads, accessToken } = setUp()
    uploads.mockResolvedValue(live())
    await reads.refresh()
    let endRead!: (uploads: Uploads) => void
    uploads.mockImplementationOnce(() => new Promise((resolve) => (endRead = resolve)))
    const underWay = reads.refresh()
    await vi.advanceTimersByTimeAsync(0)

    accessToken.mockResolvedValue(null)
    const disconnected = reads.refresh()
    endRead(live())
    await Promise.all([underWay, disconnected])

    expect(await reads.current()).toBeNull()
    expect(reads.live()).toBeNull()
  })

  it('waits for the first read, which it shares, but not for the later ones', async () => {
    const { reads, uploads } = setUp()
    let answer!: (uploads: Uploads) => void
    uploads.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    reads.start()
    const first = reads.current()
    await vi.advanceTimersByTimeAsync(0)
    expect(reads.live()).toBeNull()
    answer(live())
    expect((await first)?.live).toEqual(LIVE)
    expect(uploads).toHaveBeenCalledOnce()

    uploads.mockImplementationOnce(() => new Promise(() => {}))
    await vi.advanceTimersByTimeAsync(READ_INTERVAL_MS)
    expect(uploads).toHaveBeenCalledTimes(2)
    expect((await reads.current())?.live).toEqual(LIVE)

    // Without waiting for the read under way, which never ends.
    reads.stop()
  })

  it('goes on with what it read before when a read fails, saying why, until one succeeds, and logs every failure', async () => {
    const { reads, uploads, logged, errors } = setUp()
    uploads.mockResolvedValueOnce({ ...live(), scheduled: [scheduledIn(1000)] })
    reads.start()
    await vi.advanceTimersByTimeAsync(0)

    uploads.mockRejectedValue(new Error('Google refuses requests for now: rateLimitExceeded'))
    await vi.advanceTimersByTimeAsync(2 * READ_INTERVAL_MS)
    expect(await reads.current()).toMatchObject({
      live: LIVE,
      scheduled: [{ id: 'scheduled01' }],
      error: 'Google refuses requests for now: rateLimitExceeded',
    })
    expect(logged().filter(({ msg }) => msg === 'Failed to read YouTube')).toHaveLength(2)
    expect(errors()).toEqual([])

    uploads.mockResolvedValue(NO_UPLOADS)
    await vi.advanceTimersByTimeAsync(READ_INTERVAL_MS)
    expect(await reads.current()).toEqual({ live: null, scheduled: [], error: null })

    reads.stop()
    await reads.stopped()
  })

  // The deployments' alarms count these messages (see deployment/main/alerts.tf).
  it.each([
    ['the quota is used up', new GoogleBusy('Google refuses requests for now: quotaExceeded', true), 'The YouTube quota is used up, so the lives cannot be read'],
    ['there are too many requests at once', new GoogleBusy('Google refuses requests for now: rateLimitExceeded'), 'Failed to read YouTube'],
    ["YouTube can't be reached", new GoogleUnavailable('Google cannot be reached: ETIMEDOUT'), 'Failed to read YouTube'],
    ['a query fails', new DrizzleQueryError('select', [], new Error('Connection terminated')), 'Failed to read YouTube'],
  ])('logs each read that fails as a warning, which tells the quota being used up from the rest: %s', async (_, error, msg) => {
    const { reads, uploads, logged } = setUp()
    uploads.mockRejectedValue(error)
    reads.start()
    await vi.advanceTimersByTimeAsync(READ_INTERVAL_MS)
    expect(logged()).toEqual([expect.objectContaining({ level: 40, msg }), expect.objectContaining({ level: 40, msg })])

    reads.stop()
    await reads.stopped()
  })

  it.each([
    ["YouTube can't be read", ({ uploads }: SetUp) => uploads.mockRejectedValue(new Error('Google cannot be reached: ETIMEDOUT'))],
    ["the login doesn't work anymore", ({ accessToken }: SetUp) => accessToken.mockRejectedValue(ENDED)],
  ])('drops the live once a read fails 5 minutes or more after the last that succeeded, logging it, until a read finds it again: %s', async (_, fail) => {
    const set = setUp()
    const { reads, uploads, accessToken, logged } = set
    const lives = () => logged().filter(({ msg }) => String(msg).includes('live')).map(({ msg }) => msg)
    uploads.mockResolvedValue({ ...live(), scheduled: [scheduledIn(1000)] })
    reads.start()
    await vi.advanceTimersByTimeAsync(0)

    fail(set)
    await vi.advanceTimersByTimeAsync(LIVE_KEPT_FOR_MS - READ_INTERVAL_MS)
    expect(await reads.current()).toMatchObject({ live: LIVE, error: expect.any(String) })
    expect(reads.live()).toEqual(LIVE)

    // The read 5 minutes after the one that succeeded. The scheduled lives are kept.
    await vi.advanceTimersByTimeAsync(READ_INTERVAL_MS)
    expect(await reads.current()).toMatchObject({ live: null, scheduled: [{ id: 'scheduled01' }], error: expect.any(String) })
    expect(reads.live()).toBeNull()
    expect(lives()).toEqual(['The YouTube channel is live', 'The YouTube channel is no longer live'])

    uploads.mockResolvedValue(live())
    accessToken.mockResolvedValue(ACCESS)
    await vi.advanceTimersByTimeAsync(READ_INTERVAL_MS)
    expect(reads.live()).toEqual(LIVE)
    expect(lives()).toEqual(['The YouTube channel is live', 'The YouTube channel is no longer live', 'The YouTube channel is live'])

    reads.stop()
    await reads.stopped()
  })

  it('counts these 5 minutes from when the last read that succeeded started, however long it took', async () => {
    const { reads, uploads } = setUp()
    uploads.mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve(live()), 2 * READ_INTERVAL_MS)))
    reads.start()
    await vi.advanceTimersByTimeAsync(2 * READ_INTERVAL_MS)
    uploads.mockRejectedValue(new Error('Google cannot be reached: ETIMEDOUT'))

    await vi.advanceTimersByTimeAsync(LIVE_KEPT_FOR_MS - 3 * READ_INTERVAL_MS)
    expect(reads.live()).toEqual(LIVE)
    await vi.advanceTimersByTimeAsync(READ_INTERVAL_MS)
    expect(Date.now()).toBe(NOW + LIVE_KEPT_FOR_MS)
    expect(reads.live()).toBeNull()

    reads.stop()
    await reads.stopped()
  })

  it.each([
    { what: 'the access token, and has the login replace it', refusal: new YouTubeTokenRefused('YouTube refused the access token'), replaced: TOKEN },
    { what: 'a request for another reason, and keeps the token', refusal: new YouTubeRefused('Google refused: forbidden', 'forbidden'), replaced: undefined },
  ])('only logs a warning when YouTube refuses $what', async ({ refusal, replaced }) => {
    const { reads, uploads, accessToken, logged } = setUp()
    uploads.mockRejectedValueOnce(refusal)
    await reads.refresh()
    expect((await reads.current())?.error).toBe(refusal.message)
    expect(logged()).toEqual([expect.objectContaining({ level: 40, msg: 'Failed to read YouTube' })])

    await reads.refresh()
    expect(accessToken.mock.calls.map(([refused]) => refused)).toEqual([undefined, replaced])
    expect((await reads.current())?.error).toBeNull()
  })

  it("logs an error once when the login doesn't work anymore, whatever else fails meanwhile, until it has worked again, or changed, or the reason has", async () => {
    const { reads, uploads, accessToken, errors, logged } = setUp()
    const read = () => vi.advanceTimersByTimeAsync(READ_INTERVAL_MS)
    uploads.mockResolvedValueOnce(live())
    reads.start()
    await vi.advanceTimersByTimeAsync(0)
    accessToken.mockRejectedValue(ENDED)
    await read()
    expect(errors()).toEqual([expect.objectContaining({ msg: "The YouTube channel's Google login doesn't work anymore" })])
    expect((await reads.current())?.error).toBe(ENDED.message)

    for (let i = 0; i < 3; i++) {
      accessToken.mockRejectedValueOnce(new GoogleUnavailable('Google cannot be reached: fetch failed'))
      await read()
      expect((await reads.current())?.error).toBe('Google cannot be reached: fetch failed')
      await read()
      expect((await reads.current())?.error).toBe(ENDED.message)
    }
    expect(errors()).toHaveLength(1)
    expect(logged().filter(({ msg }) => msg === 'Failed to read YouTube')).toHaveLength(7)

    // It ends for another reason.
    accessToken.mockRejectedValue(new GoogleRefused('The client was deleted on Google Cloud', 'deleted_client'))
    await read()
    expect(errors()).toHaveLength(2)

    // The login, or its client, is changed, but it still doesn't work.
    await reads.refresh()
    expect(errors()).toHaveLength(3)

    // It works, then doesn't anymore.
    accessToken.mockResolvedValue(ACCESS)
    uploads.mockResolvedValueOnce(live())
    await read()
    accessToken.mockRejectedValue(new GoogleRefused('The client was deleted on Google Cloud', 'deleted_client'))
    await read()
    expect(errors()).toHaveLength(4)

    reads.stop()
    await reads.stopped()
  })

  it("counts a login that can't be loaded from the database as a failed read, without the query's values", async () => {
    const { reads, uploads, accessToken, lines } = setUp()
    uploads.mockResolvedValue(live())
    await reads.refresh()
    accessToken.mockRejectedValue(new DrizzleQueryError('select "refresh_token" from "youtube_login"', ['a-value'], new Error('connect ECONNREFUSED')))
    await reads.refresh()

    expect(await reads.current()).toEqual({ live: LIVE, scheduled: [], error: 'The database cannot be read right now' })
    expect(lines.at(-1)).toContain('ECONNREFUSED')
    expect(lines.join('')).not.toContain('a-value')
  })

  it("asks about the sets' broadcasts along with the lives, and saves those that have started", async () => {
    const { reads, uploads, pendingBroadcasts, startBroadcasts, logged } = setUp()
    pendingBroadcasts.mockResolvedValue(['broadcast01', 'broadcast02'])
    uploads.mockResolvedValue({ ...live(), started: ['broadcast02'] })
    startBroadcasts.mockResolvedValue([{ setId: 'set-2', videoId: 'broadcast02', given: true }])

    await reads.refresh()

    expect(pendingBroadcasts).toHaveBeenCalledExactlyOnceWith(MAX_PENDING)
    expect(uploads.mock.calls[0][2]).toMatchObject({ pending: ['broadcast01', 'broadcast02'] })
    expect(startBroadcasts).toHaveBeenCalledExactlyOnceWith(['broadcast02'])
    expect(logged()).toContainEqual(expect.objectContaining({ level: 30, setId: 'set-2', videoId: 'broadcast02' }))
  })

  it("keeps the live when saving that a broadcast has started fails, and tries again at the next read", async () => {
    const { reads, uploads, startBroadcasts, errors } = setUp()
    uploads.mockResolvedValue({ ...live(), started: ['broadcast01'] })
    startBroadcasts.mockRejectedValueOnce(new DrizzleQueryError('update "sets"', ['broadcast01'], new Error('connect ECONNREFUSED')))

    await reads.refresh()
    expect(await reads.current()).toEqual({ live: LIVE, scheduled: [], error: null })
    expect(errors()).toEqual([expect.objectContaining({ msg: "Failed to save that sets' broadcasts have started" })])

    await reads.refresh()
    expect(startBroadcasts).toHaveBeenCalledTimes(2)
  })

  it('takes the live that started last, and the scheduled lives, the soonest first', async () => {
    const { reads, uploads } = setUp()
    const later = { id: 'liveVideo02', title: 'AUTRE DIRECT', startedAt: new Date(NOW - 60 * 1000) }
    const scheduled = (id: string, inMs: number) => ({ id, title: id, scheduledStart: new Date(NOW + inMs) })
    uploads.mockResolvedValue({
      lives: [LIVE, later, { ...LIVE, id: 'liveVideo03', startedAt: new Date(NOW - 60 * 60 * 1000) }],
      scheduled: [scheduled('scheduled03', 3000), scheduled('scheduled01', 1000), scheduled('scheduled02', 2000)],
      started: [],
    })

    const read = await reads.current()

    expect(read?.live).toEqual(later)
    expect(read?.scheduled.map(({ id }) => id)).toEqual(['scheduled01', 'scheduled02', 'scheduled03'])
  })

  it('logs when it starts detecting a live, and when it stops, with when YouTube says it started, but never the token', async () => {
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
    expect(lines.join('')).not.toContain(TOKEN)

    reads.stop()
    await reads.stopped()
  })

  it('cuts the read under way short when it stops, without taking it for a failure', async () => {
    const { reads, uploads, lines } = setUp()
    uploads.mockImplementation(
      (_token, _uploads, options) => new Promise((_resolve, reject) => options!.signal!.addEventListener('abort', () => reject(new GoogleUnavailable('Google cannot be reached: This operation was aborted')))),
    )
    reads.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(uploads).toHaveBeenCalledOnce()

    reads.stop()
    await reads.stopped()
    expect(lines).toEqual([])
  })
})
