import { calendar, date, text } from '../core/icalendar.js'
import { readLink, refused } from './fetch.js'
import { standInEvents } from './stand-in-feeds.js'
import type { StandInEvent } from './stand-in-feeds.js'

// The stand-in for calendars, which the server uses when CALENDAR_STAND_IN is set (see "Calendar feeds" in the README),
// so that a feed can be added, and read, without a calendar of its own on the internet, e.g. the one the seed adds: a
// link on STAND_IN_HOST gives a calendar of the events it says (see stand-in-feeds.ts), without being read, while any
// other link is read as usual.

const DAY = /^\d{4}-\d{2}-\d{2}$/
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/

// An event's start or end, as a property of the calendar: a date for a day, and otherwise a time without a time zone,
// which the server reads in Québec time (see "Events" in docs/design/server/calendar.md).
const time = (name: string, value: string, wholeDay: boolean) => (wholeDay ? `${name};VALUE=DATE:${date(value)}` : `${name}:${date(value).replace(':', '')}00`)

// The calendar of `events`, or a FeedReadError when one of them isn't as `standInLink` makes them.
export function standInCalendar(events: StandInEvent[]): string {
  const components = events.map(({ start, end, title }, i) => {
    const wholeDay = DAY.test(start) && DAY.test(end)
    if (!wholeDay && !(DATE_TIME.test(start) && DATE_TIME.test(end))) throw refused("the stand-in for calendars can't read one of its events")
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
