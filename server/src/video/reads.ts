import type { FastifyBaseLogger } from 'fastify'
import { errorMessage, withoutValues } from '../api/errors.js'
import { pause } from '../core/pause.js'
import type { YouTubeCredentials, YouTubeCredentialsStore } from './credentials.js'
import type { Live, ScheduledLive, YouTube } from './youtube.js'

// What the server reads from YouTube on its own: the video the site shows, and the channel's live and scheduled lives,
// about every 30 seconds, through the credentials entered last, which it loads before each read, and right away when
// they're entered (see "Reading YouTube" in docs/design/server/video.md). It keeps what it read in memory.

export const READ_INTERVAL_MS = 30 * 1000

// The video shown, or null when there's none.
export type ShownVideo = { id: string } | null

// What was read through `credentials`: the video as last read successfully, undefined until a read succeeds, the live, null
// when none is detected, the scheduled lives, the soonest first, and why the last read failed, if it did.
export type VideoRead = {
  readonly credentials: YouTubeCredentials
  readonly video: ShownVideo | undefined
  readonly live: Live | null
  readonly scheduled: readonly ScheduledLive[]
  readonly error: string | null
}

export type VideoReads = {
  // What was read through the credentials entered last, as they were last loaded: null while none are entered, and
  // undefined until they've been loaded since the server started, which it tries first. While the first read through them
  // is under way, it waits for it.
  current(): Promise<VideoRead | null | undefined>
  // Takes in credentials that were just entered, and reads YouTube through them right away, resolving with what it read.
  entered(credentials: YouTubeCredentials): Promise<VideoRead>
  // Reads YouTube now through the credentials it has, if any, with a read that starts after this is called, and resolves
  // once it has ended.
  refresh(): Promise<void>
  // Loads the credentials and reads YouTube through them, then about every 30 seconds, until it stops.
  start(): void
  // Stops reading, and cuts short the read under way.
  stop(): void
  // Once it's stopped, and the read under way has ended.
  stopped(): Promise<void>
}

// What's read through a set of credentials, as it's kept, with the read under way, if any, and whether one has ended.
type Reader = { -readonly [Field in keyof VideoRead]: VideoRead[Field] } & { reading: Promise<void> | null; read: boolean }

type Options = { youtube: YouTube; credentials: YouTubeCredentialsStore; log: FastifyBaseLogger }

function sameCredentials(a: YouTubeCredentials, b: YouTubeCredentials): boolean {
  return a.channelId === b.channelId && a.apiKey === b.apiKey
}

// The live that started last, if any.
function latest(lives: Live[]): Live | null {
  return lives.reduce<Live | null>((found, live) => (found && found.startedAt >= live.startedAt ? found : live), null)
}

export function videoReads({ youtube, credentials: store, log }: Options): VideoReads {
  const stopping = new AbortController()
  // Undefined until the credentials have been loaded since the server started, and null while none are entered.
  let reader: Reader | null | undefined
  // The live that was logged as detected last, so that the logs say when one starts being detected, and when it stops.
  let detected: Live | null = null
  // The load and read under way, which requests share.
  let loading: Promise<void> | null = null
  let running: Promise<void> = Promise.resolve()

  // Logs a live that starts being detected, or stops, since the last time.
  function report() {
    const live = reader?.live ?? null
    if (live?.id === detected?.id) return
    if (detected) log.info({ videoId: detected.id, startedAt: detected.startedAt.toISOString() }, 'The YouTube channel is no longer live')
    if (live) log.info({ videoId: live.id, startedAt: live.startedAt.toISOString() }, 'The YouTube channel is live')
    detected = live
  }

  // Reads through `credentials` from now on. With another key for the same channel, what was read goes on until the new
  // key reads it, while with another channel, it starts over.
  function readThrough(credentials: YouTubeCredentials): Reader {
    const carried = reader?.credentials.channelId === credentials.channelId ? reader : null
    reader = { credentials, video: carried?.video, live: carried?.live ?? null, scheduled: carried?.scheduled ?? [], error: null, reading: null, read: false }
    report()
    return reader
  }

  // Reads YouTube through `through`'s credentials, sharing the read under way, if any.
  function read(through: Reader): Promise<void> {
    through.reading ??= (async () => {
      try {
        const { newest, lives, scheduled } = await youtube.uploads(through.credentials.apiKey, through.credentials.uploadsPlaylistId, stopping.signal)
        scheduled.sort((a, b) => a.scheduledStart.getTime() - b.scheduledStart.getTime())
        Object.assign(through, { video: newest === null ? null : { id: newest }, live: latest(lives), scheduled, error: null })
      } catch (error) {
        if (stopping.signal.aborted) return
        // YouTube's own errors never have the key (see youtube.ts).
        log.error(error, 'Failed to read YouTube')
        through.error = errorMessage(error)
      } finally {
        through.reading = null
        through.read = true
      }
      if (through === reader) report()
    })()
    return through.reading
  }

  // Loads the credentials, then reads YouTube through them. When they can't be loaded, it reads through those it has, if
  // any. Credentials loaded before newer ones were entered, by a load that was already under way, are ignored.
  async function loadAndRead() {
    let loaded: YouTubeCredentials | null
    try {
      loaded = await store.load()
    } catch (error) {
      log.error({ err: withoutValues(error) }, 'Failed to load the YouTube credentials from the database')
      if (reader) await read(reader)
      return
    }
    // Credentials can't be removed, so none are only taken in while none are known, rather than from a load that started
    // before they were entered.
    if (!loaded) {
      reader ??= null
      return
    }
    const through = !reader || (!sameCredentials(reader.credentials, loaded) && reader.credentials.updatedAt <= loaded.updatedAt) ? readThrough(loaded) : reader
    if (through.credentials.updatedAt < loaded.updatedAt) through.credentials = loaded
    await read(through)
  }

  function loadAndReadShared(): Promise<void> {
    loading ??= loadAndRead().finally(() => (loading = null))
    return loading
  }

  return {
    async current() {
      if (reader === undefined) await loadAndReadShared()
      const current = reader
      if (current && !current.read && current.reading) await current.reading
      return current
    },

    async entered(credentials) {
      const entered = readThrough(credentials)
      await read(entered)
      return entered
    },

    async refresh() {
      const current = reader
      if (!current) return
      // A read under way may have started before this was called.
      if (current.reading) await current.reading
      await read(current)
    },

    start() {
      running = (async () => {
        while (!stopping.signal.aborted) {
          await loadAndReadShared()
          await pause(READ_INTERVAL_MS, stopping.signal)
        }
      })()
    },

    stop() {
      stopping.abort()
    },

    async stopped() {
      await running
      await loading
      if (reader?.reading) await reader.reading
    },
  }
}
