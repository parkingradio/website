import { describe, expect, it } from 'vitest'
import { searchedWords } from '../../public-lists'
import { recordedSet } from '../../test-utils'
import { FIRST_GENRES, dateOf, filtered, genresOf, linkLabel, monthsOf, shownGenres } from './sets'
import type { PublicSet } from './sets'

// What Archives does with the sets (see docs/design/client/archives.md), which archives.test.tsx shows.

const TAKEOVER = { title: 'HAUTE RIVE TAKEOVER', takeover: { id: 'haute-rive', name: 'Haute Rive' } }
const ids = (sets: PublicSet[]) => sets.map((set) => set.id)

describe('what is shown of a set', () => {
  it("gives the date as the player writes it, the session's day in Québec, and names its links and buttons after the set", () => {
    // 23 h 30 on October 31 in Québec, which is November 1 in UTC.
    const set = recordedSet('a', ['Écume', 'Brume'], '2026-10-31T23:30:00-04:00')
    expect(dateOf(set)).toBe('31 octobre 2026')
    expect(linkLabel('soundcloud', set)).toBe('soundcloud : Écume / Brume, samedi 31 octobre 2026')
  })
})

describe('monthsOf', () => {
  it('gives the months the sets are in, in Québec, the most recent first, with how many sets each has', () => {
    const sets = [
      recordedSet('a', ['A'], '2026-11-02T20:00:00-05:00'),
      recordedSet('b', ['B'], '2026-10-31T23:30:00-04:00'),
      recordedSet('c', ['C'], '2026-10-03T20:00:00-04:00'),
    ]
    expect(monthsOf(sets)).toEqual([
      { month: '2026-11', count: 1 },
      { month: '2026-10', count: 2 },
    ])
  })
})

describe('genresOf', () => {
  it('counts the sets of each genre they have, the most common first, then in the order of the list of genres', () => {
    const sets = [
      recordedSet('a', ['A'], '2026-10-03T20:00:00-04:00', { genres: ['techno', 'house'] }),
      recordedSet('b', ['B'], '2026-10-03T21:00:00-04:00', { genres: ['ambient', 'techno'] }),
      recordedSet('c', ['C'], '2026-10-03T22:00:00-04:00'),
    ]
    expect(genresOf(sets)).toEqual([
      { genre: 'techno', count: 2 },
      { genre: 'house', count: 1 },
      { genre: 'ambient', count: 1 },
    ])
  })
})

describe('shownGenres', () => {
  const genres = genresOf([recordedSet('a', ['A'], '2026-10-03T20:00:00-04:00', { genres: ['house', 'techno', 'ambient', 'jazz', 'rap', 'pop', 'punk', 'trap', 'acid', 'italo', 'disco', 'noise', 'bass', 'jungle'] })])
  const names = (shown: { genre: string }[]) => shown.map(({ genre }) => genre)

  it('shows the first ones, and those selected, with how many others there are', () => {
    expect(names(shownGenres(genres, new Set(), false).shown)).toEqual(names(genres.slice(0, FIRST_GENRES)))
    expect(shownGenres(genres, new Set(), false).others).toBe(2)
    const selected = shownGenres(genres, new Set([genres.at(-1)!.genre]), false)
    expect(names(selected.shown)).toEqual(names([...genres.slice(0, FIRST_GENRES), genres.at(-1)!]))
    expect(selected.others).toBe(1)
  })

  it('shows them all when asked', () => {
    expect(shownGenres(genres, new Set(), true)).toEqual({ shown: genres, others: 0 })
  })
})

describe('filtered', () => {
  const sets = [
    recordedSet('soeurs', ['Les Sœurs', 'Brume'], '2026-11-02T20:00:00-05:00', { genres: ['electro'], session: { id: 's', start: '2026-11-02T20:00:00-05:00', ...TAKEOVER } }),
    recordedSet('ecume', ['Écume'], '2026-08-15T20:00:00-04:00', { genres: ['ambient', 'house'] }),
    recordedSet('cyan', ['Cyan'], '2026-08-16T20:00:00-04:00', { genres: ['techno'] }),
  ]
  const search = (text: string) => ids(filtered(sets, searchedWords(text), null, new Set()))

  it("searches each word in the artist, the event, the genres' names and the month's, whatever their case and accents", () => {
    expect(search('soeurs')).toEqual(['soeurs'])
    expect(search('ECUME')).toEqual(['ecume'])
    expect(search('haute rive brume')).toEqual(['soeurs'])
    expect(search('elec')).toEqual(['soeurs'])
    expect(search('aout')).toEqual(['ecume', 'cyan'])
    expect(search('aout techno')).toEqual(['cyan'])
    expect(search('   ')).toEqual(['soeurs', 'ecume', 'cyan'])
  })

  it("doesn't search what isn't shown: the title of a session that isn't a takeover", () => {
    expect(search('guest')).toEqual([])
  })

  it('keeps the sets of the month, with any of the genres, that have what is searched', () => {
    expect(ids(filtered(sets, [], '2026-08', new Set()))).toEqual(['ecume', 'cyan'])
    expect(ids(filtered(sets, [], null, new Set(['house', 'techno'])))).toEqual(['ecume', 'cyan'])
    expect(ids(filtered(sets, [], '2026-11', new Set(['house'])))).toEqual([])
    expect(ids(filtered(sets, searchedWords('cyan'), '2026-08', new Set(['house', 'techno'])))).toEqual(['cyan'])
  })
})
