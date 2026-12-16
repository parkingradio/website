import { normalize } from './normalize'
import { QUEBEC_TIME_ZONE, quebecDay } from './quebec-time'

// What the public pages that list things, Programmation and Archives, share: what's searched, counts, and grouping by
// month.

// The words searched for, as they're compared (see normalize), none for a search of only spaces.
export function searchedWords(search: string): string[] {
  return normalize(search).split(' ').filter(Boolean)
}

// Whether each of `words` is in one of `fields`, on its own or in a longer word, as they're compared (see normalize).
export function hasEachWord(fields: string[], words: string[]): boolean {
  const normalized = fields.map(normalize)
  return words.every((word) => normalized.some((field) => field.includes(word)))
}

// E.g. "1 passé" or "20 passés".
export const plural = (count: number, word: string) => `${count} ${word}${count > 1 ? 's' : ''}`

const monthFormat = new Intl.DateTimeFormat('fr-CA', { timeZone: QUEBEC_TIME_ZONE, month: 'long', year: 'numeric' })
const weekdayFormat = new Intl.DateTimeFormat('fr-CA', { timeZone: QUEBEC_TIME_ZONE, weekday: 'short' })

// E.g. "mer", the day of the week of `date` in Québec, without the dot Intl writes.
export const weekday = (date: Date) => weekdayFormat.format(date).replace('.', '')

// A month of a list, e.g. "octobre 2026", with its items, each with whether it's the first of its day, which shows the
// date.
export type Month<T> = { month: string; lines: { item: T; firstOfDay: boolean }[] }

// `items`, in their order, grouped by the month of their start (an instant, which `startOf` gives), in Québec.
export function byMonth<T>(items: T[], startOf: (item: T) => string): Month<T>[] {
  const months: Month<T>[] = []
  let previousDay: string | null = null
  for (const item of items) {
    const start = startOf(item)
    const month = monthFormat.format(new Date(start))
    const day = quebecDay(start)
    if (months.at(-1)?.month !== month) months.push({ month, lines: [] })
    months.at(-1)!.lines.push({ item, firstOfDay: day !== previousDay })
    previousDay = day
  }
  return months
}
