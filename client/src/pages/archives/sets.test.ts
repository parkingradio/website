import { describe, expect, it } from 'vitest'
import { searchedWords } from '../../public-lists'
import { recordedSet } from '../../test-utils'
import { FIRST_GENRES, dateOf, filtered, genresOf, linkLabel, shownGenres } from './sets'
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
    // In August in Québec, and in September in UTC.
    recordedSet('cyan', ['Cyan'], '2026-08-31T23:30:00-04:00', { genres: ['techno'] }),
  ]
  const search = (text: string) => ids(filtered(sets, searchedWords(text), new Set()))

  it("searches each word in the artist, the event, the genres' names and the date, whatever their case and accents", () => {
    expect(search('soeurs')).toEqual(['soeurs'])
    expect(search('ECUME')).toEqual(['ecume'])
    expect(search('haute rive brume')).toEqual(['soeurs'])
    expect(search('elec')).toEqual(['soeurs'])
    expect(search('aout')).toEqual(['ecume', 'cyan'])
    expect(search('aout techno')).toEqual(['cyan'])
    expect(search('   ')).toEqual(['soeurs', 'ecume', 'cyan'])
  })

  it("finds a number in the date only as its whole day or year, the day in Québec, and anywhere in the rest", () => {
    const dated = [
      recordedSet('the 20th', ['Aurore'], '2026-11-20T20:00:00-05:00'),
      recordedSet('the 10th', ['LUMEN 9'], '2026-11-10T20:00:00-05:00'),
      recordedSet('the 1st', ['Brume'], '2026-11-01T20:00:00-05:00'),
      // November 1 in UTC.
      recordedSet('the 31st', ['Cyan'], '2026-10-31T23:30:00-04:00'),
    ]
    const search = (text: string) => ids(filtered(dated, searchedWords(text), new Set()))
    expect(search('20 novembre')).toEqual(['the 20th'])
    expect(search('20 nov 2026')).toEqual(['the 20th'])
    expect(search('1 novembre')).toEqual(['the 1st'])
    expect(search('1er novembre')).toEqual(['the 1st'])
    expect(search('31 octobre')).toEqual(['the 31st'])
    expect(search('novembre 2026')).toEqual(['the 20th', 'the 10th', 'the 1st'])
    expect(search('novembre 2025')).toEqual([])
    expect(search('202')).toEqual([])
    expect(search('9')).toEqual(['the 10th'])
  })

  it("doesn't search what isn't shown: the title of a session that isn't a takeover", () => {
    expect(search('guest')).toEqual([])
  })

  it('keeps the sets with any of the genres that have what is searched', () => {
    expect(ids(filtered(sets, [], new Set(['house', 'techno'])))).toEqual(['ecume', 'cyan'])
    expect(ids(filtered(sets, searchedWords('cyan'), new Set(['house', 'techno'])))).toEqual(['cyan'])
  })
})
