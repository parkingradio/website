import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, useLocation, useNavigate } from 'react-router'
import App from '../../app'
import type { Collective } from '../../collective-profile'
import type { Session } from '../../session-fields'
import { dayInput, expectBusy, expectUnavailable, expectUsable, held, jsonBody, loggedInAs, mockFetch, named, requestsTo, shownTime, spaced, timeField, timeParts, trackScrolling, typeTime, visibleText as shownText } from '../../test-utils'
import type { Calendar, Conflict } from './calendrier/model'

// The admin pages load on demand (see AdminPage in shell.tsx): load them up front, so that no test waits for them.
beforeAll(() => import('./admin-pages'))

// Today is Thursday, November 19, 2026, in Québec.
const NOW = new Date('2026-11-19T12:00:00-05:00')
// A team member, who has accepted their invite unless they're `status` otherwise.
function teamMember(id: string, email: string, status: 'active' | 'invited' = 'active') {
  return { id, email, role: 'admin', status, inviteExpiresAt: null, invitedBy: null, createdAt: '2026-10-01T16:00:00.000Z', you: id === 'admin-id' }
}
const TEAM_URL = '/api/admin/team-members'
const TEAM_MEMBERS = [teamMember('admin-id', 'admin@example.com'), teamMember('admin-2', 'louis@example.com'), teamMember('admin-3', 'nouveau@example.com', 'invited')]
// The team member, and the token of the legend's links to their calendars, which the page reads once it opens, and the
// team, which the form for a new session picks its assignees from.
const TOKEN = 'a'.repeat(64)
const TOKEN_URL = '/api/admin/ics-subscription-token'
const LOGGED_IN = { '/api/admin/me': loggedInAs('admin'), [TOKEN_URL]: { ok: true, token: TOKEN }, [TEAM_URL]: { ok: true, total: TEAM_MEMBERS.length, teamMembers: TEAM_MEMBERS } }
const NOVEMBER = '/api/admin/calendar?from=2026-11-01&to=2026-12-05'
const DECEMBER = '/api/admin/calendar?from=2026-11-29&to=2027-01-02'
const OCTOBER = '/api/admin/calendar?from=2026-09-27&to=2026-10-31'

// A session, announced, which lasts from `start` to `end`, or 3 hours when its date isn't known.
function session(id: string, title: string, start: string | null, end: string | null, fields: Partial<Session> = {}): Session {
  const durationMinutes = start && end ? (Date.parse(end) - Date.parse(start)) / 60000 : 180
  return { id, title, start, end, durationMinutes, status: 'planned', announced: true, sets: [], assignees: [], createdAt: '2026-10-01T12:00:00Z', ...fields } as Session
}

// A session, as the server gives it among the sessions outside protected time. Some tests give the takeover there,
// though it's all during the stay, which the server wouldn't: the page shows what it's given, without judging it.
const unprotected = ({ id, title, start, end }: Session) => ({ id, title, start: start!, end: end! })
const performers = (...names: string[]) => ({ performers: names.map((name) => ({ id: name, name })) })
const TEAM = {
  id: 'team',
  name: "Calendrier de l'équipe",
  kind: 'unavailabilities' as const,
  createdBy: 'admin@example.com',
  createdAt: '2026-11-01T12:00:00Z',
  updatedBy: null,
  updatedAt: null,
  readAt: '2026-11-19T11:50:00-05:00',
  error: null,
}
// A feed of the guests' stays, whose last read failed.
const STAYS = { ...TEAM, id: 'stays', name: 'Séjours', error: "The link can't be read: its server fails (503)" }
// A feed of the time protected for sessions, with which the server gives available time.
const LOFT = { ...TEAM, id: 'loft', name: 'Loft', kind: 'holds' as const }
const [TODAY, LAST] = ['2026-11-19T00:00:00-05:00', '2027-11-19T00:00:00-05:00']

const TAKEOVER = session('session-1', 'HAUTE RIVE TAKEOVER', '2026-11-21T21:00:00-05:00', '2026-11-22T01:00:00-05:00', { sets: [performers('Aurore', 'Brume'), performers('Cyan')] as Session['sets'] })
const PLAYED = session('session-2', 'SOIRÉE', '2026-11-07T20:00:00-05:00', '2026-11-07T23:00:00-05:00', { status: 'done' })
const CANCELLED = session('session-3', 'LIVE PERFORMANCE', '2026-11-24T20:00:00-05:00', '2026-11-24T23:00:00-05:00', { status: 'cancelled' })
const UNDATED = session('session-4', 'LES SŒURS ONDES TAKEOVER', null, null, { sets: [performers('Ondine'), performers('Écume')] as Session['sets'] })
const REPAIR = { feedId: 'team', start: '2026-11-26T10:00:00-05:00', end: '2026-11-26T16:00:00-05:00', wholeDay: false, title: 'RÉPARATION' }
const CLOSED = { feedId: 'team', start: '2026-12-02T00:00:00-05:00', end: '2026-12-04T00:00:00-05:00', wholeDay: true, title: '' }
// Without a title, so that it's named by its calendar alone.
const STAY = { feedId: 'stays', start: '2026-11-20T15:00:00-05:00', end: '2026-11-22T11:00:00-05:00', wholeDay: false, title: '' }
// The stay and the takeover, as the server gives them.
const CONFLICT = {
  id: 'conflict-1',
  start: TAKEOVER.start!,
  end: TAKEOVER.end!,
  session: { id: TAKEOVER.id, title: TAKEOVER.title, start: TAKEOVER.start!, end: TAKEOVER.end!, status: 'planned' },
  unavailability: STAY,
  approval: null,
} as Conflict
// Its approval.
const APPROVAL = { reason: "L'artiste est l'invité qui séjourne au studio", approvedBy: 'louis@example.com', approvedAt: '2026-11-18T15:00:00-05:00' }

// The conflicts of the year ahead, which the page reads apart from the calendar, as the server gives them.
const CONFLICTS = '/api/admin/calendar/conflicts'
const conflictsOf = (conflicts: Conflict[]) => ({ ok: true, from: '2026-11-19', to: '2027-11-18', feeds: [TEAM, STAYS, LOFT], total: conflicts.length, conflicts })

const CALENDAR: Calendar = {
  ok: true,
  today: '2026-11-19',
  feeds: [TEAM, STAYS, LOFT],
  sessions: [PLAYED, TAKEOVER, CANCELLED],
  unavailabilities: [STAY, REPAIR, CLOSED],
  // Around the stay, which the takeover is within, the repair, and the closed days, but not the cancelled session.
  availability: [
    { start: TODAY, end: STAY.start },
    { start: STAY.end, end: REPAIR.start },
    { start: REPAIR.end, end: CLOSED.start },
    { start: CLOSED.end, end: LAST },
  ],
  unprotectedSessions: [],
  unassignedSessions: [],
  undatedSessions: [UNDATED],
}
// The available time with the closed days alone.
const AROUND_CLOSED = [
  { start: TODAY, end: CLOSED.start },
  { start: CLOSED.end, end: LAST },
]
const EMPTY: Calendar = { ...CALENDAR, sessions: [], unavailabilities: [], availability: [{ start: TODAY, end: LAST }] }

// The list's days, from today to 364 days later, and what the server gives for them: a two-week stay that's going on,
// during a meeting today and a repair, which aren't conflicts, and in conflict with a session on a later day, a
// cancelled session, a session over three days, a whole-day unavailability over three days, and a day with two things.
const LIST = '/api/admin/calendar?from=2026-11-19&to=2027-11-18'
const LONG_STAY = { feedId: 'stays', start: '2026-11-18T15:00:00-05:00', end: '2026-12-02T11:00:00-05:00', wholeDay: false, title: '' }
const MEETING = { feedId: 'team', start: '2026-11-19T10:00:00-05:00', end: '2026-11-19T12:00:00-05:00', wholeDay: false, title: 'RÉUNION' }
const DELIVERY = { feedId: 'team', start: '2026-12-15T10:00:00-05:00', end: '2026-12-15T12:00:00-05:00', wholeDay: false, title: 'LIVRAISON' }
const EVENING = session('session-6', 'SOIRÉE DE DÉCEMBRE', '2026-12-15T20:00:00-05:00', '2026-12-15T22:00:00-05:00')
const CLOSED_LATER = { feedId: 'team', start: '2026-12-09T00:00:00-05:00', end: '2026-12-12T00:00:00-05:00', wholeDay: true, title: 'FERMÉ' }
const MARATHON = session('session-5', 'MARATHON MODULAIRE', '2027-02-06T18:00:00-05:00', '2027-02-08T01:00:00-05:00')
// A session, as a conflict has it.
const asConflictSession = ({ id, title, start, end, status }: Session): Conflict['session'] => ({ id, title, start: start!, end: end!, status })
const LIST_CALENDAR: Calendar = {
  ...CALENDAR,
  sessions: [TAKEOVER, CANCELLED, EVENING, MARATHON],
  unavailabilities: [LONG_STAY, MEETING, REPAIR, CLOSED_LATER, DELIVERY],
}
const LIST_CONFLICTS = conflictsOf([{ ...CONFLICT, unavailability: LONG_STAY }])

// The collectives a new session's form picks a takeover's from.
const HAUTE_RIVE = { id: 'collective-1', name: 'Haute Rive', members: [] } as unknown as Collective
const COLLECTIVES = { '/api/admin/collectives': { ok: true, collectives: [HAUTE_RIVE] } }

// What the server answers, with the conflicts of the year ahead: CONFLICT alone, unless `bodies` gives others.
const mockPage = (bodies: Parameters<typeof mockFetch>[0]) => mockFetch({ [CONFLICTS]: conflictsOf([CONFLICT]), ...bodies })

// Where the page is, and a way back.
function CurrentPath() {
  const location = useLocation()
  const navigate = useNavigate()
  return (
    <>
      <div data-testid="path">{location.pathname + location.search}</div>
      <button type="button" data-testid="back" onClick={() => navigate(-1)} />
    </>
  )
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]} useTransitions={false}>
      <App />
      <CurrentPath />
    </MemoryRouter>,
  )
}

// What an element shows, with its non-breaking spaces as spaces.
const visibleText = (element: Element) => spaced(shownText(element))
const path = () => screen.getByTestId('path').textContent
// The rows of "À régler"'s conflicts, which show their days, without what approves them or un-approves them.
const conflictLines = (box: HTMLElement) => [...box.querySelectorAll<HTMLElement>('.calendar-line-with-action > .calendar-line')]
const back = () => fireEvent.click(screen.getByTestId('back'))
// The headings of "À régler"'s groups, which are named by their tags and headings, without their chevrons.
function expectGroups(box: HTMLElement, names: string[]) {
  const headings = within(box).getAllByRole('heading', { level: 3 })
  expect(headings).toHaveLength(names.length)
  headings.forEach((heading, place) => expect(heading).toHaveAccessibleName(names[place]))
}
const dayButton = (day: string) => document.querySelector<HTMLButtonElement>(`.calendar-month [data-day="${day}"]`)!
const cell = (day: string) => dayButton(day).closest('td')!
const cellText = (day: string) => visibleText(cell(day))
// A day's "+", which opens the form for a new session on it.
const addButton = (day: string) => within(cell(day)).getByRole('button', { name: /^nouvelle session le / })
const newSession = () => screen.queryByRole('form', { name: 'Nouvelle session' })
const chosenDay = () => screen.queryByRole('region', { name: /2026/ })
const loaded = () => screen.findByRole('region', { name: 'À régler' })
const list = () => screen.getByRole('region', { name: 'À venir' })
const listRow = (name: string | RegExp) => within(list()).getByRole('button', { name: named(name) })
// The list's months, by their headings, and its lines.
const listParts = () => [...list().children].map((part) => spaced(part.querySelector('h3')?.textContent ?? part.textContent))

// Where the page brings the chosen day into view, which jsdom has no way to.
const scrollIntoView = vi.fn()

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  Element.prototype.scrollIntoView = scrollIntoView
})

afterEach(() => {
  vi.useRealTimers()
  scrollIntoView.mockReset()
  // @ts-expect-error jsdom has none.
  delete Element.prototype.scrollIntoView
})

describe('Calendrier', () => {
  describe('asks for the days of its grid', () => {
    it("of today's month, unless the address gives one, and the server's", async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [DECEMBER]: EMPTY })
      const first = renderAt('/admin/calendrier')
      await loaded()
      expect(requestsTo('GET', NOVEMBER)).toHaveLength(1)
      expect(screen.getByRole('heading', { name: 'novembre 2026' })).toBeInTheDocument()
      first.unmount()

      renderAt('/admin/calendrier?month=2026-12')
      await waitFor(() => expect(requestsTo('GET', DECEMBER)).toHaveLength(1))
      expect(screen.getByRole('heading', { name: 'décembre 2026' })).toBeInTheDocument()
    })

    it('ignores a month it does not know', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR })
      renderAt('/admin/calendrier?month=2026-13')
      await loaded()
      expect(requestsTo('GET', NOVEMBER)).toHaveLength(1)
    })

    it('within the days the server takes', async () => {
      mockPage({ ...LOGGED_IN, '/api/admin/calendar?from=2000-01-01&to=2000-02-05': EMPTY })
      renderAt('/admin/calendrier?month=2000-01')
      await loaded()
      // The grid starts on Sunday, December 26, 1999, which has no things.
      expect(dayButton('1999-12-26')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'mois précédent' })).toHaveAttribute('aria-disabled', 'true')
    })

    it('of the month before and after, which add a step to the history and unchoose the day, and today', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [DECEMBER]: EMPTY, [OCTOBER]: EMPTY })
      renderAt('/admin/calendrier?day=2026-11-21')
      await loaded()

      fireEvent.click(screen.getByRole('button', { name: 'mois suivant' }))
      expect(path()).toBe('/admin/calendrier?month=2026-12')
      await waitFor(() => expect(requestsTo('GET', DECEMBER)).toHaveLength(1))
      // Going back finds the month before, with its day chosen.
      back()
      expect(path()).toBe('/admin/calendrier?day=2026-11-21')
      expect(screen.getByRole('heading', { name: 'novembre 2026' })).toBeInTheDocument()
      expect(dayButton('2026-11-21')).toHaveAttribute('aria-pressed', 'true')
      fireEvent.click(screen.getByRole('button', { name: 'mois précédent' }))
      await waitFor(() => expect(requestsTo('GET', OCTOBER)).toHaveLength(1))
      expect(screen.getByRole('heading', { name: 'octobre 2026' })).toBeInTheDocument()

      // Which keeps the focus.
      const todayButton = screen.getByRole('button', { name: "aujourd'hui" })
      act(() => todayButton.focus())
      fireEvent.click(todayButton)
      expect(path()).toBe('/admin/calendrier?month=2026-11&day=2026-11-19')
      expect(dayButton('2026-11-19')).toHaveAttribute('aria-pressed', 'true')
      expect(document.activeElement).toBe(todayButton)
    })
  })

  describe('the month', () => {
    it('goes from Sunday to Saturday, with the days of the other months faded out, and today', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR })
      renderAt('/admin/calendrier')
      await loaded()

      const table = screen.getByRole('table', { name: 'novembre 2026' })
      expect(within(table).getAllByRole('columnheader').map((header) => header.textContent)).toEqual(['dim', 'lun', 'mar', 'mer', 'jeu', 'ven', 'sam'])
      expect(table.querySelectorAll('tbody tr')).toHaveLength(5)
      expect(cell('2026-12-01')).toHaveClass('calendar-other-month')
      expect(cell('2026-11-30')).not.toHaveClass('calendar-other-month')
      expect(screen.getByRole('button', { name: 'jeudi 19 novembre 2026' })).toHaveAttribute('aria-current', 'date')
      expect(dayButton('2026-11-18')).not.toHaveAttribute('aria-current')
    })

    it('shows what takes each day, with its kind, its part of the day, and its status', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR })
      renderAt('/admin/calendrier')
      await loaded()

      expect(cellText('2026-11-21')).toBe('21+toute la journéeindisponible : Séjoursconflit21 h – 1 hsession : HAUTE RIVE TAKEOVER, avec Aurore, Brume · Cyanconflit')
      expect(within(cell('2026-11-21')).getByRole('link', { name: 'HAUTE RIVE TAKEOVER' })).toHaveAttribute('href', '/admin/sessions/session-1')
      expect(cellText('2026-11-22')).toBe("22+jusqu'à 11 hindisponible : Séjoursconflitjusqu'à 1 hsession : HAUTE RIVE TAKEOVER, avec Aurore, Brume · Cyanconflitdispo dès 11 h")
      expect(cellText('2026-11-07')).toBe('720 h – 23 hsession : SOIRÉE jouée')
      expect(cell('2026-11-07').querySelector('li')).toHaveClass('admin-status-done')
      expect(cellText('2026-11-24')).toContain('session : LIVE PERFORMANCE annulée')
      // An unavailability's title, then its calendar, or its calendar alone.
      expect(cellText('2026-11-26')).toBe("26+dispo jusqu'à 10 h10 h – 16 hindisponible : RÉPARATION, calendrier Calendrier de l'équipedispo dès 16 h")
      expect(cell('2026-11-26').querySelector('.calendar-title')).toHaveTextContent(/^indisponible : RÉPARATION$/)
      // Things of the other months too.
      expect(cellText('2026-12-02')).toBe("2+toute la journéeindisponible : Calendrier de l'équipe")
    })

    it("describes each day's button with what's on the day", async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR })
      renderAt('/admin/calendrier')
      await loaded()

      // Its list, whose text jsdom puts together without the spaces that its lines have in a browser.
      const description = (day: string) => document.getElementById(dayButton(day).getAttribute('aria-describedby')!)
      expect(description('2026-11-26')).toBe(cell('2026-11-26').querySelector('ul'))
      expect(dayButton('2026-11-19')).toHaveAccessibleDescription('disponible')
      expect(dayButton('2026-11-18')).not.toHaveAttribute('aria-describedby')
    })

    it('says "conflit" on the days the overlap takes some of', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR })
      renderAt('/admin/calendrier')
      await loaded()

      // Available time and things in order of time.
      expect(cellText('2026-11-20')).toBe("20+dispo jusqu'à 15 hdès 15 hindisponible : Séjours")
      expect(cell('2026-11-21').querySelectorAll('.calendar-conflict')).toHaveLength(2)
      expect(cell('2026-11-22').querySelectorAll('.calendar-conflict')).toHaveLength(2)
    })

    it('stretches what lasts until the end of the day, things and available time, down to its bottom', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR })
      renderAt('/admin/calendrier')
      await loaded()

      const stretching = (day: string) => [...cell(day).querySelectorAll('.calendar-things > li')].map((li) => li.classList.contains('calendar-to-day-end'))
      // The stay, all day, and the session, until 1 h the next day, then their ends, and the available time after them
      // (see model.test.ts).
      expect(stretching('2026-11-21')).toEqual([true, true])
      expect(stretching('2026-11-22')).toEqual([false, false, true])
    })

    it("shows the available time of the month's own days, a day that nothing takes as available", async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR })
      renderAt('/admin/calendrier')
      await loaded()

      const available = (day: string) => [...cell(day).querySelectorAll('.calendar-available')].map(visibleText)
      expect(available('2026-11-19')).toEqual(['disponible'])
      expect(available('2026-11-26')).toEqual(["dispo jusqu'à 10 h", 'dispo dès 16 h'])
      // Not that of the month after, which the model has (see model.test.ts).
      expect(available('2026-12-05')).toEqual([])
    })

    it('shows the available time the server gives, around a session too, and nothing where it gives none', async () => {
      // Protected from 11 h to 18 h on the 23rd, around a session, and nowhere else.
      const tea = session('session-7', 'APÉRO', '2026-11-23T13:00:00-05:00', '2026-11-23T15:00:00-05:00')
      const availability = [
        { start: '2026-11-23T11:00:00-05:00', end: tea.start! },
        { start: tea.end!, end: '2026-11-23T18:00:00-05:00' },
      ]
      mockPage({ ...LOGGED_IN, [NOVEMBER]: { ...EMPTY, sessions: [tea], availability } })
      renderAt('/admin/calendrier')
      await loaded()

      expect(cellText('2026-11-23')).toBe('23+dispo 11 h – 13 h13 h – 15 hsession : APÉROdispo 15 h – 18 h')
      expect(cell('2026-11-23').querySelectorAll('.calendar-mark-available')).toHaveLength(1)
      // Nothing takes it, but it isn't protected: no color, no mention, no mark.
      expect(cellText('2026-11-24')).toBe('24+')
      expect(cell('2026-11-24').querySelector('.calendar-marks')).toBeNull()
    })

    it('says what each kind is in the legend, in a tooltip, which does nothing else', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR })
      renderAt('/admin/calendrier')
      await loaded()

      const legend = screen.getByRole('list', { name: 'Légende' })
      const tips = {
        session: 'Toutes les sessions qui ont une date.',
        'mes sessions': 'Session dont vous êtes responsable.',
        indisponible: "Période où le studio n'est pas disponible pour des sessions.",
        disponible: 'Plage protégée pour les sessions, sans session ni indisponibilité.',
        conflit: 'Une session et une indisponibilité qui se chevauchent, sauf si le conflit a été approuvé.',
        'hors plage protégée': "Session qui n'est pas dans une plage protégée.",
        'non annoncée': "Session qui n'est pas annoncée publiquement.",
      }
      // With its look, e.g. the stripes of the sessions outside protected time, or the « ★ » of the team member's own
      // sessions, which screen readers leave out.
      expect(legend.querySelectorAll('.calendar-swatch.calendar-unprotected')).toHaveLength(1)
      const mine = legend.querySelector('.calendar-swatch.calendar-session.calendar-mine')!
      expect(mine).toHaveTextContent('★')
      expect(mine).toHaveAttribute('aria-hidden', 'true')
      expect(within(legend).getAllByRole('button').map((button) => button.textContent)).toEqual(Object.keys(tips))
      for (const [name, tip] of Object.entries(tips)) {
        const button = within(legend).getByRole('button', { name })
        expect(button).toHaveAccessibleDescription(tip)
        fireEvent.click(button)
        expect(path()).toBe('/admin/calendrier')
      }
    })

    it('folds the legend behind "légende", which narrow screens alone show, until it\'s unfolded', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR })
      renderAt('/admin/calendrier')
      await loaded()

      const toggle = screen.getByRole('button', { name: 'légende' })
      const legend = screen.getByRole('list', { name: 'Légende' })
      // Folded when the page opens, which calendrier.css hides on narrow screens.
      expect(toggle).toHaveAttribute('aria-expanded', 'false')
      expect(toggle).toHaveAttribute('aria-controls', legend.id)
      expect(legend).not.toHaveClass('calendar-legend-open')
      fireEvent.click(toggle)
      expect(toggle).toHaveAttribute('aria-expanded', 'true')
      expect(legend).toHaveClass('calendar-legend-open')
      fireEvent.click(toggle)
      expect(toggle).toHaveAttribute('aria-expanded', 'false')
      expect(legend).not.toHaveClass('calendar-legend-open')
    })
  })

  describe('choosing a day', () => {
    it('by clicking it, or again to unchoose it, without a step in the history', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [DECEMBER]: EMPTY })
      renderAt('/admin/calendrier?month=2026-12')
      await loaded()
      fireEvent.click(screen.getByRole('button', { name: 'mois précédent' }))
      expect(path()).toBe('/admin/calendrier?month=2026-11')

      fireEvent.click(cell('2026-11-26'))
      expect(path()).toBe('/admin/calendrier?month=2026-11&day=2026-11-26')
      expect(dayButton('2026-11-26')).toHaveAttribute('aria-pressed', 'true')
      expect(chosenDay()).toHaveAccessibleName('jeudi 26 novembre 2026')
      // A day of the next month in the grid, which stays as it is.
      fireEvent.click(cell('2026-12-02'))
      expect(path()).toBe('/admin/calendrier?month=2026-11&day=2026-12-02')
      expect(screen.getByRole('heading', { name: 'novembre 2026' })).toBeInTheDocument()
      fireEvent.click(dayButton('2026-12-02'))
      expect(path()).toBe('/admin/calendrier?month=2026-11')
      expect(chosenDay()).not.toBeInTheDocument()
      // Going back finds December, which the page showed before November: choosing days added no step.
      back()
      expect(path()).toBe('/admin/calendrier?month=2026-12')
    })

    it('brings the chosen day, under the month, into view, and the day in the month too, when it is chosen by clicking it', async () => {
      mockPage({ ...LOGGED_IN, ...COLLECTIVES, [NOVEMBER]: CALENDAR, [DECEMBER]: EMPTY })
      renderAt('/admin/calendrier?day=2026-11-20')
      await loaded()
      // Not when the page opens with it.
      expect(scrollIntoView).not.toHaveBeenCalled()

      fireEvent.click(cell('2026-11-26'))
      // Its heading, then the day, which the heading's being in view mustn't hide.
      expect(scrollIntoView.mock.contexts).toEqual([within(chosenDay()!).getByRole('heading', { level: 2 }), cell('2026-11-26')])
      expect(scrollIntoView.mock.calls).toEqual([[{ block: 'nearest' }], [{ block: 'nearest' }]])
      // Nor when it's unchosen, nor by "+", which puts the focus on its form, nor by "aujourd'hui", nor going back.
      fireEvent.click(cell('2026-11-26'))
      fireEvent.click(addButton('2026-11-27'))
      fireEvent.click(screen.getByRole('button', { name: "aujourd'hui" }))
      fireEvent.click(screen.getByRole('button', { name: 'mois suivant' }))
      back()
      expect(scrollIntoView).toHaveBeenCalledTimes(2)
    })

    it("but not by clicking a session's link, which opens its page", async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR })
      renderAt('/admin/calendrier')
      await loaded()

      const link = within(cell('2026-11-21')).getByRole('link', { name: 'HAUTE RIVE TAKEOVER' })
      // Out of the keyboard's way.
      expect(link).toHaveAttribute('tabindex', '-1')
      fireEvent.click(link)
      expect(path()).toBe('/admin/sessions/session-1')
      // The day wasn't chosen before.
      back()
      expect(path()).toBe('/admin/calendrier')
    })

    it('from the address, unless it is not in the grid, and in its own month without one', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [DECEMBER]: EMPTY })
      const first = renderAt('/admin/calendrier?month=2026-11&day=2026-12-10')
      await loaded()
      expect(chosenDay()).not.toBeInTheDocument()
      first.unmount()

      renderAt('/admin/calendrier?day=2026-12-10')
      await waitFor(() => expect(chosenDay()).toHaveAccessibleName('jeudi 10 décembre 2026'))
      expect(screen.getByRole('heading', { name: 'décembre 2026' })).toBeInTheDocument()
    })

    it('with the keyboard, the grid being one stop, whose arrows move between days and stop at its edges', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR })
      renderAt('/admin/calendrier')
      await loaded()

      const stops = () => [...document.querySelectorAll('.calendar-month [data-day][tabindex="0"]')].map((element) => element.getAttribute('data-day'))
      // Today.
      expect(stops()).toEqual(['2026-11-19'])
      dayButton('2026-11-19').focus()
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' })
      expect(document.activeElement).toBe(dayButton('2026-11-27'))
      expect(stops()).toEqual(['2026-11-27'])
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
      // The last week.
      expect(document.activeElement).toBe(dayButton('2026-12-04'))
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' })
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' })
      expect(document.activeElement).toBe(dayButton('2026-12-05'))
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' })
      fireEvent.click(document.activeElement!)
      expect(path()).toBe('/admin/calendrier?month=2026-11&day=2026-11-28')

      // Once the focus leaves, the stop is the chosen day.
      act(() => screen.getByRole('button', { name: "aujourd'hui" }).focus())
      expect(stops()).toEqual(['2026-11-28'])
      // Closing it puts the focus back on it.
      fireEvent.click(screen.getByRole('button', { name: 'fermer le jour' }))
      expect(chosenDay()).not.toBeInTheDocument()
      expect(document.activeElement).toBe(dayButton('2026-11-28'))
    })
  })

  describe('the chosen day', () => {
    it('lists what takes it, with its times in full and its conflicts there', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR })
      renderAt('/admin/calendrier?day=2026-11-22')
      await loaded()

      const rows = within(chosenDay()!).getAllByRole('listitem').map(visibleText)
      expect(rows).toEqual([
        'indisponibleven. 20 nov., 15 h – dim. 22 nov., 11 hSéjoursconflit avec la session HAUTE RIVE TAKEOVER',
        "sessionsam. 21 nov., 21 h – 1 hHAUTE RIVE TAKEOVER Aurore, Brume · Cyansans responsableconflit avec l'indisponibilité Séjours",
        'disponibledès 11 h',
      ])
    })

    it('says when a session is outside protected time, on each day it takes, which the month stripes', async () => {
      const unprotectedSessions = [unprotected(TAKEOVER)]
      mockPage({ ...LOGGED_IN, [NOVEMBER]: { ...CALENDAR, unprotectedSessions } })
      renderAt('/admin/calendrier?day=2026-11-21')
      await loaded()

      expect(visibleText(within(chosenDay()!).getAllByRole('listitem')[1])).toBe(
        "session21 h – 1 hHAUTE RIVE TAKEOVER Aurore, Brume · Cyansans responsablehors plage protégéeconflit avec l'indisponibilité Séjours",
      )
      fireEvent.click(dayButton('2026-11-22'))
      expect(visibleText(within(chosenDay()!).getAllByRole('listitem')[1])).toBe(
        "sessionsam. 21 nov., 21 h – 1 hHAUTE RIVE TAKEOVER Aurore, Brume · Cyansans responsablehors plage protégéeconflit avec l'indisponibilité Séjours",
      )
      // Its kind's tag is striped, and neither the stay's nor the available time's is.
      const kinds = [...chosenDay()!.querySelectorAll('.calendar-kind')].map((kind) => kind.classList.contains('calendar-unprotected'))
      expect(kinds).toEqual([false, true, false])
      // The month stripes it on each day it takes, and no other session, and screen readers are told, before "conflit".
      for (const day of ['2026-11-21', '2026-11-22']) {
        expect(cell(day).querySelector('li.calendar-session')).toHaveClass('calendar-unprotected')
        expect(cellText(day)).toContain('session : HAUTE RIVE TAKEOVER, avec Aurore, Brume · Cyan, hors plage protégéeconflit')
      }
      expect(cell('2026-11-07').querySelector('li.calendar-session')).not.toHaveClass('calendar-unprotected')
      expect(cellText('2026-11-07')).not.toContain('protégée')
      // So does its mark on narrow screens, and not the stay's.
      const striped = [...cell('2026-11-21').querySelectorAll('.calendar-mark')].map((mark) => mark.classList.contains('calendar-mark-unprotected'))
      expect(striped).toEqual([false, true])
    })

    it("says when a session isn't announced, past ones too, which the month dashes", async () => {
      const sessions = [{ ...PLAYED, announced: false }, { ...TAKEOVER, announced: false }, CANCELLED]
      mockPage({ ...LOGGED_IN, [NOVEMBER]: { ...CALENDAR, sessions, unprotectedSessions: [unprotected(TAKEOVER)] } })
      renderAt('/admin/calendrier?day=2026-11-21')
      await loaded()

      const row = within(chosenDay()!).getAllByRole('listitem')[1]
      expect(visibleText(row)).toBe(
        "session21 h – 1 hHAUTE RIVE TAKEOVER Aurore, Brume · Cyansans responsablenon annoncéehors plage protégéeconflit avec l'indisponibilité Séjours",
      )
      expect(row.querySelector('.calendar-kind')).toHaveClass('calendar-unannounced')
      // The month dashes it, which screen readers are told, before "hors plage protégée", and so does its mark on
      // narrow screens, but not the stay's.
      expect(cell('2026-11-21').querySelector('li.calendar-session')).toHaveClass('calendar-unannounced')
      expect(cellText('2026-11-21')).toContain('session : HAUTE RIVE TAKEOVER, avec Aurore, Brume · Cyan, non annoncée, hors plage protégéeconflit')
      const dashed = [...cell('2026-11-21').querySelectorAll('.calendar-mark')].map((mark) => mark.classList.contains('calendar-mark-unannounced'))
      expect(dashed).toEqual([false, true])
      // A past one too, done.
      expect(cell('2026-11-07').querySelector('li.calendar-session')).toHaveClass('calendar-unannounced')
      expect(cellText('2026-11-07')).toContain('SOIRÉE jouée, non annoncée')
      expect(cell('2026-11-07').querySelector('.calendar-mark')).toHaveClass('calendar-mark-done', 'calendar-mark-unannounced')
      // But not an announced one, cancelled.
      expect(cell('2026-11-24').querySelector('li.calendar-session')).not.toHaveClass('calendar-unannounced')
      expect(cellText('2026-11-24')).not.toContain('annoncée')
      expect(cell('2026-11-24').querySelector('.calendar-mark')).not.toHaveClass('calendar-mark-unannounced')
    })

    it("says who's responsible for a session, the team member themselves, another team member, or none, which the month doesn't", async () => {
      const mine = { ...TAKEOVER, assignees: [{ id: 'admin-id', email: 'admin@example.com' }] }
      const theirs = {
        ...PLAYED,
        assignees: [
          { id: 'admin-2', email: 'louis-marie@example.com' },
          { id: 'admin-3', email: 'zoe@example.com' },
        ],
      }
      mockPage({ ...LOGGED_IN, [NOVEMBER]: { ...CALENDAR, sessions: [theirs, mine, { ...CANCELLED, assignees: mine.assignees }] } })
      renderAt('/admin/calendrier?day=2026-11-21')
      await loaded()

      const row = within(chosenDay()!).getAllByRole('listitem')[1]
      // Its kind, which shows « ★ session », then what screen readers read in its place.
      expect(visibleText(row)).toBe("★ sessionma session21 h – 1 hHAUTE RIVE TAKEOVER Aurore, Brume · Cyanresponsable : vousconflit avec l'indisponibilité Séjours")
      // Which screen readers read "ma session".
      const kind = row.querySelector('.calendar-kind')!
      expect(kind).toHaveClass('calendar-session')
      expect(within(kind as HTMLElement).getByText('★ session')).toHaveAttribute('aria-hidden', 'true')
      expect(within(kind as HTMLElement).getByText('ma session')).toHaveClass('visually-hidden')
      // The month tells it apart, with its « ★ », and screen readers say so, but never names another team member.
      const month = cell('2026-11-21').querySelector('li.calendar-session')!
      expect(month).toHaveClass('calendar-mine')
      expect(month.querySelector('.calendar-star')).toHaveAttribute('aria-hidden', 'true')
      expect(visibleText(month)).toContain('ma session : HAUTE RIVE TAKEOVER')
      expect(cell('2026-11-07').querySelector('.calendar-star')).toBeNull()
      // On phones, its mark has a « ★ », once cancelled too.
      expect(cell('2026-11-21').querySelector('.calendar-mark-session')).toHaveClass('calendar-mark-mine')
      expect(cell('2026-11-21').querySelector('.calendar-mark-session')).toHaveTextContent(/^★$/)
      expect(cell('2026-11-24').querySelector('.calendar-mark-session')).toHaveClass('calendar-mark-mine', 'calendar-mark-cancelled')
      expect(cell('2026-11-24').querySelector('.calendar-mark-session')).toHaveTextContent(/^★$/)
      expect(cellText('2026-11-07')).not.toContain('louis')
      expect(cell('2026-11-07').querySelector('li.calendar-session')).not.toHaveClass('calendar-mine')

      fireEvent.click(dayButton('2026-11-07'))
      const played = within(chosenDay()!).getAllByRole('listitem')[0]
      expect(visibleText(played)).toBe('session20 h – 23 hSOIRÉE jouéeresponsables : louis-marie@example.com, zoe@example.com')
      // Its email doesn't break, at its hyphen or elsewhere.
      expect(within(played).getByText('louis-marie@example.com')).toHaveClass('admin-email')
    })

    it('says when nothing takes it', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR })
      renderAt('/admin/calendrier?day=2026-11-18')
      await loaded()

      expect(within(chosenDay()!).getByText('Rien ce jour-là.')).toBeInTheDocument()
    })

    it("names an unavailability by its title, then its calendar, and today", async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR })
      const first = renderAt('/admin/calendrier?day=2026-11-26')
      await loaded()
      expect(within(chosenDay()!).getAllByRole('listitem').map(visibleText)).toEqual(["disponiblejusqu'à 10 h", "indisponible10 h – 16 hRÉPARATION, calendrier Calendrier de l'équipe", 'disponibledès 16 h'])
      first.unmount()

      renderAt('/admin/calendrier?day=2026-11-19')
      await loaded()
      expect(chosenDay()).toHaveAccessibleName("jeudi 19 novembre 2026, aujourd'hui")
      expect(within(chosenDay()!).getAllByRole('listitem').map(visibleText)).toEqual(['disponibletoute la journée'])
    })

    it('names each unavailability a session is in conflict with', async () => {
      // A cleaning, during the stay, which has a title, unlike the stay, and a session during both, which
      // unavailabilities aren't in conflict with each other.
      const cleaning = { feedId: 'team', start: '2026-11-21T10:00:00-05:00', end: '2026-11-21T12:00:00-05:00', wholeDay: false, title: 'MÉNAGE' }
      const morning = session('session-7', 'MATINÉE', '2026-11-21T11:00:00-05:00', '2026-11-21T12:00:00-05:00')
      const withMorning = (thing: Calendar['unavailabilities'][number], id: string): Conflict =>
        ({ id, start: morning.start!, end: morning.end!, session: asConflictSession(morning), unavailability: thing, approval: null })
      const conflicts = [withMorning(STAY, 'stay'), withMorning(cleaning, 'cleaning')]
      mockPage({ ...LOGGED_IN, [NOVEMBER]: { ...CALENDAR, unavailabilities: [STAY, cleaning], sessions: [morning], unprotectedSessions: [] }, [CONFLICTS]: conflictsOf(conflicts) })
      renderAt('/admin/calendrier?day=2026-11-21&issues=open')
      await loaded()

      expect(within(chosenDay()!).getAllByRole('listitem').map(visibleText)).toEqual([
        'indisponibleven. 20 nov., 15 h – dim. 22 nov., 11 hSéjoursconflit avec la session MATINÉE',
        "indisponible10 h – 12 hMÉNAGE, calendrier Calendrier de l'équipeconflit avec la session MATINÉE",
        "session11 h – 12 hMATINÉEsans responsableconflit avec l'indisponibilité Séjoursconflit avec l'indisponibilité MÉNAGE (Calendrier de l'équipe)",
      ])
      const box = screen.getByRole('region', { name: 'À régler' })
      // By their names alone: an unavailability's title, or its calendar's name when it has none.
      expect(conflictLines(box).map(visibleText)).toEqual(['sam. 21 nov. 11 h – 12 h · Séjours et MATINÉE', 'sam. 21 nov. 11 h – 12 h · MÉNAGE et MATINÉE'])
    })

    it("has its available time, even when it's a day of the month after, which the month doesn't show", async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR })
      renderAt('/admin/calendrier?month=2026-11&day=2026-12-01')
      await loaded()

      expect(within(chosenDay()!).getAllByRole('listitem').map(visibleText)).toEqual(['disponibletoute la journée'])
      expect(cell('2026-12-01').querySelector('.calendar-available')).toBeNull()
    })
  })

  describe('a new session', () => {
    // What it sent to add the session.
    const sentSession = () => JSON.parse((requestsTo('POST', '/api/admin/sessions')[0].body as FormData).get('session') as string)
    const time = (when: 'Début' | 'Fin', value: string) => typeTime(timeField(when), value)
    const create = () => fireEvent.click(within(newSession()!).getByRole('button', { name: 'créer' }))

    it('is added from the "+" of each day from today on, named by its day', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR })
      renderAt('/admin/calendrier')
      await loaded()

      expect(screen.queryByRole('link', { name: /nouvelle session/ })).not.toBeInTheDocument()
      expect(addButton('2026-11-19')).toHaveAccessibleName('nouvelle session le jeudi 19 novembre 2026')
      expect(addButton('2026-11-19')).toHaveTextContent('+')
      // The days of the month after too, which can be chosen.
      expect(addButton('2026-12-05')).toHaveAccessibleName('nouvelle session le samedi 5 décembre 2026')
      expect(within(cell('2026-11-18')).queryByRole('button', { name: /^nouvelle session/ })).not.toBeInTheDocument()
    })

    it('can\'t be added by residents, whose "+" says so, still reached with Tab, without choosing its day', async () => {
      mockPage({ ...LOGGED_IN, '/api/admin/me': loggedInAs('resident'), [NOVEMBER]: CALENDAR })
      renderAt('/admin/calendrier')
      await loaded()

      const add = addButton('2026-11-19')
      expectUnavailable(add, 'Les résidents ne peuvent pas créer de session.')
      expect([...document.querySelectorAll('.calendar-month [tabindex="0"]')]).toEqual([dayButton('2026-11-19'), add])
      fireEvent.click(add)
      expect(newSession()).not.toBeInTheDocument()
      expect(path()).toBe('/admin/calendrier')
      act(() => add.focus())
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' })
      expect(document.activeElement).toBe(dayButton('2026-11-20'))
    })

    it('is reached with Tab from the day that is the grid\'s stop, whose arrows move from its "+" as from the day', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR })
      renderAt('/admin/calendrier')
      await loaded()

      const tabbable = () => [...document.querySelectorAll('.calendar-month [tabindex="0"]')]
      expect(tabbable()).toEqual([dayButton('2026-11-19'), addButton('2026-11-19')])
      act(() => addButton('2026-11-19').focus())
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' })
      expect(document.activeElement).toBe(dayButton('2026-11-20'))
      expect(tabbable()).toEqual([dayButton('2026-11-20'), addButton('2026-11-20')])
      // A day before today has no "+".
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' })
      expect(tabbable()).toEqual([dayButton('2026-11-13')])
    })

    it('opens its form under the chosen day, which only the chosen day has', async () => {
      mockPage({ ...LOGGED_IN, ...COLLECTIVES, [NOVEMBER]: CALENDAR, [DECEMBER]: EMPTY })
      renderAt('/admin/calendrier')
      await loaded()

      fireEvent.click(addButton('2026-11-22'))
      expect(path()).toBe('/admin/calendrier?month=2026-11&day=2026-11-22')
      expect(chosenDay()).toHaveAccessibleName('dimanche 22 novembre 2026')
      // Under the day's things, with the focus on its heading.
      const form = newSession()!
      expect(chosenDay()!.lastElementChild).toBe(form)
      await waitFor(() => expect(document.activeElement).toBe(within(form).getByRole('heading', { name: 'Nouvelle session' })))
      expect(requestsTo('GET', '/api/admin/collectives')).toHaveLength(1)
      expect(requestsTo('GET', TEAM_URL)).toHaveLength(1)

      // Its "+" again keeps the day chosen, and what's typed.
      time('Début', '21:00')
      act(() => screen.getByRole('button', { name: "aujourd'hui" }).focus())
      fireEvent.click(addButton('2026-11-22'))
      expect(path()).toBe('/admin/calendrier?month=2026-11&day=2026-11-22')
      expect(document.activeElement).toBe(within(newSession()!).getByRole('heading', { name: 'Nouvelle session' }))
      expect(shownTime(timeField('Début'))).toBe('21 h 00')

      // Another day's "+" opens it there, empty but for its dates, which are that day's.
      fireEvent.click(addButton('2026-11-25'))
      expect(chosenDay()).toHaveAccessibleName('mercredi 25 novembre 2026')
      expect(shownTime(timeField('Début'))).toBe('–– h ––')
      expect(dayInput('Début')).toHaveValue('2026-11-25')
      expect(dayInput('Fin')).toHaveValue('2026-11-25')

      // "annuler" closes it, and puts the focus back on the "+".
      fireEvent.click(within(newSession()!).getByRole('button', { name: 'annuler' }))
      expect(newSession()).not.toBeInTheDocument()
      expect(chosenDay()).toHaveAccessibleName('mercredi 25 novembre 2026')
      expect(document.activeElement).toBe(addButton('2026-11-25'))

      // Choosing another day closes it, and so does unchoosing it.
      fireEvent.click(addButton('2026-11-25'))
      fireEvent.click(cell('2026-11-26'))
      expect(newSession()).not.toBeInTheDocument()
      fireEvent.click(cell('2026-11-25'))
      expect(newSession()).not.toBeInTheDocument()
      fireEvent.click(addButton('2026-11-25'))
      fireEvent.click(screen.getByRole('button', { name: 'fermer le jour' }))
      expect(newSession()).not.toBeInTheDocument()

      // So does changing the month, and it stays closed when going back.
      fireEvent.click(addButton('2026-11-25'))
      fireEvent.click(screen.getByRole('button', { name: 'mois suivant' }))
      back()
      expect(path()).toBe('/admin/calendrier?month=2026-11&day=2026-11-25')
      expect(chosenDay()).toBeInTheDocument()
      expect(newSession()).not.toBeInTheDocument()
    })

    it('says what is wrong with its fields, as the session form does, and only shows those its type has', async () => {
      mockPage({ ...LOGGED_IN, ...COLLECTIVES, [NOVEMBER]: CALENDAR })
      renderAt('/admin/calendrier')
      await loaded()
      fireEvent.click(addButton('2026-11-25'))
      const form = newSession()!

      // Leaving its fields empty says nothing: what's missing only shows once it's sent.
      act(() => timeParts(timeField('Début'))[0].focus())
      act(() => timeParts(timeField('Fin'))[0].focus())
      act(() => within(form).getByRole('radio', { name: 'Guest mixes' }).focus())
      act(() => within(form).getByRole('button', { name: 'créer' }).focus())
      expect(form.querySelectorAll('.admin-field-error')).toHaveLength(0)
      create()
      expect(within(form).getByText("Indiquez l'heure de début.")).toBeInTheDocument()
      expect(within(form).getByText("Indiquez l'heure de fin.")).toBeInTheDocument()
      expect(within(form).getByText('Choisissez le type de la session.')).toBeInTheDocument()
      // Its hour.
      await waitFor(() => expect(document.activeElement).toBe(timeParts(timeField('Début'))[0]))

      // Without "date à déterminer". An end that isn't after the start is refused: it's on the next day only once its
      // date is.
      expect(within(form).queryByRole('checkbox')).not.toBeInTheDocument()
      time('Début', '21:00')
      time('Fin', '21:00')
      expect(within(form).getByText('La fin doit être après le début.')).toBeInTheDocument()
      time('Fin', '23:00')
      expect(within(form).getByRole('status')).toHaveTextContent('Dure 2 h.')
      time('Fin', '01:00')
      expect(within(form).getByText('La fin doit être après le début.')).toBeInTheDocument()
      fireEvent.change(dayInput('Fin'), { target: { value: '2026-11-26' } })
      expect(within(form).getByRole('status')).toHaveTextContent('Dure 4 h.')
      // The end's date keeps its distance from the start's.
      fireEvent.change(dayInput('Début'), { target: { value: '2026-11-27' } })
      expect(dayInput('Fin')).toHaveValue('2026-11-28')

      // A takeover's collective, and "Autre"'s name.
      const types = within(within(form).getByRole('group', { name: 'Type' }))
      expect(types.getAllByRole('radio').map((radio) => radio.parentElement!.textContent)).toEqual(['Guest mixes', 'Live performance', 'Takeover', 'Synth meetup', 'Autre'])
      expect(within(form).queryByRole('combobox', { name: 'Collectif' })).not.toBeInTheDocument()
      expect(within(form).queryByLabelText('Nom')).not.toBeInTheDocument()
      fireEvent.click(types.getByRole('radio', { name: 'Takeover' }))
      expect(within(form).getByText('Choisissez le collectif du takeover.')).toBeInTheDocument()
      expect(within(form).queryByLabelText('Nom')).not.toBeInTheDocument()
      fireEvent.click(types.getByRole('radio', { name: 'Autre' }))
      expect(within(form).queryByRole('combobox', { name: 'Collectif' })).not.toBeInTheDocument()
      expect(within(form).getByLabelText('Nom')).toHaveAttribute('placeholder', 'p. ex. LISTENING PARTY')
      expect(within(form).getByText('Indiquez le nom de la session.')).toBeInTheDocument()
      expect(requestsTo('POST', '/api/admin/sessions')).toHaveLength(0)
    })

    it('takes times in the 24-hour format, which are wrong while only their hour or their minute is typed, and is sent with Enter', async () => {
      mockPage({ ...LOGGED_IN, ...COLLECTIVES, [NOVEMBER]: CALENDAR, 'POST /api/admin/sessions': { ok: false, error: 'Internal Server Error' } })
      renderAt('/admin/calendrier')
      await loaded()
      fireEvent.click(addButton('2026-11-25'))
      const form = newSession()!

      // Going from a time's hour to its minute, or from the end to the start, isn't leaving « Quand ».
      time('Début', '21:00')
      time('Fin', '21:00')
      act(() => timeParts(timeField('Début'))[0].focus())
      expect(within(form).queryByText('La fin doit être après le début.')).not.toBeInTheDocument()
      act(() => within(form).getByRole('radio', { name: 'Guest mixes' }).focus())
      expect(within(form).getByText('La fin doit être après le début.')).toBeInTheDocument()

      time('Fin', '23:00')
      expect(shownTime(timeField('Début'))).toBe('21 h 00')
      expect(within(form).getByText('Dure 2 h.')).toBeInTheDocument()
      // Emptying only the start's minute, once the start has been left, leaves its hour, but no time, which is wrong rather
      // than missing.
      const [, minute] = timeParts(timeField('Début'))
      act(() => minute.focus())
      fireEvent.keyDown(minute, { key: 'Backspace' })
      expect(shownTime(timeField('Début'))).toBe('21 h ––')
      expect(within(form).queryByText(/^Dure/)).not.toBeInTheDocument()
      act(() => within(form).getByRole('radio', { name: 'Guest mixes' }).focus())
      expect(within(form).getByText("L'heure de début est invalide.")).toBeInTheDocument()
      expect(within(form).queryByText("Indiquez l'heure de début.")).not.toBeInTheDocument()
      // The same time again.
      time('Début', '21:00')
      expect(within(form).getByText('Dure 2 h.')).toBeInTheDocument()
      expect(within(form).queryByText("L'heure de début est invalide.")).not.toBeInTheDocument()

      // Enter in a time sends the form.
      fireEvent.click(within(form).getByRole('radio', { name: 'Guest mixes' }))
      fireEvent.keyDown(minute, { key: 'Enter' })
      await waitFor(() => expect(requestsTo('POST', '/api/admin/sessions')).toHaveLength(1))
    })

    it("fills its times in from one of the programmation's time slots, which shows as picked while they're its own", async () => {
      mockPage({ ...LOGGED_IN, ...COLLECTIVES, [NOVEMBER]: CALENDAR, 'POST /api/admin/sessions': { ok: true, session: session('session-9', 'GUEST MIXES', '2026-11-25T18:00:00-05:00', '2026-11-25T22:00:00-05:00') } })
      renderAt('/admin/calendrier')
      await loaded()
      fireEvent.click(addButton('2026-11-25'))
      const form = newSession()!
      const slots = within(within(form).getByRole('group', { name: 'Plages horaires' }))

      // Pressing one doesn't take the focus, but clicking it does, once the times are filled in (see `SlotChoices`).
      expect(fireEvent.mouseDown(slots.getByRole('button', { name: '13 h – 17 h' }))).toBe(false)
      fireEvent.click(slots.getByRole('button', { name: '13 h – 17 h' }))
      expect(slots.getByRole('button', { name: '13 h – 17 h' })).toHaveFocus()
      expect(slots.getByRole('button', { name: '13 h – 17 h' })).toHaveAttribute('aria-pressed', 'true')
      expect(shownTime(timeField('Début'))).toBe('13 h 00')
      expect(shownTime(timeField('Fin'))).toBe('17 h 00')
      expect(within(form).getByRole('status')).toHaveTextContent('Dure 4 h.')
      // Picking a slot doesn't send the form, and the times can still be changed.
      expect(requestsTo('POST', '/api/admin/sessions')).toHaveLength(0)
      time('Fin', '18:00')
      expect(slots.getByRole('button', { name: '13 h – 17 h' })).toHaveAttribute('aria-pressed', 'false')
      fireEvent.click(slots.getByRole('button', { name: '18 h – 22 h' }))
      expect(slots.getByRole('button', { name: '18 h – 22 h' })).toHaveAttribute('aria-pressed', 'true')
      fireEvent.click(within(form).getByRole('radio', { name: 'Guest mixes' }))
      create()
      await waitFor(() => expect(requestsTo('POST', '/api/admin/sessions')).toHaveLength(1))
      expect(sentSession()).toMatchObject({ start: '2026-11-25T18:00-05:00', durationMinutes: 240 })
    })

    it('adds the session, without sets, with the team member as its only assignee and its other fields empty, then shows it on its day, which stays chosen', async () => {
      const added = session('session-9', 'HAUTE RIVE TAKEOVER', '2026-11-25T21:00:00-05:00', '2026-11-26T01:00:00-05:00')
      mockPage({ ...LOGGED_IN, ...COLLECTIVES, [NOVEMBER]: CALENDAR, 'POST /api/admin/sessions': { ok: true, session: added } })
      renderAt('/admin/calendrier')
      await loaded()
      fireEvent.click(addButton('2026-11-25'))
      const form = newSession()!

      time('Début', '21:00')
      fireEvent.change(dayInput('Fin'), { target: { value: '2026-11-26' } })
      time('Fin', '01:00')
      // A name typed for "Autre" isn't another type's.
      fireEvent.click(within(form).getByRole('radio', { name: 'Autre' }))
      fireEvent.change(within(form).getByLabelText('Nom'), { target: { value: 'ATELIER' } })
      fireEvent.click(within(form).getByRole('radio', { name: 'Takeover' }))
      const collective = await waitFor(() => {
        const picker = within(form).getByRole('combobox', { name: 'Collectif' })
        expect(picker).toBeEnabled()
        return picker
      })
      fireEvent.click(collective)
      fireEvent.mouseDown(screen.getByRole('option', { name: /^Haute Rive/ }))
      // The calendar as it is once the session is added.
      const POST = { 'POST /api/admin/sessions': { ok: true, session: added } }
      mockPage({ ...LOGGED_IN, ...COLLECTIVES, ...POST, [NOVEMBER]: { ...CALENDAR, sessions: [...CALENDAR.sessions, added] } })
      create()

      // The form closes, and the day it starts on stays chosen, with the focus on it.
      await waitFor(() => expect(newSession()).not.toBeInTheDocument())
      expect(path()).toBe('/admin/calendrier?month=2026-11&day=2026-11-25')
      expect(document.activeElement).toBe(dayButton('2026-11-25'))
      // It's read again, which shows the session.
      await waitFor(() => expect(within(chosenDay()!).getByRole('link', { name: 'HAUTE RIVE TAKEOVER' })).toHaveAttribute('href', '/admin/sessions/session-9'))
      expect(requestsTo('GET', NOVEMBER)).toHaveLength(1)
      expect(cellText('2026-11-25')).toContain('21 h – 1 hsession : HAUTE RIVE TAKEOVER')
      expect(requestsTo('POST', '/api/admin/sessions')).toHaveLength(1)
      expect(sentSession()).toEqual({
        start: '2026-11-25T21:00-05:00',
        durationMinutes: 240,
        type: 'takeover',
        takeover: 'collective-1',
        application: null,
        name: '',
        raEvent: null,
        description: '',
        assignees: ['admin-id'],
      })
      expect((requestsTo('POST', '/api/admin/sessions')[0].body as FormData).has('flyer')).toBe(false)
    })

    // Adds a Guest mixes from the "+" of `plus`, on `day`, from 18 h to 22 h, which the calendar read from `read` then has,
    // along with what `calendar` has.
    async function addOn(plus: string, day: string, read: string, calendar: Calendar) {
      const added = session('session-9', 'GUEST MIXES', `${day}T18:00:00-05:00`, `${day}T22:00:00-05:00`)
      const POST = { 'POST /api/admin/sessions': { ok: true, session: added } }
      mockPage({ ...LOGGED_IN, ...COLLECTIVES, ...POST, [NOVEMBER]: CALENDAR, [DECEMBER]: EMPTY })
      renderAt('/admin/calendrier')
      await loaded()
      fireEvent.click(addButton(plus))
      const form = newSession()!
      fireEvent.change(dayInput('Début'), { target: { value: day } })
      time('Début', '18:00')
      time('Fin', '22:00')
      fireEvent.click(within(form).getByRole('radio', { name: 'Guest mixes' }))
      mockPage({ ...LOGGED_IN, ...COLLECTIVES, ...POST, [NOVEMBER]: CALENDAR, [DECEMBER]: EMPTY, [read]: { ...calendar, sessions: [...calendar.sessions, added] } })
      create()
      await waitFor(() => expect(newSession()).not.toBeInTheDocument())
      expect(sentSession()).toMatchObject({ start: `${day}T18:00-05:00`, durationMinutes: 240 })
    }

    it('chooses the day the session starts on, rather than the one whose "+" opened the form, with the focus on it', async () => {
      await addOn('2026-11-25', '2026-11-27', NOVEMBER, CALENDAR)

      // Without a step in the history, as when a day is chosen in the month.
      expect(path()).toBe('/admin/calendrier?month=2026-11&day=2026-11-27')
      expect(chosenDay()).toHaveAccessibleName('vendredi 27 novembre 2026')
      expect(document.activeElement).toBe(dayButton('2026-11-27'))
      await waitFor(() => expect(within(chosenDay()!).getByRole('link', { name: 'GUEST MIXES' })).toHaveAttribute('href', '/admin/sessions/session-9'))
      back()
      expect(path()).toBe('/admin/calendrier?month=2026-11&day=2026-11-27')
    })

    it("chooses a day of the next month that's in the month's grid there, without showing its month", async () => {
      await addOn('2026-12-05', '2026-12-05', NOVEMBER, CALENDAR)

      expect(path()).toBe('/admin/calendrier?month=2026-11&day=2026-12-05')
      expect(screen.getByRole('heading', { name: 'novembre 2026' })).toBeInTheDocument()
      expect(chosenDay()).toHaveAccessibleName('samedi 5 décembre 2026')
      expect(document.activeElement).toBe(dayButton('2026-12-05'))
      await waitFor(() => expect(within(chosenDay()!).getByRole('link', { name: 'GUEST MIXES' })).toHaveAttribute('href', '/admin/sessions/session-9'))
      // Without a step in the history.
      back()
      expect(path()).toBe('/admin/calendrier?month=2026-11&day=2026-12-05')
    })

    it("shows the month the session starts in when it's outside the month's grid, which adds a step to the history", async () => {
      await addOn('2026-11-25', '2026-12-07', DECEMBER, EMPTY)

      expect(path()).toBe('/admin/calendrier?month=2026-12&day=2026-12-07')
      expect(screen.getByRole('heading', { name: 'décembre 2026' })).toBeInTheDocument()
      expect(chosenDay()).toHaveAccessibleName('lundi 7 décembre 2026')
      expect(document.activeElement).toBe(dayButton('2026-12-07'))
      await waitFor(() => expect(within(chosenDay()!).getByRole('link', { name: 'GUEST MIXES' })).toHaveAttribute('href', '/admin/sessions/session-9'))
      // Going back finds the day whose "+" opened the form, with the form closed.
      back()
      expect(path()).toBe('/admin/calendrier?month=2026-11&day=2026-11-25')
      expect(newSession()).not.toBeInTheDocument()
    })

    it("shows the server's error, naming the session it would overlap", async () => {
      mockFetch({
        ...LOGGED_IN,
        ...COLLECTIVES,
        [NOVEMBER]: CALENDAR,
        'POST /api/admin/sessions': { ok: false, error: 'The session overlaps another one', session: TAKEOVER, set: null },
      })
      renderAt('/admin/calendrier')
      await loaded()
      fireEvent.click(addButton('2026-11-21'))
      const form = newSession()!

      time('Début', '20:00')
      time('Fin', '22:00')
      fireEvent.click(within(form).getByRole('radio', { name: 'Guest mixes' }))
      create()

      const alert = await within(form).findByRole('alert')
      expect(visibleText(alert)).toBe("La session n'a pas pu être ajoutée : The session overlaps another one (HAUTE RIVE TAKEOVER, sam. 21 nov. 2026)")
      expect(within(alert).getByRole('link', { name: named('HAUTE RIVE TAKEOVER, sam. 21 nov. 2026') })).toHaveAttribute('href', '/admin/sessions/session-1')
      expect(path()).toBe('/admin/calendrier?month=2026-11&day=2026-11-21')
    })

    it('picks its assignees from the team members who have accepted their invite, the team member at first, or none', async () => {
      mockPage({ ...LOGGED_IN, ...COLLECTIVES, [NOVEMBER]: CALENDAR, 'POST /api/admin/sessions': { ok: true, session: session('session-9', 'GUEST MIXES', '2026-11-25T18:00:00-05:00', '2026-11-25T22:00:00-05:00') } })
      renderAt('/admin/calendrier')
      await loaded()
      fireEvent.click(addButton('2026-11-25'))
      const form = newSession()!

      const assignees = within(form).getByRole('group', { name: 'Responsables' })
      const picker = within(form).getByRole('combobox', { name: 'Ajouter un responsable' })
      await waitFor(() => expect(picker).toBeEnabled())
      expect(within(assignees).getByRole('button', { name: 'retirer admin@example.com (vous)' })).toBeInTheDocument()
      const options = () => screen.queryAllByRole('option').map((option) => option.textContent)
      fireEvent.click(picker)
      expect(options()).toEqual(['louis@example.com'])
      // Found by typing part of what it shows.
      fireEvent.change(picker, { target: { value: 'louis' } })
      fireEvent.mouseDown(screen.getByRole('option', { name: 'louis@example.com' }))
      time('Début', '18:00')
      time('Fin', '22:00')
      fireEvent.click(within(form).getByRole('radio', { name: 'Guest mixes' }))
      create()
      await waitFor(() => expect(requestsTo('POST', '/api/admin/sessions')).toHaveLength(1))
      expect(sentSession()).toMatchObject({ assignees: ['admin-2', 'admin-id'] })
    })

    it('adds a session without assignees once the team member is removed, even while the team loads', async () => {
      const team = held()
      mockPage({ ...LOGGED_IN, ...COLLECTIVES, [NOVEMBER]: CALENDAR, [TEAM_URL]: team.body, 'POST /api/admin/sessions': { ok: true, session: session('session-9', 'GUEST MIXES', '2026-11-25T18:00:00-05:00', '2026-11-25T22:00:00-05:00') } })
      renderAt('/admin/calendrier')
      await loaded()
      fireEvent.click(addButton('2026-11-25'))
      const form = newSession()!

      const assignees = within(form).getByRole('group', { name: 'Responsables' })
      expect(within(form).getByRole('combobox', { name: 'Ajouter un responsable' })).toBeDisabled()
      fireEvent.click(within(assignees).getByRole('button', { name: 'retirer admin@example.com (vous)' }))
      expect(assignees).toHaveTextContent('Aucun responsable')
      // The group gets the focus, since the field that adds one can't, until the team is loaded.
      expect(assignees).toHaveFocus()
      await team.answer({ ok: true, total: TEAM_MEMBERS.length, teamMembers: TEAM_MEMBERS })
      time('Début', '18:00')
      time('Fin', '22:00')
      fireEvent.click(within(form).getByRole('radio', { name: 'Guest mixes' }))
      create()
      await waitFor(() => expect(requestsTo('POST', '/api/admin/sessions')).toHaveLength(1))
      expect(sentSession()).toMatchObject({ assignees: [] })
    })

    it("keeps an assignee typed but not picked, which it says, and creates nothing until it's dropped", async () => {
      mockPage({ ...LOGGED_IN, ...COLLECTIVES, [NOVEMBER]: CALENDAR, 'POST /api/admin/sessions': { ok: true, session: session('session-9', 'GUEST MIXES', '2026-11-25T18:00:00-05:00', '2026-11-25T22:00:00-05:00') } })
      renderAt('/admin/calendrier')
      await loaded()
      fireEvent.click(addButton('2026-11-25'))
      const form = newSession()!

      const picker = within(form).getByRole('combobox', { name: 'Ajouter un responsable' })
      await waitFor(() => expect(picker).toBeEnabled())
      act(() => picker.focus())
      fireEvent.change(picker, { target: { value: 'zz' } })
      fireEvent.blur(picker)
      act(() => within(form).getByRole('radio', { name: 'Guest mixes' }).focus())
      expect(within(form).getByText('Choisissez un responsable dans la liste.')).toBeInTheDocument()
      time('Début', '18:00')
      time('Fin', '22:00')
      fireEvent.click(within(form).getByRole('radio', { name: 'Guest mixes' }))
      create()
      await waitFor(() => expect(picker).toHaveFocus())
      expect(requestsTo('POST', '/api/admin/sessions')).toHaveLength(0)

      fireEvent.keyDown(picker, { key: 'Escape' })
      expect(picker).toHaveValue('')
      create()
      await waitFor(() => expect(requestsTo('POST', '/api/admin/sessions')).toHaveLength(1))
      expect(sentSession()).toMatchObject({ assignees: ['admin-id'] })
    })

    it('says when the collectives cannot be loaded', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, '/api/admin/collectives': { ok: false, error: 'Boom' } })
      renderAt('/admin/calendrier')
      await loaded()
      fireEvent.click(addButton('2026-11-25'))
      const form = newSession()!

      expect(await within(form).findByRole('alert')).toHaveTextContent("Les collectifs n'ont pas pu être chargés : Boom")
      fireEvent.click(within(form).getByRole('radio', { name: 'Takeover' }))
      expect(within(form).getByRole('combobox', { name: 'Collectif' })).toBeDisabled()
    })

    it('says when the team cannot be loaded, and keeps the team member as its assignee, until then too', async () => {
      const team = held()
      mockPage({ ...LOGGED_IN, ...COLLECTIVES, [NOVEMBER]: CALENDAR, [TEAM_URL]: team.body, 'POST /api/admin/sessions': { ok: true, session: session('session-9', 'GUEST MIXES', '2026-11-25T18:00:00-05:00', '2026-11-25T22:00:00-05:00') } })
      renderAt('/admin/calendrier')
      await loaded()
      fireEvent.click(addButton('2026-11-25'))
      const form = newSession()!

      // While it loads.
      const picker = within(form).getByRole('combobox', { name: 'Ajouter un responsable' })
      const assignees = within(form).getByRole('group', { name: 'Responsables' })
      expect(picker).toBeDisabled()
      expect(assignees).toHaveTextContent('admin@example.com (vous)')
      await team.answer({ ok: false, error: 'Boom' })
      expect(await within(form).findByRole('alert')).toHaveTextContent("L'équipe n'a pas pu être chargée : Boom")
      expect(picker).toBeDisabled()
      expect(assignees).toHaveTextContent('admin@example.com (vous)')
      // The form can still be sent.
      time('Début', '18:00')
      time('Fin', '22:00')
      fireEvent.click(within(form).getByRole('radio', { name: 'Guest mixes' }))
      create()
      await waitFor(() => expect(requestsTo('POST', '/api/admin/sessions')).toHaveLength(1))
      expect(sentSession()).toMatchObject({ assignees: ['admin-id'] })
    })
  })

  describe('the views', () => {
    it('ask for the 365 days from today with the list, and the grid otherwise', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [LIST]: LIST_CALENDAR })
      const first = renderAt('/admin/calendrier?view=list')
      await loaded()
      expect(requestsTo('GET', LIST)).toHaveLength(1)
      expect(list()).toBeInTheDocument()
      // Without a legend, since the rows say what they are.
      expect(screen.queryByRole('list', { name: 'Légende' })).not.toBeInTheDocument()
      first.unmount()

      renderAt('/admin/calendrier?view=semaine')
      await loaded()
      expect(requestsTo('GET', NOVEMBER)).toHaveLength(1)
      expect(screen.getByRole('table', { name: 'novembre 2026' })).toBeInTheDocument()
    })

    it('add a step to the history, keeping the month and the day, the one shown doing nothing', async () => {
      mockPage({ ...LOGGED_IN, [DECEMBER]: EMPTY, [LIST]: LIST_CALENDAR })
      renderAt('/admin/calendrier?month=2026-12&day=2026-12-02')
      await loaded()
      const [month, listed] = within(screen.getByRole('group', { name: 'Vue' })).getAllByRole('button')
      expect([month.textContent, listed.textContent]).toEqual(['mois', 'liste'])
      expect(month).toHaveAttribute('aria-pressed', 'true')
      const heading = screen.getByRole('heading', { name: 'décembre 2026' })

      act(() => listed.focus())
      fireEvent.click(listed)
      expect(path()).toBe('/admin/calendrier?month=2026-12&day=2026-12-02&view=list')
      // The same heading, which screen readers announce, and the same buttons, which keep the focus.
      expect(heading).toHaveTextContent('À venir')
      expect(heading).toHaveAttribute('aria-live', 'polite')
      expect(document.activeElement).toBe(listed)
      expect(listed).toHaveAttribute('aria-pressed', 'true')
      expect(month).toHaveAttribute('aria-pressed', 'false')
      for (const name of ['mois précédent', 'mois suivant', "aujourd'hui"]) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
      expect(chosenDay()).not.toBeInTheDocument()
      await waitFor(() => expect(requestsTo('GET', LIST)).toHaveLength(1))

      fireEvent.click(listed)
      expect(path()).toBe('/admin/calendrier?month=2026-12&day=2026-12-02&view=list')
      back()
      expect(path()).toBe('/admin/calendrier?month=2026-12&day=2026-12-02')
      expect(chosenDay()).toHaveAccessibleName('mercredi 2 décembre 2026')
    })

    it('close the form for a new session, which stays closed when going back', async () => {
      mockPage({ ...LOGGED_IN, ...COLLECTIVES, [NOVEMBER]: CALENDAR, [LIST]: LIST_CALENDAR })
      renderAt('/admin/calendrier')
      await loaded()

      fireEvent.click(addButton('2026-11-25'))
      expect(newSession()).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'liste' }))
      fireEvent.click(screen.getByRole('button', { name: 'mois' }))
      expect(chosenDay()).toHaveAccessibleName('mercredi 25 novembre 2026')
      expect(newSession()).not.toBeInTheDocument()
    })
  })

  describe('the list', () => {
    it('gives every month of its days where something is listed, each thing once, on the first of them it takes, on one line', async () => {
      mockPage({ ...LOGGED_IN, [LIST]: LIST_CALENDAR, [CONFLICTS]: LIST_CONFLICTS })
      renderAt('/admin/calendrier?view=list')
      await loaded()

      // The months, by their headings, and a line in place of a month where nothing is listed, or of several in a row.
      expect(listParts()).toEqual([
        'novembre 2026',
        'décembre 2026',
        'Rien en janvier 2027.',
        'février 2027',
        'Rien de mars à novembre 2027.',
      ])
      expect(within(list()).getAllByRole('heading', { level: 3 })).toHaveLength(3)
      expect(within(list()).getAllByRole('listitem').map(visibleText)).toEqual([
        // Going on since yesterday, with its conflicts: today's, and those of later days, with their day.
        'jeu. 19 nov. indisponible → mer. 2 Séjours · conflit avec HAUTE RIVE TAKEOVER (sam. 21 nov.)',
        "jeu. 19 nov. indisponible 10 h – 12 h RÉUNION, calendrier Calendrier de l'équipe",
        // A session's assignees, or none, on a line of its own.
        'sam. 21 nov. session 21 h – 1 h HAUTE RIVE TAKEOVER · Aurore, Brume · Cyan · conflit avec Séjourssans responsable',
        'mar. 24 nov. session 20 h – 23 h LIVE PERFORMANCE annuléesans responsable',
        "jeu. 26 nov. indisponible 10 h – 16 h RÉPARATION, calendrier Calendrier de l'équipe",
        "mer. 9 déc. indisponible → ven. 11 FERMÉ, calendrier Calendrier de l'équipe",
        // In order of start.
        "mar. 15 déc. indisponible 10 h – 12 h LIVRAISON, calendrier Calendrier de l'équipe",
        'mar. 15 déc. session 20 h – 22 h SOIRÉE DE DÉCEMBREsans responsable',
        'sam. 6 févr. session 18 h → lun. 8 MARATHON MODULAIREsans responsable',
      ])
      // Each row is one control, without links, and a cancelled session's in its status colors.
      expect(within(list()).queryByRole('link')).not.toBeInTheDocument()
      expect(listRow(/LIVE PERFORMANCE/).closest('li')).toHaveClass('admin-status-cancelled')
      // Without available time.
      expect(list().querySelector('.calendar-available')).toBeNull()
    })

    it('says when nothing is listed at all', async () => {
      mockPage({ ...LOGGED_IN, [LIST]: EMPTY })
      renderAt('/admin/calendrier?view=list')
      await loaded()

      expect(listParts()).toEqual(['Rien de novembre 2026 à novembre 2027.'])
    })

    it('says which sessions are outside protected time', async () => {
      const unprotectedSessions = [unprotected(TAKEOVER)]
      mockPage({ ...LOGGED_IN, [LIST]: { ...LIST_CALENDAR, unprotectedSessions }, [CONFLICTS]: LIST_CONFLICTS })
      renderAt('/admin/calendrier?view=list')
      await loaded()

      expect(visibleText(listRow(/^sam\. 21 nov\. session/))).toBe('sam. 21 nov. session 21 h – 1 h HAUTE RIVE TAKEOVER · Aurore, Brume · Cyan · hors plage protégée · conflit avec Séjourssans responsable')
      expect(visibleText(listRow(/^mar\. 15 déc\. session/))).toBe('mar. 15 déc. session 20 h – 22 h SOIRÉE DE DÉCEMBREsans responsable')
      // Its kind's tag is striped, and no other session's.
      expect(listRow(/^sam\. 21 nov\. session/).querySelector('.calendar-kind')).toHaveClass('calendar-session', 'calendar-unprotected')
      expect(listRow(/^mar\. 15 déc\. session/).querySelector('.calendar-kind')).not.toHaveClass('calendar-unprotected')
    })

    it("says which sessions aren't announced, whatever their status, on a line of their own, with their kind dashed", async () => {
      const sessions = [{ ...TAKEOVER, announced: false }, { ...CANCELLED, announced: false }, EVENING, MARATHON]
      mockPage({ ...LOGGED_IN, [LIST]: { ...LIST_CALENDAR, sessions, unprotectedSessions: [unprotected(TAKEOVER)] }, [CONFLICTS]: LIST_CONFLICTS })
      renderAt('/admin/calendrier?view=list')
      await loaded()

      const takeover = listRow(/^sam\. 21 nov\. session/)
      expect(visibleText(takeover)).toBe(
        'sam. 21 nov. session 21 h – 1 h HAUTE RIVE TAKEOVER · Aurore, Brume · Cyan · hors plage protégée · conflit avec Séjourssans responsablenon annoncée',
      )
      expect(takeover.querySelector('.calendar-kind')).toHaveClass('calendar-session', 'calendar-unannounced', 'calendar-conflict')
      expect(within(takeover).getByText('non annoncée')).toHaveClass('calendar-note-line')
      expect(visibleText(listRow(/^mar\. 24 nov\. session/))).toBe('mar. 24 nov. session 20 h – 23 h LIVE PERFORMANCE annuléesans responsablenon annoncée')
      const evening = listRow(/^mar\. 15 déc\. session/)
      expect(visibleText(evening)).not.toContain('annoncée')
      expect(evening.querySelector('.calendar-kind')).not.toHaveClass('calendar-unannounced')
    })

    it("says who's responsible for each session, on a line of its own: the team member themselves, another team member, or none", async () => {
      const mine = { ...TAKEOVER, assignees: [{ id: 'admin-id', email: 'admin@example.com' }] }
      const theirs = {
        ...EVENING,
        assignees: [
          { id: 'admin-id', email: 'admin@example.com' },
          { id: 'admin-2', email: 'louis@example.com' },
        ],
      }
      mockPage({ ...LOGGED_IN, [LIST]: { ...LIST_CALENDAR, sessions: [mine, CANCELLED, theirs, MARATHON] }, [CONFLICTS]: LIST_CONFLICTS })
      renderAt('/admin/calendrier?view=list')
      await loaded()

      const assignee = (row: HTMLElement) => visibleText(row.querySelector('.calendar-note-line')!)
      // Named "ma session" for screen readers, in place of « ★ session ».
      expect(assignee(listRow(/^sam\. 21 nov\. ma session/))).toBe('responsable : vous')
      // Along with another team member.
      expect(assignee(listRow(/^mar\. 15 déc\. ma session/))).toBe('responsables : vous, louis@example.com')
      expect(assignee(listRow(/^sam\. 6 févr\. session/))).toBe('sans responsable')
    })

    it("says a conflict's day with its year when it isn't the row's day's", async () => {
      // A stay until January, and another over January, each in conflict with a session in January.
      const late = session('session-7', 'NOUVEL AN', '2027-01-01T22:00:00-05:00', '2027-01-02T02:00:00-05:00')
      const later = session('session-8', 'ÉPIPHANIE', '2027-01-06T20:00:00-05:00', '2027-01-06T23:00:00-05:00')
      const stay = { ...LONG_STAY, end: '2027-01-02T11:00:00-05:00' }
      const january = { ...LONG_STAY, start: '2027-01-04T15:00:00-05:00', end: '2027-01-08T11:00:00-05:00' }
      const conflicts: Conflict[] = [
        { id: 'late', start: late.start!, end: late.end!, session: asConflictSession(late), unavailability: stay, approval: null },
        { id: 'later', start: later.start!, end: later.end!, session: asConflictSession(later), unavailability: january, approval: null },
      ]
      mockPage({ ...LOGGED_IN, [LIST]: { ...EMPTY, sessions: [late, later], unavailabilities: [stay, january] }, [CONFLICTS]: conflictsOf(conflicts) })
      renderAt('/admin/calendrier?view=list')
      await loaded()

      const rows = within(list()).getAllByRole('listitem').map(visibleText)
      expect(rows[0]).toBe('jeu. 19 nov. indisponible → sam. 2 janv. Séjours · conflit avec NOUVEL AN (ven. 1 janv. 2027)')
      expect(rows[2]).toBe('lun. 4 janv. indisponible 15 h → ven. 8 Séjours · conflit avec ÉPIPHANIE (mer. 6 janv.)')
    })

    it('brings the day of a row into view at once, then again once the calendar is read, but not in between', async () => {
      const november = held()
      mockPage({ ...LOGGED_IN, [NOVEMBER]: november.body, [LIST]: LIST_CALENDAR })
      renderAt('/admin/calendrier?view=list')
      await loaded()
      const intoView = (day: string) => [within(chosenDay()!).getByRole('heading', { level: 2 }), cell(day)]

      fireEvent.click(listRow(/^sam\. 21 nov\./))
      const first = intoView('2026-11-21')
      expect(scrollIntoView.mock.contexts).toEqual(first)
      // Something else changes on the page meanwhile.
      fireEvent.click(screen.getByRole('button', { name: /^À régler/ }))
      expect(path()).toContain('issues=open')
      expect(scrollIntoView).toHaveBeenCalledTimes(2)
      // Another day, chosen meanwhile, is too.
      fireEvent.click(cell('2026-11-26'))
      const second = intoView('2026-11-26')
      expect(scrollIntoView.mock.contexts).toEqual([...first, ...second])

      await november.answer(CALENDAR)
      expect(chosenDay()).toHaveTextContent('RÉPARATION')
      expect(scrollIntoView.mock.contexts).toEqual([...first, ...second, ...second])
      fireEvent.click(screen.getByRole('button', { name: /^À régler/ }))
      expect(scrollIntoView).toHaveBeenCalledTimes(6)
    })

    it("doesn't bring the day of a row into view again when the calendar is only read long after, once reading it failed", async () => {
      const november = held()
      mockPage({ ...LOGGED_IN, [NOVEMBER]: november.body, [LIST]: LIST_CALENDAR })
      renderAt('/admin/calendrier?view=list')
      await loaded()
      fireEvent.click(listRow(/^sam\. 21 nov\./))
      await november.answer({ ok: false, error: 'Internal server error' })
      expect(screen.getByRole('alert')).toHaveTextContent("Le calendrier n'a pas pu être chargé")
      expect(scrollIntoView).toHaveBeenCalledTimes(2)

      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [LIST]: LIST_CALENDAR })
      vi.setSystemTime(NOW.getTime() + 61 * 1000)
      await act(() => document.dispatchEvent(new Event('visibilitychange')))
      await waitFor(() => expect(chosenDay()).toHaveTextContent('HAUTE RIVE TAKEOVER'))
      expect(scrollIntoView).toHaveBeenCalledTimes(2)
    })

    it("brings a day into view again once its calendar is read, though the list's couldn't be", async () => {
      const november = held()
      mockPage({ ...LOGGED_IN, [NOVEMBER]: november.body, [LIST]: { ok: false, error: 'Internal server error' } })
      renderAt('/admin/calendrier?view=list&issues=open')
      const box = await loaded()
      expect(await screen.findByRole('alert')).toHaveTextContent("Le calendrier n'a pas pu être chargé")

      fireEvent.click(conflictLines(box)[0])
      expect(chosenDay()).toHaveAccessibleName('samedi 21 novembre 2026')
      expect(scrollIntoView).toHaveBeenCalledTimes(2)
      // Which still says so meanwhile.
      expect(screen.getByRole('alert')).toBeInTheDocument()
      await november.answer(CALENDAR)
      expect(chosenDay()).toHaveTextContent('HAUTE RIVE TAKEOVER')
      expect(scrollIntoView).toHaveBeenCalledTimes(4)
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it("doesn't bring the day of a row into view again once the calendar is read when it was closed meanwhile, though it's chosen again", async () => {
      const november = held()
      mockPage({ ...LOGGED_IN, [NOVEMBER]: november.body, [LIST]: LIST_CALENDAR })
      renderAt('/admin/calendrier?view=list')
      await loaded()
      fireEvent.click(listRow(/RÉUNION/))
      expect(chosenDay()).toHaveAccessibleName("jeudi 19 novembre 2026, aujourd'hui")
      expect(scrollIntoView).toHaveBeenCalledTimes(2)

      fireEvent.click(screen.getByRole('button', { name: 'fermer le jour' }))
      await november.answer(CALENDAR)
      fireEvent.click(screen.getByRole('button', { name: "aujourd'hui" }))
      expect(chosenDay()).toHaveTextContent('disponible')
      expect(scrollIntoView).toHaveBeenCalledTimes(2)
    })

    it('doesn\'t bring the day of a row into view again once the calendar is read when "+" was used on it meanwhile', async () => {
      const november = held()
      mockPage({ ...LOGGED_IN, ...COLLECTIVES, [NOVEMBER]: november.body, [LIST]: LIST_CALENDAR })
      renderAt('/admin/calendrier?view=list')
      await loaded()
      fireEvent.click(listRow(/^sam\. 21 nov\./))
      fireEvent.click(addButton('2026-11-21'))
      await november.answer(CALENDAR)
      expect(newSession()).toBeInTheDocument()
      expect(chosenDay()).toHaveTextContent('HAUTE RIVE TAKEOVER')
      expect(scrollIntoView).toHaveBeenCalledTimes(2)
    })

    it('shows the day of a row, chosen, in the month, as a step in the history, and back finds the list', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [DECEMBER]: EMPTY, [LIST]: LIST_CALENDAR })
      renderAt('/admin/calendrier?view=list')
      await loaded()

      fireEvent.click(listRow(/^sam\. 21 nov\./))
      expect(path()).toBe('/admin/calendrier?month=2026-11&day=2026-11-21')
      await waitFor(() => expect(document.activeElement).toBe(dayButton('2026-11-21')))
      expect(dayButton('2026-11-21')).toHaveAttribute('aria-pressed', 'true')
      await waitFor(() => expect(chosenDay()).toHaveTextContent('HAUTE RIVE TAKEOVER'))

      // The list, as it was, while it's read again.
      const again = held()
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [DECEMBER]: EMPTY, [LIST]: again.body })
      back()
      expect(path()).toBe('/admin/calendrier?view=list')
      expect(listRow(/^sam\. 21 nov\./)).toBeInTheDocument()
      await again.answer(LIST_CALENDAR)

      // Something going on since before today is on today.
      fireEvent.click(listRow(/^jeu\. 19 nov\. indisponible → mer\. 2/))
      expect(path()).toBe('/admin/calendrier?month=2026-11&day=2026-11-19')
      back()
      // A day of another month.
      fireEvent.click(listRow(/SOIRÉE DE DÉCEMBRE/))
      expect(path()).toBe('/admin/calendrier?month=2026-12&day=2026-12-15')
      await waitFor(() => expect(document.activeElement).toBe(dayButton('2026-12-15')))
    })

    it('shows the day of a conflict of "À régler" in the month, as a step in the history', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [LIST]: LIST_CALENDAR })
      renderAt('/admin/calendrier?view=list&issues=open')
      const box = await loaded()

      const row = () => within(box).getAllByRole('button', { name: named(/^sam\. 21 nov\./) })[0]
      fireEvent.click(row())
      expect(path()).toBe('/admin/calendrier?issues=open&month=2026-11&day=2026-11-21')
      await waitFor(() => expect(document.activeElement).toBe(dayButton('2026-11-21')))
      // From the month of that day, it doesn't add one.
      fireEvent.click(screen.getByRole('button', { name: 'fermer le jour' }))
      fireEvent.click(row())
      expect(path()).toBe('/admin/calendrier?issues=open&month=2026-11&day=2026-11-21')
      back()
      expect(path()).toBe('/admin/calendrier?view=list&issues=open')
    })

    it('shows nothing before its calendar is read', async () => {
      const read = held()
      mockPage({ ...LOGGED_IN, [LIST]: read.body })
      renderAt('/admin/calendrier?view=list')

      expect(await screen.findByRole('region', { name: 'À venir' })).toBeEmptyDOMElement()
      await read.answer(LIST_CALENDAR)
      expect(within(list()).getAllByRole('heading', { level: 3 })).toHaveLength(3)
    })

    it('shows only the view asked for last, whatever order the answers come in', async () => {
      const read = held()
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [LIST]: read.body })
      renderAt('/admin/calendrier')
      await loaded()

      fireEvent.click(screen.getByRole('button', { name: 'liste' }))
      fireEvent.click(screen.getByRole('button', { name: 'mois' }))
      await waitFor(() => expect(requestsTo('GET', NOVEMBER)).toHaveLength(2))
      await read.answer({ ...LIST_CALENDAR, undatedSessions: [] })
      // November's: the list's answer came too late.
      expect(screen.getByRole('region', { name: 'À régler' })).toHaveTextContent('1 sans date')
      fireEvent.click(screen.getByRole('button', { name: 'liste' }))
      // Nor was it kept for the list.
      expect(list()).toBeEmptyDOMElement()
    })
  })

  describe('on narrow screens', () => {
    it("marks what's on each day, for the eyes only, in the month's order", async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR })
      renderAt('/admin/calendrier')
      await loaded()

      const marks = (day: string) => cell(day).querySelector('.calendar-marks')
      const kinds = (day: string) => [...marks(day)!.children].map((mark) => mark.className.match(/calendar-mark-(session|unavailability|available)/)![1])
      const conflicting = (day: string) => [...marks(day)!.children].map((mark) => mark.classList.contains('calendar-mark-conflict'))
      expect(marks('2026-11-21')).toHaveAttribute('aria-hidden', 'true')
      expect(marks('2026-11-21')).toHaveTextContent(/^$/)
      // Both in a conflict, each framed.
      expect(kinds('2026-11-21')).toEqual(['unavailability', 'session'])
      expect(conflicting('2026-11-21')).toEqual([true, true])
      // Available time once, after the things, whatever its stretches.
      expect(kinds('2026-11-22')).toEqual(['unavailability', 'session', 'available'])
      expect(kinds('2026-11-26')).toEqual(['unavailability', 'available'])
      expect(conflicting('2026-11-26')).toEqual([false, false])
      // A day that's all available time.
      expect(kinds('2026-11-19')).toEqual(['available'])
      // Done and cancelled sessions.
      expect(marks('2026-11-07')!.firstElementChild).toHaveClass('calendar-mark-done')
      expect(marks('2026-11-24')!.firstElementChild).toHaveClass('calendar-mark-cancelled')
      // Only the month's own days have available time.
      expect(marks('2026-12-01')).toBeNull()
      expect(kinds('2026-12-02')).toEqual(['unavailability'])
      // The day's words still describe its button.
      expect(dayButton('2026-11-19')).toHaveAccessibleDescription('disponible')
      // The legend gives the sessions' status, which narrow screens alone show, as marks.
      const legend = screen.getByRole('list', { name: 'Légende' })
      const narrow = [...legend.querySelectorAll('.calendar-legend-narrow')]
      expect(narrow.map((item) => item.textContent?.trim())).toEqual(['jouée', 'annulée'])
      expect(narrow[0].firstElementChild).toHaveClass('calendar-mark', 'calendar-mark-session', 'calendar-mark-done')
      expect(narrow[1].firstElementChild).toHaveClass('calendar-mark', 'calendar-mark-session', 'calendar-mark-cancelled')
    })
  })

  describe('À régler', () => {
    it('counts what needs settling, closed until it is opened, which the address keeps', async () => {
      const unprotectedSessions = [unprotected(TAKEOVER)]
      mockPage({ ...LOGGED_IN, [NOVEMBER]: { ...CALENDAR, unprotectedSessions } })
      renderAt('/admin/calendrier')
      await loaded()

      const box = screen.getByRole('region', { name: 'À régler' })
      // Its first row, a button in its heading, whose chevron screen readers don't read.
      const toggle = within(within(box).getByRole('heading', { level: 2, name: /^À régler/ })).getByRole('button', { expanded: false })
      expect(toggle).toHaveAccessibleName('À régler 1 conflit 1 hors plage protégée 1 sans date')
      expect(within(box).queryByRole('link', { name: 'LES SŒURS ONDES TAKEOVER' })).not.toBeInTheDocument()
      fireEvent.click(toggle)
      expect(path()).toBe('/admin/calendrier?issues=open')
      expect(toggle).toHaveAttribute('aria-expanded', 'true')
      fireEvent.click(toggle)
      expect(path()).toBe('/admin/calendrier')
    })

    it('lists the conflicts and the sessions without a date, each row of which is what is done about it', async () => {
      // A conflict next year, which says its year, between a stay and a session that starts with its day.
      const nextYear = {
        id: 'next-year',
        start: '2027-01-09T00:00:00-05:00',
        end: '2027-01-09T03:00:00-05:00',
        session: { id: 'session-8', title: 'NUIT BLANCHE', start: '2027-01-09T00:00:00-05:00', end: '2027-01-09T03:00:00-05:00', status: 'planned' },
        unavailability: { ...STAY, start: '2027-01-08T15:00:00-05:00', end: '2027-01-10T11:00:00-05:00' },
        approval: null,
      } as Conflict
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [DECEMBER]: EMPTY, [CONFLICTS]: conflictsOf([CONFLICT, nextYear]) })
      renderAt('/admin/calendrier?month=2026-12&issues=open')
      const box = await screen.findByRole('region', { name: 'À régler' })

      // A group for each kind, with its tag and its heading.
      expectGroups(box, ['conflits chevauchements à résoudre', 'sans date sessions à placer'])
      // Without sentences under them.
      expect(box.querySelectorAll('.calendar-issue-group > p')).toHaveLength(0)
      const [conflict, later, undated] = within(box).getAllByRole('listitem')
      // One line each, a single control, without links of its own, then, for a conflict, what approves it.
      const [showDay, approve] = within(conflict).getAllByRole('button')
      expect(visibleText(showDay)).toBe('sam. 21 nov. 21 h – 1 h · Séjours et HAUTE RIVE TAKEOVER')
      expect(within(conflict).getByRole('button', { name: named('sam. 21 nov. 21 h – 1 h · Séjours et HAUTE RIVE TAKEOVER') })).toBe(showDay)
      expect(approve).toHaveTextContent(/^approuver$/)
      expect(within(conflict).getByRole('button', { name: named('approuver le conflit sam. 21 nov. 21 h – 1 h · Séjours et HAUTE RIVE TAKEOVER') })).toBe(approve)
      expect(within(conflict).queryByRole('link')).not.toBeInTheDocument()
      expect(visibleText(conflictLines(box)[1])).toBe('sam. 9 janv. 2027 → 3 h · Séjours et NUIT BLANCHE')
      expect(later).toContainElement(conflictLines(box)[1])
      // Its duration after its sets' performers, which "·" separates, ending in "min" among the other lines' times.
      expect(visibleText(undated)).toBe('à déterminer LES SŒURS ONDES TAKEOVER · Ondine · Écume, 3 h 00 min')
      expect(within(undated).getByRole('link')).toBe(within(undated).getByRole('link', { name: named('à déterminer LES SŒURS ONDES TAKEOVER · Ondine · Écume, 3 h 00 min') }))
      expect(within(undated).getByRole('link')).toHaveAttribute('href', '/admin/sessions/session-4')

      // A conflict shows its day, chosen, in its month, with the focus on it.
      fireEvent.click(showDay)
      expect(path()).toBe('/admin/calendrier?month=2026-11&issues=open&day=2026-11-21')
      await waitFor(() => expect(document.activeElement).toBe(dayButton('2026-11-21')))
      expect(dayButton('2026-11-21')).toHaveAttribute('aria-pressed', 'true')
    })

    it('lists the sessions outside protected time, between the conflicts and the sessions without a date, each row of which shows its day', async () => {
      // In the month after the one shown, and next year.
      const nextYear = session('session-8', 'NOUVEL AN', '2027-01-02T21:00:00-05:00', '2027-01-03T01:00:00-05:00')
      mockPage({ ...LOGGED_IN, [NOVEMBER]: { ...CALENDAR, unprotectedSessions: [unprotected(EVENING), unprotected(nextYear)] }, [DECEMBER]: EMPTY })
      renderAt('/admin/calendrier?issues=open')
      const box = await loaded()

      expectGroups(box, ['conflits chevauchements à résoudre', 'hors plage protégée sessions à protéger ou à déplacer', 'sans date sessions à placer'])
      const [, evening, newYear] = within(box).getAllByRole('listitem')
      expect(visibleText(evening)).toBe('mar. 15 déc. 20 h – 22 h · SOIRÉE DE DÉCEMBRE')
      expect(visibleText(newYear)).toBe('sam. 2 janv. 2027 21 h – 1 h · NOUVEL AN')
      const showDay = within(evening).getByRole('button')
      expect(within(evening).getByRole('button', { name: named('mar. 15 déc. 20 h – 22 h · SOIRÉE DE DÉCEMBRE') })).toBe(showDay)
      expect(within(evening).queryByRole('link')).not.toBeInTheDocument()

      // Its day, chosen, in its month, with the focus on it.
      fireEvent.click(showDay)
      expect(path()).toBe('/admin/calendrier?issues=open&month=2026-12&day=2026-12-15')
      await waitFor(() => expect(document.activeElement).toBe(dayButton('2026-12-15')))
      expect(dayButton('2026-12-15')).toHaveAttribute('aria-pressed', 'true')
    })

    it('lists the sessions without an assignee, after those outside protected time, each row of which opens its page', async () => {
      const nextYear = session('session-8', 'NOUVEL AN', '2027-01-02T21:00:00-05:00', '2027-01-03T01:00:00-05:00')
      mockPage({ ...LOGGED_IN, [NOVEMBER]: { ...CALENDAR, unprotectedSessions: [unprotected(EVENING)], unassignedSessions: [unprotected(TAKEOVER), unprotected(nextYear)] } })
      renderAt('/admin/calendrier?issues=open')
      const box = await loaded()

      expect(within(box).getByRole('button', { name: /^À régler/ })).toHaveAccessibleName('À régler 1 conflit 1 hors plage protégée 2 sans responsable 1 sans date')
      expectGroups(box, [
        'conflits chevauchements à résoudre',
        'hors plage protégée sessions à protéger ou à déplacer',
        'sans responsable sessions à attribuer',
        'sans date sessions à placer',
      ])
      const [, , takeover, newYear] = within(box).getAllByRole('listitem')
      expect(visibleText(takeover)).toBe('sam. 21 nov. 21 h – 1 h · HAUTE RIVE TAKEOVER')
      expect(visibleText(newYear)).toBe('sam. 2 janv. 2027 21 h – 1 h · NOUVEL AN')
      expect(within(takeover).getByRole('link', { name: named('sam. 21 nov. 21 h – 1 h · HAUTE RIVE TAKEOVER') })).toHaveAttribute('href', '/admin/sessions/session-1')
    })

    it('folds each group with its heading, every one unfolded when the page opens but the approved conflicts', async () => {
      const approved = { ...CONFLICT, id: 'approved', approval: APPROVAL }
      const unassignedSessions = [unprotected(TAKEOVER)]
      mockPage({ ...LOGGED_IN, [NOVEMBER]: { ...CALENDAR, unprotectedSessions: [unprotected(EVENING)], unassignedSessions }, [CONFLICTS]: conflictsOf([CONFLICT, approved]) })
      renderAt('/admin/calendrier?issues=open')
      const box = await loaded()
      const toggle = (name: string) => within(box).getByRole('button', { name })
      const outside = 'hors plage protégée sessions à protéger ou à déplacer'

      await waitFor(() => expect(toggle('conflits approuvés')).toHaveAttribute('aria-expanded', 'false'))
      for (const name of ['conflits chevauchements à résoudre', outside, 'sans responsable sessions à attribuer', 'sans date sessions à placer']) {
        expect(toggle(name)).toHaveAttribute('aria-expanded', 'true')
      }
      expect(within(box).getAllByRole('listitem')).toHaveLength(4)
      // Folded, its rows are gone, and the focus stays on it.
      toggle(outside).focus()
      fireEvent.click(toggle(outside))
      expect(toggle(outside)).toHaveAttribute('aria-expanded', 'false')
      expect(toggle(outside)).not.toHaveAttribute('aria-controls')
      expect(document.activeElement).toBe(toggle(outside))
      expect(within(box).queryByText('SOIRÉE DE DÉCEMBRE')).not.toBeInTheDocument()
      expect(within(box).getAllByRole('listitem')).toHaveLength(3)

      // Still folded once the box is closed and opened again, and then unfolded.
      const header = within(box).getByRole('button', { name: /^À régler/ })
      fireEvent.click(header)
      fireEvent.click(header)
      expect(toggle(outside)).toHaveAttribute('aria-expanded', 'false')
      fireEvent.click(toggle(outside))
      expect(toggle(outside)).toHaveAttribute('aria-expanded', 'true')
      expect(document.getElementById(toggle(outside).getAttribute('aria-controls')!)).toHaveTextContent('SOIRÉE DE DÉCEMBRE')
    })

    it('is to be opened when the only thing to settle is a session outside protected time', async () => {
      const unprotectedSessions = [unprotected(TAKEOVER)]
      mockPage({ ...LOGGED_IN, [NOVEMBER]: { ...CALENDAR, undatedSessions: [], unprotectedSessions }, [CONFLICTS]: conflictsOf([]) })
      renderAt('/admin/calendrier')
      const box = await loaded()

      const toggle = within(box).getByRole('button', { name: 'À régler 1 hors plage protégée' })
      expect(toggle).not.toHaveAttribute('aria-disabled')
      expect(toggle).toHaveAttribute('aria-expanded', 'false')
    })

    it('shows a session that is done or cancelled in its status colors on the chosen day, and its title alone in its conflicts', async () => {
      // A session today, already played, during a repair.
      const morning = session('session-5', 'MATINALE', '2026-11-19T09:00:00-05:00', '2026-11-19T11:00:00-05:00', { status: 'done' })
      const repair = { feedId: 'team', start: '2026-11-19T10:00:00-05:00', end: '2026-11-19T12:00:00-05:00', wholeDay: false, title: 'RÉPARATION' }
      const conflict = {
        id: 'morning',
        start: repair.start,
        end: morning.end!,
        session: { id: morning.id, title: morning.title, start: morning.start!, end: morning.end!, status: 'done' },
        unavailability: repair,
        approval: null,
      } as Conflict
      const availability = [
        { start: TODAY, end: morning.start! },
        { start: repair.end, end: LAST },
      ]
      mockPage({ ...LOGGED_IN, [NOVEMBER]: { ...EMPTY, sessions: [morning, CANCELLED], unavailabilities: [repair], availability }, [CONFLICTS]: conflictsOf([conflict]) })
      const first = renderAt('/admin/calendrier?day=2026-11-19&issues=open')
      await loaded()

      // After the available time before it.
      const [before, played] = within(chosenDay()!).getAllByRole('listitem')
      expect(visibleText(before)).toBe("disponiblejusqu'à 9 h")
      expect(played).toHaveClass('calendar-row', 'admin-status-done')
      expect(played).toHaveTextContent('MATINALE jouée')
      const box = screen.getByRole('region', { name: 'À régler' })
      expect(visibleText(conflictLines(box)[0])).toBe('jeu. 19 nov. 10 h – 11 h · RÉPARATION et MATINALE')
      first.unmount()

      renderAt('/admin/calendrier?day=2026-11-24')
      await loaded()
      // After the day's available time, which a cancelled session doesn't take.
      const [stretch, cancelled] = within(chosenDay()!).getAllByRole('listitem')
      expect(stretch).toHaveTextContent(/^disponible/)
      expect(cancelled).toHaveClass('calendar-row', 'admin-status-cancelled')
    })

    it('says when there is nothing to settle, and warns of the feeds that were not read, about conflicts alone without a holds feed', async () => {
      const notRead = { ...TEAM, id: 'new', name: 'Nouveau', readAt: null }
      mockPage({ ...LOGGED_IN, [NOVEMBER]: { ...CALENDAR, feeds: [TEAM, STAYS, notRead], availability: [], undatedSessions: [] }, [CONFLICTS]: conflictsOf([]) })
      renderAt('/admin/calendrier')
      await loaded()

      const box = screen.getByRole('region', { name: 'À régler' })
      // The same row, which can't be used.
      expect(within(box).getByRole('button', { name: 'À régler rien' })).toHaveAttribute('aria-disabled', 'true')
      expect(within(box).getByRole('button')).not.toHaveAttribute('aria-expanded')
      expect([...box.querySelectorAll('.admin-warning')].map(visibleText)).toEqual([
        "⚠ Des conflits peuvent manquer, ou ne plus être à jour, car la dernière lecture du calendrier « Séjours » a échoué : The link can't be read: its server fails (503). Voir Configuration.",
        "⚠ Le calendrier « Nouveau » n'a pas encore été lu : des conflits peuvent manquer.",
      ])
      expect(within(box.querySelector('.admin-warning')!).getByRole('link', { name: 'Configuration' })).toHaveAttribute('href', '/admin/configuration')
    })

    it.each(['resident', 'staff'] as const)("doesn't lead a %s to Configuration, which isn't for them", async (role) => {
      mockPage({ ...LOGGED_IN, '/api/admin/me': loggedInAs(role), [NOVEMBER]: { ...CALENDAR, feeds: [TEAM, STAYS] }, [CONFLICTS]: conflictsOf([]) })
      renderAt('/admin/calendrier')
      const box = await loaded()

      expect([...box.querySelectorAll('.admin-warning')].map(visibleText)).toEqual([
        "⚠ Des conflits peuvent manquer, ou ne plus être à jour, car la dernière lecture du calendrier « Séjours » a échoué : The link can't be read: its server fails (503).",
      ])
      expect(within(box).queryByRole('link', { name: 'Configuration' })).not.toBeInTheDocument()
    })

    it('warns of the holds feeds that were not read, and of available time and sessions outside protected time with the unavailabilities feeds then', async () => {
      const failed = "The link can't be read: its server fails (503)"
      const feeds = [TEAM, STAYS, { ...TEAM, id: 'new', name: 'Nouveau', readAt: null }, { ...LOFT, error: failed }, { ...LOFT, id: 'blocks', name: 'Blocages', readAt: null }]
      mockPage({ ...LOGGED_IN, [NOVEMBER]: { ...CALENDAR, feeds } })
      renderAt('/admin/calendrier')
      const box = await loaded()

      expect([...box.querySelectorAll('.admin-warning')].map(visibleText)).toEqual([
        `⚠ Des conflits, des plages disponibles et des sessions hors plage protégée peuvent manquer, ou ne plus être à jour, car la dernière lecture du calendrier « Séjours » a échoué : ${failed}. Voir Configuration.`,
        "⚠ Le calendrier « Nouveau » n'a pas encore été lu : des conflits peuvent manquer, des plages être indiquées disponibles à tort, et des sessions être signalées à tort hors plage protégée.",
        `⚠ Des plages disponibles et des sessions hors plage protégée peuvent manquer, ou ne plus être à jour, car la dernière lecture du calendrier « Loft » a échoué : ${failed}. Voir Configuration.`,
        "⚠ Le calendrier « Blocages » n'a pas encore été lu : des plages disponibles peuvent manquer, et des sessions être signalées à tort hors plage protégée.",
      ])
      expect(within(box.querySelectorAll<HTMLElement>('.admin-warning')[2]).getByRole('link', { name: 'Configuration' })).toHaveAttribute('href', '/admin/configuration')
    })

    it('has no notice when there are no feeds: with nothing to settle, it only has its row', async () => {
      // Without feeds, there are no unavailabilities, and no conflicts.
      mockPage({ ...LOGGED_IN, [NOVEMBER]: { ...EMPTY, feeds: [], availability: [], undatedSessions: [] }, [CONFLICTS]: { ...conflictsOf([]), feeds: [] } })
      renderAt('/admin/calendrier')
      await loaded()

      const box = screen.getByRole('region', { name: 'À régler' })
      expect(visibleText(box)).toBe('À régler rien')
    })
  })

  describe('approving conflicts', () => {
    const APPROVE = `PUT ${CONFLICTS}/conflict-1/approval`
    const UNAPPROVE = `DELETE ${CONFLICTS}/conflict-1/approval`
    // A second conflict, between the repair and a session during it, which comes after the first.
    const NOON = session('session-9', 'MIDI', '2026-11-26T12:00:00-05:00', '2026-11-26T13:00:00-05:00')
    const SECOND = { id: 'conflict-2', start: NOON.start!, end: NOON.end!, session: asConflictSession(NOON), unavailability: REPAIR, approval: null } as Conflict
    const approved = { ...CONFLICT, approval: APPROVAL }
    const approvedSecond = { ...SECOND, approval: APPROVAL }
    const box = () => screen.getByRole('region', { name: 'À régler' })
    const header = () => within(box()).getByRole('button', { name: /^À régler/ })
    const approveButton = (name: RegExp) => within(box()).getByRole('button', { name: named(name) })
    // The conflicts' heading, which folds them.
    const conflictsHeading = () => within(box()).getByRole('button', { name: 'conflits chevauchements à résoudre' })

    it("doesn't let residents approve or un-approve a conflict", async () => {
      mockPage({ ...LOGGED_IN, '/api/admin/me': loggedInAs('resident'), [NOVEMBER]: CALENDAR, [CONFLICTS]: conflictsOf([approved, SECOND]) })
      renderAt('/admin/calendrier?issues=open')
      await loaded()

      const approve = await waitFor(() => approveButton(/^approuver le conflit jeu\. 26 nov\./))
      expectUnavailable(approve, 'Les résidents ne peuvent pas approuver un conflit.')
      fireEvent.click(approve)
      expect(within(box()).queryByRole('textbox', { name: 'Raison' })).not.toBeInTheDocument()
      fireEvent.click(within(box()).getByRole('button', { name: 'conflits approuvés', expanded: false }))
      const unapprove = approveButton(/^désapprouver le conflit/)
      expectUnavailable(unapprove, 'Les résidents ne peuvent pas désapprouver un conflit.')
      fireEvent.click(unapprove)
      expect(requestsTo('DELETE', UNAPPROVE.slice('DELETE '.length))).toEqual([])
    })

    it('marks approved conflicts nowhere but on the chosen day, which says why, and counts them apart', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [CONFLICTS]: conflictsOf([approved]) })
      renderAt('/admin/calendrier?day=2026-11-21')
      await loaded()

      await waitFor(() => expect(header()).toHaveAccessibleName('À régler 1 sans date 1 approuvé'))
      expect(cellText('2026-11-21')).not.toContain('conflit')
      expect(cell('2026-11-21').querySelector('.calendar-conflict, .calendar-mark-conflict')).toBeNull()
      expect(within(chosenDay()!).getAllByRole('listitem').map(visibleText)).toEqual([
        "indisponibleven. 20 nov., 15 h – dim. 22 nov., 11 hSéjoursconflit approuvé avec la session HAUTE RIVE TAKEOVER : L'artiste est l'invité qui séjourne au studio",
        "session21 h – 1 hHAUTE RIVE TAKEOVER Aurore, Brume · Cyansans responsableconflit approuvé avec l'indisponibilité Séjours : L'artiste est l'invité qui séjourne au studio",
      ])
      expect(chosenDay()!.querySelector('.calendar-conflict')).toBeNull()
    })

    it('can be opened for the approved conflicts alone, folded until they are unfolded, with who approved them, when and why', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: { ...CALENDAR, undatedSessions: [] }, [CONFLICTS]: conflictsOf([approved]) })
      renderAt('/admin/calendrier')
      await loaded()

      await waitFor(() => expect(header()).toHaveAccessibleName('À régler rien 1 approuvé'))
      expect(header()).not.toHaveAttribute('aria-disabled')
      fireEvent.click(header())
      const unfold = within(box()).getByRole('button', { name: 'conflits approuvés', expanded: false })
      expect(within(box()).queryByRole('listitem')).not.toBeInTheDocument()
      fireEvent.click(unfold)
      expect(unfold).toHaveAttribute('aria-expanded', 'true')
      const [row] = within(box()).getAllByRole('listitem')
      expect(visibleText(row)).toBe(
        "sam. 21 nov. 21 h – 1 h · Séjours et HAUTE RIVE TAKEOVERdésapprouverapprouvé par louis@example.com le mer. 18 nov. : L'artiste est l'invité qui séjourne au studio",
      )
      expect(within(row).getByRole('button', { name: named('désapprouver le conflit sam. 21 nov. 21 h – 1 h · Séjours et HAUTE RIVE TAKEOVER') })).toBeInTheDocument()
      // Its row shows its day.
      fireEvent.click(conflictLines(box())[0])
      expect(path()).toBe('/admin/calendrier?issues=open&month=2026-11&day=2026-11-21')
    })

    it('approves a conflict with the reason given in the form under its row, which then goes with the approved ones', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [CONFLICTS]: conflictsOf([CONFLICT, SECOND]), [APPROVE]: { ok: true, conflict: approved } })
      renderAt('/admin/calendrier?issues=open')
      await loaded()

      const approve = await waitFor(() => approveButton(/^approuver le conflit sam\. 21 nov\./))
      fireEvent.click(approve)
      const reason = within(box()).getByRole('textbox', { name: 'Raison' })
      expect(document.activeElement).toBe(reason)
      expect(reason).toHaveAttribute('maxlength', '500')
      // Sent without a reason, it says so, without sending anything.
      fireEvent.click(within(box()).getByRole('button', { name: 'approuver' }))
      expect(within(box()).getByText('Indiquez la raison.')).toBeInTheDocument()
      expect(requestsTo('PUT', `${CONFLICTS}/conflict-1/approval`)).toHaveLength(0)
      fireEvent.change(reason, { target: { value: "  L'artiste est l'invité qui séjourne au studio " } })
      expect(within(box()).queryByText('Indiquez la raison.')).not.toBeInTheDocument()
      // The conflicts as the server has them then, which it reads again.
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [CONFLICTS]: conflictsOf([approved, SECOND]), [APPROVE]: { ok: true, conflict: approved } })
      fireEvent.click(within(box()).getByRole('button', { name: 'approuver' }))

      await waitFor(() => expect(header()).toHaveAccessibleName('À régler 1 conflit 1 sans date 1 approuvé'))
      expect(requestsTo('PUT', `${CONFLICTS}/conflict-1/approval`).map(jsonBody)).toEqual([{ reason: APPROVAL.reason }])
      await waitFor(() => expect(requestsTo('GET', CONFLICTS)).toHaveLength(1))
      expect(within(box()).queryByRole('textbox')).not.toBeInTheDocument()
      expect(within(box()).getByRole('status')).toHaveTextContent('Conflit approuvé.')
      // The focus goes to the next conflict, which takes its place.
      expect(document.activeElement).toBe(conflictLines(box())[0])
      expect(visibleText(conflictLines(box())[0])).toBe('jeu. 26 nov. 12 h – 13 h · RÉPARATION et MIDI')
      // Not marked in the month anymore, unlike the other one.
      expect(cellText('2026-11-21')).not.toContain('conflit')
    })

    it('puts the focus on the approved conflicts once the last conflict to settle is approved', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [APPROVE]: { ok: true, conflict: approved } })
      renderAt('/admin/calendrier?issues=open')
      await loaded()

      fireEvent.click(await waitFor(() => approveButton(/^approuver le conflit/)))
      fireEvent.change(within(box()).getByRole('textbox', { name: 'Raison' }), { target: { value: 'Prévu' } })
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [CONFLICTS]: conflictsOf([approved]), [APPROVE]: { ok: true, conflict: approved } })
      fireEvent.submit(within(box()).getByRole('textbox', { name: 'Raison' }).closest('form')!)
      await waitFor(() => expect(document.activeElement).toBe(within(box()).getByRole('button', { name: 'conflits approuvés' })))
    })

    it("approves a conflict from its row's \"approuver\" too while its form is open, as the form's own does", async () => {
      const put = held()
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [CONFLICTS]: conflictsOf([CONFLICT, SECOND]), [APPROVE]: put.body })
      renderAt('/admin/calendrier?issues=open')
      await loaded()

      const approve = await waitFor(() => approveButton(/^approuver le conflit sam\. 21 nov\./))
      fireEvent.click(approve)
      const reason = within(box()).getByRole('textbox', { name: 'Raison' })
      // Without a reason, it says so, and brings the focus to it, without sending anything or closing the form.
      approve.focus()
      fireEvent.click(approve)
      expect(within(box()).getByText('Indiquez la raison.')).toBeInTheDocument()
      expect(document.activeElement).toBe(reason)
      expect(requestsTo('PUT', `${CONFLICTS}/conflict-1/approval`)).toHaveLength(0)

      fireEvent.change(reason, { target: { value: ' Prévu ' } })
      fireEvent.click(approve)
      expectBusy(approve)
      await waitFor(() => expect(requestsTo('PUT', `${CONFLICTS}/conflict-1/approval`)).toHaveLength(1))
      // Clicking it again meanwhile does nothing.
      fireEvent.click(approve)
      expect(requestsTo('PUT', `${CONFLICTS}/conflict-1/approval`).map(jsonBody)).toEqual([{ reason: 'Prévu' }])
      await put.answer({ ok: false, error: 'No such conflict' })
      expect(await within(box()).findByRole('alert')).toHaveTextContent("Le conflit n'a pas pu être approuvé : No such conflict")
      expect(reason).toHaveValue(' Prévu ')
      expectUsable(approve)

      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [CONFLICTS]: conflictsOf([approved, SECOND]), [APPROVE]: { ok: true, conflict: approved } })
      fireEvent.click(approve)
      await waitFor(() => expect(header()).toHaveAccessibleName('À régler 1 conflit 1 sans date 1 approuvé'))
      expect(within(box()).getByRole('status')).toHaveTextContent('Conflit approuvé.')
    })

    it('closes the form with "annuler" or Escape, and says why approving failed', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [APPROVE]: { ok: false, error: 'No such conflict' } })
      renderAt('/admin/calendrier?issues=open')
      await loaded()

      const approve = await waitFor(() => approveButton(/^approuver le conflit/))
      fireEvent.click(approve)
      fireEvent.click(within(box()).getByRole('button', { name: 'annuler' }))
      expect(within(box()).queryByRole('textbox')).not.toBeInTheDocument()
      expect(document.activeElement).toBe(approve)

      fireEvent.click(approve)
      fireEvent.keyDown(within(box()).getByRole('textbox', { name: 'Raison' }), { key: 'Escape' })
      expect(within(box()).queryByRole('textbox')).not.toBeInTheDocument()
      expect(document.activeElement).toBe(approve)

      fireEvent.click(approve)
      fireEvent.change(within(box()).getByRole('textbox', { name: 'Raison' }), { target: { value: 'Prévu' } })
      fireEvent.click(within(box()).getByRole('button', { name: 'approuver' }))
      expect(await within(box()).findByRole('alert')).toHaveTextContent("Le conflit n'a pas pu être approuvé : No such conflict")
      expect(within(box()).getByRole('textbox', { name: 'Raison' })).toHaveValue('Prévu')
      expect(header()).toHaveAccessibleName('À régler 1 conflit 1 sans date')
    })

    it('closes the form when its conflict leaves the conflicts to settle once they are read again', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [CONFLICTS]: conflictsOf([CONFLICT, SECOND]) })
      renderAt('/admin/calendrier?issues=open')
      await loaded()

      fireEvent.click(await waitFor(() => approveButton(/^approuver le conflit jeu\. 26 nov\./)))
      expect(within(box()).getByRole('textbox', { name: 'Raison' })).toBeInTheDocument()
      // The first one is gone, and the second one, whose form is open, isn't where it was.
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [CONFLICTS]: conflictsOf([SECOND]) })
      vi.setSystemTime(NOW.getTime() + 61 * 1000)
      await act(() => document.dispatchEvent(new Event('visibilitychange')))
      await waitFor(() => expect(header()).toHaveAccessibleName('À régler 1 conflit 1 sans date'))
      expect(within(box()).getByRole('textbox', { name: 'Raison' })).toBeInTheDocument()

      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [CONFLICTS]: conflictsOf([]) })
      vi.setSystemTime(NOW.getTime() + 122 * 1000)
      await act(() => document.dispatchEvent(new Event('visibilitychange')))
      await waitFor(() => expect(header()).toHaveAccessibleName('À régler 1 sans date'))
      expect(within(box()).queryByRole('textbox')).not.toBeInTheDocument()
    })

    it('closes the form when the conflicts are folded, which loses what was typed in it', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR })
      renderAt('/admin/calendrier?issues=open')
      await loaded()

      fireEvent.click(await waitFor(() => approveButton(/^approuver le conflit/)))
      fireEvent.change(within(box()).getByRole('textbox', { name: 'Raison' }), { target: { value: 'Prévu' } })
      const fold = conflictsHeading()
      fireEvent.click(fold)
      expect(within(box()).queryByRole('textbox')).not.toBeInTheDocument()
      // Unfolded, still closed.
      fireEvent.click(fold)
      expect(within(box()).queryByRole('textbox')).not.toBeInTheDocument()
    })

    it('leaves the focus where it is once a conflict is approved, when the conflicts were folded meanwhile and some are left', async () => {
      const sent = held()
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [CONFLICTS]: conflictsOf([CONFLICT, SECOND]), [APPROVE]: sent.body })
      renderAt('/admin/calendrier?issues=open')
      await loaded()

      fireEvent.click(await waitFor(() => approveButton(/^approuver le conflit sam\. 21 nov\./)))
      fireEvent.change(within(box()).getByRole('textbox', { name: 'Raison' }), { target: { value: 'Prévu' } })
      fireEvent.click(within(box()).getByRole('button', { name: 'approuver' }))
      await waitFor(() => expect(requestsTo('PUT', `${CONFLICTS}/conflict-1/approval`)).toHaveLength(1))
      const fold = conflictsHeading()
      fold.focus()
      fireEvent.click(fold)
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [CONFLICTS]: conflictsOf([approved, SECOND]) })
      await sent.answer({ ok: true, conflict: approved })

      await waitFor(() => expect(header()).toHaveAccessibleName('À régler 1 conflit 1 sans date 1 approuvé'))
      expect(within(box()).getByRole('status')).toHaveTextContent('Conflit approuvé.')
      expect(document.activeElement).toBe(fold)
      expect(fold).toHaveAttribute('aria-expanded', 'false')
    })

    it('un-approves a conflict right away, which goes back with those to settle', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [CONFLICTS]: conflictsOf([approved]), [UNAPPROVE]: { ok: true, conflict: CONFLICT } })
      renderAt('/admin/calendrier?issues=open')
      await loaded()

      fireEvent.click(await waitFor(() => within(box()).getByRole('button', { name: 'conflits approuvés' })))
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [UNAPPROVE]: { ok: true, conflict: CONFLICT } })
      fireEvent.click(within(box()).getByRole('button', { name: /^désapprouver le conflit/ }))
      await waitFor(() => expect(header()).toHaveAccessibleName('À régler 1 conflit 1 sans date'))
      expect(requestsTo('DELETE', `${CONFLICTS}/conflict-1/approval`)).toHaveLength(1)
      expect(within(box()).getByRole('status')).toHaveTextContent('Conflit désapprouvé.')
      expect(document.activeElement).toBe(approveButton(/^approuver le conflit/))
      expect(cellText('2026-11-21')).toContain('conflit')
    })

    it("puts the focus on the conflicts' heading once one is un-approved while they're folded, without unfolding them", async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [CONFLICTS]: conflictsOf([approved, SECOND]), [UNAPPROVE]: { ok: true, conflict: CONFLICT } })
      renderAt('/admin/calendrier?issues=open')
      await loaded()

      const fold = await waitFor(conflictsHeading)
      fireEvent.click(fold)
      fireEvent.click(within(box()).getByRole('button', { name: 'conflits approuvés' }))
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [CONFLICTS]: conflictsOf([CONFLICT, SECOND]), [UNAPPROVE]: { ok: true, conflict: CONFLICT } })
      fireEvent.click(within(box()).getByRole('button', { name: /^désapprouver le conflit/ }))
      await waitFor(() => expect(header()).toHaveAccessibleName('À régler 2 conflits 1 sans date'))
      expect(within(box()).getByRole('status')).toHaveTextContent('Conflit désapprouvé.')
      expect(document.activeElement).toBe(fold)
      expect(fold).toHaveAttribute('aria-expanded', 'false')
    })

    it('says why un-approving failed', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [CONFLICTS]: conflictsOf([approved]), [UNAPPROVE]: { ok: false, error: 'Internal server error' } })
      renderAt('/admin/calendrier?issues=open')
      await loaded()

      fireEvent.click(await waitFor(() => within(box()).getByRole('button', { name: 'conflits approuvés' })))
      fireEvent.click(within(box()).getByRole('button', { name: /^désapprouver le conflit/ }))
      expect(await within(box()).findByRole('alert')).toHaveTextContent("Le conflit n'a pas pu être désapprouvé : Internal server error")
      expect(header()).toHaveAccessibleName('À régler 1 sans date 1 approuvé')
    })

    it("reads the conflicts again once one is approved, and doesn't let a reading under way then undo it", async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR })
      renderAt('/admin/calendrier?issues=open')
      await loaded()
      const approve = await waitFor(() => approveButton(/^approuver le conflit/))

      // Read again when the tab is shown, which answers after the approval, with the conflict as it was before it.
      const late = held()
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [CONFLICTS]: late.body })
      vi.setSystemTime(NOW.getTime() + 61 * 1000)
      await act(() => document.dispatchEvent(new Event('visibilitychange')))
      await waitFor(() => expect(requestsTo('GET', CONFLICTS)).toHaveLength(1))
      // As the server has them once approved, with a conflict added meanwhile.
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [CONFLICTS]: conflictsOf([approved, SECOND]), [APPROVE]: { ok: true, conflict: approved } })
      fireEvent.click(approve)
      fireEvent.change(within(box()).getByRole('textbox', { name: 'Raison' }), { target: { value: 'Prévu' } })
      fireEvent.click(within(box()).getByRole('button', { name: 'approuver' }))
      await waitFor(() => expect(requestsTo('GET', CONFLICTS)).toHaveLength(1))
      await waitFor(() => expect(header()).toHaveAccessibleName('À régler 1 conflit 1 sans date 1 approuvé'))
      await late.answer(conflictsOf([CONFLICT]))
      expect(header()).toHaveAccessibleName('À régler 1 conflit 1 sans date 1 approuvé')
    })

    it('keeps the conflicts it read when reading them again fails', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR })
      renderAt('/admin/calendrier')
      await loaded()
      await waitFor(() => expect(header()).toHaveAccessibleName('À régler 1 conflit 1 sans date'))

      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [CONFLICTS]: { ok: false, error: 'Internal server error' } })
      vi.setSystemTime(NOW.getTime() + 61 * 1000)
      await act(() => document.dispatchEvent(new Event('visibilitychange')))
      expect(await screen.findByRole('alert')).toHaveTextContent("Les conflits n'ont pas pu être chargés : Internal server error")
      expect(header()).toHaveAccessibleName('À régler 1 conflit 1 sans date')
      expect(cellText('2026-11-21')).toContain('conflit')
    })

    it('approves every conflict with the same id at once, each in a row of its own', async () => {
      // The takeover during two stays that are the same, which have the same id, then the second conflict.
      const twin = { ...CONFLICT }
      mockPage({ ...LOGGED_IN, [NOVEMBER]: { ...CALENDAR, unavailabilities: [STAY, STAY, REPAIR, CLOSED] }, [CONFLICTS]: conflictsOf([CONFLICT, twin, SECOND]), [APPROVE]: { ok: true, conflict: approved } })
      renderAt('/admin/calendrier?issues=open')
      await loaded()

      await waitFor(() => expect(header()).toHaveAccessibleName('À régler 3 conflits 1 sans date'))
      const approves = within(box()).getAllByRole('button', { name: /^approuver le conflit/ })
      expect(approves.map((button) => button.dataset.approveKey)).toEqual(['conflict-1-0', 'conflict-1-1', 'conflict-2-0'])
      // From the second one, whose form stays open while the first one's is opened and closed.
      fireEvent.click(approves[1])
      fireEvent.change(within(box()).getByRole('textbox', { name: 'Raison' }), { target: { value: 'Prévu' } })
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [CONFLICTS]: conflictsOf([approved, approved, SECOND]), [APPROVE]: { ok: true, conflict: approved } })
      fireEvent.click(within(box()).getByRole('button', { name: 'approuver' }))
      await waitFor(() => expect(header()).toHaveAccessibleName('À régler 1 conflit 1 sans date 2 approuvés'))
      // Both rows leave: the focus goes to the conflict that's left.
      expect(document.activeElement).toBe(conflictLines(box())[0])
      expect(visibleText(conflictLines(box())[0])).toBe('jeu. 26 nov. 12 h – 13 h · RÉPARATION et MIDI')
    })

    it('greys out its buttons while it approves or un-approves, and says each approval anew', async () => {
      const put = held()
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [CONFLICTS]: conflictsOf([CONFLICT, SECOND]), [APPROVE]: put.body })
      renderAt('/admin/calendrier?issues=open')
      await loaded()

      fireEvent.click(await waitFor(() => approveButton(/^approuver le conflit sam\. 21 nov\./)))
      fireEvent.change(within(box()).getByRole('textbox', { name: 'Raison' }), { target: { value: 'Prévu' } })
      fireEvent.click(within(box()).getByRole('button', { name: 'approuver' }))
      await waitFor(() => expectBusy(within(box()).getByRole('button', { name: 'approuver' })))
      expectBusy(within(box()).getByRole('button', { name: 'annuler' }))
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [CONFLICTS]: conflictsOf([approved, SECOND]) })
      await put.answer({ ok: true, conflict: approved })
      await waitFor(() => expect(within(box()).getByRole('status')).toHaveTextContent('Conflit approuvé.'))

      // The next approval clears it as it's sent, so that it's said again.
      const second = held()
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [CONFLICTS]: conflictsOf([approved, approvedSecond]), [`PUT ${CONFLICTS}/conflict-2/approval`]: second.body })
      fireEvent.click(approveButton(/^approuver le conflit jeu\. 26 nov\./))
      fireEvent.change(within(box()).getByRole('textbox', { name: 'Raison' }), { target: { value: 'Prévu aussi' } })
      fireEvent.click(within(box()).getByRole('button', { name: 'approuver' }))
      await waitFor(() => expect(within(box()).getByRole('status')).toBeEmptyDOMElement())
      await second.answer({ ok: true, conflict: approvedSecond })
      await waitFor(() => expect(within(box()).getByRole('status')).toHaveTextContent('Conflit approuvé.'))

      // Un-approving greys out "désapprouver" until the server answers.
      const deleted = held()
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [CONFLICTS]: conflictsOf([CONFLICT, approvedSecond]), [UNAPPROVE]: deleted.body })
      fireEvent.click(within(box()).getByRole('button', { name: 'conflits approuvés' }))
      const unapprove = within(box()).getByRole('button', { name: named(/^désapprouver le conflit sam\. 21 nov\./) })
      fireEvent.click(unapprove)
      await waitFor(() => expect(unapprove).toHaveAttribute('aria-disabled', 'true'))
      // Clicking it again meanwhile does nothing.
      fireEvent.click(unapprove)
      expect(requestsTo('DELETE', `${CONFLICTS}/conflict-1/approval`)).toHaveLength(1)
      await deleted.answer({ ok: true, conflict: CONFLICT })
      await waitFor(() => expect(header()).toHaveAccessibleName('À régler 1 conflit 1 sans date 1 approuvé'))
    })

    it("says why the conflicts couldn't be read, and only says there's nothing to settle once they are", async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: { ...CALENDAR, undatedSessions: [] }, [CONFLICTS]: { ok: false, error: 'Internal server error' } })
      renderAt('/admin/calendrier?day=2026-11-21')
      await loaded()

      expect(await screen.findByRole('alert')).toHaveTextContent("Les conflits n'ont pas pu être chargés : Internal server error")
      expect(header()).toHaveAccessibleName('À régler')
      expect(header()).toHaveAttribute('aria-disabled', 'true')
      // The month's things, without conflicts.
      expect(cellText('2026-11-21')).not.toContain('conflit')
    })
  })

  describe('reading the feeds again', () => {
    const REFRESH = 'POST /api/admin/calendar/feeds/refresh'
    const refreshButton = () => screen.getByRole('button', { name: 'relire les calendriers externes' })
    // What screen readers are told about it.
    const said = () => visibleText(document.querySelector('.calendar-toolbar ~ [role="status"]')!)

    it('reads them, greyed out and keeping the focus meanwhile, then reads the calendar again', async () => {
      const refresh = held()
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [REFRESH]: refresh.body })
      renderAt('/admin/calendrier')
      await loaded()
      const button = refreshButton()
      act(() => button.focus())

      fireEvent.click(button)
      expect(button).toHaveAttribute('aria-disabled', 'true')
      expect(said()).toBe('Lecture des calendriers externes…')
      await waitFor(() => expect(requestsTo('POST', '/api/admin/calendar/feeds/refresh')).toHaveLength(1))
      // Clicking it again meanwhile does nothing.
      fireEvent.click(button)
      expect(requestsTo('POST', '/api/admin/calendar/feeds/refresh')).toHaveLength(1)
      expect(requestsTo('GET', NOVEMBER)).toHaveLength(1)

      await refresh.answer({ ok: true, total: 1, feeds: [TEAM] })
      await waitFor(() => expect(requestsTo('GET', NOVEMBER)).toHaveLength(2))
      expect(button).not.toHaveAttribute('aria-disabled')
      expect(said()).toBe('Calendriers externes relus.')
      expect(document.activeElement).toBe(button)
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('tells screen readers which feeds could not be read, whose warnings "À régler" has', async () => {
      mockFetch({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [REFRESH]: { ok: true, total: 3, feeds: [TEAM, STAYS, { ...STAYS, id: 'airbnb', name: 'Airbnb' }] } })
      renderAt('/admin/calendrier')
      await loaded()
      fireEvent.click(refreshButton())
      await waitFor(() => expect(said()).toBe('Calendriers externes relus, sauf « Séjours » et « Airbnb » : voir « À régler ».'))
    })

    it('says why they could not be read again, without reading the calendar again, until they are read again', async () => {
      const scrolledTo = trackScrolling()
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [REFRESH]: { ok: false, error: 'Internal server error' } })
      renderAt('/admin/calendrier')
      await loaded()
      fireEvent.click(refreshButton())

      expect(await screen.findByRole('alert')).toHaveTextContent("Les calendriers externes n'ont pas pu être relus : Internal server error")
      // Under the toolbar, rather than at the top of the page, and in view, e.g. on a phone.
      expect(refreshButton().closest('.calendar-toolbar')!.nextElementSibling).toBe(screen.getByRole('alert'))
      expect(scrolledTo).toEqual([screen.getByRole('alert')])
      expect(refreshButton()).not.toHaveAttribute('aria-disabled')
      expect(said()).toBe('')
      expect(requestsTo('GET', NOVEMBER)).toHaveLength(1)

      // Used again, the error goes away as soon as it's clicked.
      const refresh = held()
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [REFRESH]: refresh.body })
      fireEvent.click(refreshButton())
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      await refresh.answer({ ok: true, total: 1, feeds: [TEAM] })
      await waitFor(() => expect(said()).toBe('Calendriers externes relus.'))
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })
  })

  describe('while loading, and when it fails', () => {
    it('says why the calendar could not be read', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: { ok: false, error: 'Internal server error' } })
      renderAt('/admin/calendrier?day=2026-11-21')

      expect(await screen.findByRole('alert')).toHaveTextContent("Le calendrier n'a pas pu être chargé : Internal server error")
      // "À régler" only has the conflicts, which are read apart from the calendar.
      await waitFor(() => expect(screen.getByRole('button', { name: /^À régler/ })).toHaveAccessibleName('À régler 1 conflit'))
      expect(cellText('2026-11-21')).toBe('21+')
      // The chosen day only has its heading, and the form for a new session, which doesn't wait for the calendar.
      expect(within(chosenDay()!).queryByRole('listitem')).not.toBeInTheDocument()
      expect(within(chosenDay()!).queryByText('Rien ce jour-là.')).not.toBeInTheDocument()
      fireEvent.click(addButton('2026-11-21'))
      expect(within(chosenDay()!).getByRole('form', { name: 'Nouvelle session' })).toBeInTheDocument()
    })

    it("shows none of the month's things before its calendar is read, but keeps what needs settling", async () => {
      const december = held()
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [DECEMBER]: december.body })
      renderAt('/admin/calendrier')
      await loaded()

      fireEvent.click(screen.getByRole('button', { name: 'mois suivant' }))
      // December 2, whose unavailability November's calendar has.
      expect(cellText('2026-12-02')).toBe('2+')
      expect(screen.getByRole('region', { name: 'À régler' })).toBeInTheDocument()
      await december.answer({ ...EMPTY, unavailabilities: [CLOSED], availability: AROUND_CLOSED })
      expect(cellText('2026-12-02')).toBe("2+toute la journéeindisponible : Calendrier de l'équipe")
    })

    it('shows only the last month asked for, whatever order the answers come in', async () => {
      const december = held()
      const january = '/api/admin/calendar?from=2026-12-27&to=2027-02-06'
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [DECEMBER]: december.body, [january]: EMPTY })
      renderAt('/admin/calendrier')
      await loaded()

      fireEvent.click(screen.getByRole('button', { name: 'mois suivant' }))
      fireEvent.click(screen.getByRole('button', { name: 'mois suivant' }))
      await waitFor(() => expect(requestsTo('GET', january)).toHaveLength(1))
      await december.answer({ ...EMPTY, unavailabilities: [CLOSED], availability: AROUND_CLOSED, undatedSessions: [] })
      expect(screen.getByRole('heading', { name: 'janvier 2027' })).toBeInTheDocument()
      // January's: December's answer came too late.
      expect(screen.getByRole('region', { name: 'À régler' })).toHaveTextContent('1 sans date')
    })

    it('keeps the focus on "À régler"\'s row when there\'s nothing left to settle', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR })
      renderAt('/admin/calendrier')
      await loaded()
      const toggle = screen.getByRole('button', { name: /^À régler/ })
      act(() => toggle.focus())

      mockPage({ ...LOGGED_IN, [NOVEMBER]: { ...CALENDAR, undatedSessions: [] }, [CONFLICTS]: conflictsOf([]) })
      vi.setSystemTime(NOW.getTime() + 61 * 1000)
      await act(() => document.dispatchEvent(new Event('visibilitychange')))
      await waitFor(() => expect(toggle).toHaveAccessibleName('À régler rien'))
      expect(document.activeElement).toBe(toggle)
    })

    it('keeps what it shows when reading it again fails, and reads it again when the tab is shown, at most once a minute', async () => {
      mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR })
      renderAt('/admin/calendrier')
      await loaded()
      const shown = () => act(() => document.dispatchEvent(new Event('visibilitychange')))

      await shown()
      expect(requestsTo('GET', NOVEMBER)).toHaveLength(1)
      mockPage({ ...LOGGED_IN, [NOVEMBER]: { ok: false, error: 'Internal server error' } })
      vi.setSystemTime(NOW.getTime() + 61 * 1000)
      await shown()

      expect(await screen.findByRole('alert')).toHaveTextContent("Le calendrier n'a pas pu être chargé : Internal server error")
      expect(cellText('2026-11-26')).toBe("26+dispo jusqu'à 10 h10 h – 16 hindisponible : RÉPARATION, calendrier Calendrier de l'équipedispo dès 16 h")
      expect(screen.getByRole('region', { name: 'À régler' })).toBeInTheDocument()
    })
  })
})

describe("Calendrier's links to the team member's calendars", () => {
  const legend = () => screen.getByRole('list', { name: 'Légende' })
  const link = (calendar: string) => within(legend()).getByRole('link', { name: `s'abonner au calendrier ${calendar}` })
  const webcal = (calendar: string) => `webcal://${location.host}/${calendar}.ics?token=${TOKEN}`

  it('are in the legend, after "session", "mes sessions", "indisponible" and "disponible", read once whatever the view or the month', async () => {
    mockPage({ ...LOGGED_IN, [NOVEMBER]: CALENDAR, [DECEMBER]: EMPTY, [LIST]: LIST_CALENDAR })
    renderAt('/admin/calendrier')

    await waitFor(() => link('des sessions'))
    for (const [of, path] of [
      ['des sessions', 'sessions'],
      ['de mes sessions', 'my-sessions'],
      ['des indisponibilités', 'unavailabilities'],
      ['des disponibilités', 'availability'],
    ]) {
      expect(link(of)).toHaveAttribute('href', webcal(path))
      expect(link(of)).toHaveAttribute('title', `s'abonner au calendrier ${of}`)
    }
    // Only "session", "mes sessions", "indisponible" and "disponible" have one.
    expect(
      within(legend())
        .getAllByRole('listitem')
        .map((item) => within(item).queryByRole('link') !== null),
    ).toEqual([true, true, true, true, false, false, false, false, false])

    // Not read again when the month or the view changes.
    fireEvent.click(screen.getByRole('button', { name: 'mois suivant' }))
    await waitFor(() => expect(requestsTo('GET', DECEMBER)).toHaveLength(1))
    expect(link('des sessions')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'liste' }))
    await waitFor(() => expect(requestsTo('GET', LIST)).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { name: 'mois' }))
    expect(link('des indisponibilités')).toHaveAttribute('href', webcal('unavailabilities'))
    expect(requestsTo('GET', TOKEN_URL)).toHaveLength(1)
  })

  it("aren't there until the token is read, nor when it can't be", async () => {
    const answer = held()
    mockPage({ ...LOGGED_IN, [TOKEN_URL]: answer.body, [NOVEMBER]: CALENDAR })
    renderAt('/admin/calendrier')
    await loaded()
    expect(within(legend()).getByText('session')).toBeInTheDocument()
    expect(within(legend()).queryByRole('link')).toBeNull()

    await answer.answer({ ok: false, error: 'Internal server error' })
    expect(within(legend()).queryByRole('link')).toBeNull()
    expect(screen.queryByText(/Internal server error/)).toBeNull()
  })
})
