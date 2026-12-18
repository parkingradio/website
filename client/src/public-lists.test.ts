import { describe, expect, it } from 'vitest'
import { byMonth, hasEachWord, plural, searchedWords } from './public-lists'

describe('searchedWords', () => {
  it('gives the words as they are compared, and none for a search of only spaces or punctuation', () => {
    expect(searchedWords('  Clémentine  BRÛLÉE ')).toEqual(['clementine', 'brulee'])
    expect(searchedWords("Côte-d'Ivoire")).toEqual(['cote', 'd', 'ivoire'])
    expect(searchedWords('   ')).toEqual([])
    expect(searchedWords(' - . ')).toEqual([])
  })
})

describe('hasEachWord', () => {
  it('finds each word in one of the fields, on its own or in a longer word, whatever their case and accents', () => {
    expect(hasEachWord(['Clémentine Brûlée', 'GUEST MIXES'], searchedWords('mixes brul'))).toBe(true)
    expect(hasEachWord(['LES SŒURS TAKEOVER'], searchedWords('soeurs'))).toBe(true)
    expect(hasEachWord(['Clémentine Brûlée', 'GUEST MIXES'], searchedWords('mixes ondine'))).toBe(false)
    expect(hasEachWord(['anything'], [])).toBe(true)
  })
})

describe('plural', () => {
  it('adds an s from 2 on', () => {
    expect([0, 1, 2].map((count) => plural(count, 'set'))).toEqual(['0 set', '1 set', '2 sets'])
  })
})

describe('byMonth', () => {
  it('groups the items by the month of their start in Québec, in their order, marking the first of each day', () => {
    const items = [
      { id: 'a', start: '2026-10-30T13:00:00-04:00' },
      { id: 'b', start: '2026-10-30T18:00:00-04:00' },
      // 23 h 30 on October 31 in Québec, which is November 1 in UTC.
      { id: 'c', start: '2026-10-31T23:30:00-04:00' },
      { id: 'd', start: '2026-11-02T18:00:00-05:00' },
    ]
    expect(byMonth(items, (item) => item.start).map(({ month, lines }) => [month, lines.map(({ item, firstOfDay }) => [item.id, firstOfDay])])).toEqual([
      ['octobre 2026', [['a', true], ['b', false], ['c', true]]],
      ['novembre 2026', [['d', true]]],
    ])
  })
})
