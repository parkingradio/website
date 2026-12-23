import type { Schema } from '../../api/client'
import { GENRES, genreName } from '../../artist-profile'
import type { GenreId } from '../../artist-profile'
import { formatSessionDate, setArtist, setEvent } from '../../player/radio'
import { setLabel } from '../../player/archive-playback'
import { hasEachWord, searchedWords } from '../../public-lists'
import { quebecDay } from '../../quebec-time'

// What Archives does with the recorded sets (see docs/design/client/archives.md): what it shows of them, what's searched,
// and their genres, for the filters. The page itself is archives.tsx.

export type PublicSet = Schema<'PublicSet'>

// What Archives asks `GET /api/sets` for: the recorded sets that aren't cancelled.
export const RECORDED_SETS = { recorded: true, cancelled: false }

export const SOUNDCLOUD_ACCOUNT_URL = 'https://soundcloud.com/parkingdotradio'

// How many genres the filters show at first, the most common, besides those selected.
export const FIRST_GENRES = 12

// E.g. "19 avril 2026", the set's session's day, as the player writes it.
export const dateOf = (set: PublicSet) => formatSessionDate(quebecDay(set.session.start))

// What screen readers name a link or a button of the set, e.g. "soundcloud : MIRO VELANE, samedi 26 septembre 2026".
export const linkLabel = (what: string, set: PublicSet) => setLabel(what, setArtist(set), set.session.start)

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

// Whether the set has each of `words` (see searchedWords) in its date, its artist, its event, if the page shows it, or
// its genres' names. In its date, a number has to be the whole day or year: "20" isn't found in "2026". The 1st is "1" or
// "1er".
function matches(set: PublicSet, words: string[]): boolean {
  const [day, month, year] = searchedWords(dateOf(set))
  const inDate = (word: string) => word === day || (word === '1er' && day === '1') || month.includes(word) || word === year
  return hasEachWord([setArtist(set), setEvent(set) ?? '', ...set.genres.map(genreName)], words.filter((word) => !inDate(word)))
}

// The sets of `sets` that have each of `words` (see matches), and that have any of `genres`, unless there are none.
export function filtered(sets: PublicSet[], words: string[], genres: ReadonlySet<GenreId>): PublicSet[] {
  return sets.filter((set) => (genres.size === 0 || set.genres.some((genre) => genres.has(genre))) && matches(set, words))
}
