import { describe, expect, it } from 'vitest'
import type { Schema } from '../../api/client'
import { gridDays } from '../../quebec-time'
import { byMonth, calendarMonths, categoriesOf, eventsByDay, filtered, lineupOf, searchedWords, thumbnailOf, weekOf } from './events'
import type { Category, PublicEvent } from './events'

// A public event, of type `other`, with no lineup, flyer or event on RA unless it's given them.
function publicEvent(fields: Partial<PublicEvent> & Pick<PublicEvent, 'id' | 'start'>): PublicEvent {
  return { title: fields.id, end: fields.start, type: 'other', takeover: null, cancelled: false, description: '', flyer: null, raEvent: null, sets: [], lineup: [], ...fields }
}

const lineupOfNames = (names: string[]): Schema<'Reference'>[] => names.map((name) => ({ id: name, name }))

// A cancelled set of an event, played by these artists.
function eventSet(names: string[]): Schema<'EventSet'> {
  const performers = lineupOfNames(names)
  return { id: names.join('-'), performers, durationMinutes: 60, performanceTypes: [], otherPerformanceType: '', genres: [], cancelled: true, soundcloudTrack: null, youtubeVideo: null, youtubeVideoOffsetMs: 0, cover: null, staffPick: false }
}

const ids = (events: PublicEvent[]) => events.map((event) => event.id)

describe('searching', () => {
  const events = [
    publicEvent({ id: 'mixes', title: 'GUEST MIXES', type: 'guest-mixes', start: '2026-10-03T21:00:00-04:00', lineup: lineupOfNames(['Clémentine Brûlée', 'Kwame Asante']) }),
    publicEvent({ id: 'soeurs', title: 'LES SŒURS TAKEOVER', type: 'takeover', start: '2026-10-04T21:00:00-04:00' }),
    publicEvent({ id: 'workshop', title: 'ATELIER DE DJing', start: '2026-10-05T14:00:00-04:00', lineup: lineupOfNames(['Ondine']) }),
  ]

  it('finds the events with each word in their title or a name of their lineup, whatever its case and accents', () => {
    expect(ids(filtered(events, searchedWords('clementine'), new Set()))).toEqual(['mixes'])
    expect(ids(filtered(events, searchedWords('GUEST asante'), new Set()))).toEqual(['mixes'])
    expect(ids(filtered(events, searchedWords('soeurs'), new Set()))).toEqual(['soeurs'])
    expect(ids(filtered(events, searchedWords('dj'), new Set()))).toEqual(['workshop'])
    expect(ids(filtered(events, searchedWords('ondine guest'), new Set()))).toEqual([])
  })

  it('searches the performers of the sets of a cancelled event, which its line shows', () => {
    const cancelled = publicEvent({ id: 'cancelled', type: 'takeover', start: '2026-10-06T21:00:00-04:00', cancelled: true, sets: [eventSet(['Écume'])] })
    expect(ids(filtered([...events, cancelled], searchedWords('ecume'), new Set()))).toEqual(['cancelled'])
  })

  it("doesn't search the categories' names", () => {
    expect(ids(filtered(events, searchedWords('autres'), new Set()))).toEqual([])
  })

  it('takes a search of only spaces as nothing searched', () => {
    expect(searchedWords('   ')).toEqual([])
    expect(ids(filtered(events, searchedWords('   '), new Set()))).toEqual(['mixes', 'soeurs', 'workshop'])
  })

  it('keeps the events of the categories selected, that have what is searched', () => {
    const categories = new Set<Category>(['takeover', 'other'])
    expect(ids(filtered(events, [], categories))).toEqual(['soeurs', 'workshop'])
    expect(ids(filtered(events, searchedWords('atelier'), categories))).toEqual(['workshop'])
  })
})

describe('categoriesOf', () => {
  const events = [
    publicEvent({ id: 'workshop', start: '2026-10-01T14:00:00-04:00' }),
    publicEvent({ id: 'meetup', type: 'synth-meetup', start: '2026-10-02T18:00:00-04:00' }),
    publicEvent({ id: 'mixes', type: 'guest-mixes', start: '2026-10-03T21:00:00-04:00' }),
    publicEvent({ id: 'meetup-2', type: 'synth-meetup', start: '2026-10-09T18:00:00-04:00' }),
  ]

  it('counts the events of each category they have, in the order of the categories', () => {
    expect(categoriesOf(events, new Set())).toEqual([
      { category: 'guest-mixes', count: 1 },
      { category: 'synth-meetup', count: 2 },
      { category: 'other', count: 1 },
    ])
  })

  it('keeps a category that is selected, even without events', () => {
    expect(categoriesOf(events, new Set(['live-performance']))).toContainEqual({ category: 'live-performance', count: 0 })
  })
})

describe('lineupOf', () => {
  it('gives the names of the lineup', () => {
    expect(lineupOf(publicEvent({ id: 'a', start: '2026-10-01T14:00:00-04:00', lineup: lineupOfNames(['Aurore', 'Brume']) }))).toEqual({ kind: 'names', names: ['Aurore', 'Brume'] })
  })

  it('gives OPEN JAM for a synth meetup without a lineup, and « à confirmer » for other events', () => {
    const start = '2026-10-01T18:00:00-04:00'
    expect(lineupOf(publicEvent({ id: 'meetup', type: 'synth-meetup', start }))).toEqual({ kind: 'names', names: ['OPEN JAM'] })
    expect(lineupOf(publicEvent({ id: 'mixes', type: 'guest-mixes', start }))).toEqual({ kind: 'to-confirm' })
  })

  it('gives the performers of all the sets of a cancelled event, cancelled ones included, each once, or else its title', () => {
    const start = '2026-10-01T18:00:00-04:00'
    // Its sets are all cancelled, so its lineup is empty, and Brume plays twice.
    const sets = [eventSet(['Aurore', 'Brume']), eventSet(['Brume', 'Cyan'])]
    expect(lineupOf(publicEvent({ id: 'takeover', type: 'takeover', start, cancelled: true, sets }))).toEqual({ kind: 'names', names: ['Aurore', 'Brume', 'Cyan'] })
    expect(lineupOf(publicEvent({ id: 'meetup', title: 'SYNTH MEETUPS', type: 'synth-meetup', start, cancelled: true }))).toEqual({ kind: 'names', names: ['SYNTH MEETUPS'] })
    expect(lineupOf(publicEvent({ id: 'mixes', title: 'GUEST MIXES', start, cancelled: true }))).toEqual({ kind: 'names', names: ['GUEST MIXES'] })
  })
})

describe('thumbnailOf', () => {
  const start = '2026-10-01T20:00:00-04:00'
  const flyer = { 320: '/api/events/flyers/live/w320.v2.webp', 1280: '/api/events/flyers/live/w1280.v2.webp' }
  // A set that isn't cancelled, with a cover, of a video of its own.
  const filmed = (name: string) => ({ ...eventSet([name]), cancelled: false, cover: `https://i.ytimg.com/vi/${name}/maxresdefault.jpg` })
  const thumbnail = (fields: Partial<PublicEvent>) => thumbnailOf(publicEvent({ id: 'live', start, ...fields }))

  it('gives the flyer, at its 320-pixel size, even when the event has a single set with a cover', () => {
    expect(thumbnail({ flyer })).toEqual({ kind: 'flyer', url: flyer[320] })
    expect(thumbnail({ flyer, sets: [filmed('Ondine')] })).toEqual({ kind: 'flyer', url: flyer[320] })
  })

  it('gives the cover of the only set that is not cancelled, for an event without a flyer', () => {
    const cover = { kind: 'cover', url: 'https://i.ytimg.com/vi/Ondine/maxresdefault.jpg' }
    expect(thumbnail({ sets: [filmed('Ondine')] })).toEqual(cover)
    // The cancelled set doesn't count, even with a cover.
    expect(thumbnail({ sets: [{ ...filmed('Brume'), cancelled: true }, filmed('Ondine')] })).toEqual(cover)
  })

  it('gives none without a flyer, unless there is only one set that is not cancelled, with a cover', () => {
    expect(thumbnail({})).toBeNull()
    expect(thumbnail({ sets: [filmed('Ondine'), filmed('Brume')] })).toBeNull()
    // The set that isn't cancelled has no cover, and the cancelled one doesn't count.
    expect(thumbnail({ sets: [{ ...filmed('Ondine'), cover: null }, { ...filmed('Brume'), cancelled: true }] })).toBeNull()
    // A cancelled event's sets are all cancelled.
    expect(thumbnail({ cancelled: true, sets: [{ ...filmed('Ondine'), cancelled: true }] })).toBeNull()
  })
})

describe('byMonth', () => {
  it('groups the events by month, in their order, marking the first of each day', () => {
    const events = [
      publicEvent({ id: 'a', start: '2026-10-30T13:00:00-04:00' }),
      publicEvent({ id: 'b', start: '2026-10-30T18:00:00-04:00' }),
      // 23 h 30 on October 31 in Québec, which is November 1 in UTC.
      publicEvent({ id: 'c', start: '2026-10-31T23:30:00-04:00' }),
      publicEvent({ id: 'd', start: '2026-11-02T18:00:00-05:00' }),
    ]
    expect(byMonth(events).map(({ month, lines }) => [month, lines.map(({ event, firstOfDay }) => [event.id, firstOfDay])])).toEqual([
      ['octobre 2026', [['a', true], ['b', false], ['c', true]]],
      ['novembre 2026', [['d', true]]],
    ])
  })
})

describe('weekOf', () => {
  const week = (upcoming: PublicEvent[], today: string) => weekOf(upcoming, today).map(({ day, events }) => [day, ids(events)])

  it('gives the 7 days from today, each with the events that start that day in Québec, across a change of the clocks', () => {
    const upcoming = [
      // 23 h 30 on Saturday, October 31, the night the clocks fall back.
      publicEvent({ id: 'late', start: '2026-10-31T23:30:00-04:00', end: '2026-11-01T02:00:00-05:00' }),
      // 0 h 30 on Monday, November 2, right after midnight, and 23 h 30 on Tuesday, which is Wednesday in UTC.
      publicEvent({ id: 'early', start: '2026-11-02T00:30:00-05:00' }),
      publicEvent({ id: 'tuesday', start: '2026-11-03T23:30:00-05:00' }),
      // A week later, out of the week.
      publicEvent({ id: 'later', start: '2026-11-06T18:00:00-05:00' }),
    ]
    expect(week(upcoming, '2026-10-30')).toEqual([
      ['2026-10-30', []],
      ['2026-10-31', ['late']],
      ['2026-11-01', []],
      ['2026-11-02', ['early']],
      ['2026-11-03', ['tuesday']],
      ['2026-11-04', []],
      ['2026-11-05', []],
    ])
  })

  it('lists an event only under the day it starts, even when it goes on past midnight, or started the day before', () => {
    const upcoming = [
      // Started yesterday at 22 h, and still going on.
      publicEvent({ id: 'going-on', start: '2027-03-12T22:00:00-05:00', end: '2027-03-13T03:00:00-05:00' }),
      // Over midnight, the night the clocks spring forward.
      publicEvent({ id: 'overnight', start: '2027-03-13T22:00:00-05:00', end: '2027-03-14T04:00:00-04:00' }),
      publicEvent({ id: 'after', start: '2027-03-14T23:30:00-04:00' }),
    ]
    expect(week(upcoming, '2027-03-13').slice(0, 3)).toEqual([
      ['2027-03-13', ['overnight']],
      ['2027-03-14', ['after']],
      ['2027-03-15', []],
    ])
  })
})

describe('eventsByDay', () => {
  const byDay = (events: PublicEvent[], days: string[]) => [...eventsByDay(events, days)].map(([day, onDay]) => [day, ids(onDay)])

  it('puts each event on the day it starts in Québec, near midnight, across the turn of a month', () => {
    const events = [
      // 23 h 30 on November 30 in Québec, which is December 1 in UTC, and 0 h 15 on December 1.
      publicEvent({ id: 'last-night', start: '2026-11-30T23:30:00-05:00', end: '2026-12-01T03:00:00-05:00' }),
      publicEvent({ id: 'after-midnight', start: '2026-12-01T00:15:00-05:00' }),
    ]
    expect(byDay(events, ['2026-11-30', '2026-12-01'])).toEqual([
      ['2026-11-30', ['last-night']],
      ['2026-12-01', ['after-midnight']],
    ])
  })

  it('puts each event on the day it starts on the days the clocks change, 23 and 25 hours long', () => {
    const events = [
      // On Sunday, March 8, 2026, the clocks spring forward at 2 h: 23 h 30 is 3h30 in UTC the next day.
      publicEvent({ id: 'spring-early', start: '2026-03-08T00:30:00-05:00' }),
      publicEvent({ id: 'spring-late', start: '2026-03-08T23:30:00-04:00' }),
      // On Sunday, November 1, 2026, they fall back at 2 h, and 1 h 30 happens twice.
      publicEvent({ id: 'fall-again', start: '2026-11-01T01:30:00-05:00' }),
      publicEvent({ id: 'fall-late', start: '2026-11-01T23:30:00-05:00' }),
      publicEvent({ id: 'fall-first', start: '2026-11-01T01:30:00-04:00' }),
    ]
    expect(byDay(events, ['2026-03-08', '2026-03-09', '2026-11-01', '2026-11-02'])).toEqual([
      ['2026-03-08', ['spring-early', 'spring-late']],
      ['2026-03-09', []],
      ['2026-11-01', ['fall-first', 'fall-again', 'fall-late']],
      ['2026-11-02', []],
    ])
  })

  it('orders the events of a day by their start, keeping their order for those that start at the same time', () => {
    const events = [
      publicEvent({ id: 'evening', start: '2026-12-11T18:00:00-05:00' }),
      publicEvent({ id: 'noon', start: '2026-12-11T12:00:00-05:00' }),
      publicEvent({ id: 'evening-too', start: '2026-12-11T18:00:00-05:00' }),
      // Before the days asked for.
      publicEvent({ id: 'before', start: '2026-12-10T18:00:00-05:00' }),
    ]
    expect(byDay(events, ['2026-12-11'])).toEqual([['2026-12-11', ['noon', 'evening', 'evening-too']]])
  })

  it("gives every day of a month's grid, with those of the months before and after", () => {
    const events = [publicEvent({ id: 'before', start: '2026-11-30T20:00:00-05:00' }), publicEvent({ id: 'after', start: '2027-01-02T20:00:00-05:00' })]
    const days = eventsByDay(events, gridDays('2026-12'))
    expect([days.size, ids(days.get('2026-11-30')!), ids(days.get('2027-01-02')!)]).toEqual([35, ['before'], ['after']])
  })
})

describe('calendarMonths', () => {
  it('goes from the month the earliest event starts in, in Québec, to that of the latest one', () => {
    const events = [
      publicEvent({ id: 'a', start: '2026-06-01T18:00:00-04:00' }),
      // 23 h 30 on February 28 in Québec, which is March 1 in UTC.
      publicEvent({ id: 'b', start: '2026-02-28T23:30:00-05:00' }),
      publicEvent({ id: 'c', start: '2027-01-15T18:00:00-05:00' }),
    ]
    expect(calendarMonths(events, '2026-12-09')).toEqual({ first: '2026-02', last: '2027-01' })
  })

  it("always has today's month, even without events", () => {
    expect(calendarMonths([publicEvent({ id: 'a', start: '2026-03-01T18:00:00-05:00' })], '2026-12-09')).toEqual({ first: '2026-03', last: '2026-12' })
    expect(calendarMonths([], '2026-12-09')).toEqual({ first: '2026-12', last: '2026-12' })
  })
})
