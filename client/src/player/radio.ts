import type { Schema } from '../api/client'
import { quebecDayAndTime } from '../quebec-time'

// The set on air, and when it started, as the player plays and shows it, as `onAirSet` makes it: its track, by the set's
// id, with who played it, its event, if any, the day of its session, "YYYY-MM-DD", its length, and its video on YouTube,
// if it has one, with where the track starts in it, which the home page shows as the radio's picture.
export type OnAir = {
  track: { id: string; artist: string; event: string | null; date: string; durationMs: number; video: SetVideo | null }
  startedAt: string
}

// A set's video on YouTube, by its id, and where its track starts in it, in milliseconds (see `youtubeVideoOffsetMs` in
// docs/design/server/sessions.md).
export type SetVideo = { id: string; offsetMs: number }

// What the radio is doing, as far as the page knows (see docs/design/client/player.md).
export type RadioState = { kind: 'loading' } | { kind: 'off-air' } | { kind: 'on-air'; onAir: OnAir }

/** Whether `a` and `b` are the same set from the same start, e.g. in two answers of the server. */
export function sameSet(a: OnAir | null, b: OnAir | null): boolean {
  return a !== null && b !== null && a.track.id === b.track.id && a.startedAt === b.startedAt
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
  const video = set.youtubeVideo && { id: set.youtubeVideo.id, offsetMs: set.youtubeVideoOffsetMs }
  return { track: { id: set.id, artist: setArtist(set), event: session.takeover ? session.title : null, date, durationMs, video }, startedAt }
}

/** Where `onAir`'s track is at `now` (in milliseconds since the epoch), in seconds from its start. */
export function positionAt(onAir: OnAir, now: number): number {
  return Math.max(0, (now - Date.parse(onAir.startedAt)) / 1000)
}

/** Where `onAir`'s video is at `now`, as the radio's picture shows it: where its track is, plus its offset, in seconds. */
export function videoPositionAt(onAir: OnAir, now: number): number | null {
  const { video } = onAir.track
  return video && (now - Date.parse(onAir.startedAt) + video.offsetMs) / 1000
}

/** How long until `onAir`'s track ends at `now`, in milliseconds: then, what's on air next has to be asked for. */
export function untilEnd(onAir: OnAir, now: number): number {
  return Math.max(0, Date.parse(onAir.startedAt) + onAir.track.durationMs - now)
}

// Sessions are days, "YYYY-MM-DD", which are read as midnight UTC: they're formatted in UTC to stay the same day.
const sessionDate = new Intl.DateTimeFormat('fr-CA', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

/** E.g. "rediffusion · 19 avril 2026". */
export function rediffusion(track: OnAir['track']): string {
  return `rediffusion · ${sessionDate.format(new Date(track.date))}`
}
