import { Day, TIME_OF_DAY } from '../api/formats.js'
import { calendar, date, text } from '../core/icalendar.js'
import { readLink, refused } from './fetch.js'
import { standInEvents } from './stand-in-feeds.js'
import type { StandInEvent } from './stand-in-feeds.js'

// The stand-in for calendars, which the server uses when CALENDAR_STAND_IN is set (see "Calendar feeds" in the README),
// so that a feed can be added, and read, without a calendar of its own on the internet, e.g. the one the seed adds: a
// link on STAND_IN_HOST gives a calendar of the events it says (see stand-in-feeds.ts), without being read, while any
// other link is read as usual.

// Whether `value` is a day that exists, "YYYY-MM-DD", and whether it's a date and time, "YYYY-MM-DDTHH:MM", that does.
const isDay = (value: string) => Day.safeParse(value).success
const isDateTime = (value: string) => isDay(value.slice(0, 10)) && value[10] === 'T' && TIME_OF_DAY.test(value.slice(11))

// An event's start or end, as a property of the calendar: a date for a day, and otherwise a time without a time zone,
// which the server reads in Québec time (see "Events" in docs/design/server/calendar.md).
const time = (name: string, value: string, wholeDay: boolean) => (wholeDay ? `${name};VALUE=DATE:${date(value)}` : `${name}:${date(value).replace(':', '')}00`)

// The calendar of `events`, or a FeedReadError when one of them isn't as `standInLink` makes them.
export function standInCalendar(events: StandInEvent[]): string {
  const components = events.map(({ start, end, title }, i) => {
    const wholeDay = isDay(start) && isDay(end)
    if (!wholeDay && !(isDateTime(start) && isDateTime(end))) throw refused("the stand-in for calendars can't read one of its events")
    return ['BEGIN:VEVENT', `UID:stand-in-${i}@parking.radio`, 'DTSTAMP:20260101T000000Z', time('DTSTART', start, wholeDay), time('DTEND', end, wholeDay), `SUMMARY:${text(title)}`, 'END:VEVENT']
  })
  return calendar({ name: 'Stand-in', refreshInterval: 'PT15M', components })
}

// Reads `link` as the stand-in does: the calendar of its events when it's a stand-in feed's, or else what `readLink`
// gives.
export async function readLinkOrStandIn(link: string, signal: AbortSignal): Promise<string> {
  const events = standInEvents(link)
  return events === null ? readLink(link, { signal }) : standInCalendar(events)
}
