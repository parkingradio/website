import { z } from 'zod'

// The formats of the API's dates and times, as zod schemas (see api/schemas.ts), and the rules of Québec's days and times
// that the areas share, e.g. a year back. They're in a module of their own, which only needs zod, so that the database's
// schema, which uses the rules of applications (see applications/fields.ts), doesn't load what the routes need.

// Québec's time zone, where Parking Radio is (see Times in docs/design/server/README.md). America/Montreal is only a link
// to it.
const QUEBEC_TIME_ZONE = 'America/Toronto'

// The instants that requests can send, e.g. a session's start: from the year 2000, in UTC, when Québec's offsets are
// whole minutes, as `inQuebecTime` needs, to 2999, which is plenty, and keeps years at 4 digits, even at a session's end,
// which is by the start of 3000 (see "Times" in docs/design/server/sessions.md).
export const EARLIEST_INSTANT = Date.parse('2000-01-01T00:00:00Z')
export const LATEST_INSTANT = Date.parse('3000-01-01T00:00:00Z')

// The offsets from UTC in Québec, as the instants requests send have to have them (see Times in
// docs/design/server/README.md), and the model is told (see mcp/documentation.ts). That's the rule since 2007: the
// offsets are checked against Intl's, which knows earlier ones too.
export const QUEBEC_OFFSETS = '-05:00, or -04:00 from the second Sunday of March at 2:00 to the first Sunday of November at 2:00'
// How the instants requests send are written, in the English of errors and of openapi.json: the rule, for errors, which
// says a time the clocks skip is refused too, since it has neither offset (see `dateTimeWith`).
export const IN_QUEBEC_TIME = 'in Québec time, with the offset from UTC in effect then'
export const QUEBEC_TIME_RULE = `${IN_QUEBEC_TIME} (${QUEBEC_OFFSETS}), except a time the clocks skip in spring`
export const DATE_TIME_DESCRIPTION = `A date and time, which can be left without seconds, ${IN_QUEBEC_TIME}`

// One formatter per time zone, which gives its offset from UTC, or null for a time zone Intl doesn't know: making one is
// slow.
const offsetFormats = new Map<string, Intl.DateTimeFormat | null>()

function offsetFormat(zone: string): Intl.DateTimeFormat | null {
  if (!offsetFormats.has(zone)) {
    let format = null
    try {
      format = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
    }
    offsetFormats.set(zone, format)
  }
  return offsetFormats.get(zone)!
}

// The offset from UTC of the time zone `zone`, which Intl knows, at the instant `ms`, e.g. "-05:00". Before 1895,
// Québec's isn't whole minutes, e.g. "-05:17:32".
function offsetIn(zone: string, ms: number): string {
  // "GMT-05:00", or "GMT" when it's UTC's.
  return offsetFormat(zone)!.formatToParts(ms).find(({ type }) => type === 'timeZoneName')!.value.slice('GMT'.length) || '+00:00'
}

// Québec's offset from UTC at the instant `ms`, e.g. "-05:00".
const quebecOffset = (ms: number) => offsetIn(QUEBEC_TIME_ZONE, ms)

// An offset, e.g. "-05:00" or "+05:45", in milliseconds.
function offsetMs(offset: string): number {
  const [hours, minutes, seconds = '0'] = offset.slice(1).split(':')
  return (offset.startsWith('-') ? -1 : 1) * ((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000
}

const DAY_MS = 24 * 60 * 60 * 1000

// Whether Intl knows the time zone `zone`, e.g. "America/Toronto", which `instantIn` reads times in.
export const isTimeZone = (zone: string) => offsetFormat(zone) !== null

// The instant it is the local date and time `local`, "YYYY-MM-DDTHH:MM" or "YYYY-MM-DDTHH:MM:SS", in the time zone
// `zone`, or in Québec's when there's none, or Intl doesn't know it. A time the clocks show twice, as they go back, is the
// first of the two instants, and a time they skip, as they go forward, is moved forward by as much as they skip, e.g. 2:30
// becomes 3:30: that's the rule of RFC 5545 and of Temporal ("compatible").
export function instantIn(given: string | null | undefined, local: string): Date {
  const zone = given && isTimeZone(given) ? given : QUEBEC_TIME_ZONE
  const wall = Date.parse(`${local.length === 'YYYY-MM-DDTHH:MM'.length ? `${local}:00` : local}Z`)
  // The zone's offset at that time is the one it has a day before, or a day after, since clocks change at most once in
  // between: the same one, unless they change. Each one is right if it gives back that time.
  const before = wall - offsetMs(offsetIn(zone, wall - DAY_MS))
  const after = wall - offsetMs(offsetIn(zone, wall + DAY_MS))
  if (before === after) return new Date(before)
  const right = [before, after].filter((ms) => ms + offsetMs(offsetIn(zone, ms)) === wall)
  // None is right in a gap, where the offset before it moves the time forward by the gap.
  return new Date(right.length > 0 ? Math.min(...right) : before)
}

// `ms`, in milliseconds since the epoch, to the second, as instants are given, with the fraction of a second dropped.
export const toTheSecond = (ms: number) => Math.floor(ms / 1000) * 1000

// `instant` in Québec time, to the second, with the offset from UTC in effect then, e.g. "2026-11-14T21:00:00-05:00" for
// "2026-11-15T02:00:00.000Z". Only the offset comes from Intl, and the day and time are worked out from it. Before 1895,
// Québec's offset has seconds, e.g. "-05:17:32", which ISO 8601 doesn't: the instants requests send are kept from
// `EARLIEST_INSTANT`.
export function inQuebecTime(instant: Date | string): string {
  const ms = toTheSecond(new Date(instant).getTime())
  const offset = quebecOffset(ms)
  return `${new Date(ms + offsetMs(offset)).toISOString().slice(0, 19)}${offset}`
}

// The day it is in the time zone `zone`, which Intl knows, at the instant `ms`, "YYYY-MM-DD".
export const dayIn = (zone: string, ms: number) => new Date(ms + offsetMs(offsetIn(zone, ms))).toISOString().slice(0, 'YYYY-MM-DD'.length)

// The day it is in Québec at `instant`, "YYYY-MM-DD".
export const quebecDay = (instant: Date) => dayIn(QUEBEC_TIME_ZONE, instant.getTime())

// The instant Québec's day `day`, "YYYY-MM-DD", starts at: 00:00, which always exists once, since the clocks change at
// 2:00.
export const dayStart = (day: string) => instantIn(null, `${day}T00:00`)

// The day `days` days after `day`, "YYYY-MM-DD", or before it when `days` is negative, by the calendar: e.g. a day of 23
// or 25 hours counts as one.
export const addDays = (day: string, days: number) => new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 'YYYY-MM-DD'.length)

// How many days `to` is after `from`, both "YYYY-MM-DD".
export const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / DAY_MS

// A year's days: those of the year ahead, from today, which the studio's calendar works out (see "The calendar" in
// docs/design/server/calendar.md), and those of a year back.
export const YEAR_DAYS = 365

// A year back at `now`: 00:00 on the day 365 days before today, in Québec (see "A year back" in
// docs/design/server/README.md).
export const yearBack = (now: Date) => dayStart(addDays(quebecDay(now), -YEAR_DAYS))

// An instant, as responses give it: an ISO 8601 string, which is written in Québec time (see `inQuebecTime`) whatever the
// offset a route gives it with, e.g. a Date's `toISOString`. Every instant of every response is one, which is what makes
// them all in Québec time, errors' included. It's for responses only: requests send instants that `dateTimeWith` checks,
// whose seconds can be left out.
//
// It's checked like `z.iso.datetime`, which openapi.json would show as a long regular expression: only its format,
// `date-time`, is shown instead.
const isoDateTime = z.iso.datetime({ offset: true })
export const Timestamp = z
  .string()
  .refine((value) => isoDateTime.safeParse(value).success, { message: 'Invalid date and time', abort: true })
  .overwrite(inQuebecTime)
  .meta({ format: 'date-time' })

// A day, "YYYY-MM-DD", that exists. It's checked like `z.iso.date`, and shown as only its format, `date`, like `Timestamp`.
// `message` is the error for anything else, e.g. in French where artists see it.
const isoDate = z.iso.date()
export function dayWith(message: string) {
  return z
    .string({ error: message })
    .refine((value) => isoDate.safeParse(value).success, message)
    .meta({ format: 'date' })
}
export const Day = dayWith('Invalid date')

// The days that query parameters take, e.g. the calendar's `from` and `to`: those of the years 2000 to 2999, like the
// instants that requests send (see `EARLIEST_INSTANT` and `LATEST_INSTANT`).
const FIRST_DAY = '2000-01-01'
export const LAST_DAY = '2999-12-31'

// The query parameter `name`, a day, "YYYY-MM-DD", from `FIRST_DAY` to `LAST_DAY`. Its error is a whole sentence, for
// routes that send their schemas' messages as they are (see `firstIssue`).
export function queryDay(name: string, description: string) {
  const message = `\`${name}\` must be a single day, YYYY-MM-DD, without a time, from ${FIRST_DAY} to ${LAST_DAY}`
  return dayWith(message)
    .refine((day) => day >= FIRST_DAY && day <= LAST_DAY, message)
    .meta({ description })
}

// Refines a query whose `from` and `to` are days, `to` included (see `queryDay`), either of which can be left out: `to`
// can't be before `from`.
export const toNotBeforeFrom = [
  ({ from, to }: { from?: string; to?: string }) => from === undefined || to === undefined || to >= from,
  "`to` can't be before `from`",
] as const

// A date and time with its offset from UTC, where the seconds can be left out, e.g. "2026-03-28T10:03-04:00" or
// "2026-11-14T21:00:00.5-05:00". It isn't a `Timestamp`, whose seconds are required.
const DATE_TIME = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(:[0-5]\d(\.\d+)?)?(Z|[+-](\d{2}:\d{2}))$/
// A time of day, "HH:MM", from 00:00 to 23:59.
export const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/

// A date and time in Québec time, with the offset from UTC in effect in Québec at that instant (see `QUEBEC_OFFSETS`), as
// above, as a Date: any other offset, e.g. `Z`, is refused, and so is a time the clocks skip in spring, which neither
// offset gives back. Every instant requests send is one. `message` is the error for anything else, in the language of
// the field's other errors, e.g. French for an application's. Its year isn't checked: e.g. Postgres has no year 0, so
// callers keep it to the instants from `EARLIEST_INSTANT`, e.g. with `instantWith`.
//
// It isn't shown as `date-time`, whose seconds are required.
export function dateTimeWith(message: string) {
  return z
    .string({ error: message })
    .meta({ description: DATE_TIME_DESCRIPTION })
    .transform((sent, context) => {
      // Date.parse alone takes more than this, e.g. "2026-02-30T00:00Z" as March 2.
      const match = DATE_TIME.exec(sent)
      const valid = match && isoDate.safeParse(match[1]).success && TIME_OF_DAY.test(match[2]) && (match[6] === undefined || TIME_OF_DAY.test(match[6]))
      const date = valid ? new Date(sent) : null
      if (!date || quebecOffset(date.getTime()) !== match![5]) {
        context.addIssue({ code: 'custom', message })
        return z.NEVER
      }
      return date
    })
}

// A date and time in Québec time, as a Date, as `dateTimeWith` takes it, from `EARLIEST_INSTANT` to `LATEST_INSTANT`,
// excluded. `message` is the error for anything else.
export function instantWith(message: string) {
  return dateTimeWith(message).refine((date) => date.getTime() >= EARLIEST_INSTANT && date.getTime() < LATEST_INSTANT, message)
}

// The query parameters `from` and `to` of a list of `things`, e.g. "sessions", by when they're dated, as Dates: only those
// dated at `from` or after it, and before `to`. `dated` says how, as a verb phrase, e.g. "start", by default, or "were
// uploaded" for tracks, and `note` ends their descriptions. They go with `fromBeforeTo`, in a plugin whose errors are its
// schemas' messages, as they are (see `firstIssue`), since these are whole sentences.
export function startRange(things: string, { note = '', dated = 'start' }: { note?: string; dated?: string } = {}) {
  const bound = (name: string, when: string, example: string) =>
    instantWith(`\`${name}\` must be a single date and time ${QUEBEC_TIME_RULE}, e.g. "${example}", from the year 2000 to 2999`)
      .optional()
      .meta({ description: `Only the ${things} that ${dated} ${when} this date and time, ${IN_QUEBEC_TIME}, e.g. "${example}"${note}` })
  return { from: bound('from', 'at or after', '2026-11-09T00:00-05:00'), to: bound('to', 'before', '2026-11-16T00:00-05:00') }
}

// How many past events the lists of events, Parking Radio's and RA's, give without `from` and `to`: the most recent.
export const RECENT_PAST_EVENTS = 20

// Refines a query with `startRange`: `from` has to be before `to`.
export const fromBeforeTo = [
  ({ from, to }: { from?: Date; to?: Date }) => from === undefined || to === undefined || from < to,
  '`from` must be before `to`',
] as const
