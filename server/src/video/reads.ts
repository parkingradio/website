import type { FastifyBaseLogger } from 'fastify'
import { DrizzleQueryError } from 'drizzle-orm'
import { errorMessage, withoutValues } from '../api/errors.js'
import { pause } from '../core/pause.js'
import { turns } from '../core/turns.js'
import type { GoogleLogin } from './google-login.js'
import { GoogleRefused, YouTubeTokenRefused, isQuotaUsedUp } from './google.js'
import type { SessionsStore } from '../sessions/store.js'
import { MAX_PENDING } from './youtube.js'
import type { Live, ScheduledLive, YouTube } from './youtube.js'

// What the server reads from YouTube on its own, through the channel's Google login: its live and scheduled lives, about
// every 30 seconds while a live is on or expected, or after a failure, and otherwise every 5 minutes, and right away when
// the login changes (see "Reading YouTube" in docs/design/server/video.md). It keeps what it read in memory. The same reads
// find out which of the sets' broadcasts have started, which are then saved as the sets' videos (see "Broadcasts" there).

export const READ_INTERVAL_MS = 30 * 1000
export const IDLE_READ_INTERVAL_MS = 5 * 60 * 1000
// How long after the last read that succeeded a read that fails still goes on with the live it found, rather than
// dropping it, so that a live that ends while YouTube can't be read doesn't hold the radio.
export const LIVE_KEPT_FOR_MS = 5 * 60 * 1000

// The live, null when none is detected, the scheduled lives, the soonest first, and why the last read failed, if it did.
export type VideoRead = { readonly live: Live | null; readonly scheduled: readonly ScheduledLive[]; readonly error: string | null }

export type VideoReads = {
  // What was read last, or null while the channel isn't connected. Only waits for the first read since the server started.
  current(): Promise<VideoRead | null>
  // The live, as it was read last, without waiting for anything: null until the first read.
  live(): Live | null
  // Reads YouTube once the login changed, with a read that starts after this is called, and resolves once it has ended.
  refresh(): Promise<void>
  // Reads YouTube, then again whenever it's due, which it checks about every 30 seconds, until it stops.
  start(): void
  // Stops reading, and cuts short the read under way.
  stop(): void
  // Once it's stopped, and the read under way has ended.
  stopped(): Promise<void>
}

type Options = {
  youtube: Pick<YouTube, 'uploads'>
  login: Pick<GoogleLogin, 'accessToken'>
  sessions: Pick<SessionsStore, 'pendingBroadcasts' | 'startBroadcasts'>
  log: FastifyBaseLogger
}

// The live that started last, if any.
function latest(lives: Live[]): Live | null {
  return lives.reduce<Live | null>((found, live) => (found && found.startedAt >= live.startedAt ? found : live), null)
}

export function videoReads({ youtube, login, sessions, log }: Options): VideoReads {
  const stopping = new AbortController()
  // Reads are made one at a time, so that what's kept is always what the last one that started found.
  const inTurn = turns()
  let running: Promise<void> = Promise.resolve()
  // Undefined until the first read has ended, and null while the channel isn't connected.
  let last: VideoRead | null | undefined
  // When the last read that succeeded started.
  let succeededAt = 0
  // The access token that YouTube refused last, which the login then replaces.
  let refused: string | undefined
  // Why the login doesn't work anymore, once it was logged, so that it's only logged again once it has worked, or changed,
  // or the reason has.
  let logged: string | null = null

  // Keeps what a read found, and logs a live that starts being detected, or stops.
  function keep(read: VideoRead | null) {
    const [before, after] = [last?.live, read?.live]
    last = read
    if (after?.id === before?.id) return
    if (before) log.info({ videoId: before.id, startedAt: before.startedAt.toISOString() }, 'The YouTube channel is no longer live')
    if (after) log.info({ videoId: after.id, startedAt: after.startedAt.toISOString() }, 'The YouTube channel is live')
  }

  // Saves that `started`, sets' broadcasts, have started. When that fails, they're still the sets' broadcasts, so the next
  // read finds them again.
  async function saveStarted(started: string[]) {
    try {
      for (const { given, ...broadcast } of await sessions.startBroadcasts(started)) {
        if (given) log.info(broadcast, "A set's broadcast has started, and is now its video")
        else log.warn(broadcast, "A set's broadcast has started, but the set, or another one, has a video already: it's taken off the set")
      }
    } catch (error) {
      log.error({ err: withoutValues(error) }, "Failed to save that sets' broadcasts have started")
    }
  }

  async function read() {
    const startedAt = Date.now()
    let token: string | undefined
    try {
      const access = await login.accessToken(refused, stopping.signal)
      if (!access) return keep(null)
      token = access.token
      const pending = await sessions.pendingBroadcasts(MAX_PENDING)
      const { lives, scheduled, started } = await youtube.uploads(token, access.uploadsPlaylistId, { pending, signal: stopping.signal })
      scheduled.sort((a, b) => a.scheduledStart.getTime() - b.scheduledStart.getTime())
      succeededAt = startedAt
      logged = null
      keep({ live: latest(lives), scheduled, error: null })
      if (started.length > 0) await saveStarted(started)
    } catch (error) {
      if (stopping.signal.aborted) return
      if (error instanceof YouTubeTokenRefused) refused = token
      const why = error instanceof DrizzleQueryError ? 'The database cannot be read right now' : errorMessage(error)
      // An error, so that someone is alerted right away, but only once: the reads that follow fail the same way.
      if (error instanceof GoogleRefused && logged !== why) {
        log.error(error, "The YouTube channel's Google login doesn't work anymore")
        logged = why
      }
      // A warning: it's read again 30 seconds later. The deployments' alarms count these messages (see
      // deployment/main/alerts.tf).
      log.warn({ err: withoutValues(error) }, isQuotaUsedUp(error) ? 'The YouTube quota is used up, so the lives cannot be read' : 'Failed to read YouTube')
      const live = startedAt - succeededAt >= LIVE_KEPT_FOR_MS ? null : (last?.live ?? null)
      keep({ live, scheduled: last?.scheduled ?? [], error: why })
    }
  }

  // Whether to read now, rather than at a later turn. While the channel isn't connected, it's always due, since a read then
  // only looks for its login.
  async function isDue(): Promise<boolean> {
    if (!last || last.live || last.scheduled.length > 0 || last.error !== null) return true
    // The last read succeeded, then.
    if (Date.now() - succeededAt >= IDLE_READ_INTERVAL_MS) return true
    // When the database can't be read, the read says so.
    return sessions.pendingBroadcasts(1).then((pending) => pending.length > 0, () => true)
  }

  return {
    async current() {
      // Shares the first read, if it's under way.
      if (last === undefined) await inTurn(async () => (last === undefined ? read() : undefined))
      return last ?? null
    },

    live() {
      return last?.live ?? null
    },

    refresh() {
      return inTurn(() => {
        logged = null
        return read()
      })
    },

    start() {
      running = (async () => {
        while (!stopping.signal.aborted) {
          await inTurn(async () => ((await isDue()) ? read() : undefined))
          await pause(READ_INTERVAL_MS, stopping.signal)
        }
      })()
    },

    stop() {
      stopping.abort()
    },

    async stopped() {
      await running
      await inTurn(async () => {})
    },
  }
}
