import { addDays, dayStart, quebecDay } from '../api/formats.js'
import type { StoredSet } from '../sessions/store.js'

// Which staff picks the public is shown each week, whatever they're kept in (see "The week's staff picks" in
// docs/design/server/events.md).

// How many are shown at a time.
export const WEEKS_PICKS = 8

// When the week that `now` is in started: Monday at 0:00, in Québec.
export function weekStart(now: Date): Date {
  const today = quebecDay(now)
  // From 0, for Monday, to 6.
  const weekday = (new Date(today).getUTCDay() + 6) % 7
  return dayStart(addDays(today, -weekday))
}

type StaffPick = { set: Pick<StoredSet, 'id' | 'staffPickShownAt'> }

// When a staff pick last joined a week's, in milliseconds since the epoch, or 0, before any other, when it never did.
const lastShown = ({ set }: StaffPick) => set.staffPickShownAt?.getTime() ?? 0

// The week's staff picks at `now`, among those that can be shown, `showable`, and in their order: those that joined the
// week's already, and, when there are fewer than WEEKS_PICKS, those `joining` them now, the next in line. `random` breaks
// the ties, like Math.random.
export function weeksPicks<P extends StaffPick>(showable: readonly P[], now: Date, random: () => number = Math.random): { picks: P[]; joining: P[] } {
  const start = weekStart(now).getTime()
  // One that couldn't be shown for a while takes its place back from the last that joined, as there can then be more than
  // WEEKS_PICKS. Those that joined together stay in the same order from one request to the next.
  const joined = showable
    .filter((pick) => lastShown(pick) >= start)
    .sort((a, b) => lastShown(a) - lastShown(b) || (a.set.id < b.set.id ? -1 : 1))
    .slice(0, WEEKS_PICKS)
  const joining = showable
    .filter((pick) => lastShown(pick) < start)
    .map((pick) => ({ pick, tie: random() }))
    .sort((a, b) => lastShown(a.pick) - lastShown(b.pick) || a.tie - b.tie)
    .slice(0, WEEKS_PICKS - joined.length)
    .map(({ pick }) => pick)
  const picks = new Set([...joined, ...joining])
  return { picks: showable.filter((pick) => picks.has(pick)), joining }
}
