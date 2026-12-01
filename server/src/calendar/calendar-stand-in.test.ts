import { describe, expect, it } from 'vitest'
import { readLinkOrStandIn, standInCalendar } from './calendar-stand-in.js'
import { calendarEvents } from './events.js'
import { FeedReadError } from './fetch.js'
import { Link } from './fields.js'
import { standInEvents, standInLink } from './stand-in-feeds.js'

// The stand-in for calendars (see "Calendar feeds" in the README).

const WINDOW = { from: new Date('2026-01-01T00:00:00Z'), to: new Date('2028-01-01T00:00:00Z') }

describe('the links of stand-in feeds', () => {
  it('give back their events, titles with "/" and accents included, once the server has kept the link', () => {
    const events = [
      { start: '2026-12-01T21:00', end: '2026-12-02T11:00', title: 'Séjour / réservation' },
      { start: '2026-12-05', end: '2026-12-07', title: 'Fermé, pour réparations; 50% & plus' },
      { start: '2026-12-08', end: '2026-12-09', title: '' },
    ]
    const link = standInLink('Séjours démo', events)
    expect(link).toMatch(/^https:\/\/calendar\.stand-in\.invalid\//)
    const kept = Link.parse(link)
    expect(standInEvents(kept)).toEqual(events)
    expect(standInEvents(Link.parse(`webcal${kept.slice('https'.length)}`))).toEqual(events)
  })

  it("aren't any other link's", () => {
    expect(standInEvents('https://calendar.google.com/calendar/ical/x/basic.ics?event=2026-12-01/2026-12-02/x')).toBeNull()
  })
})

describe('the calendar of a stand-in feed', () => {
  it('has its events, in Québec time, whole days as such', () => {
    const text = standInCalendar([
      { start: '2026-12-01T21:00', end: '2026-12-02T11:00', title: 'Séjour / réservation' },
      { start: '2026-12-05', end: '2026-12-07', title: 'Fermé, pour réparations; à revoir\\' },
    ])
    expect(calendarEvents(text, WINDOW)).toEqual({
      events: [
        { start: new Date('2026-12-02T02:00:00Z'), end: new Date('2026-12-02T16:00:00Z'), wholeDay: false, title: 'Séjour / réservation' },
        { start: new Date('2026-12-05T05:00:00Z'), end: new Date('2026-12-07T05:00:00Z'), wholeDay: true, title: 'Fermé, pour réparations; à revoir\\' },
      ],
      skipped: 0,
    })
  })

  it("can't be read when one of its events isn't as links have them", () => {
    for (const event of [
      { start: '2026-12-01', end: '2026-12-02T11:00', title: '' },
      { start: '2026-12-01 21:00', end: '2026-12-02T11:00', title: '' },
      { start: '', end: '', title: '' },
      { start: '2026-02-30', end: '2026-03-01', title: '' },
      { start: '2026-12-01T24:00', end: '2026-12-02T11:00', title: '' },
    ]) {
      expect(() => standInCalendar([event]), JSON.stringify(event)).toThrow(FeedReadError)
    }
  })

  it('is what reading a stand-in feed gives, without reading its link', async () => {
    const link = standInLink('demo', [{ start: '2026-12-05', end: '2026-12-06', title: 'Fermé' }])
    expect(await readLinkOrStandIn(link, new AbortController().signal)).toBe(standInCalendar(standInEvents(link)!))
  })
})
