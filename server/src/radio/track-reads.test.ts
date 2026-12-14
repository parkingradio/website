import { describe, expect, it, vi } from 'vitest'
import pino from 'pino'
import type { FastifyBaseLogger } from 'fastify'
import { NO_CREDENTIALS, NoSoundCloudCredentials } from './soundcloud-app.js'
import type { SoundCloudApp } from './soundcloud-app.js'
import { SoundCloudStatusError } from './soundcloud.js'
import type { SoundCloudClient, TrackRead } from './soundcloud.js'
import type { ReadOutcome, RotationStore, StoredTrackRead } from './rotation-store.js'
import { READ_AGAIN_AFTER_MS, RETRY_AFTER_MS, trackReads } from './track-reads.js'

// Reading the tracks of the rotation of sets (see "Reading the tracks" in docs/design/server/radio.md), with a store and a
// SoundCloud app of their own.

const NOW = Date.parse('2026-11-27T12:00:00Z')
const LINK = 'https://soundcloud.com/parkingdotradio/3tons/s-SeCrEt42'
const PLAYABLE: TrackRead = { state: 'playable', durationMs: 3_600_000, secretToken: 's-SeCrEt42' }

function stored(fields: Partial<StoredTrackRead> = {}): StoredTrackRead {
  const at = new Date(NOW - 1000)
  return { setId: 's1', link: LINK, state: 'playable', durationMs: 3_600_000, secretToken: null, readAt: at, attemptedAt: at, error: null, ...fields }
}

function setUp({ reads = [] as (StoredTrackRead | null)[], entered = true } = {}) {
  const readTrack = vi.fn<SoundCloudClient['readTrack']>(async () => PLAYABLE)
  const trackLink = vi.fn<SoundCloudClient['trackLink']>(async () => null)
  const client = { readTrack, trackLink } as unknown as SoundCloudClient
  const soundcloud = {
    client: async () => {
      if (!entered) throw new NoSoundCloudCredentials()
      return client
    },
  } as unknown as SoundCloudApp
  // The set `s1` has the track `1`, and so on.
  const saved: { setId: string; link: string; outcome: ReadOutcome; followedTo?: string }[] = []
  const store = {
    tracks: async () => reads.map((read, i) => ({ setId: `s${i + 1}`, trackId: String(i + 1), link: LINK, read: read && { ...read, setId: `s${i + 1}` } })),
    saveRead: async (setId: string, link: string, outcome: ReadOutcome) => void saved.push({ setId, link, outcome }),
    saveFollowedRead: async (setId: string, link: string, followedTo: string, read: TrackRead) => {
      saved.push({ setId, link, outcome: { read }, followedTo })
      return true
    },
  } as unknown as RotationStore
  const lines: string[] = []
  const log = pino({}, { write: (line: string) => lines.push(line) }) as unknown as FastifyBaseLogger
  return { reads: trackReads({ store, soundcloud, log, now: () => NOW }), readTrack, trackLink, saved, lines }
}

describe('reading the tracks of the rotation', () => {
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
    const { reads, readTrack } = setUp({
      reads: [null, stored(), stored({ readAt: new Date(NOW - READ_AGAIN_AFTER_MS) }), stored({ state: null, error: 'x', attemptedAt: new Date(NOW - 1000) })],
    })
    await reads.readDue(1000)
    expect(readTrack.mock.calls.map(([, trackId]) => trackId)).toEqual(['1', '3'])
  })

  it('keeps why a read failed, as its own message, without what SoundCloud answered, nor the secret', async () => {
    const { reads, readTrack, saved, lines } = setUp({ reads: [null, null, null] })
    readTrack
      .mockRejectedValueOnce(new SoundCloudStatusError('SoundCloud responded to /tracks/soundcloud:tracks:1 with 503', 503))
      .mockRejectedValueOnce(new Error(`Unexpected SoundCloud answer: {"secret_uri": "${LINK}"}`))
      .mockRejectedValueOnce(Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }))
    await reads.readDue()
    expect(saved.map(({ outcome }) => outcome).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))).toEqual([
      { error: "SoundCloud can't be reached, or answered unexpectedly" },
      { error: "SoundCloud didn't answer in time" },
      { error: 'SoundCloud responded to /tracks/soundcloud:tracks:1 with 503' },
    ])
    expect(lines.join('\n')).not.toContain('SeCrEt')
  })

  describe('a track that is missing at its link', () => {
    const MISSING: TrackRead = { state: 'missing', durationMs: null, secretToken: null }
    // Where SoundCloud gives it, once it's renamed, and the set's link then, with its secret.
    const RENAMED = 'https://soundcloud.com/parkingdotradio/3tonnes?utm_medium=api'
    const FOLLOWED = 'https://soundcloud.com/parkingdotradio/3tonnes/s-SeCrEt42'

    it("is looked for by its id, with the secret of the set's link, then read through its new link, which the set takes", async () => {
      const { reads, readTrack, trackLink, saved, lines } = setUp({ reads: [null] })
      readTrack.mockResolvedValueOnce(MISSING)
      trackLink.mockResolvedValue(RENAMED)

      await reads.readDue()

      expect(trackLink.mock.calls.map(([id, secret]) => [id, secret])).toEqual([['1', 's-SeCrEt42']])
      expect(readTrack.mock.calls.map(([link, id]) => [link, id])).toEqual([
        [LINK, '1'],
        [FOLLOWED, '1'],
      ])
      expect(saved).toEqual([{ setId: 's1', link: LINK, outcome: { read: PLAYABLE }, followedTo: FOLLOWED }])
      expect(lines.join('\n')).toContain("A set took its track's new link on SoundCloud")
      expect(lines.join('\n')).not.toContain('SeCrEt')
    })

    it.each([
      ["SoundCloud doesn't show it by its id either", async () => null],
      ['SoundCloud gives it the same link', async () => `${LINK}?utm_medium=api`],
      ["SoundCloud gives it a link that isn't one", async () => 'https://soundcloud.com/parkingdotradio'],
      [
        'looking for it fails',
        async () => {
          throw new SoundCloudStatusError('SoundCloud responded to /tracks/soundcloud:tracks:1 with 401', 401)
        },
      ],
    ])('stays missing when %s', async (_, answer: () => Promise<string | null>) => {
      const { reads, readTrack, trackLink, saved } = setUp({ reads: [null] })
      readTrack.mockResolvedValue(MISSING)
      trackLink.mockImplementation(answer)

      await reads.readDue()

      expect(readTrack).toHaveBeenCalledTimes(1)
      expect(saved).toEqual([{ setId: 's1', link: LINK, outcome: { read: MISSING } }])
    })

    it('stays missing when it is missing at its new link too, or reading it there fails', async () => {
      const { reads, readTrack, trackLink, saved, lines } = setUp({ reads: [null, null] })
      trackLink.mockResolvedValue(RENAMED)
      readTrack.mockImplementation(async (link, id) => {
        if (link === LINK) return MISSING
        if (id === '1') return MISSING
        throw new Error(`Unexpected SoundCloud answer: ${FOLLOWED}`)
      })

      await reads.readDue()

      expect(readTrack).toHaveBeenCalledTimes(4)
      expect(saved.map(({ outcome, followedTo }) => ({ outcome, followedTo }))).toEqual([{ outcome: { read: MISSING } }, { outcome: { read: MISSING } }])
      expect(lines.join('\n')).toContain('Failed to look for the missing track of a set at another link on SoundCloud')
      expect(lines.join('\n')).not.toContain('SeCrEt')
    })

    it('is the only track looked for by its id', async () => {
      const { reads, trackLink, readTrack } = setUp({ reads: [null] })
      readTrack.mockResolvedValue({ state: 'preview', durationMs: 30_000, secretToken: null })
      await reads.readDue()
      expect(trackLink).not.toHaveBeenCalled()
    })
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
    const { reads, readTrack, saved } = setUp({ reads: [null] })
    let answer!: (read: TrackRead) => void
    readTrack.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    await reads.readDue(10)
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
})
