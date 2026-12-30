import type { FastifyBaseLogger } from 'fastify'
import { withoutValues } from '../api/errors.js'
import { dayIn } from '../api/formats.js'
import { turns } from '../core/turns.js'
import type { Queryable } from '../db/connection.js'
import { youtubeQuota as table } from '../db/schema.js'

// The count of the units of the YouTube Data API's daily quota that the server's requests cost (see "The quota" in
// docs/design/server/video.md). It's kept in memory, and saved with each request, without the request waiting for it.

// The quota is renewed at midnight there, whatever Québec's time is then.
const PACIFIC_TIME = 'America/Los_Angeles'

// The units used on a day, "YYYY-MM-DD", in Pacific Time.
export type QuotaUse = { day: string; used: number }

export type YouTubeQuotaStore = {
  // What was saved last, or null when nothing was.
  load(): Promise<QuotaUse | null>
  save(use: QuotaUse): Promise<void>
}

export function youtubeQuotaStore(db: Queryable): YouTubeQuotaStore {
  return {
    async load() {
      const [row] = await db.select({ day: table.day, used: table.used }).from(table)
      return row ?? null
    },

    async save(use) {
      await db.insert(table).values(use).onConflictDoUpdate({ target: table.id, set: use })
    },
  }
}

export type YouTubeQuota = {
  // Reads what was saved before the server started, which has to be done once, before any request is counted.
  load(): Promise<void>
  // Counts a request that's about to be sent. It never throws, and doesn't wait for the count to be saved.
  count(): void
  // Once what was counted is saved, or that has failed. Doesn't use the database when it's all saved already.
  saved(): Promise<void>
}

export function youtubeQuota({ store, log, now = Date.now }: { store: YouTubeQuotaStore; log: FastifyBaseLogger; now?: () => number }): YouTubeQuota {
  // Saves are made one at a time, so that the last one has the latest count.
  const inTurn = turns()
  // The use of the last day that a request was counted, or null when none ever was.
  let last: QuotaUse | null = null
  let unsaved = false

  async function save() {
    if (!last || !unsaved) return
    unsaved = false
    try {
      await store.save(last)
    } catch (error) {
      unsaved = true
      // A warning: the next request's save has it too.
      log.warn({ err: withoutValues(error) }, 'Failed to save the use of the YouTube quota')
    }
  }

  return {
    async load() {
      last = await store.load()
    },

    count() {
      const day = dayIn(PACIFIC_TIME, now())
      if (last?.day !== day) {
        if (last) log.info(last, "A day's use of the YouTube quota, in units")
        last = { day, used: 0 }
      }
      // What each request that the server sends costs: https://developers.google.com/youtube/v3/determine_quota_cost.
      last = { day, used: last.used + 1 }
      unsaved = true
      void inTurn(save)
    },

    saved() {
      return inTurn(save)
    },
  }
}
