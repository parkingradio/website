// Times in Québec, where the studio is, whatever the time zone of the browser: the admin pages show and take every date
// and time in Québec time (see docs/design/client/admin/layout.md), e.g. those of sessions and sets (see
// docs/design/client/admin/sessions.md), and the public pages show events' in Québec time too (see
// docs/design/client/programmation.md). Days in Québec are "YYYY-MM-DD", and months "YYYY-MM", which are only ever
// reckoned with as such, or as midnight UTC, never in the browser's time zone, e.g. for the grids of the months of the
// calendars (Calendrier's, and Programmation's). It imports nothing, so that the seed (e2e/seed.ts) can use it too.

export const QUEBEC_TIME_ZONE = 'America/Toronto'
const MINUTE_MS = 60 * 1000
const DAY_MS = 24 * 60 * MINUTE_MS

// A space that lines never break at, as French typography has it between a number and its unit, e.g. "21 h", and within
// a short day, e.g. "mer. 7 oct.", so that lines only break between times and days, and after "–" or "→", which stay
// with what comes before them (see "Dates, times and durations" in docs/design/client/architecture.md, and "Admin" in
// docs/design/client/admin/layout.md for short days).
export const NBSP = '\u00a0'

// `format`'s `format`, with non-breaking spaces (see `NBSP`).
export const unbroken = (format: Intl.DateTimeFormat) => (date: Date) => format.format(date).replaceAll(' ', NBSP)

// The en-CA locale writes days as YYYY-MM-DD.
const partsFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: QUEBEC_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

// The day and time it is in Québec at `instant`, as "YYYY-MM-DD" and "HH:MM". Years before 1000, which forms' date fields
// go through as a year is typed, e.g. 0002, are padded too, since Intl doesn't.
export function quebecDayAndTime(instant: Date): { day: string; time: string } {
  const parts: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {}
  for (const { type, value } of partsFormat.formatToParts(instant)) parts[type] = value
  return { day: `${parts.year!.padStart(4, '0')}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` }
}

// The day it is in Québec at `instant` (ISO 8601), as "YYYY-MM-DD".
export const quebecDay = (instant: string) => quebecDayAndTime(new Date(instant)).day

// The admin lists' search relies on the weekday, the day, the month and the year being next to each other, in that
// order, with the weekday and the month written out (see search in pages/admin/list.ts).
const longDayFormat = new Intl.DateTimeFormat('fr-CA', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: QUEBEC_TIME_ZONE })

// E.g. "samedi 14 novembre 2026", the day of `instant` (ISO 8601) in Québec.
export function formatLongQuebecDay(instant: string): string {
  return longDayFormat.format(new Date(instant))
}

// How many minutes Québec's clocks are ahead of UTC at the instant `ms`, e.g. -300 in winter.
function offsetAt(ms: number): number {
  const { day, time } = quebecDayAndTime(new Date(ms))
  return Math.round((Date.parse(`${day}T${time}:00Z`) - ms) / MINUTE_MS)
}

// The instant it is `time` ("HH:MM") on `day` ("YYYY-MM-DD") in Québec. When clocks fall back, a time happens twice, and
// it's the first of the two. When they spring forward, a time doesn't happen at all, and it's null, as it is for a day or
// a time that doesn't exist.
export function quebecInstant(day: string, time: string): Date | null {
  const wall = Date.parse(`${day}T${time}:00Z`)
  if (Number.isNaN(wall)) return null
  // Québec's offset at that time is the one it has a day before, or a day after, since clocks change at most once in
  // between. Each one is right if it gives back that day and time.
  const found = [offsetAt(wall - DAY_MS), offsetAt(wall + DAY_MS)]
    .map((offset) => wall - offset * MINUTE_MS)
    .filter((ms) => {
      const parts = quebecDayAndTime(new Date(ms))
      return parts.day === day && parts.time === time
    })
  return found.length > 0 ? new Date(Math.min(...found)) : null
}

// Every instant it's `time` ("HH:MM") on `day` ("YYYY-MM-DD") in Québec, in order: none when clocks skip it, or when it
// isn't a day and a time, and two when they show it twice, as they fall back.
export function quebecInstants(day: string, time: string): Date[] {
  const first = quebecInstant(day, time)
  if (!first) return []
  // When clocks fall back, they show a time again an hour after they first did.
  const again = new Date(first.getTime() + 60 * MINUTE_MS)
  const parts = quebecDayAndTime(again)
  return parts.day === day && parts.time === time ? [first, again] : [first]
}

// `instant` as the day and time in Québec, with Québec's offset from UTC then, e.g. "2026-11-14T21:00-05:00", to the minute.
export function quebecDateTime(instant: Date): string {
  const { day, time } = quebecDayAndTime(instant)
  const offset = offsetAt(Math.floor(instant.getTime() / MINUTE_MS) * MINUTE_MS)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${day}T${time}${offset < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`
}

// The day that's `days` days after `day` ("YYYY-MM-DD"), or before if it's negative, as "YYYY-MM-DD".
export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
}

// How many days `day` is after `from` (both "YYYY-MM-DD"), or before if it's negative.
export function daysBetween(from: string, day: string): number {
  return Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS)
}

// The month of `day` ("YYYY-MM-DD"), as "YYYY-MM".
export const monthOf = (day: string) => day.slice(0, 7)

// The month `months` months after `month` ("YYYY-MM"), or before if it's negative.
export function shiftMonth(month: string, months: number): string {
  const [year, number] = month.split('-').map(Number)
  const index = year * 12 + number - 1 + months
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`
}

// Days and months are formatted in UTC, as midnight UTC, to be the same wherever this runs.
const dayFormat = new Intl.DateTimeFormat('fr-CA', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const monthFormat = new Intl.DateTimeFormat('fr-CA', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const monthNameFormat = new Intl.DateTimeFormat('fr-CA', { month: 'long', timeZone: 'UTC' })

// E.g. "mercredi 7 octobre 2026", for `day` ("YYYY-MM-DD"). The admin lists' search relies on the weekday, the day, the
// month and the year being next to each other, in that order, with the weekday and the month written out (see search in
// pages/admin/list.ts).
export function formatDay(day: string): string {
  return dayFormat.format(new Date(day))
}

const shortDayFormat = unbroken(new Intl.DateTimeFormat('fr-CA', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }))

// E.g. "7 oct. 2026", for `day` ("YYYY-MM-DD"), with non-breaking spaces (see `NBSP`).
export function formatShortDay(day: string): string {
  return shortDayFormat(new Date(day))
}

const shortWeekdayFormat = new Intl.DateTimeFormat('fr-CA', { weekday: 'short', timeZone: QUEBEC_TIME_ZONE })

// E.g. "mer.", the day of the week it is in Québec at `instant` (ISO 8601, or a Date).
export function formatShortWeekday(instant: string | Date): string {
  return shortWeekdayFormat.format(new Date(instant))
}

// E.g. "novembre 2026", for `month` ("YYYY-MM").
export function formatMonth(month: string): string {
  return monthFormat.format(new Date(`${month}-01`))
}

// E.g. "novembre", for `month` ("YYYY-MM"), without its year.
export function formatMonthName(month: string): string {
  return monthNameFormat.format(new Date(`${month}-01`))
}

// The days of the week of a month's grid (see gridDays), from Sunday, as in Québec.
export const WEEKDAYS = ['dim', 'lun', 'mar', 'mer', 'jeu', 'ven', 'sam']

// 0 for Sunday, up to 6 for Saturday.
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay()

// The Sunday that the week of `day` ("YYYY-MM-DD") starts on, as in Québec.
export const startOfWeek = (day: string) => addDays(day, -weekday(day))

// The days of the grid of `month` ("YYYY-MM") in a calendar whose weeks start on Sunday, as in Québec: from the Sunday of
// its first week to the Saturday of its last, 4 to 6 weeks.
export function gridDays(month: string): string[] {
  const first = `${month}-01`
  const last = addDays(`${shiftMonth(month, 1)}-01`, -1)
  const from = startOfWeek(first)
  const to = addDays(startOfWeek(last), 6)
  return Array.from({ length: daysBetween(from, to) + 1 }, (_, i) => addDays(from, i))
}

// E.g. "21 h", or "21 h 30", for `minutes` (of a day, or of a duration), with non-breaking spaces between the number and
// its unit, as French typography has it.
export function hoursAndMinutes(minutes: number): string {
  return `${Math.floor(minutes / 60)}\u00a0h${minutes % 60 === 0 ? '' : `\u00a0${String(minutes % 60).padStart(2, '0')}`}`
}

// E.g. "45 min", "1 h 05 min" or "2 h 00 min": a duration that always ends in "min", so that it isn't read as a time of
// day next to one (see "Dates, times and durations" in docs/design/client/architecture.md).
export function formatMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  return `${hours > 0 ? `${hours}${NBSP}h${NBSP}${String(minutes % 60).padStart(2, '0')}` : minutes}${NBSP}min`
}

// A set's length, `ms`, e.g. "1 h 05 min", to the nearest minute (see `formatMinutes`).
export const formatLength = (ms: number) => formatMinutes(Math.round(ms / 60_000))

// E.g. "21 h", or "21 h 30", for a time of day, "HH:MM". Times are written this way rather than by Intl, whose French
// differs between browsers, e.g. "21:30" in Safari (see docs/design/client/architecture.md). The RA bookmarklet
// (public/ra-bookmarklet.js) and the server's application email (server/src/applications/emails.ts) have their own copy,
// which must be changed with it.
export function formatTime(time: string): string {
  const [hours, minutes] = time.split(':').map(Number)
  return hoursAndMinutes(hours * 60 + minutes)
}

// E.g. "21 h", or "0 h 05", the time it is in Québec at `instant` (ISO 8601, or in milliseconds since the epoch).
export function formatQuebecTime(instant: Date | string | number): string {
  return formatTime(quebecDayAndTime(new Date(instant)).time)
}
