import type { Schema } from '../api/client'
import { quebecDayAndTime } from '../quebec-time'

// The set on air, and when it started, as the player plays and shows it: a track of the playlist, as `GET /api/radio`
// gives it, or a set of the rotation of sets, as `onAirSet` makes it.
export type OnAir = Schema<'Radio'>['current']

// What the radio is doing, as far as the page knows (see docs/design/client/player.md).
export type RadioState = { kind: 'loading' } | { kind: 'off-air' } | { kind: 'on-air'; onAir: OnAir }

/** Whether `a` and `b` are the same set from the same start, e.g. in two answers of the server. */
export function sameSet(a: OnAir | null, b: OnAir | null): boolean {
  return a !== null && b !== null && a.track.id === b.track.id && a.startedAt === b.startedAt
}

/** Whether `a` and `b` are the same set from the same start, shown the same. */
export function sameShown(a: OnAir, b: OnAir): boolean {
  const [x, y] = [a.track, b.track]
  return sameSet(a, b) && x.artist === y.artist && x.event === y.event && x.date === y.date && x.durationMs === y.durationMs
}

/** Who played a set of the rotation of sets: its performers, or its session's title when it has none anymore. */
export function setArtist(set: Schema<'OnAirSet'>): string {
  return set.performers.map(({ name }) => name).join(' / ') || set.session.title
}

/**
 * The set on air on the rotation of sets, as `GET /api/on-air` gives it, as the player plays and shows it: its artist,
 * its session's title as the event for a takeover only, and its session's day, in Québec time (see
 * docs/design/client/player.md).
 */
export function onAirSet({ set, startedAt, durationMs }: NonNullable<Schema<'OnAirNow'>['current']>): OnAir {
  const { session } = set
  const date = quebecDayAndTime(new Date(session.start)).day
  return { track: { id: set.id, artist: setArtist(set), event: session.takeover ? session.title : null, date, durationMs }, startedAt }
}

/** Where `onAir`'s track is at `now` (in milliseconds since the epoch), in seconds from its start. */
export function positionAt(onAir: OnAir, now: number): number {
  return Math.max(0, (now - Date.parse(onAir.startedAt)) / 1000)
}

/** How long until `onAir`'s track ends at `now`, in milliseconds: then, what's on air next has to be asked for. */
export function untilEnd(onAir: OnAir, now: number): number {
  return Math.max(0, Date.parse(onAir.startedAt) + onAir.track.durationMs - now)
}

// Sessions are days, "YYYY-MM-DD", which are read as midnight UTC: they're formatted in UTC to stay the same day.
const sessionDate = new Intl.DateTimeFormat('fr-CA', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

/** E.g. "rediffusion · 19 avril 2026", or just "rediffusion" for a set whose title has no date. */
export function rediffusion(track: Schema<'RadioTrack'>): string {
  return track.date ? `rediffusion · ${sessionDate.format(new Date(track.date))}` : 'rediffusion'
}
