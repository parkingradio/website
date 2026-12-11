import { describe, expect, it } from 'vitest'
import ICAL from 'ical.js'
import type { StoredSession } from '../sessions/store.js'
import { storedSession as session, storedSet as set } from '../sessions/test-rows.js'
import { availabilityCalendar, mySessionsCalendar, unavailabilitiesCalendar, sessionsCalendar } from './calendars.js'
import type { CalendarOptions, FeedWithRead } from './calendars.js'

// The team's calendars, as iCalendar (see docs/design/server/team-calendars.md). An iCalendar parser, ical.js, reads
// them back, as calendar apps would.

const SITE = 'https://parking.radio'
const NOW = new Date('2026-11-19T15:30:00Z')
const OPTIONS: CalendarOptions = { siteOrigin: SITE, environment: 'production', now: NOW }
// The team member whose calendar of sessions it is.
const ADMIN = 'admin-1'
// What a session they're assigned to has.
const ASSIGNED = { assignees: [{ id: ADMIN, email: 'admin-1@example.com' }] }

// The events of a calendar, as a parser reads them.
function vevents(body: string) {
  return new ICAL.Component(ICAL.parse(body)).getAllSubcomponents('vevent').map((vevent) => {
    const value = (name: string) => vevent.getFirstPropertyValue(name)
    // A DTSTART or a DTEND.
    const time = (name: 'dtstart' | 'dtend') => value(name) as ICAL.Time
    return { vevent, value, time }
  })
}

const calendarName = (body: string) => new ICAL.Component(ICAL.parse(body)).getFirstPropertyValue('x-wr-calname')

// The one event of the calendar of a session with `fields`, as a parser reads it.
const onlyEvent = (fields: Partial<StoredSession>) => vevents(sessionsCalendar([session(fields)], ADMIN, OPTIONS))[0]

describe('sessionsCalendar', () => {
  it('is named after the sessions, and the environment outside production, and asks to be read again every 15 minutes', () => {
    const body = sessionsCalendar([], ADMIN, OPTIONS)
    expect(body).toContain('\r\nNAME:Parking Radio · sessions\r\nX-WR-CALNAME:Parking Radio · sessions\r\n')
    expect(body).toContain('\r\nREFRESH-INTERVAL;VALUE=DURATION:PT15M\r\nX-PUBLISHED-TTL:PT15M\r\n')
    expect(vevents(body)).toEqual([])
    expect(calendarName(sessionsCalendar([], ADMIN, { ...OPTIONS, environment: 'test' }))).toBe('Parking Radio (test) · sessions')
  })

  it('has each session, with a UID of its own, its times in UTC, free rather than busy, and a link to its admin page', () => {
    const body = sessionsCalendar([session({ description: 'Une soirée.', sets: [set(['Ana', 'Brume']), set(['Cyan'], 'cancelled')] })], ADMIN, OPTIONS)
    expect(body).toContain(
      [
        'BEGIN:VEVENT',
        'UID:session-session-1@parking.radio',
        'DTSTAMP:20261119T153000Z',
        'DTSTART:20261115T020000Z',
        'DTEND:20261115T040000Z',
        'SUMMARY:GUEST MIXES',
        'TRANSP:TRANSPARENT',
        'LOCATION:parking.radio',
        'DESCRIPTION:Ana\\nBrume\\n\\nUne soirée.',
        'URL:https://parking.radio/admin/sessions/session-1',
        'END:VEVENT',
      ].join('\r\n'),
    )
  })

  it("shows the team member as busy during the sessions they're assigned to, unless they're cancelled, and free during the others", () => {
    const transp = (fields: Partial<StoredSession>) => onlyEvent(fields).value('transp')
    expect(transp(ASSIGNED)).toBe('OPAQUE')
    // Along with others.
    expect(transp({ assignees: [{ id: 'admin-0', email: 'admin-0@example.com' }, ...ASSIGNED.assignees] })).toBe('OPAQUE')
    expect(transp({ ...ASSIGNED, status: 'done', announced: false })).toBe('OPAQUE')
    expect(transp({ ...ASSIGNED, status: 'cancelled' })).toBe('TRANSPARENT')
    expect(transp({ assignees: [{ id: 'admin-2', email: 'admin-2@example.com' }] })).toBe('TRANSPARENT')
    expect(transp({})).toBe('TRANSPARENT')
    // Its description doesn't say who's assigned.
    expect(onlyEvent(ASSIGNED).value('description')).not.toMatch(/admin-1/)
  })

  it("marks the sessions the team member is assigned to with a ★, before everything else, even when they're cancelled", () => {
    const summary = (fields: Partial<StoredSession>) => onlyEvent(fields).value('summary')
    expect(summary(ASSIGNED)).toBe('★ GUEST MIXES')
    expect(summary({ assignees: [...ASSIGNED.assignees, { id: 'admin-2', email: 'admin-2@example.com' }] })).toBe('★ GUEST MIXES')
    expect(summary({ ...ASSIGNED, announced: false })).toBe('★ [UNANNOUNCED] GUEST MIXES')
    expect(summary({ ...ASSIGNED, status: 'cancelled', name: 'LES NUITS BASSES TAKEOVER' })).toBe('★ [CANCELLED] LES NUITS BASSES TAKEOVER')
    expect(summary({ assignees: [{ id: 'admin-2', email: 'admin-2@example.com' }] })).toBe('GUEST MIXES')
    // Folded between characters, never inside the ★'s octets.
    const long = sessionsCalendar([session({ ...ASSIGNED, name: 'X'.repeat(64) })], ADMIN, OPTIONS)
    // SUMMARY:, then the ★, of 3 octets, and a space: 12 octets, then 63 X, which make 75.
    expect(long).toContain(`\r\nSUMMARY:★ ${'X'.repeat(63)}\r\n X\r\n`)
    expect(onlyEvent({ ...ASSIGNED, name: 'X'.repeat(64) }).value('summary')).toBe(`★ ${'X'.repeat(64)}`)
  })

  it('marks a cancelled session, then one that is not announced, before its title', () => {
    const summary = (fields: Partial<StoredSession>) => onlyEvent(fields).value('summary')
    const status = (fields: Partial<StoredSession>) => onlyEvent(fields).value('status')
    expect(summary({ status: 'cancelled' })).toBe('[CANCELLED] GUEST MIXES')
    expect(status({ status: 'cancelled' })).toBe('CANCELLED')
    expect(summary({ announced: false })).toBe('[UNANNOUNCED] GUEST MIXES')
    expect(status({ announced: false })).toBeNull()
    expect(summary({ status: 'cancelled', announced: false, name: 'SOIRÉE' })).toBe('[CANCELLED] [UNANNOUNCED] SOIRÉE')
    expect(summary({ status: 'done' })).toBe('GUEST MIXES')
  })

  it("has the description of the session's type, and OPEN JAM for a synth meetup without a lineup that isn't cancelled", () => {
    const description = (fields: Partial<StoredSession>) => onlyEvent(fields).value('description')
    expect(description({ type: 'synth-meetup' })).toMatch(/^OPEN JAM\n\n./)
    expect(description({ type: 'synth-meetup', status: 'cancelled' })).not.toMatch(/OPEN JAM/)
  })
})

describe('mySessionsCalendar', () => {
  it("is named after the team member's sessions", () => {
    expect(mySessionsCalendar([], ADMIN, OPTIONS)).toContain('\r\nNAME:Parking Radio · mes sessions\r\nX-WR-CALNAME:Parking Radio · mes sessions\r\n')
  })

  it('has only the sessions the team member is assigned to, along with others or not, with UIDs of their own, without a ★', () => {
    const rows = [
      session(ASSIGNED),
      session({ id: 'session-2', assignees: [{ id: 'admin-0', email: 'admin-0@example.com' }, ...ASSIGNED.assignees] }),
      session({ id: 'session-3', assignees: [{ id: 'admin-2', email: 'admin-2@example.com' }] }),
      session({ id: 'session-4' }),
    ]
    const events = vevents(mySessionsCalendar(rows, ADMIN, OPTIONS))
    expect(events.map(({ value }) => value('uid'))).toEqual(['my-session-session-1@parking.radio', 'my-session-session-2@parking.radio'])
    expect(events.map(({ value }) => value('summary'))).toEqual(['GUEST MIXES', 'GUEST MIXES'])
  })

  it("shows the team member as busy during their sessions, unless they're cancelled, which stay", () => {
    const of = (fields: Partial<StoredSession>) => {
      const { value } = vevents(mySessionsCalendar([session({ ...ASSIGNED, ...fields })], ADMIN, OPTIONS))[0]
      return { status: value('status'), transp: value('transp') }
    }
    expect(of({})).toEqual({ status: null, transp: 'OPAQUE' })
    expect(of({ status: 'done', announced: false })).toEqual({ status: null, transp: 'OPAQUE' })
    expect(of({ status: 'cancelled' })).toEqual({ status: 'CANCELLED', transp: 'TRANSPARENT' })
  })
})

const feed = (fields: Partial<FeedWithRead['feed']> = {}) => ({ id: 'feed-1', name: 'Séjours', ...fields })
const read = (fields: Partial<FeedWithRead['read']> = {}): FeedWithRead['read'] => ({ events: [], readAt: new Date('2026-11-19T15:00:00Z'), error: null, ...fields })

// An unavailability, from `start` to `end`.
const unavailability = (start: string, end: string, fields: { wholeDay?: boolean; title?: string } = {}) => ({
  start: new Date(start),
  end: new Date(end),
  wholeDay: false,
  title: '',
  ...fields,
})

describe('unavailabilitiesCalendar', () => {
  it('is named after the unavailabilities, and the environment outside production, and asks to be read again every 15 minutes', () => {
    const body = unavailabilitiesCalendar([], OPTIONS)
    expect(calendarName(body)).toBe('Parking Radio · indisponibilités')
    expect(body).toContain('\r\nREFRESH-INTERVAL;VALUE=DURATION:PT15M\r\n')
    expect(vevents(body)).toEqual([])
    expect(calendarName(unavailabilitiesCalendar([], { ...OPTIONS, environment: 'development' }))).toBe('Parking Radio (development) · indisponibilités')
  })

  it('names each unavailability by its title, then its calendar, or by its calendar alone, its times in UTC', () => {
    const events = [unavailability('2026-11-20T14:00:00Z', '2026-11-20T16:00:00Z', { title: 'Réparation' }), unavailability('2026-11-21T14:00:00Z', '2026-11-21T16:00:00Z')]
    const [titled, untitled] = vevents(unavailabilitiesCalendar([{ feed: feed({ name: "Calendrier de l'équipe" }), read: read({ events }) }], OPTIONS))
    expect(titled.value('summary')).toBe("Réparation (Calendrier de l'équipe)")
    expect(untitled.value('summary')).toBe("Calendrier de l'équipe")
    expect(titled.vevent.getFirstProperty('dtstart')!.toICALString()).toBe('DTSTART:20261120T140000Z')
    expect(titled.vevent.getFirstProperty('dtend')!.toICALString()).toBe('DTEND:20261120T160000Z')
    expect(titled.value('transp')).toBe('TRANSPARENT')
    expect(untitled.value('transp')).toBe('TRANSPARENT')
    expect(titled.value('description')).toBeNull()
    expect(titled.value('url')).toBeNull()
  })

  it('keeps whole-day unavailabilities whole-day, by their days in Québec, even when the clocks change', () => {
    // From Saturday, October 31st, to Monday, November 2nd, 2026, excluded, over the night the clocks go back.
    const events = [unavailability('2026-10-31T04:00:00Z', '2026-11-02T05:00:00Z', { wholeDay: true })]
    const body = unavailabilitiesCalendar([{ feed: feed(), read: read({ events }) }], OPTIONS)
    expect(body).toContain('\r\nDTSTART;VALUE=DATE:20261031\r\nDTEND;VALUE=DATE:20261102\r\n')
    const [{ time }] = vevents(body)
    expect(time('dtstart').isDate).toBe(true)
    expect(time('dtstart').toString()).toBe('2026-10-31')
  })

  it('gives unavailabilities UIDs made from what they are, the same from one read to the next, and different for those that are the same', () => {
    const uids = (events: ReturnType<typeof unavailability>[], fields: Partial<FeedWithRead['feed']> = {}) =>
      vevents(unavailabilitiesCalendar([{ feed: feed(fields), read: read({ events }) }], OPTIONS)).map(({ value }) => value('uid') as string)
    const stay = unavailability('2026-11-20T14:00:00Z', '2026-11-22T16:00:00Z', { title: 'Séjour' })
    const repair = unavailability('2026-11-25T14:00:00Z', '2026-11-25T16:00:00Z', { title: 'Réparation' })
    const [first, second] = uids([stay, repair])
    expect(first).toMatch(/^unavailability-[0-9a-f]{32}@parking\.radio$/)
    expect(second).not.toBe(first)
    // Read again, in another order, or with the feed renamed: the same.
    expect(uids([repair, stay])).toEqual([second, first])
    expect(uids([stay, repair], { name: 'Airbnb' })).toEqual([first, second])
    // Any change to the event makes it another one, and so does another feed.
    expect(uids([{ ...stay, title: 'Autre séjour' }])[0]).not.toBe(first)
    expect(uids([{ ...stay, end: new Date('2026-11-22T17:00:00Z') }])[0]).not.toBe(first)
    expect(uids([{ ...stay, wholeDay: true }])[0]).not.toBe(first)
    expect(uids([stay], { id: 'feed-2' })[0]).not.toBe(first)
    // Two stays with the same dates, on the same platform.
    const same = uids([stay, stay, stay])
    expect(new Set(same).size).toBe(3)
    expect(same[0]).toBe(first)
    expect(uids([stay, stay])).toEqual(same.slice(0, 2))
  })

  it("gives what a feed read before its last read failed, and a whole-day event on today about the feed, whose UID is the feed's", () => {
    const events = [unavailability('2026-11-20T14:00:00Z', '2026-11-20T16:00:00Z', { title: 'Réparation' })]
    const failed = { feed: feed({ id: 'feed-2', name: 'Airbnb' }), read: read({ events, error: 'The link answered with an error (404)' }) }
    const never = { feed: feed({ id: 'feed-3', name: 'Équipe' }), read: read({ readAt: null, error: "The link's server can't be reached" }) }
    // NOW is November 19th in Québec, at 10:30.
    const [unavailabilityOf, failedEvent, neverEvent] = vevents(unavailabilitiesCalendar([{ feed: feed(), read: read() }, failed, never], OPTIONS))
    expect(unavailabilityOf.value('summary')).toBe('Réparation (Airbnb)')

    expect(failedEvent.value('uid')).toBe('feed-feed-2@parking.radio')
    expect(failedEvent.value('summary')).toBe('[REFRESH ERROR] Airbnb')
    expect(failedEvent.time('dtstart').toString()).toBe('2026-11-19')
    expect(failedEvent.time('dtend').toString()).toBe('2026-11-20')
    expect(failedEvent.value('description')).toBe(
      'The last read of this calendar feed failed. The link answered with an error (404).\nIt was last read successfully on 2026-11-19 10:00, Québec time.',
    )
    expect(failedEvent.value('transp')).toBe('TRANSPARENT')
    expect(failedEvent.value('url')).toBe('https://parking.radio/admin/calendrier')

    expect(neverEvent.value('uid')).toBe('feed-feed-3@parking.radio')
    expect(neverEvent.value('summary')).toBe('[REFRESH ERROR] Équipe')
    expect(neverEvent.value('description')).toBe(
      "The last read of this calendar feed failed. The link's server can't be reached.\nIt hasn't been read successfully since the server started.",
    )
  })

  it("puts the event about a feed whose last read failed on today in Québec, even when it's already tomorrow in UTC", () => {
    const failed = { feed: feed(), read: read({ error: 'Failed' }) }
    const [event] = vevents(unavailabilitiesCalendar([failed], { ...OPTIONS, now: new Date('2026-11-20T03:00:00Z') }))
    expect(event.time('dtstart').toString()).toBe('2026-11-19')
  })
})

describe('availabilityCalendar', () => {
  const stretch = (start: string, end: string) => ({ start: new Date(start), end: new Date(end) })

  it('is named after the available time, in French, and the environment outside production, and asks to be read again every 15 minutes', () => {
    const body = availabilityCalendar([], [], OPTIONS)
    expect(calendarName(body)).toBe('Parking Radio · disponibilités')
    expect(body).toContain('\r\nNAME:Parking Radio · disponibilités\r\n')
    expect(body).toContain('\r\nREFRESH-INTERVAL;VALUE=DURATION:PT15M\r\n')
    expect(vevents(body)).toEqual([])
    expect(calendarName(availabilityCalendar([], [], { ...OPTIONS, environment: 'test' }))).toBe('Parking Radio (test) · disponibilités')
  })

  it('has each stretch, with a UID from the environment and its start, its times in UTC, free rather than busy, and a link to its day in Calendrier', () => {
    // From 21:00 on November 20th in Québec, already the 21st in UTC, to 15:00 on the 22nd: one event across midnight.
    const body = availabilityCalendar([stretch('2026-11-21T02:00:00Z', '2026-11-22T20:00:00Z')], [], OPTIONS)
    const [{ vevent, value }] = vevents(body)
    expect(vevents(body)).toHaveLength(1)
    expect(value('uid')).toBe('availability-production-20261121T020000Z@parking.radio')
    expect(vevent.getFirstProperty('dtstart')!.toICALString()).toBe('DTSTART:20261121T020000Z')
    expect(vevent.getFirstProperty('dtend')!.toICALString()).toBe('DTEND:20261122T200000Z')
    expect(vevent.getFirstProperty('dtstamp')!.toICALString()).toBe('DTSTAMP:20261119T153000Z')
    expect(value('summary')).toBe('disponible')
    expect(value('transp')).toBe('TRANSPARENT')
    expect(value('url')).toBe('https://parking.radio/admin/calendrier?day=2026-11-20')
    expect(value('description')).toBeNull()
    const [other] = vevents(availabilityCalendar([stretch('2026-11-21T02:00:00Z', '2026-11-22T20:00:00Z')], [], { ...OPTIONS, environment: 'test' }))
    expect(other.value('uid')).toBe('availability-test-20261121T020000Z@parking.radio')
  })

  it('gives times, rather than dates, to a stretch from 00:00 to 00:00, even over the night the clocks go back', () => {
    // From 00:00 on Saturday, October 31st, to 00:00 on Monday, November 2nd, 2026, in Québec.
    const body = availabilityCalendar([stretch('2026-10-31T04:00:00Z', '2026-11-02T05:00:00Z')], [], OPTIONS)
    expect(body).toContain('\r\nDTSTART:20261031T040000Z\r\nDTEND:20261102T050000Z\r\n')
    const [{ time, value }] = vevents(body)
    expect(time('dtstart').isDate).toBe(false)
    expect(value('url')).toBe('https://parking.radio/admin/calendrier?day=2026-10-31')
  })

  it('has the stretches by start, then a whole-day event on today about each feed whose last read failed, with a UID of its own', () => {
    const failed = { feed: feed({ id: 'feed-2', name: 'Loft' }), read: read({ readAt: null, error: "The link's server can't be reached" }) }
    const stretches = [stretch('2026-11-20T14:00:00Z', '2026-11-20T16:00:00Z'), stretch('2026-11-21T14:00:00Z', '2026-11-21T16:00:00Z')]
    // Already November 20th in UTC, still the 19th in Québec.
    const events = vevents(availabilityCalendar(stretches, [{ feed: feed(), read: read() }, failed], { ...OPTIONS, now: new Date('2026-11-20T03:00:00Z') }))
    expect(events.map(({ value }) => value('summary'))).toEqual(['disponible', 'disponible', '[REFRESH ERROR] Loft'])
    const [, , error] = events
    expect(error.value('uid')).toBe('availability-feed-feed-2@parking.radio')
    expect(error.time('dtstart').isDate).toBe(true)
    expect(error.time('dtstart').toString()).toBe('2026-11-19')
    expect(error.time('dtend').toString()).toBe('2026-11-20')
    expect(error.value('description')).toBe(
      "The last read of this calendar feed failed. The link's server can't be reached.\nIt hasn't been read successfully since the server started.",
    )
    expect(error.value('transp')).toBe('TRANSPARENT')
    expect(error.value('url')).toBe('https://parking.radio/admin/calendrier')
  })
})
