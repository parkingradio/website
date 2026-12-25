import { describe, expect, it } from 'vitest'
import type { Application, PerformanceTypeId } from './application-fields'
import {
  EMPTY_SESSION_FORM,
  applicationsPerformance,
  followedPerformance,
  findApplication,
  pickedApplication,
  pickedApplications,
  checkSession,
  checkSet,
  durationOf,
  emptySessionFields,
  listedSet,
  listedSetFields,
  minutesOf,
  newSetFormValues,
  sessionFormValues,
  pickedSlot,
  sessionTimes,
  slotChanges,
  startChanges,
  setFormValues,
  newSetDuration,
  shownSet,
  typeName,
  setsMinutes,
  assigneeIds,
  tracksOf,
} from './session-fields'
import type { Session, SessionFormValues, SetFormValues, StudioSet } from './session-fields'
import { TIME_SLOTS } from './time-slots'

// The client's copies of the server's rules for sessions and sets, which must agree with them (see
// server/src/sessions/fields.test.ts), and how the forms' times of day become what the server takes.

const TRACKED = {
  createdAt: '2026-10-01T16:00:00.000Z',
  createdBy: 'admin@example.com',
  updatedBy: null,
  updatedAt: null,
  status: 'planned' as const,
  statusUpdatedBy: null,
  statusUpdatedAt: null,
}

// An application, as a session gives it, and as a set gives an artist's.
const link = (id: string) => ({ id, receivedAt: '2026-09-01T16:00:00.000Z' })
const setLink = (id: string, artistId: string) => ({ ...link(id), artistId })

function studioSet(fields: Partial<StudioSet>): StudioSet {
  return {
    id: 'set-1',
    performers: [{ id: 'artist-1', name: 'Aurore' }],
    durationMinutes: null,
    performanceTypes: [],
    otherPerformanceType: '',
    genres: [],
    soundcloudTrack: null,
    youtubeVideo: null,
    youtubeVideoOffsetMs: 0,
    cover: null,
    applications: [],
    tracklist: [],
    ...TRACKED,
    staffPick: false,
    staffPickUpdatedBy: null,
    staffPickUpdatedAt: null,
    unlisted: false,
    unlistedUpdatedBy: null,
    unlistedUpdatedAt: null,
    ...fields,
  }
}

function session(start: string | null, durationMinutes: number, sets: StudioSet[] = []): Session {
  return {
    id: 'session-1',
    start,
    end: start && new Date(Date.parse(start) + durationMinutes * 60000).toISOString(),
    durationMinutes,
    type: 'guest-mixes',
    takeover: null,
    application: null,
    name: '',
    title: 'GUEST MIXES',
    raEvent: null,
    description: '',
    effectiveDescription: 'LIVE STREAMING FROM QUÉBEC CITY. SPACE OPEN TO PUBLIC',
    hasFlyer: false,
    assignees: [],
    sets,
    ...TRACKED,
    announced: false,
    announcedUpdatedBy: null,
    announcedUpdatedAt: null,
    notes: '',
    notesUpdatedBy: null,
    notesUpdatedAt: null,
  }
}

describe('durations', () => {
  it('are hours and minutes, either of which can be left empty, or both, for none', () => {
    expect(minutesOf({ hours: '1', minutes: '30' })).toBe(90)
    expect(minutesOf({ hours: '', minutes: '45' })).toBe(45)
    expect(minutesOf({ hours: '2', minutes: ' ' })).toBe(120)
    expect(minutesOf({ hours: '', minutes: '' })).toBeNull()
    expect(minutesOf({ hours: '1', minutes: '60' })).toBeUndefined()
    expect(minutesOf({ hours: '-1', minutes: '' })).toBeUndefined()
    expect(minutesOf({ hours: '1.5', minutes: '' })).toBeUndefined()
    expect(durationOf(90)).toEqual({ hours: '1', minutes: '30' })
    expect(durationOf(null)).toEqual({ hours: '', minutes: '' })
  })
})

describe('sessionTimes', () => {
  const times = (day: string, start: string, endDay: string, end: string) => {
    const result = sessionTimes({ ...EMPTY_SESSION_FORM, day, start, endDay, end })
    return 'errors' in result ? result.errors : { start: result.start?.toISOString(), durationMinutes: result.durationMinutes }
  }

  it('starts and ends on their days, in Québec time', () => {
    expect(times('2026-11-14', '21:00', '2026-11-14', '22:30')).toEqual({ start: '2026-11-15T02:00:00.000Z', durationMinutes: 90 })
    expect(times('2026-11-14', '23:00', '2026-11-15', '01:00')).toEqual({ start: '2026-11-15T04:00:00.000Z', durationMinutes: 120 })
  })

  it('lasts several days, if need be', () => {
    // A weekend.
    expect(times('2026-11-13', '18:00', '2026-11-15', '02:00')).toEqual({ start: '2026-11-13T23:00:00.000Z', durationMinutes: 32 * 60 })
    expect(times('2026-11-14', '21:00', '2027-11-14', '21:00')).toEqual({ start: '2026-11-15T02:00:00.000Z', durationMinutes: 365 * 24 * 60 })
  })

  it('refuses an end that is not after the start, rather than moving it to the next day', () => {
    const notAfter = { end: 'La fin doit être après le début.' }
    expect(times('2026-11-14', '23:00', '2026-11-14', '01:00')).toEqual(notAfter)
    expect(times('2026-11-14', '21:00', '2026-11-14', '21:00')).toEqual(notAfter)
    expect(times('2026-11-14', '21:00', '2026-11-13', '23:00')).toEqual(notAfter)
  })

  it('lasts as long as the clocks say, across a change of the clocks', () => {
    // Clocks fall back at 2:00 on November 1st, 2026: from midnight to 3:00 is 4 hours.
    expect(times('2026-11-01', '00:00', '2026-11-01', '03:00')).toEqual({ start: '2026-11-01T04:00:00.000Z', durationMinutes: 240 })
    expect(times('2026-10-31', '21:00', '2026-11-01', '21:00')).toEqual({ start: '2026-11-01T01:00:00.000Z', durationMinutes: 1500 })
    // When they spring forward, the same is 23 hours.
    expect(times('2026-03-07', '21:00', '2026-03-08', '21:00')).toEqual({ start: '2026-03-08T02:00:00.000Z', durationMinutes: 1380 })
  })

  it("refuses a time that clocks skip as they spring forward, at 2:00 on March 8th, 2026", () => {
    const skipped = "Cette heure n'existe pas cette nuit-là, au passage à l'heure d'été."
    expect(times('2026-03-08', '02:30', '2026-03-08', '04:00')).toEqual({ start: skipped })
    expect(times('2026-03-07', '23:00', '2026-03-08', '02:30')).toEqual({ end: skipped })
    expect(times('2026-03-08', '02:30', '2026-03-08', '02:45')).toEqual({ start: skipped, end: skipped })
  })

  it('takes the first of the two times that happen twice as the start, and the first of the two after the start as the end', () => {
    expect(times('2026-11-01', '01:30', '2026-11-01', '02:30')).toEqual({ start: '2026-11-01T05:30:00.000Z', durationMinutes: 120 })
    // The second 1:15, after the first 1:30.
    expect(times('2026-11-01', '01:30', '2026-11-01', '01:15')).toEqual({ start: '2026-11-01T05:30:00.000Z', durationMinutes: 45 })
    // The first 1:45, which is after the first 1:30.
    expect(times('2026-11-01', '01:30', '2026-11-01', '01:45')).toEqual({ start: '2026-11-01T05:30:00.000Z', durationMinutes: 15 })
    expect(times('2026-11-01', '00:30', '2026-11-01', '01:30')).toEqual({ start: '2026-11-01T04:30:00.000Z', durationMinutes: 60 })
  })

  it('says what is missing or invalid', () => {
    expect(times('', '', '', '')).toEqual({
      day: 'Choisissez la date de début.',
      start: "Indiquez l'heure de début.",
      endDay: 'Choisissez la date de fin.',
      end: "Indiquez l'heure de fin.",
    })
    expect(times('20261-01-01', '25:00', '2026-02-30', '21:00')).toEqual({
      day: 'La date de début est invalide.',
      start: "L'heure de début est invalide.",
      endDay: 'La date de fin est invalide.',
    })
  })

  it('checks that the session takes place within the years 2000 to 2999, in UTC', () => {
    const years = 'Une session a lieu entre les années 2000 et 2999.'
    // 19:00 in Québec is midnight in UTC, which is already 2000.
    expect(times('1999-12-31', '19:00', '1999-12-31', '20:00')).toEqual({ start: '2000-01-01T00:00:00.000Z', durationMinutes: 60 })
    expect(times('1999-12-31', '18:00', '1999-12-31', '20:00')).toEqual({ day: years })
    expect(times('2999-12-31', '19:00', '2999-12-31', '20:00')).toEqual({ day: years })
    // It ends by the start of 3000, which isn't part of it.
    expect(times('2999-12-31', '18:00', '2999-12-31', '19:00')).toEqual({ start: '2999-12-31T23:00:00.000Z', durationMinutes: 60 })
    expect(times('2999-12-31', '18:00', '2999-12-31', '19:01')).toEqual({ endDay: years })
    // As a year is typed in a date field.
    expect(times('0002-11-14', '21:00', '2026-11-15', '01:00')).toEqual({ day: years })
    expect(times('2026-11-14', '21:00', '0002-11-15', '01:00')).toEqual({ end: 'La fin doit être après le début.' })
  })

  it("takes only the duration of a session whose date isn't known yet, however long", () => {
    const undated = (hours: string, minutes: string) => {
      const result = sessionTimes({ ...EMPTY_SESSION_FORM, undated: true, day: 'x', duration: { hours, minutes } })
      return 'errors' in result ? result.errors : result
    }
    expect(undated('4', '')).toEqual({ start: null, durationMinutes: 240 })
    expect(undated('100', '1')).toEqual({ start: null, durationMinutes: 6001 })
    expect(undated('', '')).toEqual({ duration: 'Indiquez la durée de la session.' })
    expect(undated('0', '0')).toEqual({ duration: 'La durée est invalide.' })
    // Longer than the time from the start of 2000 to the start of 3000.
    expect(undated('8765832', '0')).toEqual({ start: null, durationMinutes: 525949920 })
    expect(undated('8765832', '1')).toEqual({ duration: 'La durée est invalide.' })
  })
})

describe('startChanges', () => {
  const form = (changes: Partial<SessionFormValues>): SessionFormValues => ({ ...EMPTY_SESSION_FORM, ...changes })

  it("gives the end the start's day while it has none, then keeps its distance in days from the start's", () => {
    expect(startChanges(form({}), { day: '2026-11-14' })).toEqual({ day: '2026-11-14', lastDay: '2026-11-14', endDay: '2026-11-14' })
    const overnight = form({ day: '2026-11-14', lastDay: '2026-11-14', endDay: '2026-11-15' })
    expect(startChanges(overnight, { day: '2026-11-21' })).toEqual({ day: '2026-11-21', lastDay: '2026-11-21', endDay: '2026-11-22' })
    expect(startChanges(overnight, { day: '2026-12-31' })).toMatchObject({ endDay: '2027-01-01' })
    // An end's day that the team member chose first stays.
    expect(startChanges(form({ endDay: '2026-11-15' }), { day: '2026-11-14' })).toEqual({ day: '2026-11-14', lastDay: '2026-11-14' })
  })

  it("keeps the distance from the last day the start had, while the start's day isn't one", () => {
    const overnight = form({ day: '2026-11-14', lastDay: '2026-11-14', endDay: '2026-11-15' })
    const cleared = { ...overnight, ...startChanges(overnight, { day: '' }) }
    expect(cleared).toMatchObject({ day: '', lastDay: '2026-11-14', endDay: '2026-11-15' })
    const typed = { ...cleared, ...startChanges(cleared, { day: '2026-11-02' }) }
    expect(typed).toMatchObject({ day: '2026-11-02', endDay: '2026-11-03' })
    expect({ ...typed, ...startChanges(typed, { day: '2026-11-21' }) }).toMatchObject({ day: '2026-11-21', endDay: '2026-11-22' })
  })

  it('keeps the distance through every year a date field goes through as a year is typed', () => {
    let typing = form({ day: '2026-11-14', lastDay: '2026-11-14', endDay: '2026-11-15', start: '21:00', end: '01:00' })
    for (const day of ['0002-11-21', '0020-11-21', '0202-11-21', '2027-11-21']) {
      typing = { ...typing, ...startChanges(typing, { day }) }
      expect(typing.endDay, day).toBe(`${day.slice(0, 4)}-11-22`)
    }
  })

  it('fills an empty end in, as long after the start as the duration, once the start is a day and a time the clocks show', () => {
    const undated = form({ duration: { hours: '2', minutes: '30' } })
    // The start's time first, then its day, or the other way around.
    expect(startChanges(undated, { start: '23:00' })).toEqual({ start: '23:00' })
    expect(startChanges({ ...undated, start: '23:00' }, { day: '2026-11-14' })).toEqual({ day: '2026-11-14', lastDay: '2026-11-14', endDay: '2026-11-15', end: '01:30' })
    const withDay = { ...undated, ...startChanges(undated, { day: '2026-11-14' }) }
    expect(withDay).toMatchObject({ endDay: '2026-11-14', end: '' })
    expect(startChanges(withDay, { start: '23:00' })).toEqual({ start: '23:00', endDay: '2026-11-15', end: '01:30' })
    // Across a change of the clocks, as they show it: 4 hours after 23:00 on October 31st, 2026, is 2:00.
    expect(startChanges({ ...undated, day: '2026-10-31', duration: { hours: '4', minutes: '' } }, { start: '23:00' })).toMatchObject({ endDay: '2026-11-01', end: '02:00' })
    // Not at a time the clocks skip, nor once there's an end, nor without a duration.
    expect(startChanges({ ...undated, day: '2026-03-08' }, { start: '02:30' })).toEqual({ start: '02:30' })
    expect(startChanges({ ...withDay, end: '22:00' }, { start: '21:00' })).toEqual({ start: '21:00' })
    expect(startChanges({ ...withDay, duration: { hours: '', minutes: '' } }, { start: '21:00' })).toEqual({ start: '21:00' })

    // A session that's changed keeps lasting as long as it did when its form opened.
    const opened = { ...sessionFormValues(session('2026-11-15T02:00:00.000Z', 240)), end: '' }
    expect(startChanges(opened, { start: '22:00' })).toEqual({ start: '22:00', endDay: '2026-11-15', end: '02:00' })
  })
})

describe("the programmation's time slots", () => {
  const form = (changes: Partial<SessionFormValues>): SessionFormValues => ({ ...EMPTY_SESSION_FORM, ...changes })
  const slot = TIME_SLOTS[1]

  it("fill the start's and the end's times in, with the end on the start's day, or empty while the start has none", () => {
    const overnight = form({ day: '2026-11-14', lastDay: '2026-11-14', start: '21:00', endDay: '2026-11-15', end: '01:00' })
    expect(slotChanges(overnight, slot)).toEqual({ start: '13:00', end: '17:00', endDay: '2026-11-14' })
    const noDay = form({ lastDay: '2026-11-14', endDay: '2026-11-15' })
    const picked = { ...noDay, ...slotChanges(noDay, slot) }
    expect(picked).toMatchObject({ start: '13:00', endDay: '', end: '17:00' })
    // The end then takes the start's day once it has one.
    expect(startChanges(picked, { day: '2026-11-21' })).toMatchObject({ endDay: '2026-11-21' })
  })

  it("set only the duration, to their length, while the session's date isn't known", () => {
    const undated = form({ undated: true, day: '2026-11-14', start: '21:00', endDay: '2026-11-15', end: '01:00' })
    expect(slotChanges(undated, slot)).toEqual({ duration: { hours: '4', minutes: '0' } })
  })

  it("show the one whose times are the start's and the end's, with the end on the start's day, as picked", () => {
    const picked = form({ day: '2026-11-14', start: '18:00', endDay: '2026-11-14', end: '22:00' })
    expect(pickedSlot(picked)).toBe('18-22')
    // Before the start has a day, too.
    expect(pickedSlot({ ...picked, day: '', endDay: '' })).toBe('18-22')
    expect(pickedSlot({ ...picked, endDay: '2026-11-15' })).toBeNull()
    expect(pickedSlot({ ...picked, end: '23:00' })).toBeNull()
    expect(pickedSlot({ ...picked, undated: true })).toBeNull()
  })
})

describe('checkSession', () => {
  const FORM: SessionFormValues = {
    ...EMPTY_SESSION_FORM,
    day: '2026-11-14',
    start: '21:00',
    endDay: '2026-11-15',
    end: '01:00',
    type: 'takeover',
    takeover: { id: 'collective-1', name: 'Ondes' },
    application: link('application-1'),
    name: '  HAUTE   RIVE\nTAKEOVER ',
    raEvent: { id: '6683745', url: 'https://ra.co/events/6683745' },
  }

  it('returns what the server is sent: the start with its offset, the duration, the ids, the name cleaned up and the event on RA by its id', () => {
    expect(checkSession(FORM)).toEqual({
      fields: {
        start: '2026-11-14T21:00-05:00',
        durationMinutes: 240,
        type: 'takeover',
        takeover: 'collective-1',
        // As the session has it.
        application: 'application-1',
        name: 'HAUTE RIVE TAKEOVER',
        raEvent: '6683745',
        description: '',
        assignees: [],
      },
    })
    // The collective picked stays in the form for a takeover, but another type doesn't send it.
    expect(checkSession({ ...FORM, type: 'live-performance', raEvent: null, undated: true, duration: { hours: '3', minutes: '' } }).fields).toEqual({
      start: null,
      durationMinutes: 180,
      type: 'live-performance',
      takeover: null,
      // Like its collective, it stays in the form, but only a takeover sends it.
      application: null,
      name: 'HAUTE RIVE TAKEOVER',
      raEvent: null,
      description: '',
      assignees: [],
    })
  })

  it('needs a type, a collective for a takeover, and a name for a session of type other', () => {
    expect(checkSession({ ...FORM, type: null }).errors).toEqual({ type: 'Choisissez le type de la session.' })
    expect(checkSession({ ...FORM, takeover: null }).errors).toEqual({ takeover: 'Choisissez le collectif du takeover.' })
    expect(checkSession({ ...FORM, type: 'other', name: ' ' }).errors).toEqual({ name: 'Indiquez le nom de la session.' })
    expect(checkSession({ ...FORM, type: 'guest-mixes', name: ' ' }).fields).toMatchObject({ type: 'guest-mixes', takeover: null, name: '' })
    expect(checkSession({ ...FORM, type: 'other', name: 'ATELIER DE DJing' }).fields).toMatchObject({ type: 'other', name: 'ATELIER DE DJing' })
  })

  it('says what is wrong with each field', () => {
    expect(checkSession({ ...FORM, start: '', name: 'x'.repeat(101) }).errors).toEqual({
      start: "Indiquez l'heure de début.",
      name: 'Le nom dépasse 100 caractères.',
    })
  })

  // Clocks fall back from 2:00 to 1:00 on November 1st, 2026, so that night's times from 1:00 to 2:00 happen twice:
  // first at 5:00 UTC, then at 6:00 UTC.
  it('keeps a session that starts at the second 1:30 where it is while its start is unchanged', () => {
    const form = sessionFormValues(session('2026-11-01T06:30:00.000Z', 60))
    expect(form).toMatchObject({ day: '2026-11-01', start: '01:30', endDay: '2026-11-01', end: '02:30' })
    expect(checkSession({ ...form, name: 'AUTRE' }).fields).toMatchObject({ start: '2026-11-01T01:30-05:00', durationMinutes: 60 })
    // Its start and its end each stay what they were while they're left as they were: changing the end keeps the start.
    expect(checkSession({ ...form, end: '02:00' }).fields).toMatchObject({ start: '2026-11-01T01:30-05:00', durationMinutes: 30 })
    // A start that's typed is the first of the two again.
    expect(checkSession({ ...form, start: '01:15' }).fields).toMatchObject({ start: '2026-11-01T01:15-04:00', durationMinutes: 135 })
  })

  it('keeps a session that ends at the second 1:30 where it ends while its end is unchanged', () => {
    const form = sessionFormValues(session('2026-11-01T04:00:00.000Z', 150))
    expect(form).toMatchObject({ day: '2026-11-01', start: '00:00', endDay: '2026-11-01', end: '01:30' })
    // Changing the start keeps the end at the second 1:30, rather than the first.
    expect(checkSession({ ...form, start: '00:30' }).fields).toMatchObject({ start: '2026-11-01T00:30-04:00', durationMinutes: 120 })
    // An end that's typed is the first of the two after the start.
    expect(checkSession({ ...form, end: '01:45' }).fields).toMatchObject({ start: '2026-11-01T00:00-04:00', durationMinutes: 105 })
  })

  it('reads the days and times of a session that lasts several days', () => {
    const form = sessionFormValues(session('2026-11-13T23:00:00.000Z', 32 * 60))
    expect(form).toMatchObject({ day: '2026-11-13', lastDay: '2026-11-13', start: '18:00', endDay: '2026-11-15', end: '02:00' })
    expect(checkSession({ ...form, name: 'X' }).fields).toMatchObject({ start: '2026-11-13T18:00-05:00', durationMinutes: 32 * 60 })
  })

  it('names a session as its type does, with its collective in upper case for a takeover', () => {
    expect(typeName('guest-mixes', null)).toBe('GUEST MIXES')
    expect(typeName('live-performance', null)).toBe('LIVE PERFORMANCE')
    expect(typeName('synth-meetup', null)).toBe('SYNTH MEETUPS')
    expect(typeName('takeover', { name: 'Saut de Clôture' })).toBe('SAUT DE CLÔTURE TAKEOVER')
    expect(typeName('takeover', null)).toBeNull()
    expect(typeName('other', null)).toBeNull()
  })

  it('tells the fields whose errors say they are missing, which are empty, from those whose values are wrong', () => {
    // The fields with errors, and those of them that are empty, whose errors say that they're missing.
    const withErrors = (form: SessionFormValues) => {
      const empty = emptySessionFields(form)
      const fields = Object.keys(checkSession(form).errors ?? {}) as (keyof SessionFormValues)[]
      return { fields, empty: fields.filter((field) => empty[field]) }
    }
    expect(withErrors(EMPTY_SESSION_FORM)).toEqual({ fields: ['day', 'start', 'endDay', 'end', 'type'], empty: ['day', 'start', 'endDay', 'end', 'type'] })
    expect(withErrors({ ...FORM, takeover: null })).toEqual({ fields: ['takeover'], empty: ['takeover'] })
    expect(withErrors({ ...FORM, type: 'other', name: ' \n ' })).toEqual({ fields: ['name'], empty: ['name'] })
    expect(withErrors({ ...FORM, undated: true })).toEqual({ fields: ['duration'], empty: ['duration'] })
    expect(withErrors({ ...FORM, undated: true, duration: { hours: '0', minutes: '' } })).toEqual({ fields: ['duration'], empty: [] })
    expect(withErrors({ ...FORM, endDay: '2026-11-14' })).toEqual({ fields: ['end'], empty: [] })
    expect(withErrors({ ...FORM, day: '20260-11-14' })).toEqual({ fields: ['day'], empty: [] })
  })

  it("shows a session whose date isn't known by its duration", () => {
    expect(sessionFormValues(session(null, 90))).toMatchObject({ undated: true, day: '', duration: { hours: '1', minutes: '30' } })
  })
})

describe("a session's assignees", () => {
  const louis = { id: 'admin-2', email: 'Louis@example.com' }
  const camille = { id: 'admin-3', email: 'camille@example.com' }
  const revoked = { id: 'admin-9', email: 'revoque@example.com' }

  it('are sent by id, so that their order is no change', () => {
    expect(assigneeIds([louis, camille])).toEqual(assigneeIds([camille, louis]))
    expect(assigneeIds([camille, revoked, louis])).toEqual(['admin-2', 'admin-3', 'admin-9'])
  })
})

describe("a new set's duration", () => {
  const sets = (...durations: (number | null)[]) => durations.map((durationMinutes, i) => studioSet({ id: `set-${i}`, durationMinutes }))

  it("is an hour, or what's left of the session after its sets, cancelled ones included, or none when they fill it", () => {
    expect(newSetDuration({ durationMinutes: 240, sets: [] })).toBe(60)
    expect(newSetDuration({ durationMinutes: 240, sets: sets(60, null, 150) })).toBe(30)
    expect(newSetDuration({ durationMinutes: 240, sets: [...sets(60, 150), studioSet({ durationMinutes: 30, status: 'cancelled' })] })).toBeNull()
    expect(newSetDuration({ durationMinutes: 240, sets: sets(300) })).toBeNull()
    expect(newSetDuration({ durationMinutes: 45, sets: [] })).toBe(45)
    // While the session's times aren't valid.
    expect(newSetDuration({ durationMinutes: null, sets: sets(600) })).toBe(60)
    expect(newSetFormValues({ durationMinutes: 240, sets: sets(150) }).duration).toEqual({ hours: '1', minutes: '0' })
    expect(newSetFormValues({ durationMinutes: 240, sets: sets(240) }).duration).toEqual({ hours: '', minutes: '' })
  })
})

describe("how long a session's sets last together", () => {
  it('is the sum of their durations, cancelled ones included, an unknown one counting for nothing', () => {
    expect(setsMinutes([])).toBe(0)
    const sets = [null, 60, 45].map((durationMinutes, i) => studioSet({ id: `set-${i}`, durationMinutes }))
    expect(setsMinutes([...sets, studioSet({ durationMinutes: 30, status: 'cancelled' })])).toBe(135)
  })
})

describe('checkSet', () => {
  const FORM: SetFormValues = {
    ...newSetFormValues({ durationMinutes: 240, sets: [] }),
    performers: [
      { id: 'artist-1', name: 'Aurore' },
      { id: 'artist-2', name: 'Brume' },
    ],
    performanceTypes: ['live-performance', 'dj'],
    otherPerformanceType: '  Synthé   modulaire ',
    genres: ['ambient', 'techno'],
    soundcloudTrack: ' https://soundcloud.com/parkingdotradio/3tons ',
    youtubeVideo: '',
    // Brume's then Aurore's, which are sent in no order: sorted.
    applications: [setLink('application-2', 'artist-2'), setLink('application-1', 'artist-1')],
  }

  it('returns what the server is sent: the ids, the duration, the performance types in order, the other one cleaned up, and the links trimmed', () => {
    expect(checkSet(FORM)).toEqual({
      fields: {
        performers: [{ id: 'artist-1' }, { id: 'artist-2' }],
        durationMinutes: 60,
        performanceTypes: ['dj', 'live-performance'],
        otherPerformanceType: 'Synthé modulaire',
        genres: ['ambient', 'techno'],
        soundcloudTrack: 'https://soundcloud.com/parkingdotradio/3tons',
        youtubeVideo: null,
        youtubeVideoOffsetMs: 0,
        applications: ['application-1', 'application-2'],
        tracklist: [],
      },
    })
  })

  it('takes where the track starts in the video in seconds, with up to 3 decimals, after a comma or a point, up to a day either way', () => {
    const offset = (videoOffset: string) => checkSet({ ...FORM, youtubeVideo: 'https://youtu.be/dQw4w9WgXcQ', videoOffset })
    for (const [typed, ms] of [['', 0], [' 4,5 ', 4500], ['-4.5', -4500], ['-0', 0], ['12', 12000], ['0,001', 1], ['-86400', -86_400_000]] as const) {
      expect(offset(typed).fields, typed).toMatchObject({ youtubeVideoOffsetMs: ms })
    }
    for (const typed of ['4,5 s', '4,5678', '+4', '86400,001', '-', ',5', '4.']) {
      expect(offset(typed).errors, typed).toEqual({
        videoOffset: 'Le décalage doit être un nombre de secondes, p. ex. « 4,5 » ou « -4,5 », avec au plus 3 décimales, et au plus un jour.',
      })
    }
    // 0 without a video, as the server has it, whatever's typed.
    expect(checkSet({ ...FORM, youtubeVideo: ' ', videoOffset: '4,5 s' }).fields).toMatchObject({ youtubeVideo: null, youtubeVideoOffsetMs: 0 })
  })

  it("shows where the set's track starts in its video in seconds, with a comma, or nothing for 0", () => {
    expect(setFormValues(studioSet({ youtubeVideoOffsetMs: -4500 })).videoOffset).toBe('-4,5')
    expect(setFormValues(studioSet({ youtubeVideoOffsetMs: 1 })).videoOffset).toBe('0,001')
    expect(setFormValues(studioSet({ youtubeVideoOffsetMs: 0 })).videoOffset).toBe('')
  })

  it('takes a duration from a minute, or none while it is not known', () => {
    const duration = (hours: string, minutes: string) => checkSet({ ...FORM, duration: { hours, minutes } })
    expect(duration('', '').fields).toMatchObject({ durationMinutes: null })
    expect(duration('', '1').fields).toMatchObject({ durationMinutes: 1 })
    expect(duration('25', '').fields).toMatchObject({ durationMinutes: 1500 })
    for (const [hours, minutes] of [['0', '0'], ['1', '60'], ['x', ''], ['-1', ''], ['8765832', '1']]) {
      expect(duration(hours, minutes).errors, `${hours} h ${minutes}`).toEqual({ duration: 'La durée est invalide.' })
    }
  })

  it('says what is wrong with each field', () => {
    expect(
      checkSet({
        ...FORM,
        performers: [],
        duration: { hours: '', minutes: '75' },
        otherPerformanceType: 'x'.repeat(61),
      }).errors,
    ).toEqual({
      performers: 'Choisissez au moins un artiste.',
      duration: 'La durée est invalide.',
      otherPerformanceType: 'La prestation « Autre » dépasse 60 caractères.',
    })
  })
})

describe("a set's tracks", () => {
  it.each([
    ['a point', '1. A - x\n2. B - y', ['A - x', 'B - y']],
    ['a parenthesis, with blank lines', ' 1) A\n\n  2)  B \r\n', ['A', 'B']],
    ['a dash, and zeros', '01 - A\n02 - 808 State - Pacific', ['A', '808 State - Pacific']],
    ['other dashes', '1 – A\n2 — B\n3 − C\n4\u2011D', ['A', 'B', 'C', 'D']],
    ['a bar or a bullet', '1 | A\n2 • B\n3 · C', ['A', 'B', 'C']],
    ['no space', '1.A\n2.B', ['A', 'B']],
    ['several marks', '1.) A\n2.- B', ['A', 'B']],
    ['only a space, or a tab', '01 A\n02\tB', ['A', 'B']],
    ['a mark that is also in a name', '1. ...And Oceans - A\n2. 2 Unlimited - No Limit', ['...And Oceans - A', '2 Unlimited - No Limit']],
  ])('lose their numbers when they are all numbered in order from 1, with %s', (_, typed, tracks) => {
    expect(tracksOf(typed)).toEqual(tracks)
  })

  it.each([
    ['there is only one', '1 Giant Leap - My Culture'],
    ['only the first one starts with a number', '808 State - Pacific\nA - x'],
    ['one has no number', '1. A\nw/ B\n2. C'],
    ['they do not start from 1', '2. A\n3. B'],
    ['one is skipped', '1. A\n3. B'],
    ['they are times', '1:00 A\n2:00 B'],
    ['a digit follows the marks', '1.808 State\n2.2 Unlimited'],
    ['a number has no track', '1. A\n2.\n3. C'],
  ])('stay as they are when %s', (_, typed) => {
    expect(tracksOf(typed)).toEqual(typed.split('\n'))
  })

  it('are cleaned up as the server does, without the blank lines, but with those that are there twice', () => {
    expect(tracksOf('  ID \t -  ID\n\n \nID - ID')).toEqual(['ID - ID', 'ID - ID'])
    expect(tracksOf(' \n ')).toEqual([])
  })

  it('are up to 500, each up to 300 characters without its number, or the first one that is wrong is named', () => {
    const errorOf = (tracklist: string) => checkSet({ ...newSetFormValues({ durationMinutes: null, sets: [] }), performers: [{ id: 'artist-1', name: 'Aurore' }], tracklist }).errors?.tracklist
    const numbered = (count: number, length: number) => Array.from({ length: count }, (_, i) => `${i + 1}. ${'x'.repeat(length)}`).join('\n')
    expect(errorOf(numbered(500, 300))).toBeUndefined()
    expect(errorOf(numbered(501, 1))).toBe('La tracklist dépasse 500 pistes (501).')
    expect(errorOf(`A\n\n${'x'.repeat(301)}\n${'x'.repeat(302)}`)).toBe('La piste 2 dépasse 300 caractères.')
  })
})

describe("a new session's listed sets", () => {
  const fields = {
    performers: [{ id: 'artist-1' }],
    durationMinutes: 90,
    performanceTypes: [],
    otherPerformanceType: '',
    genres: [],
    soundcloudTrack: 'https://soundcloud.com/parkingdotradio/3tons',
    youtubeVideo: 'https://youtu.be/dQw4w9WgXcQ',
    applications: ['application-1'],
  }
  const listed = listedSet(fields, { performers: [{ id: 'artist-1', name: 'Aurore' }], applications: [setLink('application-1', 'artist-1')] })

  it('are sent as their form sends them', () => {
    expect(listedSetFields(listed)).toEqual(fields)
  })

  it('are shown as planned, without times', () => {
    const shown = shownSet(listed)
    expect(shown).toMatchObject({ durationMinutes: 90, performers: [{ id: 'artist-1', name: 'Aurore' }], status: 'planned' })
    expect(shown).not.toHaveProperty('start')
  })

  it('open their form as they were added, with the link to their video on YouTube', () => {
    expect(setFormValues(shownSet(listed))).toEqual({
      performers: [{ id: 'artist-1', name: 'Aurore' }],
      duration: { hours: '1', minutes: '30' },
      performanceTypes: [],
      otherPerformanceType: '',
      genres: [],
      soundcloudTrack: 'https://soundcloud.com/parkingdotradio/3tons',
      youtubeVideo: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      videoOffset: '',
      applications: [setLink('application-1', 'artist-1')],
      tracklist: '',
    })
    // With its tracks, which it has one per line, if any.
    expect(setFormValues(shownSet({ ...listed, tracklist: ['Aurore - Aube', 'ID - ID'] })).tracklist).toBe('Aurore - Aube\nID - ID')
  })
})

describe('the application a form starts from', () => {
  const owned = (id: string, owner: { artistId: string } | { collectiveId: string }) =>
    ({ id, artistId: null, collectiveId: null, ...owner }) as unknown as Application
  const APPLICATIONS = [owned('application-1', { artistId: 'artist-1' }), owned('application-2', { collectiveId: 'collective-1' })]
  const ARTISTS = [{ id: 'artist-1', name: 'Aurore' }]

  it("is an artist's, with the artist, or a collective's", () => {
    expect(findApplication('application-1', APPLICATIONS, ARTISTS)).toEqual({ application: APPLICATIONS[0], artist: { id: 'artist-1', name: 'Aurore' } })
    expect(findApplication('application-2', APPLICATIONS, null)).toEqual({ application: APPLICATIONS[1], artist: null })
  })

  it("is none when there's no such application, or artist", () => {
    expect(findApplication('unknown', APPLICATIONS, ARTISTS)).toBeNull()
    expect(findApplication('application-1', APPLICATIONS, [])).toBeNull()
  })

  it("can't be told without the applications, or the artists for an artist's", () => {
    expect(findApplication('application-1', null, ARTISTS)).toBeUndefined()
    expect(findApplication('application-1', APPLICATIONS, null)).toBeUndefined()
  })
})

describe('the application a form picks as its performers or its collective change', () => {
  const candidate = (id: string, status: Application['status']) => ({ id, receivedAt: '2026-09-01T16:00:00.000Z', status })
  const link = (id: string) => ({ id, receivedAt: '2026-09-01T16:00:00.000Z' })
  const only = [candidate('application-1', 'new')]

  it("is their only new or accepted one, e.g. one whose sets are all cancelled, the planned, done and rejected ones aside", () => {
    expect(pickedApplication(null, only, true)).toEqual(link('application-1'))
    expect(pickedApplication(null, [candidate('application-1', 'accepted')], true)).toEqual(link('application-1'))
    const others = [candidate('application-2', 'planned'), candidate('application-3', 'done'), candidate('application-4', 'rejected')]
    expect(pickedApplication(null, [...others, ...only], true)).toEqual(link('application-1'))
    expect(pickedApplication(null, others, true)).toBeNull()
  })

  it('is none when they have none, or several', () => {
    expect(pickedApplication(null, [], true)).toBeNull()
    expect(pickedApplication(null, [...only, candidate('application-2', 'accepted')], true)).toBeNull()
  })

  it("keeps one that's theirs, and replaces one that isn't, or else takes it away", () => {
    expect(pickedApplication(link('application-2'), [candidate('application-2', 'planned'), ...only], true)).toEqual(link('application-2'))
    expect(pickedApplication(link('application-9'), only, true)).toEqual(link('application-1'))
    expect(pickedApplication(link('application-9'), [], true)).toBeNull()
    expect(pickedApplication(link('application-9'), [...only, candidate('application-3', 'accepted')], true)).toBeNull()
  })

  it("only takes one away for a set or a session that isn't planned", () => {
    expect(pickedApplication(null, only, false)).toBeNull()
    expect(pickedApplication(link('application-9'), only, false)).toBeNull()
    expect(pickedApplication(link('application-1'), only, false)).toEqual(link('application-1'))
  })

  it("leaves it as it is when the applications couldn't be loaded", () => {
    expect(pickedApplication(link('application-9'), null, true)).toEqual(link('application-9'))
    expect(pickedApplication(null, null, true)).toBeNull()
  })
})

describe("the applications a set's form picks as its performers change", () => {
  const candidate = (id: string, artistId: string, status: Application['status']) => ({ id, receivedAt: '2026-09-01T16:00:00.000Z', artistId, status })
  const [aurore, brume, cyan] = ['artist-1', 'artist-2', 'artist-3'].map((id) => ({ id }))
  const CANDIDATES = [
    candidate('aurore-new', 'artist-1', 'new'),
    candidate('aurore-done', 'artist-1', 'done'),
    candidate('brume-accepted', 'artist-2', 'accepted'),
    candidate('brume-new', 'artist-2', 'new'),
    candidate('cyan-planned', 'artist-3', 'planned'),
  ]
  const kept = [setLink('aurore-done', 'artist-1')]

  it("gives an artist who's added their only new or accepted one, and leaves the others' as they are", () => {
    expect(pickedApplications([], [], [aurore], CANDIDATES, true)).toEqual([setLink('aurore-new', 'artist-1')])
    // Even when another performer has none, which they're meant to keep.
    expect(pickedApplications([], [cyan], [cyan, aurore], CANDIDATES, true)).toEqual([setLink('aurore-new', 'artist-1')])
    expect(pickedApplications(kept, [aurore], [aurore, cyan], CANDIDATES, true)).toEqual(kept)
    // Brume has two.
    expect(pickedApplications(kept, [aurore], [brume, aurore], CANDIDATES, true)).toEqual(kept)
  })

  it("takes theirs away with an artist who's taken out, and follows the performers' order, without changing as they're reordered", () => {
    const both = [setLink('brume-new', 'artist-2'), ...kept]
    expect(pickedApplications(both, [aurore, brume], [aurore], CANDIDATES, true)).toEqual(kept)
    expect(pickedApplications(both, [aurore, brume], [brume, aurore], CANDIDATES, true)).toEqual(both)
    expect(pickedApplications(both, [aurore, brume], [aurore, brume], CANDIDATES, true)).toEqual([...kept, setLink('brume-new', 'artist-2')])
  })

  it("picks none for a set that isn't planned, or when the applications couldn't be loaded", () => {
    expect(pickedApplications([], [], [aurore], CANDIDATES, false)).toEqual([])
    expect(pickedApplications(kept, [aurore], [aurore, brume], null, true)).toEqual(kept)
    expect(pickedApplications(kept, [aurore], [], null, true)).toEqual([])
  })
})

describe("the « Prestation » a set's form takes from its applications", () => {
  const candidate = (id: string, performanceTypes: PerformanceTypeId[], otherPerformanceType = '') => ({ id, performanceTypes, otherPerformanceType })
  const CANDIDATES = [candidate('aurore', ['vinyl', 'dj']), candidate('brume', ['dj', 'rap'], 'Chant'), candidate('cyan', [], ' Synthé ')]
  const [aurore, brume, cyan] = ['artist-1', 'artist-2', 'artist-3'].map((id) => ({ id }))
  const [auroreLink, brumeLink, cyanLink] = [setLink('aurore', 'artist-1'), setLink('brume', 'artist-2'), setLink('cyan', 'artist-3')]

  it('takes every performance type any of them has, once, in the order of the list, and the first « autre » that is not empty, if any', () => {
    expect(applicationsPerformance(CANDIDATES)).toEqual({ performanceTypes: ['dj', 'vinyl', 'rap'], otherPerformanceType: 'Chant' })
    expect(applicationsPerformance(CANDIDATES.toReversed())).toMatchObject({ otherPerformanceType: ' Synthé ' })
    expect(applicationsPerformance([CANDIDATES[0]])).toEqual({ performanceTypes: ['dj', 'vinyl'], otherPerformanceType: '' })
  })

  it('takes them in the order of their artists among the performers, even for one picked by hand after the others', () => {
    // Cyan's, picked as she was added, then Brume's, picked by hand, which goes last.
    expect(followedPerformance([cyanLink], [cyanLink, brumeLink], [brume, cyan], CANDIDATES)).toEqual({ performanceTypes: ['dj', 'rap'], otherPerformanceType: 'Chant' })
  })

  it("empties it once there are none, ignoring those that aren't known, e.g. deleted since", () => {
    const none = { performanceTypes: [], otherPerformanceType: '' }
    expect(followedPerformance([auroreLink], [], [aurore], CANDIDATES)).toEqual(none)
    const deleted = setLink('deleted', 'artist-1')
    expect(followedPerformance([], [deleted], [aurore], CANDIDATES)).toEqual(none)
    expect(followedPerformance([], [deleted, brumeLink], [aurore, brume], CANDIDATES)).toEqual({ performanceTypes: ['dj', 'rap'], otherPerformanceType: 'Chant' })
  })

  it("changes nothing when they don't change, even in another order, or when they couldn't be loaded", () => {
    expect(followedPerformance([auroreLink, brumeLink], [brumeLink, auroreLink], [brume, aurore], CANDIDATES)).toEqual({})
    expect(followedPerformance([auroreLink, brumeLink], [auroreLink], [aurore], null)).toEqual({})
  })
})
