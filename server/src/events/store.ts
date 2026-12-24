import { and, eq, exists, gte, inArray, isNotNull, lt, not, sql } from 'drizzle-orm'
import type { AnyColumn, SQL } from 'drizzle-orm'
import { RECENT_PAST_EVENTS } from '../api/formats.js'
import { keyNamed } from '../artists/keys.js'
import type { Queryable } from '../db/connection.js'
import { collectiveMembers, sessions, setPerformers, sets } from '../db/schema.js'
import { isUuid } from '../db/uuid.js'
import { endsAfter, hasEnded, lockSessions, sessionsWhere, setsWhere } from '../sessions/store.js'
import type { SetsFilter, StoredSession, StoredSetWithSession } from '../sessions/store.js'
import { weeksPicks } from './weekly-staff-picks.js'

// What's public: the events, which are the announced sessions, their sets, which are public on their own too, except the
// unlisted ones, and the artists and collectives they make public (see docs/design/server/events.md, and "Public
// profiles" in artists.md and collectives.md).

// Whether a session is an event.
export const isEvent = eq(sessions.announced, true)

// Whether a set, joined with its session, is a public set, i.e. public on its own, with its recording.
export const isPublicSet = and(isEvent, eq(sets.unlisted, false))!

// Whether the collective whose id is `collectiveId` is public: it has a takeover that's an event.
export function isPublicCollective(db: Queryable, collectiveId: AnyColumn): SQL {
  return exists(
    db
      .select({ id: sessions.id })
      .from(sessions)
      .where(and(eq(sessions.takeoverId, collectiveId), isEvent)),
  )
}

// Whether the artist whose id is `artistId` is public: they're a performer of a set of an event, whatever its status, or
// a member of a public collective.
export function isPublicArtist(db: Queryable, artistId: AnyColumn): SQL {
  const performer = db
    .select({ id: setPerformers.setId })
    .from(setPerformers)
    .innerJoin(sets, eq(sets.id, setPerformers.setId))
    .innerJoin(sessions, eq(sessions.id, sets.sessionId))
    .where(and(eq(setPerformers.artistId, artistId), isEvent))
  const member = db
    .select({ id: collectiveMembers.collectiveId })
    .from(collectiveMembers)
    .where(and(eq(collectiveMembers.artistId, artistId), isPublicCollective(db, collectiveMembers.collectiveId)))
  return sql`(${exists(performer)} or ${exists(member)})`
}

// The events, as sessions, with their sets, and their sets on their own. Upcoming and past are worked out from `now`, the
// time of the request.
export type EventsStore = {
  // Those that start at or after `from` and before `to`, when they're given, split into those whose end hasn't passed,
  // the soonest first, and those whose end has, the most recent first: only the RECENT_PAST_EVENTS most recent without
  // `from` and `to`. Sessions that start at the same time, all of them but one at most cancelled, are then ordered by
  // when they were added, so that the order doesn't change from one request to the next: the first added first among
  // the upcoming ones, and last among the past ones.
  list(range: { from?: Date; to?: Date; now: Date }): Promise<{ upcoming: StoredSession[]; past: StoredSession[] }>
  // The events of the calendar feed, those that end after `since`, a year back, in any order.
  feed(since: Date): Promise<StoredSession[]>
  // The key of the flyer named `name` (see `photoName` in artists/keys.ts) that an event has, or null when none has it.
  getFlyer(name: string): Promise<string | null>
  // The public sets that match `filter` (see `setsWhere` in sessions/store.ts), each with its event, the most recent event
  // first.
  sets(filter: Omit<SetsFilter, 'statuses' | 'unlisted'>): Promise<StoredSetWithSession[]>
  // The set, with its event, or null when it isn't a public set.
  getSet(id: string): Promise<StoredSetWithSession | null>
  // The week's staff picks, each with its event, in the order of `sets`. Those that join them are kept, with when they
  // did. `now` is the clock, read again once nothing else can change them.
  weeklyStaffPicks(now?: () => Date): Promise<StoredSetWithSession[]>
}

// The staff picks that the public can be shown, in the order of `sets`: every one that's public, isn't cancelled, and has
// both a track and a video.
const showablePicks = (db: Queryable) =>
  setsWhere(db, { staffPick: true, cancelled: false }, and(isPublicSet, isNotNull(sets.soundcloudTrackId), isNotNull(sets.youtubeVideoId)))

export function eventsStore(db: Queryable): EventsStore {
  return {
    async list({ from, to, now }) {
      const inRange = and(isEvent, from && gte(sessions.startAt, from), to && lt(sessions.startAt, to))
      const ended = hasEnded(now)
      const [upcoming, past] = await Promise.all([
        sessionsWhere(db, and(inRange, not(ended))),
        sessionsWhere(db, and(inRange, ended), from || to ? undefined : RECENT_PAST_EVENTS),
      ])
      // sessionsWhere gives every upcoming one, the most recent first: reversed, they're the soonest first.
      return { upcoming: upcoming.toReversed(), past }
    },

    feed: (since) => sessionsWhere(db, and(isEvent, endsAfter(since))),

    getFlyer: (name) => keyNamed(db, sessions.flyerKey, 'sessions', name, isEvent),

    sets: (filter) => setsWhere(db, filter, isPublicSet),

    async getSet(id) {
      if (!isUuid(id)) return null
      return (await setsWhere(db, {}, and(isPublicSet, eq(sets.id, id))))[0] ?? null
    },

    async weeklyStaffPicks(now = () => new Date()) {
      const { picks, joining } = weeksPicks(await showablePicks(db), now())
      if (joining.length === 0) return picks
      // They're only chosen under the lock, from what's read then, about once a week.
      return db.transaction(async (tx) => {
        await lockSessions(tx)
        const at = now()
        const { picks, joining } = weeksPicks(await showablePicks(tx), at)
        if (joining.length > 0) {
          await tx
            .update(sets)
            .set({ staffPickShownAt: at })
            .where(inArray(sets.id, joining.map(({ set }) => set.id)))
        }
        return picks
      })
    },
  }
}
