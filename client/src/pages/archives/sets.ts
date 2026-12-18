import type { Schema } from '../../api/client'
import { GENRES, genreName } from '../../artist-profile'
import type { GenreId } from '../../artist-profile'
import { formatSessionDate, setArtist, setEvent } from '../../player/radio'
import { setLabel } from '../../player/archive-playback'
import { hasEachWord } from '../../public-lists'
import { formatMonth, monthOf, quebecDay } from '../../quebec-time'

// What Archives does with the recorded sets (see docs/design/client/archives.md): what it shows of them, what's searched,
// and their months and genres, for the filters. The page itself is archives.tsx.

export type PublicSet = Schema<'PublicSet'>

// What Archives asks `GET /api/sets` for: the recorded sets that aren't cancelled.
export const RECORDED_SETS = { recorded: true, cancelled: false }

export const SOUNDCLOUD_ACCOUNT_URL = 'https://soundcloud.com/parkingdotradio'

// How many genres the filters show at first, the most common, besides those selected.
export const FIRST_GENRES = 12

// The month of the set, "YYYY-MM", that of its session's day in Québec.
const monthOfSet = (set: PublicSet) => monthOf(quebecDay(set.session.start))

// E.g. "19 avril 2026", the set's session's day, as the player writes it.
export const dateOf = (set: PublicSet) => formatSessionDate(quebecDay(set.session.start))

// What screen readers name a link or a button of the set, e.g. "soundcloud : MIRO VELANE, samedi 26 septembre 2026".
export const linkLabel = (what: string, set: PublicSet) => setLabel(what, setArtist(set), set.session.start)

// The months that `sets` are in ("YYYY-MM"), the most recent first, with how many sets each has.
export function monthsOf(sets: PublicSet[]): { month: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const set of sets) {
    const month = monthOfSet(set)
    counts.set(month, (counts.get(month) ?? 0) + 1)
  }
  return [...counts].map(([month, count]) => ({ month, count })).sort((a, b) => b.month.localeCompare(a.month))
}

type GenreCount = { genre: GenreId; count: number }

// The genres that `sets` have, with how many sets have each, the most common first, and those that are as common in the
// order of GENRES.
export function genresOf(sets: PublicSet[]): GenreCount[] {
  return GENRES.map((genre) => ({ genre, count: sets.filter((set) => set.genres.includes(genre)).length }))
    .filter(({ count }) => count > 0)
    .sort((a, b) => b.count - a.count)
}

// The genres that the filters show of `genres` (see genresOf): all of them, or the FIRST_GENRES first ones and those
// `selected`, in the same order, with how many others there are.
export function shownGenres(genres: GenreCount[], selected: ReadonlySet<GenreId>, all: boolean): { shown: GenreCount[]; others: number } {
  if (all) return { shown: genres, others: 0 }
  const shown = genres.filter(({ genre }, index) => index < FIRST_GENRES || selected.has(genre))
  return { shown, others: genres.length - shown.length }
}

// What's searched of the set: its artist, its event, if the page shows it, its genres' names, and its month's, e.g.
// "août 2026".
function searchedFields(set: PublicSet): string[] {
  return [setArtist(set), setEvent(set) ?? '', ...set.genres.map(genreName), formatMonth(monthOfSet(set))]
}

// The sets of `sets` that have each of `words` (see searchedWords) in what's searched of them, that are of `month`, unless
// it's null, and that have any of `genres`, unless there are none.
export function filtered(sets: PublicSet[], words: string[], month: string | null, genres: ReadonlySet<GenreId>): PublicSet[] {
  return sets.filter(
    (set) =>
      (month === null || monthOfSet(set) === month) &&
      (genres.size === 0 || set.genres.some((genre) => genres.has(genre))) &&
      hasEachWord(searchedFields(set), words),
  )
}
