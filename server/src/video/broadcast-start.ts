import { after } from '../sessions/fields.js'
import type { StoredSet } from '../sessions/store.js'

// When a set's broadcast is scheduled to start, which is only what YouTube announces (see "Settings" in
// docs/design/server/video.md).

// How long after it's created a broadcast is scheduled at the soonest, since YouTube only takes a start in the future.
const SOONEST_START_MS = 60 * 1000

const FIVE_MINUTES_MS = 5 * 60 * 1000

// The start that the server suggests at `now` for the broadcast of the set at `position` among `sets`, those of a session
// that starts at `sessionStart`: once the sets before it have lasted, cancelled ones included, or, when that has passed,
// the first multiple of 5 minutes after `now`.
export function suggestedStart(sessionStart: Date, sets: Pick<StoredSet, 'durationMinutes'>[], position: number, now: Date): Date {
  const minutes = sets.slice(0, position).reduce((sum, { durationMinutes }) => sum + (durationMinutes ?? 0), 0)
  const planned = after(sessionStart, minutes)
  return planned > now ? planned : new Date((Math.floor(now.getTime() / FIVE_MINUTES_MS) + 1) * FIVE_MINUTES_MS)
}

// When a broadcast that's created at `now` is scheduled, for the start `asked`: the soonest it can be, once that has
// passed, or is closer.
export function scheduledStart(asked: Date, now: Date): Date {
  return new Date(Math.max(asked.getTime(), now.getTime() + SOONEST_START_MS))
}
