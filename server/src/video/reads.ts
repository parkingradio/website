import type { FastifyBaseLogger } from 'fastify'
import { DrizzleQueryError } from 'drizzle-orm'
import { errorMessage, withoutValues } from '../api/errors.js'
import { pause } from '../core/pause.js'
import { turns } from '../core/turns.js'
import type { GoogleLogin } from './google-login.js'
import { GoogleRefused } from './google.js'
import { YouTubeTokenRefused } from './youtube.js'
import type { Live, ScheduledLive, YouTube } from './youtube.js'

// What the server reads from YouTube on its own: the channel's live and scheduled lives, about every 30 seconds, through
// its Google login, and right away when that changes (see "Reading YouTube" in docs/design/server/video.md). It keeps what
// it read in memory.

export const READ_INTERVAL_MS = 30 * 1000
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
  // Reads YouTube, then about every 30 seconds, until it stops.
  start(): void
  // Stops reading, and cuts short the read under way.
  stop(): void
  // Once it's stopped, and the read under way has ended.
  stopped(): Promise<void>
}

type Options = { youtube: Pick<YouTube, 'uploads'>; login: Pick<GoogleLogin, 'accessToken'>; log: FastifyBaseLogger }

// The live that started last, if any.
function latest(lives: Live[]): Live | null {
  return lives.reduce<Live | null>((found, live) => (found && found.startedAt >= live.startedAt ? found : live), null)
}

export function videoReads({ youtube, login, log }: Options): VideoReads {
  const stopping = new AbortController()
  // Reads are made one at a time, so that what's kept is always what the last one that started found.
  const inTurn = turns()
  let running: Promise<void> = Promise.resolve()
  // Undefined until the first read has ended, and null while the channel isn't connected.
  let last: VideoRead | null | undefined
  let succeededAt = 0
  // The access token that YouTube refused last, which the login then replaces.
  let refused: string | undefined
  // Why the login doesn't work anymore, once it was logged, so that it's only logged again once it has worked, or changed.
  let logged: string | null = null

  // Keeps what a read found, and logs a live that starts being detected, or stops.
  function keep(read: VideoRead | null) {
    const [before, after] = [last?.live, read?.live]
    last = read
    if (after?.id === before?.id) return
    if (before) log.info({ videoId: before.id, startedAt: before.startedAt.toISOString() }, 'The YouTube channel is no longer live')
    if (after) log.info({ videoId: after.id, startedAt: after.startedAt.toISOString() }, 'The YouTube channel is live')
  }

  async function read() {
    const startedAt = Date.now()
    let token: string | undefined
    try {
      const access = await login.accessToken(refused, stopping.signal)
      if (!access) return keep(null)
      token = access.token
      const { lives, scheduled } = await youtube.uploads(token, access.uploadsPlaylistId, stopping.signal)
      scheduled.sort((a, b) => a.scheduledStart.getTime() - b.scheduledStart.getTime())
      succeededAt = startedAt
      logged = null
      keep({ live: latest(lives), scheduled, error: null })
    } catch (error) {
      if (stopping.signal.aborted) return
      if (error instanceof YouTubeTokenRefused) refused = token
      const why = error instanceof DrizzleQueryError ? "The channel's Google login cannot be loaded right now" : errorMessage(error)
      // An error, so that someone is alerted right away, but only once: the reads that follow fail the same way.
      if (error instanceof GoogleRefused && logged !== why) {
        log.error(error, "The YouTube channel's Google login doesn't work anymore")
        logged = why
      }
      // A warning: it's read again 30 seconds later. The deployments' alarms count this message, when it lasts (see
      // deployment/main/alerts.tf).
      log.warn({ err: withoutValues(error) }, 'Failed to read YouTube')
      const live = startedAt - succeededAt >= LIVE_KEPT_FOR_MS ? null : (last?.live ?? null)
      keep({ live, scheduled: last?.scheduled ?? [], error: why })
    }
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
          await inTurn(read)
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
