import { once } from 'node:events'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import pino from 'pino'
import type { FastifyBaseLogger } from 'fastify'
import { NO_CREDENTIALS, NoSoundCloudCredentials } from './soundcloud-app.js'
import type { SoundCloudApp } from './soundcloud-app.js'
import { MAX_TRACKS_AT_ONCE, SoundCloudStatusError, SoundCloudUnreachable, soundCloudClient } from './soundcloud.js'
import type { SoundCloudClient, TrackRead } from './soundcloud.js'
import type { RotationStore, StoredTrackRead } from './rotation-store.js'
import { KEPT_AGAIN_AFTER_MS, MAX_CONFIRMED, READ_AGAIN_AFTER_MS, READ_EVERY_MS, RETRY_AFTER_MS, trackReads } from './track-reads.js'
import type { Track } from './track-reads.js'

// Reading the tracks of the rotation of sets (see "Reading the tracks" in docs/design/server/radio.md), with a store and a
// SoundCloud app of their own.

const NOW = Date.parse('2026-11-27T12:00:00Z')
const MINUTE = 60 * 1000
const PLAYABLE: TrackRead = { state: 'playable', durationMs: 3_600_000 }
const MISSING: TrackRead = { state: 'missing', durationMs: null }
const FAILED = "SoundCloud can't be reached, or answered unexpectedly"

// What was read of a track, a minute before NOW unless told otherwise.
type Read = Partial<Omit<StoredTrackRead, 'setId' | 'trackId' | 'attemptedAt'>> & { ago?: number }

// The rotation's sets, `s1` with the track `1`, and so on, with what was read of each track, if anything. SoundCloud gives
// every track, playable, but those of `leftOut`, which their own request finds all the same, unless a test has it answer
// otherwise.
function setUp({ reads: before = [] as (Read | null)[] } = {}) {
  const clock = { now: NOW }
  const leftOut = new Set<string>()
  const readTrack = vi.fn<SoundCloudClient['readTrack']>(async () => PLAYABLE)
  const readTracks = vi.fn<SoundCloudClient['readTracks']>(async (ids) => new Map(ids.filter((id) => !leftOut.has(id)).map((id) => [id, PLAYABLE])))
  const soundcloud = { client: async () => ({ readTrack, readTracks }) } as unknown as SoundCloudApp

  const tracks: Track[] = before.map((read, i) => {
    const [setId, trackId] = [`s${i + 1}`, String(i + 1)]
    if (!read) return { setId, trackId, read: null }
    const { ago = MINUTE, ...fields } = read
    return { setId, trackId, read: { setId, trackId, ...PLAYABLE, error: null, attemptedAt: new Date(NOW - ago), ...fields } }
  })
  const saveRead = vi.fn<RotationStore['saveRead']>(async ({ setId, trackId }, outcome, attemptedAt) => {
    const track = tracks.find((track) => track.setId === setId)!
    const kept = 'read' in outcome ? { state: outcome.read.state, durationMs: outcome.read.durationMs, error: null } : { ...outcome }
    track.read = { setId, trackId, state: null, durationMs: null, ...track.read, ...kept, attemptedAt }
  })
  const store = { tracks: async () => tracks.map((track) => ({ ...track })), saveRead } as unknown as RotationStore
  const lines: string[] = []
  const log = pino({}, { write: (line: string) => lines.push(line) }) as unknown as FastifyBaseLogger
  return {
    reads: trackReads({ store, soundcloud, log, now: () => clock.now }),
    clock,
    leftOut,
    readTrack,
    readTracks,
    tracks,
    saveRead,
    lines,
    // The tracks that were asked for on their own, in order, since the last time.
    confirmed: () => readTrack.mock.calls.splice(0).map(([trackId]) => trackId),
    // The ids of the sets whose track's read was kept, in order, since the last time.
    kept: () => saveRead.mock.calls.splice(0).map(([{ setId }]) => setId),
    logged: () => lines.splice(0).map((line) => JSON.parse(line)),
  }
}

// `count` tracks, read or not.
const several = (count: number, read: Read | null = {}) => Array.from({ length: count }, () => read)

// A promise that a test settles.
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}

// Fakes SoundCloud for its real client, which gets the track `1` from `answer`.
function answerTrackWith(answer: (init: RequestInit) => Promise<Response>) {
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url.includes('/oauth/token')) return Response.json({ access_token: 'token', expires_in: 3599 })
    return answer(init)
  })
}
const realClient = () => soundCloudClient({ clientId: 'id', clientSecret: 'secret' })

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('reading the rotation', () => {
  it('reads all its tracks in one request, whenever they were read last', async () => {
    const { reads, readTracks, readTrack, tracks } = setUp({ reads: [null, {}, { error: 'x' }, { ago: READ_AGAIN_AFTER_MS }] })
    await reads.readRotation()
    expect(readTracks.mock.calls.map(([ids]) => ids)).toEqual([['1', '2', '3', '4']])
    expect(readTrack).not.toHaveBeenCalled()
    expect(tracks.map(({ read }) => [read!.state, read!.error])).toEqual(several(4).map(() => ['playable', null]))
  })

  it('asks SoundCloud nothing when it is empty', async () => {
    const { reads, readTracks } = setUp()
    await reads.readRotation()
    expect(readTracks).not.toHaveBeenCalled()
  })

  it('only keeps what changed of a track, or that it was read now and then, and logs nothing', async () => {
    const { reads, clock, kept, lines } = setUp({
      reads: [
        {},
        { state: 'preview' },
        { durationMs: 1 },
        { error: 'x' },
        null,
        { ago: KEPT_AGAIN_AFTER_MS },
        { ago: KEPT_AGAIN_AFTER_MS - 1 },
      ],
    })
    await reads.readRotation()
    expect(kept()).toEqual(['s2', 's3', 's4', 's5', 's6'])
    clock.now += MINUTE
    await reads.readRotation()
    expect(kept()).toEqual(['s7'])
    expect(lines).toEqual([])
  })

  it('goes on with what was read before when the request fails, says why once for all its tracks, and only keeps that once', async () => {
    const { reads, clock, readTracks, readTrack, tracks, kept, logged } = setUp({ reads: [{ ago: 5 * MINUTE }, null] })
    readTracks.mockRejectedValue(new SoundCloudStatusError('SoundCloud responded to /tracks with 429', 429, { 'retry-after': '30' }))
    await reads.readRotation()
    const error = 'SoundCloud responded to /tracks with 429'
    // When a track was asked for only changes for one that never was.
    expect(tracks.map(({ read }) => read)).toEqual([
      { setId: 's1', trackId: '1', ...PLAYABLE, error, attemptedAt: new Date(NOW - 5 * MINUTE) },
      { setId: 's2', trackId: '2', state: null, durationMs: null, error, attemptedAt: new Date(NOW) },
    ])
    expect(kept()).toEqual(['s1', 's2'])
    clock.now += MINUTE
    await reads.readRotation()
    expect(kept()).toEqual([])
    expect(readTrack).not.toHaveBeenCalled()
    expect(logged()).toEqual([1, 2].map(() => expect.objectContaining({ level: 40, tracks: 2, error, rateLimit: { 'retry-after': '30' } })))

    // Then the error goes, once a request succeeds.
    readTracks.mockImplementation(async (ids) => new Map(ids.map((id) => [id, PLAYABLE])))
    await reads.readRotation()
    expect(tracks.map(({ read }) => [read!.state, read!.error])).toEqual([
      ['playable', null],
      ['playable', null],
    ])
  })

  it("keeps why it failed as the server's own message, without what SoundCloud answered", async () => {
    const { reads, readTracks, tracks, lines } = setUp({ reads: [null] })
    for (const [failure, kept, logged] of [
      [new NoSoundCloudCredentials(), NO_CREDENTIALS, NO_CREDENTIALS],
      [new Error('Unexpected SoundCloud answer: {"title": "SeCrEt42"}'), FAILED, 'Unexpected error: Error'],
      [new SoundCloudUnreachable('https://api.soundcloud.com/tracks?urns=SeCrEt42', new DOMException('Aborted', 'TimeoutError')), "SoundCloud didn't answer in time", "SoundCloud didn't answer /tracks in time"],
    ] as const) {
      readTracks.mockRejectedValueOnce(failure)
      await reads.readRotation()
      expect(tracks[0].read!.error).toBe(kept)
      expect(JSON.parse(lines.at(-1)!).error).toBe(logged)
    }
    expect(lines.join('\n')).not.toContain('SeCrEt')
  })

  it('takes a request per 200 tracks, one failing without stopping the others, and asks for 10 of all those left out', async () => {
    const { reads, readTracks, readTrack, leftOut, tracks, confirmed } = setUp({ reads: several(2 * MAX_TRACKS_AT_ONCE + 50) })
    // 6 of the first request's, and 6 of the last one's, while the second one fails.
    for (const id of [1, 2, 3, 4, 5, 6, 401, 402, 403, 404, 405, 406]) leftOut.add(String(id))
    const answer = readTracks.getMockImplementation()!
    readTracks.mockImplementation(async (ids, signal) => {
      if (ids.includes('201')) throw new Error('SoundCloud is down')
      return answer(ids, signal)
    })
    readTrack.mockResolvedValue(MISSING)
    await reads.readRotation()
    expect(readTracks.mock.calls.map(([ids]) => ids.length)).toEqual([200, 200, 50])
    expect(confirmed()).toEqual(['1', '2', '3', '4', '5', '6', '401', '402', '403', '404'])
    expect(tracks.filter(({ read }) => read!.error !== null).map(({ trackId }) => Number(trackId))).toEqual(Array.from({ length: 200 }, (_, i) => 201 + i))
    // Those that weren't asked for yet can still be played.
    expect(tracks.filter(({ read }) => read!.state === 'missing')).toHaveLength(MAX_CONFIRMED)
  })
})

describe('the tracks that SoundCloud leaves out', () => {
  it('are asked for on their own, which decides whether they can be played', async () => {
    const { reads, leftOut, readTrack, tracks, logged } = setUp({ reads: several(4) })
    for (const id of ['1', '2', '3']) leftOut.add(id)
    readTrack.mockResolvedValueOnce(MISSING).mockResolvedValueOnce({ state: 'unexpected', durationMs: null, problem: 'at access' })
    await reads.readRotation()
    expect(tracks.map(({ read }) => read!.state)).toEqual(['missing', 'unexpected', 'playable', 'playable'])
    expect(logged()).toEqual([expect.objectContaining({ level: 40, setId: 's2', trackId: '2', problem: 'at access' })])
  })

  it.each(['missing', 'unexpected'] as const)('are only asked for again an hour later once they are known to be %s, or a minute after a failure', async (state) => {
    const { reads, clock, leftOut, readTrack, readTracks, tracks, confirmed } = setUp({ reads: [{ state, durationMs: null, ago: 0 }] })
    leftOut.add('1')
    readTrack.mockResolvedValue({ state, durationMs: null })
    clock.now += READ_AGAIN_AFTER_MS - 1
    await reads.readRotation()
    expect(confirmed()).toEqual([])
    clock.now += 1
    await reads.readRotation()
    expect(confirmed()).toEqual(['1'])

    // An error left by a request for the rotation goes.
    clock.now += RETRY_AFTER_MS
    readTracks.mockRejectedValueOnce(new Error('SoundCloud is down'))
    await reads.readRotation()
    expect(tracks[0].read).toMatchObject({ state, error: FAILED })
    await reads.readRotation()
    expect(confirmed()).toEqual(['1'])
    expect(tracks[0].read).toMatchObject({ state, error: null })

    // As soon as SoundCloud gives it, it can be played again.
    leftOut.clear()
    await reads.readRotation()
    expect(tracks[0].read).toMatchObject(PLAYABLE)
  })

  it('are asked for in turn: those never tried first, then those tried the longest ago, then in the order of the rotation', async () => {
    const ages = [...several(12), { ago: 5 * MINUTE }, null, null]
    const { reads, clock, leftOut, tracks, confirmed, logged } = setUp({ reads: ages })
    for (const { trackId } of tracks) leftOut.add(trackId)
    await reads.readRotation()
    expect(confirmed()).toEqual(['14', '15', '13', '1', '2', '3', '4', '5', '6', '7'])
    expect(logged()).toEqual([expect.objectContaining({ level: 40, leftOut: 15 })])
    // Their own requests find them, so they're left out again, but the others get their turn first.
    clock.now += MINUTE
    await reads.readRotation()
    expect(confirmed()).toEqual(['8', '9', '10', '11', '12', '1', '2', '3', '4', '5'])
  })

  it('keep their turn when requests for the rotation fail in between, and lose it when their own does', async () => {
    const { reads, clock, leftOut, readTracks, readTrack, tracks, confirmed } = setUp({ reads: several(MAX_CONFIRMED + 1) })
    for (const { trackId } of tracks) leftOut.add(trackId)
    readTrack.mockRejectedValue(new Error('SoundCloud is down'))
    await reads.readRotation()
    expect(confirmed()).not.toContain('11')
    clock.now += MINUTE
    readTracks.mockRejectedValueOnce(new Error('SoundCloud is down'))
    await reads.readRotation()
    clock.now += MINUTE
    await reads.readRotation()
    expect(confirmed()[0]).toBe('11')
  })
})

describe('reading a track on its own', () => {
  it('is due when it was never read, a minute after a read that failed, or an hour after one that did not', async () => {
    const { reads, tracks, confirmed } = setUp({
      reads: [
        null,
        { error: 'x', ago: RETRY_AFTER_MS },
        { error: 'x', ago: RETRY_AFTER_MS - 1 },
        { state: null, durationMs: null, error: 'x', ago: RETRY_AFTER_MS - 1 },
        { ago: READ_AGAIN_AFTER_MS },
        { ago: READ_AGAIN_AFTER_MS - 1 },
      ],
    })
    for (const track of [...tracks]) await reads.readIfDue(track, 1000)
    expect(confirmed()).toEqual(['1', '2', '5'])
  })

  it('shares a read of it under way, and waits until the time is up, while the read goes on and is kept', async () => {
    const { reads, readTrack, tracks, saveRead } = setUp({ reads: [null] })
    const answer = deferred<TrackRead>()
    readTrack.mockReturnValue(answer.promise)
    const [track] = tracks
    await reads.readIfDue(track, 10)
    expect(saveRead).not.toHaveBeenCalled()
    const again = reads.readIfDue(track, 1000)
    answer.resolve(PLAYABLE)
    await again
    expect(readTrack).toHaveBeenCalledTimes(1)
    expect(tracks[0].read).toMatchObject(PLAYABLE)
  })

  it("takes SoundCloud's answer for a read that failed when it's cut short, even if fetch takes it for a whole one", async () => {
    const { reads, readTrack, tracks, lines } = setUp({ reads: [{ ago: READ_AGAIN_AFTER_MS }] })
    // Without a length or chunks, an answer over HTTP/1.1 ends when the connection closes.
    const server = createServer((socket) => socket.once('data', () => socket.end('HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{"title": "SeCrEt42')))
    await once(server.listen(0, '127.0.0.1'), 'listening')
    const { fetch } = globalThis
    answerTrackWith(() => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}`))
    readTrack.mockImplementation(realClient().readTrack)
    await reads.readIfDue(tracks[0], 5000)
    server.close()
    expect(tracks[0].read).toMatchObject({ ...PLAYABLE, error: FAILED })
    expect(lines.map((line) => JSON.parse(line).error)).toEqual(["SoundCloud's answer to /tracks/soundcloud:tracks:1 is not JSON"])
    expect(lines.join('')).not.toContain('SeCrEt')
  })
})

describe('reading again and again', () => {
  it('waits a minute after each read of the rotation has ended', async () => {
    vi.useFakeTimers()
    const { reads, readTracks } = setUp({ reads: [null] })
    readTracks.mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve(new Map([['1', PLAYABLE]])), 5000)))
    reads.start()
    await vi.advanceTimersByTimeAsync(5000 + READ_EVERY_MS - 1)
    expect(readTracks).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(readTracks).toHaveBeenCalledTimes(2)
    reads.stop()
    await reads.stopped()
  })

  it('asks SoundCloud anew once the rotation is changed, rather than waiting for a read under way that lacks the sets it added', async () => {
    const { reads, readTracks, tracks } = setUp({ reads: [{}] })
    const answer = deferred<Map<string, TrackRead>>()
    readTracks.mockReturnValueOnce(answer.promise)
    const slow = reads.readRotation()
    await vi.waitFor(() => expect(readTracks).toHaveBeenCalledTimes(1))
    tracks.push({ setId: 's2', trackId: '2', read: null })
    await reads.readRotation()
    expect(tracks[1].read).toMatchObject(PLAYABLE)
    answer.resolve(new Map([['1', PLAYABLE]]))
    await slow
  })

  it('stops once the reads of the rotation under way have ended, one that nobody waits for anymore included', async () => {
    const { reads, readTracks, tracks } = setUp({ reads: [null] })
    const answer = deferred<Map<string, TrackRead>>()
    readTracks.mockReturnValue(answer.promise)
    void reads.readRotation()
    await vi.waitFor(() => expect(readTracks).toHaveBeenCalledTimes(1))
    reads.stop()
    let stopped = false
    const stopping = reads.stopped().then(() => (stopped = true))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(stopped).toBe(false)
    answer.resolve(new Map([['1', PLAYABLE]]))
    await stopping
    expect(tracks[0].read).toMatchObject(PLAYABLE)
  })

  it('cuts short the reads under way when it stops, and keeps and logs nothing of them', async () => {
    const { reads, readTracks, readTrack, tracks, saveRead, lines } = setUp({ reads: [null] })
    // The answers start, then nothing comes until the requests are aborted, which fails reading them, as with Node's fetch.
    let answering = 0
    answerTrackWith(async ({ signal }) => {
      const body = new ReadableStream({
        start(body) {
          body.enqueue(new TextEncoder().encode('{"urn":'))
          signal!.addEventListener('abort', () => body.error(signal!.reason), { once: true })
          answering++
        },
      })
      return new Response(body)
    })
    readTracks.mockImplementation(realClient().readTracks)
    readTrack.mockImplementation(realClient().readTrack)
    reads.start()
    void reads.readIfDue(tracks[0], 0)
    await vi.waitFor(() => expect(answering).toBe(2))
    reads.stop()
    await reads.stopped()
    expect(saveRead).not.toHaveBeenCalled()
    expect(lines).toEqual([])
  })
})
