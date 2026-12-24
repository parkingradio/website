import type { Schema } from '../api/client'
import { formatQuebecTime, quebecDayAndTime } from '../quebec-time'

// The set on air, and when it started, as the player plays and shows it, as `onAirSet` makes it: its track, by the set's
// id, with who played it, its event, if any, the day of its session, "YYYY-MM-DD", its length, its video on YouTube, if
// it has one, with where the track starts in it, which the home page shows as the radio's picture, and its cover, as the
// server gives it, which the home page shows while the picture doesn't.
export type OnAir = {
  track: { id: string; artist: string; event: string | null; date: string; durationMs: number; video: SetVideo | null; cover: string | null }
  startedAt: string
}

// A set's video on YouTube, by its id, and where its track starts in it, in milliseconds (see `youtubeVideoOffsetMs` in
// docs/design/server/sessions.md).
export type SetVideo = { id: string; offsetMs: number }

// The YouTube channel's live, as `GET /api/on-air` gives it: its video's id, its title on YouTube, and when it started.
// It's on the radio rather than the rotation while it lasts, and only heard from the radio's picture (see "Invariants"
// in docs/design/client/player.md).
export type Live = { kind: 'live'; id: string; title: string; startedAt: string }

// How many times in a row a stream that stops working is asked for again, e.g. because its URL expired, before the player
// gives up on it.
export const MAX_STREAM_RETRIES = 2

// What the radio plays: a set of the rotation, or the live.
export type Programme = OnAir | Live

export const isLive = (programme: Programme | null): programme is Live => programme !== null && 'kind' in programme

// What the radio is doing, as far as the page knows: during a live, the live, whatever the rotation does (see
// docs/design/client/player.md).
export type RadioState = { kind: 'loading' } | { kind: 'off-air' } | { kind: 'on-air'; onAir: OnAir } | { kind: 'live'; live: Live }

/** Whether `a` and `b` are the same set from the same start, e.g. in two answers of the server. */
export function sameSet(a: Programme | null, b: Programme | null): boolean {
  return a !== null && b !== null && !isLive(a) && !isLive(b) && a.track.id === b.track.id && a.startedAt === b.startedAt
}

/** The video on YouTube that `programme` shows, the radio's picture: the live's, or the set's, if it has one. */
export function videoOf(programme: Programme): string | null {
  return isLive(programme) ? programme.id : (programme.track.video?.id ?? null)
}

/** Whether `a` and `b` are the same live, e.g. in two answers of the server. */
export function sameLive(a: Programme | null, b: Programme | null): boolean {
  return isLive(a) && isLive(b) && a.id === b.id
}

/** The live, as `GET /api/on-air` gives it, as the player plays and shows it. */
export function onAirLive(live: Schema<'LiveVideo'>): Live {
  return { kind: 'live', ...live }
}

/** Who played a set of the rotation of sets: its performers, or its session's title when it has none anymore. */
export function setArtist(set: Schema<'PublicSet'>): string {
  return set.performers.map(({ name }) => name).join(' / ') || set.session.title
}

/** A set's video on YouTube, if it has one. */
export function setVideo(set: Schema<'PublicSet'>): SetVideo | null {
  return set.youtubeVideo && { id: set.youtubeVideo.id, offsetMs: set.youtubeVideoOffsetMs }
}

/** A set's event: its session's title, for a takeover only. */
export const setEvent = (set: Schema<'PublicSet'>): string | null => (set.session.takeover ? set.session.title : null)

/**
 * The rotation of sets from the set on air, as `GET /api/on-air` gives it, `current` then `upcoming`, as the player shows
 * them: each set from when it goes on air. Empty when the rotation is off air.
 */
export function onAirRotation({ current, upcoming }: Pick<Schema<'OnAirNow'>, 'current' | 'upcoming'>): OnAir[] {
  if (!current) return []
  return [onAirSet(current), ...upcoming.map(({ set, startsAt, durationMs }) => onAirSet({ set, startedAt: startsAt, durationMs }))]
}

/**
 * The set on air on the rotation of sets, as `GET /api/on-air` gives it, as the player plays and shows it: its artist,
 * its session's title as the event for a takeover only, and its session's day, in Québec time (see
 * docs/design/client/player.md).
 */
export function onAirSet({ set, startedAt, durationMs }: NonNullable<Schema<'OnAirNow'>['current']>): OnAir {
  const { session } = set
  const date = quebecDayAndTime(new Date(session.start)).day
  return { track: { id: set.id, artist: setArtist(set), event: setEvent(set), date, durationMs, video: setVideo(set), cover: set.cover }, startedAt }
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

/** A session's day, "YYYY-MM-DD", as the player writes it, e.g. "19 avril 2026". */
export const formatSessionDate = (day: string) => sessionDate.format(new Date(day))

/**
 * What the player's bar says of what the radio plays (see "The bar" in docs/design/client/player.md): its label, e.g.
 * "rediffusion", its name, the set's artist or the live's title, the set's event, if any, and what's said after the
 * waveform, e.g. the set's date, "19 avril 2026", or when the live started, "depuis 21 h 04", and what its waveform's
 * shape is drawn from, its `id`.
 */
export function described(programme: Programme): { id: string; label: string; name: string; event: string | null; meta: string } {
  if (isLive(programme)) {
    return { id: programme.id, label: 'live', name: programme.title, event: null, meta: `depuis ${formatQuebecTime(programme.startedAt)}` }
  }
  const { id, artist, event, date } = programme.track
  return { id, label: 'rediffusion', name: artist, event, meta: formatSessionDate(date) }
}
