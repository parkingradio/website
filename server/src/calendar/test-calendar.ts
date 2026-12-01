import { vi } from 'vitest'
import type { Status } from '../sessions/fields.js'
import type { StoredSession } from '../sessions/store.js'
import { storedSession } from '../sessions/test-rows.js'
import type { CalendarFeedsStore, StoredFeed } from './feeds.js'
import type { FeedKind } from './fields.js'
import type { CalendarReads, FeedRead } from './reads.js'

// For the tests of the calendar's routes, with fake stores and reads.

export const TEAM = '6f1c3c8e-1b7a-4c1e-9d3f-2a1b0c9d8e7f'
export const STAYS = '0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d'
export const UNREAD = '1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e'
export const LOFT = '2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f'
export const BLOCKED = '3d4e5f6a-7b8c-4d9e-8f1a-2b3c4d5e6f7a'

export const feed = (id: string, name: string, link: string, createdAt: string, kind: FeedKind = 'unavailabilities'): StoredFeed => ({
  id,
  name,
  kind,
  link,
  createdBy: 'someone@example.com',
  createdAt: new Date(createdAt),
  updatedBy: null,
  updatedAt: null,
})

// The team's calendar, the guests' stays, titled by the platform they were booked on, and a feed that isn't read yet.
export const FEEDS: StoredFeed[] = [
  feed(TEAM, "Calendrier de l'équipe", 'https://example.com/team.ics', '2026-11-01T12:00:00Z'),
  feed(STAYS, 'Séjours', 'https://example.com/stays.ics', '2026-11-02T12:00:00Z'),
  feed(UNREAD, 'Autre', 'https://example.com/other.ics', '2026-11-03T12:00:00Z'),
]
// The time the loft's calendar keeps for sessions, from two feeds.
export const HOLDS_FEEDS: StoredFeed[] = [
  feed(LOFT, 'Loft', 'https://example.com/loft.ics', '2026-11-04T12:00:00Z', 'holds'),
  feed(BLOCKED, 'Bloqué', 'https://example.com/blocked.ics', '2026-11-05T12:00:00Z', 'holds'),
]

export const event = (start: string, end: string, title: string, wholeDay = false) => ({ start: new Date(start), end: new Date(end), wholeDay, title })

// The feeds `listed()` gives, and what was read from them, by their ids, in `kept()`.
export function fakeFeeds(listed: () => StoredFeed[], kept: () => Map<string, FeedRead>) {
  const feeds = { list: vi.fn(async () => listed()), withLink: vi.fn(), get: vi.fn(), add: vi.fn(), update: vi.fn(), remove: vi.fn() } satisfies CalendarFeedsStore
  const reads: CalendarReads = {
    of: vi.fn(({ id }: { id: string }) => kept().get(id)),
    read: vi.fn(),
    added: vi.fn(),
    changed: vi.fn(),
    removed: vi.fn(),
    refresh: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    stopped: async () => {},
  }
  return { feeds, reads }
}

// A session, as the store keeps it, of guest mixes, not announced.
export function session(id: string, startAt: string | null, durationMinutes: number, status: Status = 'planned', createdAt = '2026-10-01T12:00:00Z'): StoredSession {
  return storedSession({ id, createdAt: new Date(createdAt), startAt: startAt === null ? null : new Date(startAt), durationMinutes, status, announced: false })
}

// Whether a session takes some of the time from `from` to `to`.
export const overlaps = (row: StoredSession, { from, to }: { from: Date; to: Date }) =>
  row.startAt !== null && row.startAt < to && row.startAt.getTime() + row.durationMinutes * 60_000 > from.getTime()
