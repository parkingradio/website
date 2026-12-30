import type { FastifyBaseLogger } from 'fastify'
import { withoutValues } from '../api/errors.js'
import { addDays, dayIn, instantIn } from '../api/formats.js'
import { turns } from '../core/turns.js'
import type { Queryable } from '../db/connection.js'
import { youtubeQuota as table } from '../db/schema.js'
import { READ_INTERVAL_MS } from './reads.js'

// The count of the units of the YouTube Data API's daily quota that the server's requests cost (see "The quota" in
// docs/design/server/video.md), and what's left of it for the chat's relay. It's kept in memory, and saved with each
// request, without the request waiting for it.

// The quota is renewed at midnight there, whatever Québec's time is then.
const PACIFIC_TIME = 'America/Los_Angeles'

// The units YouTube gives a day, and what's set aside of them: for each hour until the renewal, what the reads of the lives
// cost at their most frequent, 2 units each time (see `uploads` in youtube.ts), and some for everything else, e.g. listing
// the channel's videos.
const HOUR_MS = 60 * 60 * 1000
const DAILY_UNITS = 10_000
const LIVES_UNITS_PER_HOUR = (2 * HOUR_MS) / READ_INTERVAL_MS
const OTHER_UNITS = 500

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
  // Counts a request that's about to be sent, which costs `units`. It never throws, and doesn't wait for the count to be
  // saved.
  count(units: number): void
  // The units that the chat's relay can still use now, below 0 once it's using what's set aside for the rest.
  spare(): number
  // When the quota is renewed next.
  renewal(): Date
  // Once what was counted is saved, or that has failed. Doesn't use the database when it's all saved already.
  saved(): Promise<void>
}

type Options = { store: YouTubeQuotaStore; log: FastifyBaseLogger; now?: () => number }

// The count, once what was saved before the server started is read, so that nothing can use it before. Fails when it can't
// be read.
export async function youtubeQuota({ store, log, now = Date.now }: Options): Promise<YouTubeQuota> {
  // Saves are made one at a time, so that the last one has the latest count.
  const inTurn = turns()
  // The use of the last day that a request was counted, or null when none ever was.
  let last = await store.load()
  let unsaved = false

  const today = () => dayIn(PACIFIC_TIME, now())
  const renewal = () => instantIn(PACIFIC_TIME, `${addDays(today(), 1)}T00:00`)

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
    count(units) {
      const day = today()
      if (last?.day !== day) {
        if (last) log.info(last, "A day's use of the YouTube quota, in units")
        last = { day, used: 0 }
      }
      last = { day, used: last.used + units }
      unsaved = true
      void inTurn(save)
    },

    spare() {
      const used = last?.day === today() ? last.used : 0
      const hoursLeft = (renewal().getTime() - now()) / HOUR_MS
      return DAILY_UNITS - OTHER_UNITS - used - LIVES_UNITS_PER_HOUR * hoursLeft
    },

    renewal,

    saved() {
      return inTurn(save)
    },
  }
}
