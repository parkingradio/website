import type { FastifyBaseLogger } from 'fastify'
import { withoutValues } from '../api/errors.js'
import { pause, within } from '../core/pause.js'
import { soundCloudError, soundCloudFailure } from './soundcloud-app.js'
import type { SoundCloudApp } from './soundcloud-app.js'
import { MAX_TRACKS_AT_ONCE } from './soundcloud.js'
import type { TrackRead } from './soundcloud.js'
import type { ReadOutcome, RotationStore, StoredTrackRead } from './rotation-store.js'

// Reads the tracks of sets from SoundCloud, and keeps what it read (see "Reading the tracks" in
// docs/design/server/radio.md): the rotation's, all together, every minute and when it's changed, and a set's on its own,
// when it's asked for before it's added to the rotation, or when its stream is asked for.

// How long after a read of the rotation ends the next one starts. A failure to get a token is kept as long (see
// soundcloud.ts), so that each read asks for one again.
export const READ_EVERY_MS = 60 * 1000
export const RETRY_AFTER_MS = 60 * 1000
export const READ_AGAIN_AFTER_MS = 60 * 60 * 1000
// How many of the tracks that SoundCloud leaves out are asked for on their own each time the rotation is read, out of the
// 100 requests a minute that SoundCloud allows.
export const MAX_CONFIRMED = 10
// While reading the rotation gives the same of a track, that it was read is only kept this often, under
// READ_AGAIN_AFTER_MS, so that its stream being asked for doesn't have it read on its own.
export const KEPT_AGAIN_AFTER_MS = 30 * 60 * 1000

export type TrackReads = {
  // Reads the tracks of the rotation, and resolves once that has ended, whether it failed or not.
  readRotation(): Promise<void>
  // Reads `track` on its own if it's due, e.g. that of a set that can be added to the rotation, or of a public set whose
  // stream is asked for, and resolves once the read has ended, or after `ms` if that comes first: the read then goes on,
  // and what it reads is kept.
  readIfDue(track: Track, ms: number): Promise<void>
  // Reads the tracks of the rotation, then again and again, until it stops.
  start(): void
  // Stops reading, and cuts short the reads under way.
  stop(): void
  // Once it's stopped, and the reads under way have ended.
  stopped(): Promise<void>
}

// The track of the set `setId`, and what was read of it, if anything.
export type Track = { setId: string; trackId: string; read: StoredTrackRead | null }

// Whether `track` is due to be read on its own at `now`: right away when it was never read, a minute after a read that
// failed, and an hour after one that didn't.
function isDue({ read }: Track, now: number): boolean {
  return !read || read.attemptedAt.getTime() <= now - (read.error === null ? READ_AGAIN_AFTER_MS : RETRY_AFTER_MS)
}

// Whether `read`, which the rotation's read got of `track` at `now`, has to be kept.
function isNews({ read: before }: Track, read: TrackRead, now: number): boolean {
  return (
    !before ||
    before.error !== null ||
    before.state !== read.state ||
    before.durationMs !== read.durationMs ||
    before.attemptedAt.getTime() <= now - KEPT_AGAIN_AFTER_MS
  )
}

type Options = { store: RotationStore; soundcloud: SoundCloudApp; log: FastifyBaseLogger; now?: () => number }

export function trackReads({ store, soundcloud, log, now = Date.now }: Options): TrackReads {
  const stopping = new AbortController()
  // The reads of a track on its own under way, by set and track, which reading it again shares.
  const underWay = new Map<string, Promise<void>>()
  // The reads of the rotation under way: each one asks SoundCloud on its own, so that one that follows a change has the
  // sets it added.
  const rotationReads = new Set<Promise<void>>()

  async function read(track: Track) {
    const { setId, trackId } = track
    let outcome: ReadOutcome
    try {
      const read = await (await soundcloud.client()).readTrack(trackId, stopping.signal)
      if (read.problem) log.warn({ setId, trackId, problem: read.problem }, 'SoundCloud describes a track of a set unexpectedly')
      outcome = { read }
    } catch (error) {
      if (stopping.signal.aborted) return
      outcome = { error: soundCloudError(error) }
      // A warning: it's read again later, while the radio goes on with what was read before.
      log.warn({ setId, trackId, ...soundCloudFailure(error) }, 'Failed to read the track of a set from SoundCloud')
    }
    await store.saveRead(track, outcome, new Date(now()))
  }

  function readShared(track: Track): Promise<void> {
    const key = `${track.setId} ${track.trackId}`
    let reading = underWay.get(key)
    if (!reading) {
      reading = read(track)
        .catch((error: unknown) =>
          log.error({ err: withoutValues(error), setId: track.setId, trackId: track.trackId }, 'Failed to keep what was read of the track of a set'),
        )
        .finally(() => underWay.delete(key))
      underWay.set(key, reading)
    }
    return reading
  }

  // Reads `tracks`, MAX_TRACKS_AT_ONCE at most, in one request, and returns those that SoundCloud left out, or none when the
  // request failed.
  async function readTogether(tracks: Track[]): Promise<Track[]> {
    let found: Map<string, TrackRead>
    try {
      found = await (await soundcloud.client()).readTracks(tracks.map(({ trackId }) => trackId), stopping.signal)
    } catch (failure) {
      if (stopping.signal.aborted) return []
      log.warn({ tracks: tracks.length, ...soundCloudFailure(failure) }, 'Failed to read the tracks of the rotation from SoundCloud')
      const error = soundCloudError(failure)
      for (const track of tracks) {
        // It doesn't count as asking for the track on its own, which the order they're asked for in goes by.
        if (track.read?.error !== error) await store.saveRead(track, { error }, track.read?.attemptedAt ?? new Date(now()))
      }
      return []
    }
    for (const track of tracks) {
      const read = found.get(track.trackId)
      if (read && isNews(track, read, now())) await store.saveRead(track, { read }, new Date(now()))
    }
    return tracks.filter(({ trackId }) => !found.has(trackId))
  }

  // Asks for the tracks of `leftOut`, which SoundCloud left out, on their own, in case its answer was incomplete, but those
  // already known not to be playable, which are read again as often as any track on its own. Those that were asked for the
  // longest ago go first, so that one that's left out each time can't keep the others from their turn.
  async function confirm(leftOut: Track[]) {
    const waiting = leftOut
      .filter((track) => (track.read?.state !== 'missing' && track.read?.state !== 'unexpected') || isDue(track, now()))
      .sort((a, b) => (a.read?.attemptedAt.getTime() ?? 0) - (b.read?.attemptedAt.getTime() ?? 0))
    if (waiting.length > MAX_CONFIRMED) log.warn({ leftOut: waiting.length }, 'SoundCloud left out many tracks of the rotation')
    await Promise.all(waiting.slice(0, MAX_CONFIRMED).map(readShared))
  }

  async function readAll() {
    const tracks = await store.tracks()
    const leftOut: Track[] = []
    for (let i = 0; i < tracks.length; i += MAX_TRACKS_AT_ONCE) leftOut.push(...(await readTogether(tracks.slice(i, i + MAX_TRACKS_AT_ONCE))))
    await confirm(leftOut)
  }

  const reads: TrackReads = {
    readRotation() {
      const reading = readAll()
        .catch((error: unknown) => log.error({ err: withoutValues(error) }, 'Failed to read the tracks of the rotation'))
        .finally(() => rotationReads.delete(reading))
      rotationReads.add(reading)
      return reading
    },

    async readIfDue(track, ms) {
      if (stopping.signal.aborted || !isDue(track, now())) return
      return within(readShared(track), ms)
    },

    start() {
      void (async () => {
        while (!stopping.signal.aborted) {
          await reads.readRotation()
          await pause(READ_EVERY_MS, stopping.signal)
        }
      })()
    },

    stop() {
      stopping.abort()
    },

    stopped: async () => {
      await Promise.all([...rotationReads, ...underWay.values()])
    },
  }
  return reads
}
