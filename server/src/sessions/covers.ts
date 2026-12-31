import type { FastifyBaseLogger } from 'fastify'
import { and, eq, isNotNull, isNull, lte, or } from 'drizzle-orm'
import { errorMessage, withoutValues } from '../api/errors.js'
import { eachConcurrently, pause, within } from '../core/pause.js'
import type { Queryable } from '../db/connection.js'
import { sets, videoThumbnails } from '../db/schema.js'
import type { YouTube } from '../video/youtube.js'

// Checks whether YouTube has the thumbnails of sets' videos, which are their covers, and keeps its answers, by video (see
// "Covers" in docs/design/server/sessions.md): the videos a set is given, as it's saved, and every minute, those of the
// sets' videos without an answer, or whose answer is an hour old. A video's check under way is shared, e.g. by a set
// being saved and the minute's, so that it's only asked once at a time.

const CHECK_INTERVAL_MS = 60 * 1000
export const CHECK_AGAIN_AFTER_MS = 60 * 60 * 1000
// How many videos are checked at the same time.
const CONCURRENT_CHECKS = 4

export type CoversStore = {
  // The sets' videos that are due to be checked: those without an answer, or with one given at `answeredBy` or before.
  due(answeredBy: Date): Promise<string[]>
  // Keeps YouTube's answer about `videoId`'s thumbnail, given at `at`.
  save(videoId: string, found: boolean, at: Date): Promise<void>
}

export function coversStore(db: Queryable): CoversStore {
  return {
    async due(answeredBy) {
      const rows = await db
        .select({ videoId: sets.youtubeVideoId })
        .from(sets)
        .leftJoin(videoThumbnails, eq(videoThumbnails.videoId, sets.youtubeVideoId))
        .where(and(isNotNull(sets.youtubeVideoId), or(isNull(videoThumbnails.videoId), lte(videoThumbnails.checkedAt, answeredBy))))
      return rows.map(({ videoId }) => videoId!)
    },

    async save(videoId, found, at) {
      await db
        .insert(videoThumbnails)
        .values({ videoId, found, checkedAt: at })
        .onConflictDoUpdate({ target: videoThumbnails.videoId, set: { found, checkedAt: at } })
    },
  }
}

export type CoverChecks = {
  // Checks `videoIds`, e.g. those of sets being saved, or without them, the sets' videos that are due, and resolves once
  // every check has ended, or, with `ms`, after `ms` if that comes first: the checks that haven't ended by then go on,
  // and keep their answers once they do. Never fails.
  check(videoIds?: string[], ms?: number): Promise<void>
  // Checks the videos that are due, then every minute, until it stops.
  start(): void
  // Stops checking, and cuts short the checks under way.
  stop(): void
  // Once it's stopped, and the checks under way have ended.
  stopped(): Promise<void>
}

type Options = { store: CoversStore; youtube: Pick<YouTube, 'hasThumbnail'>; log: FastifyBaseLogger; now?: () => number }

export function coverChecks({ store, youtube, log, now = Date.now }: Options): CoverChecks {
  const stopping = new AbortController()
  // The checks under way, by video, each of which resolves to why YouTube couldn't tell, if it couldn't.
  const underWay = new Map<string, Promise<string | null>>()
  // The calls to `check` under way, which wait for their videos' checks.
  const runs = new Set<Promise<void>>()
  let running: Promise<void> = Promise.resolve()

  // Asks YouTube whether it has `videoId`'s thumbnail, and keeps its answer. When YouTube can't tell, e.g. when it can't
  // be reached, or answers otherwise than expected, which would mean that the way it answers has changed, the video keeps
  // its last answer.
  async function checkVideo(videoId: string): Promise<string | null> {
    let found: boolean
    try {
      found = await youtube.hasThumbnail(videoId, stopping.signal)
    } catch (error) {
      return stopping.signal.aborted ? null : `${videoId}: ${errorMessage(error)}`
    }
    await store
      .save(videoId, found, new Date(now()))
      .catch((error: unknown) => log.error({ err: withoutValues(error), videoId }, "Failed to keep YouTube's answer about a video's thumbnail"))
    return null
  }

  function checkShared(videoId: string): Promise<string | null> {
    let checking = underWay.get(videoId)
    if (!checking) {
      checking = checkVideo(videoId).finally(() => underWay.delete(videoId))
      underWay.set(videoId, checking)
    }
    return checking
  }

  // Checks `videoIds`, a few at a time, unless it stops meanwhile, and logs why YouTube couldn't tell about some of them,
  // once for all of them, as a warning, since they're checked again.
  async function checkAll(videoIds: string[]) {
    const failures: string[] = []
    await eachConcurrently(videoIds, CONCURRENT_CHECKS, stopping.signal, async (videoId) => {
      const failure = await checkShared(videoId)
      if (failure) failures.push(failure)
    })
    if (failures.length > 0) log.warn({ failed: failures.length, first: failures[0] }, "Failed to check whether YouTube has videos' thumbnails")
  }

  const checks: CoverChecks = {
    check(videoIds, ms) {
      const run = (videoIds ? Promise.resolve(videoIds) : store.due(new Date(now() - CHECK_AGAIN_AFTER_MS)))
        .then(checkAll)
        .catch((error: unknown) => log.error({ err: withoutValues(error) }, "Failed to check the thumbnails of sets' videos"))
        .finally(() => runs.delete(run))
      runs.add(run)
      return ms === undefined ? run : within(run, ms)
    },

    start() {
      running = (async () => {
        while (!stopping.signal.aborted) {
          await checks.check()
          await pause(CHECK_INTERVAL_MS, stopping.signal)
        }
      })()
    },

    stop() {
      stopping.abort()
    },

    stopped: async () => {
      await running
      await Promise.all(runs)
    },
  }
  return checks
}
