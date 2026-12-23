import type { FastifyBaseLogger } from 'fastify'
import { withoutValues } from '../api/errors.js'
import { eachConcurrently, pause, within } from '../core/pause.js'
import { soundCloudError, soundCloudFailure } from './soundcloud-app.js'
import type { SoundCloudApp } from './soundcloud-app.js'
import { SoundCloudStatusError } from './soundcloud.js'
import { fromHead, isOnAir, upcoming } from './rotation.js'
import type { ReadOutcome, Rotation, RotationEntry, RotationStore, StoredTrackRead } from './rotation-store.js'

// Reads the tracks of the rotation's sets from SoundCloud, of the sets that can be added to it, and of the public sets that
// are streamed, and keeps what it read (see "Reading the tracks" in docs/design/server/radio.md): every minute, and when
// the rotation is changed, those of the rotation that are due, without running into SoundCloud's limits, and a set's,
// when it's asked for before it's added, or when its stream is asked for.

export const CHECK_INTERVAL_MS = 60 * 1000
export const RETRY_AFTER_MS = 60 * 1000
export const READ_AGAIN_AFTER_MS = 60 * 60 * 1000
// How long before a set goes on air its track is read again.
export const CHECK_BEFORE_AIR_MS = 15 * 60 * 1000
// How many tracks of the rotation are read a minute at most, those read outside of it counting too. Each takes 2 requests,
// and SoundCloud allows about 100 a minute, which the listeners' streams share.
export const READS_PER_MINUTE = 20
const MINUTE_MS = 60 * 1000
// How many tracks are read at the same time.
const CONCURRENT_READS = 4

export type TrackReads = {
  // Reads the tracks of the rotation that are due, as many as can be read for now, and resolves once each read has ended,
  // whether it failed or not. The others are still due.
  readDue(): Promise<void>
  // Likewise once the rotation is changed to `changed`, as the store's `replace` returned it, but in the order it was given,
  // and always the track of its first set that's on air, or would be once it's read, if it's due. It resolves after `ms` if
  // that comes first: the reads that haven't ended by then go on, and keep what they read once they do.
  readChanged(changed: Rotation, ms: number): Promise<void>
  // Reads `track` if it's due, e.g. that of a set that can be added to the rotation, or of a public set whose stream is
  // asked for, however many were read in the last minute, since someone waits for it, and resolves once the read has ended,
  // or after `ms` if that comes first, like `readChanged`.
  readIfDue(track: Track, ms: number): Promise<void>
  // Reads the tracks that are due, then every minute, until it stops.
  start(): void
  // Stops reading, and cuts short the reads under way.
  stop(): void
  // Once it's stopped, and the reads under way have ended.
  stopped(): Promise<void>
}

// The track of the set `setId`, with the link the set has, and what was read of it through that link, if anything.
export type Track = { setId: string; trackId: string; link: string; read: StoredTrackRead | null }

// When a set goes on air, or went on air, for the one that is.
type Airing = { entry: Pick<RotationEntry, 'setId'>; startsAt: number }

// Whether `track` is due to be read at `now`: right away when it was never read through its link, a minute after a read
// that failed, and otherwise an hour after it was read, or, when its set is in `airings`, from shortly before it goes on
// air, unless it was read since.
function isDue({ setId, read }: Track, now: number, airings: readonly Airing[] = []): boolean {
  if (!read) return true
  if (read.state === null || read.error !== null) return read.attemptedAt.getTime() <= now - RETRY_AFTER_MS
  const readAt = read.readAt!.getTime()
  return (
    readAt <= now - READ_AGAIN_AFTER_MS ||
    airings.some(({ entry, startsAt }) => entry.setId === setId && startsAt <= now + CHECK_BEFORE_AIR_MS && readAt < startsAt - CHECK_BEFORE_AIR_MS)
  )
}

// The tracks of `entries`, the rotation's sets, that are due to be read at `now`, `saved` being what's kept of what's on
// air, in the order they're read: that of the set `first`, if it's given, of the set on air, and of the next one, then
// those that were never read through their link, in the order of `entries`, then those tried the longest ago. A track
// whose reads keep failing is one of the latter, so that it doesn't keep the others from being read.
function dueTracks(entries: readonly RotationEntry[], saved: Rotation['saved'], now: number, first?: string): Track[] {
  const airings: Airing[] = isOnAir(saved) ? [{ entry: saved, startsAt: saved.startedAt }, ...upcoming(entries, saved, { count: 1 })] : []
  const order = [first, ...airings.map(({ entry }) => entry.setId)]
  const rank = ({ setId, read }: Track) => (order.includes(setId) ? order.indexOf(setId) : (read?.attemptedAt.getTime() ?? order.length))
  return entries
    .filter(({ trackId }) => trackId !== null)
    .map(({ setId, set, read }): Track => ({ setId, trackId: set.soundcloudTrackId!, link: set.soundcloudTrackUrl!, read }))
    .filter((track) => isDue(track, now, airings))
    .sort((a, b) => rank(a) - rank(b))
}

type Options = {
  store: RotationStore
  soundcloud: SoundCloudApp
  log: FastifyBaseLogger
  now?: () => number
  // READS_PER_MINUTE, unless a test needs more, e.g. Infinity.
  readsPerMinute?: number
}

export function trackReads({ store, soundcloud, log, now = Date.now, readsPerMinute = READS_PER_MINUTE }: Options): TrackReads {
  const stopping = new AbortController()
  // The reads under way, by set and link, which reading the same set's track through the same link again shares.
  const underWay = new Map<string, Promise<void>>()
  let running: Promise<void> = Promise.resolve()
  // When the reads of the last minute started, and until when a 429 stops those of the rotation.
  let started: number[] = []
  let limitedUntil = 0

  const startedLastMinute = () => (started = started.filter((at) => at > now() - MINUTE_MS))
  // Whether another track of the rotation can be read for now.
  const canRead = () => now() >= limitedUntil && startedLastMinute().length < readsPerMinute

  async function read({ setId, trackId, link }: Track) {
    let outcome: ReadOutcome
    try {
      const read = await (await soundcloud.client()).readTrack(link, trackId, stopping.signal)
      if (read.problem) log.warn({ setId, trackId, problem: read.problem }, 'SoundCloud describes a track of a set unexpectedly')
      outcome = { read }
    } catch (error) {
      if (stopping.signal.aborted) return
      if (error instanceof SoundCloudStatusError && error.status === 429) limitedUntil = now() + MINUTE_MS
      outcome = { error: soundCloudError(error) }
      // A warning: it's read again a minute later at the earliest, while the radio goes on with what was read before.
      log.warn({ setId, trackId, ...soundCloudFailure(error) }, 'Failed to read the track of a set from SoundCloud')
    }
    await store.saveRead(setId, link, outcome, new Date(now()))
  }

  function readShared(track: Track): Promise<void> {
    const key = `${track.setId} ${track.link}`
    let reading = underWay.get(key)
    if (!reading) {
      startedLastMinute().push(now())
      reading = read(track)
        // Without the query's values, which have the link, and the secret of a private track.
        .catch((error: unknown) =>
          log.error({ err: withoutValues(error), setId: track.setId, trackId: track.trackId }, 'Failed to keep what was read of the track of a set'),
        )
        .finally(() => underWay.delete(key))
      underWay.set(key, reading)
    }
    return reading
  }

  // Reads the tracks of `entries` that are due (see `dueTracks`), a few at a time, while they can be read, that of `first`
  // even when they can't, unless it stops meanwhile.
  const readEntries = (entries: readonly RotationEntry[], saved: Rotation['saved'], first?: string) =>
    eachConcurrently(dueTracks(entries, saved, now(), first), CONCURRENT_READS, stopping.signal, async (track) => {
      if (track.setId === first || canRead()) await readShared(track)
    })

  const reads: TrackReads = {
    async readDue() {
      const { entries, saved } = await store.onAir(now())
      await readEntries(fromHead(entries, saved), saved)
    },

    async readChanged({ entries, saved }, ms) {
      const first = entries.find(({ skipped }) => skipped.every((reason) => reason === 'unread'))
      return within(readEntries(entries, saved, first?.setId), ms)
    },

    async readIfDue(track, ms) {
      if (stopping.signal.aborted || !isDue(track, now())) return
      return within(readShared(track), ms)
    },

    start() {
      running = (async () => {
        while (!stopping.signal.aborted) {
          await reads.readDue().catch((error: unknown) => log.error({ err: withoutValues(error) }, 'Failed to read the tracks of the rotation'))
          await pause(CHECK_INTERVAL_MS, stopping.signal)
        }
      })()
    },

    stop() {
      stopping.abort()
    },

    stopped: async () => {
      await running
      await Promise.all(underWay.values())
    },
  }
  return reads
}
