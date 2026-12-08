import type { Data, Schema } from '../../../api/client'
import { isDay } from '../../../application-fields'
import { addDays, daysBetween, formatQuebecTime, formatTime, quebecDayAndTime, quebecInstant } from '../../../quebec-time'
import type { Session } from '../../../session-fields'
import { isAssigned } from '../roles'
import { endsByItsTime, formatDayInYear, formatMonth, formatMonthName, fromTo, formatQuebecDay, formatQuebecDayInYear, formatWeekdayAndNumber, shortTimes } from '../describe'

// What the Calendrier page shows of the calendar, worked out from what the server gives (see
// docs/design/client/admin/calendrier.md), without React. Days are "YYYY-MM-DD" in Québec, and months "YYYY-MM", which
// are only ever reckoned with as such, or as midnight UTC, never in the browser's time zone.

export type Calendar = Data<'get', '/api/admin/calendar'> & { ok: true }
export type Conflicts = Data<'get', '/api/admin/calendar/conflicts'> & { ok: true }
export type Conflict = Conflicts['conflicts'][number]
// A conflict's session or its unavailability, with its kind.
export type ConflictThing = ({ kind: 'session' } & Conflict['session']) | ({ kind: 'unavailability' } & Conflict['unavailability'])
export type Feed = Calendar['feeds'][number]

// An unavailability as the page names it: its title, or null when it has none, and its feed's name, `calendar`, which
// stands in for its title then (see "What's shown" in docs/design/client/admin/calendrier.md).
export type UnavailabilityName = { title: string | null; calendar: string }

// Something on the studio's calendar, as the page shows it: a session, with a start, and whether it's one of the
// sessions outside protected time, or an unavailability.
export type Thing =
  | ({ kind: 'session' } & Omit<Session, 'start' | 'end'> & { start: string; end: string; unprotected: boolean })
  | ({ kind: 'unavailability'; start: string; end: string } & UnavailabilityName)

// What the page names a conflict's thing by: a session, by its title, or an unavailability.
export type NamedThing = { kind: 'session'; id: string; title: string; status: Session['status'] } | ({ kind: 'unavailability' } & UnavailabilityName)

// The days the server takes (see docs/design/server/calendar.md).
const FIRST_DAY = '2000-01-01'
export const LAST_DAY = '2999-12-31'
export const FIRST_MONTH = FIRST_DAY.slice(0, 7)
export const LAST_MONTH = LAST_DAY.slice(0, 7)

// How many days from today the list shows: those of the year ahead, which the page reads the conflicts of.
const HORIZON_DAYS = 365

// `value` if it's a month the page shows, from 2000-01 to 2999-12, or else null.
export function readMonth(value: string | null): string | null {
  return value !== null && /^\d{4}-\d{2}$/.test(value) && isDay(`${value}-01`) && value >= FIRST_MONTH && value <= LAST_MONTH ? value : null
}

// `value` if it's a day of the months the page shows, or else null.
export function readDay(value: string | null): string | null {
  return value !== null && isDay(value) && value >= FIRST_DAY && value <= LAST_DAY ? value : null
}

export const monthOf = (day: string) => day.slice(0, 7)

// The month `months` months after `month`, or before if it's negative.
export function addMonths(month: string, months: number): string {
  const [year, number] = month.split('-').map(Number)
  const index = year * 12 + number - 1 + months
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`
}

// 0 for Sunday, up to 6 for Saturday.
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay()

// The days the grid of `month` shows: from the Sunday of its first week to the Saturday of its last.
export function gridDays(month: string): string[] {
  const first = `${month}-01`
  const last = addDays(`${addMonths(month, 1)}-01`, -1)
  const from = addDays(first, -weekday(first))
  const to = addDays(last, 6 - weekday(last))
  return Array.from({ length: daysBetween(from, to) + 1 }, (_, i) => addDays(from, i))
}

// The days the page asks the server for, for a grid's `days`: all of them, within the days the server takes.
export function gridRange(days: string[]): { from: string; to: string } {
  return { from: days[0] < FIRST_DAY ? FIRST_DAY : days[0], to: days.at(-1)! > LAST_DAY ? LAST_DAY : days.at(-1)! }
}

// The days the list shows, and asks the server for: the 365 days from `today`, the year ahead.
export function listRange(today: string): { from: string; to: string } {
  return { from: today, to: addDays(today, HORIZON_DAYS - 1) }
}

// When `day` starts in Québec, at 00:00, which is never skipped, in milliseconds: the days the clocks change on are 23 or
// 25 hours long.
const dayStart = (day: string) => quebecInstant(day, '00:00')!.getTime()

const dayOf = (instant: number) => quebecDayAndTime(new Date(instant)).day

type Times = { start: string; end: string }

// The days something takes some of, from the day it starts to the day it ends, unless it ends at 00:00 on it, or only
// those from `from` to `to`.
export function daysOf({ start, end }: Times, [from, to] = [FIRST_DAY, LAST_DAY]): string[] {
  const first = [dayOf(Date.parse(start)), from].sort().at(-1)!
  const last = [dayOf(Date.parse(end) - 1), to].sort()[0]
  return first > last ? [] : Array.from({ length: daysBetween(first, last) + 1 }, (_, i) => addDays(first, i))
}

// Whether something takes some of `day`.
function takesSomeOf({ start, end }: Times, day: string): boolean {
  return Date.parse(start) < dayStart(addDays(day, 1)) && Date.parse(end) > dayStart(day)
}

// Whether something lasts until the end of `day`, 00:00 the next day, or later.
const lastsToEndOf = ({ end }: Times, day: string) => Date.parse(end) >= dayStart(addDays(day, 1))

// What a thing takes of a day when that's all of it, and the available time of a day that's all available time.
const WHOLE_DAY = 'toute la journée'

// The part of `day` something takes, as the month writes it, e.g. "21 h – 23 h", "dès 18 h", "jusqu'à 1 h" or "toute la
// journée" (see "What's shown" in docs/design/client/admin/calendrier.md).
export function partOfDay({ start, end }: Times, day: string): string {
  const [from, to] = [Date.parse(start), Date.parse(end)]
  const [dayFrom, dayTo] = [dayStart(day), dayStart(addDays(day, 1))]
  if (from <= dayFrom && to >= dayTo) return WHOLE_DAY
  if (from <= dayFrom) return `jusqu'à ${formatQuebecTime(to)}`
  if (to <= dayTo || endsByItsTime(start, end)) return fromTo(formatQuebecTime(from), formatQuebecTime(to))
  return `dès ${formatQuebecTime(from)}`
}

// Something's times in brief, on `day`, which it takes some of, e.g. "18 h – 21 h", "21 h – 1 h", "15 h → mar. 24", "→ 11 h",
// "journée" or "→ jeu. 3", where a later day is the last one it takes, with its month when it's four weeks or more after
// `day`, e.g. "→ sam. 2 janv." (see "What's shown" in docs/design/client/admin/calendrier.md). Where `shortTimes` would
// give the day and the time something ends, it gives the last day it takes, so that it fits in 17 characters (the
// list's column, see calendrier.css), except with a month.
export function briefTimes(times: Times, day: string): string {
  const [from, to] = [Date.parse(times.start), Date.parse(times.end)]
  const last = dayOf(to - 1)
  // A weekday and a number only come back together four weeks or more later.
  const lastDay = () => (daysBetween(day, last) < 28 ? formatWeekdayAndNumber(last) : formatDayInYear(last))
  // From the start of the day: since an earlier day, or 00:00.
  if (from <= dayStart(day)) {
    if (last > day) return `→ ${lastDay()}`
    return lastsToEndOf(times, day) ? 'journée' : `→ ${formatQuebecTime(to)}`
  }
  return endsByItsTime(times.start, times.end) ? shortTimes(times) : fromTo(formatQuebecTime(from), lastDay(), '→')
}

// Something's times in full, on `day`, e.g. "21 h – 1 h", "toute la journée", "du ven. 13 nov. au dim. 15 nov.",
// "jusqu'au dim. 15 nov., 11 h" or "ven. 13 nov., 21 h – 1 h" (see "What's shown" in
// docs/design/client/admin/calendrier.md).
export function fullTimes(times: Times, day: string): string {
  const from = quebecDayAndTime(new Date(times.start))
  const to = quebecDayAndTime(new Date(times.end))
  if (from.time === '00:00' && to.time === '00:00') {
    const last = addDays(to.day, -1)
    return from.day === last ? WHOLE_DAY : `du ${formatDayInYear(from.day)} au ${formatDayInYear(last)}`
  }
  // From the start of its day, as the month writes it.
  if (from.time === '00:00') {
    const until = to.day === from.day ? `jusqu'à ${formatTime(to.time)}` : `jusqu'au ${formatDayInYear(to.day)}, ${formatTime(to.time)}`
    return from.day === day ? until : `du ${formatDayInYear(from.day)} ${until}`
  }
  return from.day === day ? shortTimes(times) : `${formatQuebecDayInYear(times.start)}, ${shortTimes(times)}`
}

// The day something starts, e.g. "sam. 21 nov.", with its year when it isn't `near`'s, e.g. "sam. 2 janv. 2027", `near`
// being a day the reader knows the year of, e.g. today.
export function startDay({ start }: Pick<Times, 'start'>, near: string): string {
  return dayOf(Date.parse(start)).slice(0, 4) === near.slice(0, 4) ? formatQuebecDayInYear(start) : formatQuebecDay(start)
}

// Whether a thing is one of the team member's own sessions, those the team member whose id is `you` is among the
// assignees of.
export const isMine = (thing: Thing, you: string | undefined): thing is Extract<Thing, { kind: 'session' }> =>
  thing.kind === 'session' && isAssigned(thing, you)

// What the team member's own sessions are called, in place of their kind.
export const MINE = 'ma session'

// A thing's name alone, without its calendar's: a session's title, or an unavailability's, or its calendar's name when
// it has none.
export const nameOf = (thing: NamedThing) => (thing.kind === 'session' ? thing.title : (thing.title ?? thing.calendar))

// A stretch of available time on a day: the part of the day it is, "toute la journée", or e.g. "jusqu'à 15 h",
// "dès 11 h" or "11 h – 15 h", whether it's the whole day, and whether it lasts until the end of the day.
export type AvailableStretch = { part: string; wholeDay: boolean; toDayEnd: boolean }

// What tells things apart, the way the server does: a session by its id, and an unavailability by all it's given with
// (see "The calendar" in docs/design/server/calendar.md).
export function thingKey(thing: ConflictThing): string {
  if (thing.kind === 'session') return `session ${thing.id}`
  return JSON.stringify([thing.feedId, Date.parse(thing.start), Date.parse(thing.end), thing.wholeDay, thing.title])
}

// An unavailability's name, with its feed's name from `feeds`, which has it, as the server's calendar, and its conflicts,
// have every feed of their unavailabilities.
function unavailabilityName({ feedId, title }: Schema<'CalendarUnavailability'>, feeds: Feed[]): UnavailabilityName {
  return { title: title || null, calendar: feeds.find(({ id }) => id === feedId)!.name }
}

// A conflict's thing, as the page names it, with the feeds the conflicts were given with.
export function namedThing(thing: ConflictThing, feeds: Feed[]): NamedThing {
  if (thing.kind === 'session') return { kind: 'session', id: thing.id, title: thing.title, status: thing.status }
  return { kind: 'unavailability', ...unavailabilityName(thing, feeds) }
}

// The other thing of a conflict, within a sentence, e.g. "la session HAUTE RIVE TAKEOVER", "l'indisponibilité
// RÉPARATION (Équipe)" or "l'indisponibilité Séjours".
export function inSentence(thing: NamedThing): string {
  if (thing.kind === 'session') return `la session ${thing.title}`
  return thing.title === null ? `l'indisponibilité ${thing.calendar}` : `l'indisponibilité ${thing.title} (${thing.calendar})`
}

// Every thing of the calendar, sessions and unavailabilities, with their keys.
function thingsOf({ sessions, unavailabilities, feeds, unprotectedSessions }: Calendar): { key: string; thing: Thing }[] {
  const unprotected = new Set(unprotectedSessions.map(({ id }) => id))
  return [
    ...sessions.flatMap(({ start, end, ...session }) => {
      if (start === null || end === null) return []
      const thing = { kind: 'session' as const, ...session, start, end, unprotected: unprotected.has(session.id) }
      return [{ key: thingKey(thing), thing }]
    }),
    ...unavailabilities.map((unavailability) => {
      const { start, end } = unavailability
      return { key: thingKey({ kind: 'unavailability', ...unavailability }), thing: { kind: 'unavailability' as const, start, end, ...unavailabilityName(unavailability, feeds) } }
    }),
  ]
}

// One of a thing's conflicts, with its other thing, as the page names it.
export type ThingConflict = { conflict: Conflict; other: NamedThing }

// Whether a conflict needs settling, which the page marks: whether it isn't approved.
export const needsSettling = (conflict: Conflict) => conflict.approval === null

// A thing, with every one of its conflicts that need settling, and those that are approved.
export type ThingWithConflicts = { thing: Thing; conflicts: ThingConflict[]; approved: ThingConflict[] }

// Every thing of the calendar, by start, then end, with every one of its conflicts among `found`, the conflicts read
// apart from it, those that need settling apart from those that are approved, but each other thing once, even when a
// session is in conflict with two unavailabilities that are the same, or none while the conflicts aren't read.
export function thingsWithConflicts(calendar: Calendar, found: Conflicts | null): ThingWithConflicts[] {
  // Each thing's conflicts, by its key, each other thing once, by its key: the conflicts with things that are the same
  // are the same, with the same id, so the first one stands for them.
  const conflicts = new Map<string, Map<string, ThingConflict>>()
  for (const conflict of found?.conflicts ?? []) {
    const things: ConflictThing[] = [{ kind: 'session', ...conflict.session }, { kind: 'unavailability', ...conflict.unavailability }]
    const [first, second] = things.map((thing) => ({ key: thingKey(thing), named: namedThing(thing, found!.feeds) }))
    for (const [one, other] of [[first, second], [second, first]]) {
      const others = conflicts.get(one.key) ?? new Map<string, ThingConflict>()
      if (!others.has(other.key)) others.set(other.key, { conflict, other: other.named })
      conflicts.set(one.key, others)
    }
  }
  return thingsOf(calendar)
    .sort(({ thing: a }, { thing: b }) => Date.parse(a.start) - Date.parse(b.start) || Date.parse(a.end) - Date.parse(b.end))
    .map(({ key, thing }) => {
      const all = [...(conflicts.get(key)?.values() ?? [])]
      return { thing, conflicts: all.filter(({ conflict }) => needsSettling(conflict)), approved: all.filter(({ conflict }) => !needsSettling(conflict)) }
    })
}

// A thing on a day: its part of the day, its conflicts whose overlap takes some of the day, those that need settling and
// those that are approved, and whether it lasts until the end of the day, 00:00 or later.
export type DayThing = { thing: Thing; part: string; conflicts: ThingConflict[]; approved: ThingConflict[]; toDayEnd: boolean }

// What's on a day of the grid, in order of time: what takes some of it, by start, then end, and the stretches of its
// available time, if it has any (see "Availability" in docs/design/client/admin/calendrier.md), among them.
export type DayEntry = DayThing | AvailableStretch
export type CalendarDay = DayEntry[]

export const isAvailable = (entry: DayEntry): entry is AvailableStretch => !('thing' in entry)

// The days of a grid, `days`, as they're shown with `calendar`, read for them, and `conflicts`, if they're read.
export function calendarDays(calendar: Calendar, conflicts: Conflicts | null, days: string[]): Map<string, CalendarDay> {
  const byDay = new Map(days.map((day): [string, DayThing[]] => [day, []]))
  for (const { thing, conflicts: toSettle, approved } of thingsWithConflicts(calendar, conflicts)) {
    for (const day of daysOf(thing, [days[0], days.at(-1)!])) {
      const onDay = (each: ThingConflict[]) => each.filter(({ conflict }) => takesSomeOf(conflict, day))
      byDay.get(day)!.push({ thing, part: partOfDay(thing, day), conflicts: onDay(toSettle), approved: onDay(approved), toDayEnd: lastsToEndOf(thing, day) })
    }
  }
  return new Map([...byDay].map(([day, dayThings]) => [day, withAvailability(day, dayThings, calendar.availability)]))
}

// What takes some of `day`, `dayThings`, with the stretches of its available time among them, if it has any: those of
// `available`, as the server gives them (see "Availability" in docs/design/server/calendar.md), cut to the day (see
// "Availability" in docs/design/client/admin/calendrier.md).
function withAvailability(day: string, dayThings: DayThing[], available: Times[]): CalendarDay {
  const [dayFrom, dayTo] = [dayStart(day), dayStart(addDays(day, 1))]
  const part = (from: number, to: number) => {
    if (from === dayFrom && to === dayTo) return WHOLE_DAY
    if (from === dayFrom) return `jusqu'à ${formatQuebecTime(to)}`
    if (to === dayTo) return `dès ${formatQuebecTime(from)}`
    return fromTo(formatQuebecTime(from), formatQuebecTime(to))
  }
  // By when each entry starts on the day, the things that started earlier at 00:00, and a thing before a stretch that
  // starts when it does, e.g. a cancelled session.
  const entries: [number, DayEntry][] = [
    ...dayThings.map((entry): [number, DayEntry] => [Math.max(Date.parse(entry.thing.start), dayFrom), entry]),
    ...available.flatMap(({ start, end }): [number, DayEntry][] => {
      const [from, to] = [Math.max(Date.parse(start), dayFrom), Math.min(Date.parse(end), dayTo)]
      if (from >= to) return []
      const toDayEnd = to === dayTo
      return [[from, { part: part(from, to), wholeDay: from === dayFrom && toDayEnd, toDayEnd }]]
    }),
  ]
  return entries.sort(([a], [b]) => a - b).map(([, entry]) => entry)
}

// One of a thing's conflicts in the list, and whether their overlap misses the day it's listed on, so that the list says
// the day it starts.
export type ListedConflict = ThingConflict & { elsewhere: boolean }

// A thing in the list, on the first of the list's days it takes some of, `day`, with every one of its conflicts that
// isn't approved.
export type ListedThing = { day: string; thing: Thing; conflicts: ListedConflict[] }

// A month of the list, with its things, in order.
export type ListedMonth = { month: string; things: ListedThing[] }

// Months of the list in a row where nothing is listed, from `first` to `last`, which may be the same.
export type NothingListed = { first: string; last: string }

// What the list shows of `calendar`, read for the days from `from` to `to`, and of `conflicts`, if they're read: every
// month they take some of, and each thing, once, on the first of these days it takes some of, by start, then end (see
// "The list" in docs/design/client/admin/calendrier.md).
export function listedMonths(calendar: Calendar, conflicts: Conflicts | null, from: string, to: string): ListedMonth[] {
  const months: ListedMonth[] = []
  for (let month = monthOf(from); month <= monthOf(to); month = addMonths(month, 1)) months.push({ month, things: [] })
  for (const { thing, conflicts: toSettle } of thingsWithConflicts(calendar, conflicts)) {
    // Leaving out what's outside these days, which a calendar read for them doesn't have.
    const day = daysOf(thing, [from, to])[0]
    if (day === undefined) continue
    months
      .find(({ month }) => month === monthOf(day))!
      .things.push({ day, thing, conflicts: toSettle.map((each) => ({ ...each, elsewhere: !takesSomeOf(each.conflict, day) })) })
  }
  return months
}

// The list's `months`, with those in a row where nothing is listed together, a single one too (see "The list" in
// docs/design/client/admin/calendrier.md).
export function withNothingTogether(months: ListedMonth[]): (ListedMonth | NothingListed)[] {
  const parts: (ListedMonth | NothingListed)[] = []
  for (const month of months) {
    const before = parts.at(-1)
    if (month.things.length > 0) parts.push(month)
    else if (before !== undefined && 'last' in before) before.last = month.month
    else parts.push({ first: month.month, last: month.month })
  }
  return parts
}

// The line that stands for months in a row where nothing is listed, e.g. "Rien en janvier 2027.", "Rien d'avril à
// novembre 2027." or "Rien de décembre 2026 à février 2027." (see "The list" in docs/design/client/admin/calendrier.md).
export function nothingIn({ first, last }: NothingListed): string {
  if (first === last) return `Rien en ${formatMonth(first)}.`
  const start = first.slice(0, 4) === last.slice(0, 4) ? formatMonthName(first) : formatMonth(first)
  // "d'" before avril, août and octobre.
  return `Rien ${/^[aeiou]/.test(start) ? "d'" : 'de '}${start} à ${formatMonth(last)}.`
}
