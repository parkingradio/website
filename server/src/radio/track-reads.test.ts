import { once } from 'node:events'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import pino from 'pino'
import type { FastifyBaseLogger } from 'fastify'
import { NO_CREDENTIALS, NoSoundCloudCredentials } from './soundcloud-app.js'
import type { SoundCloudApp } from './soundcloud-app.js'
import { SoundCloudStatusError, SoundCloudUnreachable, soundCloudClient } from './soundcloud.js'
import type { SoundCloudClient, TrackRead } from './soundcloud.js'
import type { Saved } from './rotation.js'
import type { ReadOutcome, Rotation, RotationStore, StoredTrackRead } from './rotation-store.js'
import { CHECK_BEFORE_AIR_MS, READS_PER_MINUTE, READ_AGAIN_AFTER_MS, RETRY_AFTER_MS, trackReads } from './track-reads.js'

// Reading the tracks of the rotation of sets (see "Reading the tracks" in docs/design/server/radio.md), with a store and a
// SoundCloud app of their own.

const NOW = Date.parse('2026-11-27T12:00:00Z')
const LINK = 'https://soundcloud.com/parkingdotradio/3tons/s-SeCrEt42'
const PLAYABLE: TrackRead = { state: 'playable', durationMs: 3_600_000, secretToken: 's-SeCrEt42' }

function stored(fields: Partial<StoredTrackRead> = {}): StoredTrackRead {
  const at = new Date(NOW - 1000)
  return { setId: 's1', link: LINK, state: 'playable', durationMs: 3_600_000, secretToken: null, readAt: at, attemptedAt: at, error: null, ...fields }
}

// The rotation has a set for each of `reads`, what was read of its track, if anything: the set `s1` has the track `1`, and
// so on. The set `onAir`, if it's given, is on air since `startedAt`.
function setUp({ reads = [] as (StoredTrackRead | null)[], entered = true, onAir = null as { set: number; startedAt: number } | null } = {}) {
  const readTrack = vi.fn<SoundCloudClient['readTrack']>(async () => PLAYABLE)
  const client = { readTrack } as unknown as SoundCloudClient
  const soundcloud = {
    client: async () => {
      if (!entered) throw new NoSoundCloudCredentials()
      return client
    },
  } as unknown as SoundCloudApp
  const clock = { now: NOW }
  const kept = reads.map((read, i) => read && { ...read, setId: `s${i + 1}` })
  const onAirNow: Saved | null = onAir && { setId: `s${onAir.set}`, trackId: String(onAir.set), startedAt: onAir.startedAt, position: onAir.set - 1 }
  const rotation = () =>
    ({
      saved: onAirNow,
      entries: kept.map((read, position) => ({
        setId: `s${position + 1}`,
        position,
        trackId: String(position + 1),
        durationMs: read?.durationMs ?? null,
        skipped: read?.state === 'playable' ? [] : [read?.state ?? 'unread'],
        set: { soundcloudTrackId: String(position + 1), soundcloudTrackUrl: LINK },
        read,
      })),
    }) as unknown as Rotation
  const saved: { setId: string; link: string; outcome: ReadOutcome }[] = []
  const store = {
    onAir: async () => rotation(),
    saveRead: async (setId: string, link: string, outcome: ReadOutcome, at: Date) => {
      saved.push({ setId, link, outcome })
      const i = Number(setId.slice(1)) - 1
      const before = kept[i] ?? { ...stored({ state: null, durationMs: null, readAt: null }), setId }
      kept[i] = 'read' in outcome ? { ...before, ...outcome.read, readAt: at, attemptedAt: at, error: null } : { ...before, attemptedAt: at, error: outcome.error }
    },
  } as unknown as RotationStore
  const lines: string[] = []
  const log = pino({}, { write: (line: string) => lines.push(line) }) as unknown as FastifyBaseLogger
  // The tracks that were asked for since the last time, in order.
  const asked = () => {
    const ids = readTrack.mock.calls.map(([, trackId]) => Number(trackId))
    readTrack.mockClear()
    return ids
  }
  return { store, reads: trackReads({ store, soundcloud, log, now: () => clock.now }), readTrack, saved, lines, clock, kept, rotation, asked }
}

const minutes = (count: number) => count * 60 * 1000
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
const readAgo = (ms: number, fields: Partial<StoredTrackRead> = {}) => stored({ readAt: new Date(NOW - ms), attemptedAt: new Date(NOW - ms), ...fields })
const LIMITED = new SoundCloudStatusError('SoundCloud responded to /resolve with 429', 429)

// Fakes SoundCloud for its real client's `readTrack`, which gets the track `1` from `answer`.
function answerTrackWith(answer: (init: RequestInit) => Promise<Response>) {
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url.includes('/oauth/token')) return Response.json({ access_token: 'token', expires_in: 3599 })
    if (url.includes('/resolve')) return new Response(null, { status: 302, headers: { location: 'https://api.soundcloud.com/tracks/soundcloud:tracks:1' } })
    return answer(init)
  })
}
const realReadTrack = () => soundCloudClient({ clientId: 'id', clientSecret: 'secret' }).readTrack

describe('reading the tracks of the rotation', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('reads those that are due: unread, failed a minute ago, or read an hour ago', async () => {
    const { reads, readTrack, saved } = setUp({
      reads: [
        null,
        stored({ state: null, error: 'x', attemptedAt: new Date(NOW - RETRY_AFTER_MS) }),
        stored({ state: null, error: 'x', attemptedAt: new Date(NOW - RETRY_AFTER_MS + 1) }),
        stored({ error: 'x', attemptedAt: new Date(NOW - RETRY_AFTER_MS) }),
        stored({ readAt: new Date(NOW - READ_AGAIN_AFTER_MS) }),
        stored({ readAt: new Date(NOW - READ_AGAIN_AFTER_MS + 1) }),
      ],
    })
    await reads.readDue()
    expect(readTrack.mock.calls.map(([link, trackId]) => [link, trackId])).toEqual(['1', '2', '4', '5'].map((id) => [LINK, id]))
    expect(saved.map(({ setId }) => setId).sort()).toEqual(['s1', 's2', 's4', 's5'])
    expect(saved[0].outcome).toEqual({ read: PLAYABLE })
  })

  it('reads those that are due once the rotation changes, an old read of a set added again included', async () => {
    const { reads, readTrack, rotation } = setUp({
      reads: [null, stored(), stored({ readAt: new Date(NOW - READ_AGAIN_AFTER_MS) }), stored({ state: null, error: 'x', attemptedAt: new Date(NOW - 1000) })],
    })
    await reads.readChanged(rotation(), 1000)
    expect(readTrack.mock.calls.map(([, trackId]) => trackId)).toEqual(['1', '3'])
  })

  it('keeps why a read failed, as its own message, without what SoundCloud answered, nor the secret', async () => {
    const { reads, readTrack, saved, lines } = setUp({ reads: [null, null, null] })
    readTrack
      .mockRejectedValueOnce(new SoundCloudStatusError('SoundCloud responded to /tracks/soundcloud:tracks:1 with 503', 503))
      .mockRejectedValueOnce(new Error(`Unexpected SoundCloud answer: {"secret_uri": "${LINK}"}`))
      .mockRejectedValueOnce(new SoundCloudUnreachable('https://api.soundcloud.com/resolve?url=s-SeCrEt42', new DOMException('Aborted', 'TimeoutError')))
    await reads.readDue()
    expect(saved.map(({ outcome }) => outcome).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))).toEqual([
      { error: "SoundCloud can't be reached, or answered unexpectedly" },
      { error: "SoundCloud didn't answer in time" },
      { error: 'SoundCloud responded to /tracks/soundcloud:tracks:1 with 503' },
    ])
    expect(lines.map((line) => JSON.parse(line).error).sort()).toEqual([
      "SoundCloud didn't answer /resolve in time",
      'SoundCloud responded to /tracks/soundcloud:tracks:1 with 503',
      'Unexpected error: Error',
    ])
    expect(lines.join('\n')).not.toContain('SeCrEt')
  })

  it('logs what was unexpected about a track, which never quotes its values', async () => {
    const { reads, readTrack, saved, lines } = setUp({ reads: [null] })
    readTrack.mockResolvedValue({ state: 'unexpected', durationMs: null, secretToken: null, problem: '✖ Invalid option → at access' })
    await reads.readDue()
    expect(saved[0].outcome).toMatchObject({ read: { state: 'unexpected' } })
    expect(lines.join('\n')).toContain('Invalid option')
  })

  it('keeps that the credentials of the SoundCloud app have not been entered yet', async () => {
    const { reads, readTrack, saved } = setUp({ reads: [null], entered: false })
    await reads.readDue()
    expect(readTrack).not.toHaveBeenCalled()
    expect(saved).toEqual([{ setId: 's1', link: LINK, outcome: { error: NO_CREDENTIALS } }])
  })

  it('responds once the time is up, while the reads go on and keep what they read once they end', async () => {
    const { reads, readTrack, saved, rotation } = setUp({ reads: [null] })
    let answer!: (read: TrackRead) => void
    readTrack.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    await reads.readChanged(rotation(), 10)
    expect(saved).toEqual([])
    // Reading it again meanwhile shares the read under way.
    const again = reads.readDue()
    answer(PLAYABLE)
    await again
    expect(readTrack).toHaveBeenCalledTimes(1)
    expect(saved).toEqual([{ setId: 's1', link: LINK, outcome: { read: PLAYABLE } }])
  })

  it('reads a track that is due, e.g. that of a set that can be added, sharing a read under way, until the time is up', async () => {
    const { reads, readTrack, saved } = setUp({ reads: [null] })
    const track = { setId: 's1', trackId: '1', link: LINK }
    await reads.readIfDue({ ...track, read: stored() }, 10)
    await reads.readIfDue({ ...track, read: stored({ state: null, error: 'x', attemptedAt: new Date(NOW - RETRY_AFTER_MS + 1) }) }, 10)
    expect(readTrack).not.toHaveBeenCalled()

    let answer!: (read: TrackRead) => void
    readTrack.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    await reads.readIfDue({ ...track, read: null }, 10)
    expect(saved).toEqual([])
    // The rotation's reads share it.
    const due = reads.readDue()
    answer(PLAYABLE)
    await due
    expect(readTrack).toHaveBeenCalledTimes(1)
    expect(saved).toEqual([{ setId: 's1', link: LINK, outcome: { read: PLAYABLE } }])
  })

  it('stops reading, and cuts short the reads under way', async () => {
    const { reads, readTrack, saved } = setUp({ reads: [null, null, null, null, null, null] })
    readTrack.mockImplementation(
      (_link, _id, signal) => new Promise((_, reject) => signal!.addEventListener('abort', () => reject(new Error('aborted')), { once: true })),
    )
    reads.start()
    await vi.waitFor(() => expect(readTrack).toHaveBeenCalledTimes(4))
    reads.stop()
    await reads.stopped()
    // The reads that were cut short keep nothing, and the others never start.
    expect(saved).toEqual([])
    expect(readTrack).toHaveBeenCalledTimes(4)
  })

  it("takes SoundCloud's answer for a read that failed when it's cut short, even if fetch takes it for a whole one", async () => {
    const { reads, readTrack, saved, lines } = setUp({ reads: [stored({ readAt: new Date(NOW - READ_AGAIN_AFTER_MS) })] })
    // Without a length or chunks, an answer over HTTP/1.1 ends when the connection closes.
    const server = createServer((socket) => socket.once('data', () => socket.end('HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{"secret_uri": "s-SeCrEt42')))
    await once(server.listen(0, '127.0.0.1'), 'listening')
    const { fetch } = globalThis
    answerTrackWith(() => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}`))
    readTrack.mockImplementation(realReadTrack())
    await reads.readDue()
    server.close()
    // Without a `read`, what was read before is kept.
    expect(saved).toEqual([{ setId: 's1', link: LINK, outcome: { error: "SoundCloud can't be reached, or answered unexpectedly" } }])
    expect(lines.map((line) => JSON.parse(line).error)).toEqual(["SoundCloud's answer to /tracks/soundcloud:tracks:1 is not JSON"])
    expect(lines.join('')).not.toContain('SeCrEt')
  })

  it("keeps nothing of a read that stops while SoundCloud's answer comes", async () => {
    const { reads, readTrack, saved, lines } = setUp({ reads: [null] })
    let answering!: () => void
    const answered = new Promise<void>((resolve) => (answering = resolve))
    // The track's answer starts, then nothing comes until the request is aborted, which fails reading it, as with Node's fetch.
    answerTrackWith(async ({ signal }) => {
      const body = new ReadableStream({
        start(body) {
          body.enqueue(new TextEncoder().encode('{"urn":'))
          signal!.addEventListener('abort', () => body.error(signal!.reason), { once: true })
          answering()
        },
      })
      return new Response(body)
    })
    readTrack.mockImplementation(realReadTrack())
    reads.start()
    await answered
    reads.stop()
    await reads.stopped()
    expect(saved).toEqual([])
    expect(lines).toEqual([])
  })
})

describe('which tracks of the rotation are read, and when', () => {
  it('are those never read, from the play head on, then those tried the longest ago', async () => {
    const { reads, asked } = setUp({
      reads: [null, readAgo(minutes(70)), stored(), null, stored(), readAgo(minutes(90)), readAgo(minutes(80), { state: 'missing' })],
      onAir: { set: 3, startedAt: NOW },
    })
    await reads.readDue()
    expect(asked()).toEqual([4, 1, 6, 7, 2])
  })

  it('are at most 20 a minute, those left coming the next minute', async () => {
    const { reads, clock, asked } = setUp({ reads: Array(45).fill(null) })
    await reads.readDue()
    expect(asked()).toEqual(range(1, READS_PER_MINUTE))
    clock.now += 59_999
    await reads.readDue()
    expect(asked()).toEqual([])
    clock.now += 1
    await reads.readDue()
    expect(asked()).toEqual(range(21, 40))
    clock.now += minutes(1)
    await reads.readDue()
    expect(asked()).toEqual(range(41, 45))
  })

  it('count the reads that someone waits for, which are never held back, and those that are shared once', async () => {
    const { reads, asked, readTrack } = setUp({ reads: Array(25).fill(null) })
    let answer!: (read: TrackRead) => void
    readTrack.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const candidate = reads.readIfDue({ setId: 's1', trackId: '1', link: LINK, read: null }, 1000)
    const due = reads.readDue()
    answer(PLAYABLE)
    await Promise.all([candidate, due])
    expect(asked()).toEqual(range(1, 20))
    await reads.readIfDue({ setId: 'other', trackId: '99', link: LINK, read: null }, 1000)
    expect(asked()).toEqual([99])
  })

  it('stop for a minute at a 429, which only the tracks that got one keep, and which come last then', async () => {
    const { reads, readTrack, clock, asked, saved, kept } = setUp({ reads: range(1, 10).map((i) => readAgo(minutes(100 - i))) })
    const before = structuredClone(kept)
    readTrack.mockRejectedValue(LIMITED)
    await reads.readDue()
    // Those that were under way.
    expect(asked()).toEqual([1, 2, 3, 4])
    expect(saved.map(({ outcome }) => outcome)).toEqual(Array(4).fill({ error: LIMITED.message }))
    expect(kept[0]).toEqual({ ...before[0], attemptedAt: new Date(NOW), error: LIMITED.message })
    expect(kept.slice(4)).toEqual(before.slice(4))

    readTrack.mockResolvedValue(PLAYABLE)
    clock.now += 59_999
    await reads.readDue()
    expect(asked()).toEqual([])
    clock.now += 1
    await reads.readDue()
    expect(asked()).toEqual([5, 6, 7, 8, 9, 10, 1, 2, 3, 4])
  })

  it('stop at a 429 to a read that someone waits for, but not the other way around, nor at other failures', async () => {
    const { reads, readTrack, asked } = setUp({ reads: [null, null] })
    readTrack.mockRejectedValueOnce(LIMITED)
    await reads.readIfDue({ setId: 'x', trackId: '98', link: LINK, read: null }, 1000)
    await reads.readDue()
    expect(asked()).toEqual([98])
    await reads.readIfDue({ setId: 'y', trackId: '99', link: LINK, read: null }, 1000)
    expect(asked()).toEqual([99])

    const other = setUp({ reads: Array(6).fill(null) })
    other.readTrack.mockRejectedValue(new SoundCloudStatusError('SoundCloud responded to /resolve with 503', 503))
    await other.reads.readDue()
    expect(other.asked()).toEqual(range(1, 6))
  })

  it('take turns while every read fails', async () => {
    const { reads, readTrack, clock, asked } = setUp({ reads: Array(40).fill(null) })
    readTrack.mockRejectedValue(new Error('down'))
    const tried: number[] = []
    for (let i = 0; i < 4; i++, clock.now += minutes(1)) {
      await reads.readDue()
      tried.push(...asked())
    }
    expect(tried).toEqual([...range(1, 40), ...range(1, 40)])
  })

  it('come first when their set is on air, or next, and were not read since 15 minutes before it goes on air', async () => {
    // An hour each: s2 is next, in 15 minutes.
    const onAir = { set: 1, startedAt: NOW - minutes(45) }
    const before = (at: number, ms = 1) => ({ readAt: new Date(at - CHECK_BEFORE_AIR_MS - ms), attemptedAt: new Date(at - CHECK_BEFORE_AIR_MS - ms) })
    const next = NOW + minutes(15)
    const both = setUp({ reads: [stored(before(onAir.startedAt)), stored(before(next)), stored(before(next)), null], onAir })
    await both.reads.readDue()
    expect(both.asked()).toEqual([1, 2, 4])
    // Once read, not again until an hour later.
    both.clock.now += minutes(14)
    await both.reads.readDue()
    expect(both.asked()).toEqual([])

    // Not yet, since then, or whose last read just failed.
    for (const [read, startedAt] of [
      [stored(before(next + 1000)), onAir.startedAt + 1000],
      [stored(before(next, 0)), onAir.startedAt],
      [stored({ ...before(next), attemptedAt: new Date(NOW - 10_000), error: 'x' }), onAir.startedAt],
    ] as const) {
      const { reads, asked } = setUp({ reads: [stored(), read], onAir: { set: 1, startedAt } })
      await reads.readDue()
      expect(asked()).toEqual([])
    }
  })

  it('are that of the set on air when it went on air without having been read shortly before', async () => {
    const { reads, asked } = setUp({ reads: [readAgo(minutes(50)), readAgo(minutes(50))], onAir: { set: 1, startedAt: NOW } })
    await reads.readDue()
    expect(asked()).toEqual([1])
    // The only set that can be played is also the next one.
    const alone = setUp({ reads: [readAgo(minutes(50))], onAir: { set: 1, startedAt: NOW } })
    await alone.reads.readDue()
    expect(alone.asked()).toEqual([1])
  })

  it('are that of the set that comes next once the next one cannot be played', async () => {
    const old = readAgo(minutes(30))
    const { reads, readTrack, clock, asked, kept } = setUp({ reads: [stored(), old, old, old], onAir: { set: 1, startedAt: NOW - minutes(50) } })
    readTrack.mockResolvedValueOnce({ state: 'missing', durationMs: null, secretToken: null })
    await reads.readDue()
    expect(asked()).toEqual([2])
    expect(kept[1]).toMatchObject({ state: 'missing' })
    clock.now += minutes(1)
    await reads.readDue()
    expect(asked()).toEqual([3])
  })

  it('are only those due anyway while the radio is off air', async () => {
    const { reads, asked } = setUp({ reads: [readAgo(minutes(50), { state: 'missing' }), readAgo(minutes(61), { state: 'preview' })] })
    await reads.readDue()
    expect(asked()).toEqual([2])
  })

  it('are read in the order given when the rotation is changed, its first set always, when it is due', async () => {
    const reads = [stored({ state: 'missing' }), null, null, stored(), null]
    const changed = setUp({ reads, onAir: { set: 4, startedAt: NOW } })
    // Before the set on air, unlike from the play head.
    await changed.reads.readChanged(changed.rotation(), 1000)
    expect(changed.asked()).toEqual([2, 3, 5])

    const limited = setUp({ reads, onAir: { set: 4, startedAt: NOW } })
    limited.readTrack.mockRejectedValueOnce(LIMITED)
    await limited.reads.readIfDue({ setId: 'x', trackId: '99', link: LINK, read: null }, 1000)
    await limited.reads.readChanged(limited.rotation(), 1000)
    expect(limited.asked()).toEqual([99, 2])
    // Not when it isn't due.
    await limited.reads.readChanged(limited.rotation(), 1000)
    expect(limited.asked()).toEqual([])
  })

  it('start with its first set when the rotation is changed, even when reading it failed before, unlike the others', async () => {
    const failed = readAgo(minutes(2), { state: null, durationMs: null, readAt: null, error: 'x' })
    const { reads, rotation, asked } = setUp({ reads: [failed, failed, null, null, null] })
    await reads.readChanged(rotation(), 1000)
    expect(asked()).toEqual([1, 3, 4, 5, 2])
  })

  it('are read every minute, even after the rotation could not be read', async () => {
    vi.useFakeTimers()
    try {
      const { reads, store, clock, asked, lines } = setUp({ reads: [null] })
      vi.spyOn(store, 'onAir').mockRejectedValueOnce(new Error('The database is down'))
      const pass = async (ms: number) => {
        clock.now += ms
        await vi.advanceTimersByTimeAsync(ms)
      }
      reads.start()
      await pass(59_999)
      expect(asked()).toEqual([])
      expect(lines.map((line) => JSON.parse(line).msg)).toEqual(['Failed to read the tracks of the rotation'])
      await pass(1)
      expect(asked()).toEqual([1])
      await pass(minutes(59))
      expect(asked()).toEqual([])
      await pass(minutes(1))
      expect(asked()).toEqual([1])
      reads.stop()
      await reads.stopped()
    } finally {
      vi.useRealTimers()
    }
  })

  it('are none once it stopped, even one that someone asks for', async () => {
    const { reads, asked } = setUp()
    reads.stop()
    await reads.readIfDue({ setId: 's1', trackId: '1', link: LINK, read: null }, 1000)
    expect(asked()).toEqual([])
  })
})
