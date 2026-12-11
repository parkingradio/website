import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, useLocation } from 'react-router'
import App from '../../app'
import type { Application } from '../../application-fields'
import type { Artist } from '../../artist-profile'
import type { Collective } from '../../collective-profile'
import type { Session, StudioSet } from '../../session-fields'
import { CONFIG, clearUnreadable, dayInput, expectBusy, expectUnavailable, expectUsable, focusedOnceSeen, held, jsonBody, loggedInAs, mockFetch, moveWithKeyboard, named, requestsTo, shownTime, spaced, timeField, timeParts, typeTime, typeUnreadable, visibleText } from '../../test-utils'
import type { Body } from '../../test-utils'

// The admin pages load on demand (see AdminPage in shell.tsx): load them up front, so that no test waits for them.
beforeAll(() => import('./admin-pages'))

// A team member, who has accepted their invite unless they're `status` otherwise.
function admin(id: string, email: string, status: 'active' | 'invited' = 'active') {
  return { id, email, status, inviteExpiresAt: null, invitedBy: null, createdAt: '2026-10-01T16:00:00.000Z', you: id === 'admin-id' }
}
const ADMINS = [admin('admin-id', 'admin@example.com'), admin('admin-2', 'louis@example.com'), admin('admin-3', 'nouveau@example.com', 'invited')]

// Logged in, with the team members the session form picks the assignee from.
const LOGGED_IN = { '/api/admin/me': loggedInAs('admin'), '/api/admin/team-members': { ok: true, total: ADMINS.length, teamMembers: ADMINS } }

function artist(id: string, name: string, genres: Artist['genres']): Artist {
  return {
    id,
    hasPhoto: false,
    createdAt: '2026-10-01T16:00:00.000Z',
    createdBy: 'admin@example.com',
    name,
    country: 'CA',
    city: 'Montréal',
    genres,
    bio: '',
    links: {},
    email: `${name.toLowerCase()}@example.com`,
    phone: '',
    updatedBy: null,
    updatedAt: null,
    collectives: [],
  }
}

const AURORE = artist('artist-1', 'Aurore', ['techno', 'acid'])
const BRUME = artist('artist-2', 'Brume', ['ambient'])
const CYAN = artist('artist-3', 'Cyan', ['house', 'techno'])
const ONDES: Collective = {
  id: 'collective-1',
  hasPhoto: false,
  createdAt: '2026-10-01T16:00:00.000Z',
  createdBy: 'admin@example.com',
  name: 'Ondes',
  members: [{ id: 'artist-1', name: 'Aurore' }],
  country: 'CA',
  city: 'Québec',
  description: '',
  links: {},
  email: 'ondes@example.com',
  phone: '',
  updatedBy: null,
  updatedAt: null,
}

function application(id: string, owner: { artistId: string } | { collectiveId: string }, receivedAt: string, status: Application['status'], dates: string[]): Application {
  return {
    id,
    artistId: null,
    collectiveId: null,
    ...owner,
    receivedAt,
    createdAt: receivedAt,
    createdBy: 'admin@example.com',
    dates,
    timeSlots: [],
    performanceTypes: ['dj'],
    otherPerformanceType: '',
    details: '',
    updatedBy: null,
    updatedAt: null,
    status,
    // What's consistent with its status.
    decision: status === 'planned' || status === 'done' ? 'accepted' : status,
    decisionUpdatedBy: null,
    decisionUpdatedAt: null,
    notes: '',
    notesUpdatedBy: null,
    notesUpdatedAt: null,
    sets: [],
    sessions: [],
  }
}

// Every application, as the server lists them, the most recently received first: Cyan's, which set-2 comes from, Ondes',
// which its takeover comes from, then Brume's, and Aurore's.
const APPLICATIONS_LIST = [
  application('application-2', { artistId: 'artist-3' }, '2026-09-02T16:00:00.000Z', 'planned', ['2026-11-14']),
  application('application-1', { collectiveId: 'collective-1' }, '2026-09-01T16:00:00.000Z', 'accepted', ['2026-11-14', '2026-11-21']),
  application('application-4', { artistId: 'artist-2' }, '2026-08-20T16:00:00.000Z', 'accepted', ['2026-12-05']),
  application('application-3', { artistId: 'artist-1' }, '2026-08-15T16:00:00.000Z', 'new', ['2026-11-14', '2026-11-21', '2026-11-28', '2026-12-05']),
]
// What the forms of sessions and sets pick from, which they load with the artists or the collectives.
const APPLICATIONS = { '/api/admin/applications': { ok: true, total: APPLICATIONS_LIST.length, applications: APPLICATIONS_LIST } }
// A set as a track or a video says it's linked to it, with its session's id, title and start.
function linkedSet(id: string, performers: { id: string; name: string }[], session: { id: string; title: string; start: string | null }, status: Session['status'] = 'planned') {
  return { id, status, performers, session }
}
const ONDES_SESSION = { id: 'session-1', title: 'ONDES TAKEOVER', start: '2026-11-15T02:00:00.000Z' }
const SOIREE_SESSION = { id: 'session-3', title: 'SOIRÉE', start: '2026-10-03T00:00:00.000Z' }

function track(name: string, title: string, createdAt: string, set: ReturnType<typeof linkedSet> | null = null) {
  return { id: `track-${name}`, url: `https://soundcloud.com/parkingdotradio/${name}`, title, createdAt, durationMs: 3_600_000, set }
}

// Parking Radio's tracks, the most recent first, as the server lists them: one that isn't linked to a set, set-1's,
// renamed since it was given to it, then another set's of its session, a set's of another session, and a cancelled set's.
const TRACKS = [
  track('cyan-live', 'CYAN | parking.radio | 2026.11.14', '2026-11-16T15:00:00.000Z'),
  track('ondes-takeover', 'AURORE & BRUME | ONDES TAKEOVER', '2026-11-16T14:00:00.000Z', linkedSet('set-1', [{ id: 'artist-1', name: 'Aurore' }, { id: 'artist-2', name: 'Brume' }], ONDES_SESSION)),
  track('cyan-ondes', 'CYAN | ONDES TAKEOVER', '2026-11-16T13:00:00.000Z', linkedSet('set-2', [{ id: 'artist-3', name: 'Cyan' }], ONDES_SESSION, 'done')),
  track('brume', 'BRUME | parking.radio | 2026.10.02', '2026-10-04T16:00:00.000Z', linkedSet('set-6', [{ id: 'artist-2', name: 'Brume' }], SOIREE_SESSION, 'done')),
  track('annule', 'ANNULÉ | parking.radio', '2026-09-02T16:00:00.000Z', linkedSet('set-9', [{ id: 'artist-3', name: 'Cyan' }], SOIREE_SESSION, 'cancelled')),
].map((track, index) => (index === 1 ? { ...track, id: '123' } : track))

function video(id: string, title: string, publishedAt: string, liveStartedAt: string | null, set: ReturnType<typeof linkedSet> | null = null) {
  return { id, url: `https://www.youtube.com/watch?v=${id}`, title, publishedAt, liveStartedAt, set }
}

// The YouTube channel's videos, the most recent first: a live, dated by when it started, the day before it was
// published, set-1's, a video that wasn't a live, and a set's of another session.
const VIDEOS = [
  video('AAAAAAAAAAA', 'CYAN | parking.radio | 2026.11.14', '2026-11-15T15:00:00.000Z', '2026-11-15T03:00:00.000Z'),
  video('dQw4w9WgXcQ', 'AURORE & BRUME | ONDES TAKEOVER', '2026-11-15T14:00:00.000Z', '2026-11-15T02:00:00.000Z', linkedSet('set-1', [{ id: 'artist-1', name: 'Aurore' }, { id: 'artist-2', name: 'Brume' }], ONDES_SESSION)),
  video('BBBBBBBBBBB', 'ENTREVUE AVEC BRUME', '2026-11-01T16:00:00.000Z', null),
  video('CCCCCCCCCCC', 'BRUME | parking.radio | 2026.10.02', '2026-10-03T16:00:00.000Z', '2026-10-03T00:00:00.000Z', linkedSet('set-6', [{ id: 'artist-2', name: 'Brume' }], SOIREE_SESSION, 'done')),
]
// What sets' forms pick their track and their video from.
const RECORDINGS = {
  '/api/admin/radio/soundcloud-tracks': { ok: true, total: TRACKS.length, tracks: TRACKS },
  '/api/admin/video/youtube-videos': { ok: true, total: VIDEOS.length, videos: VIDEOS },
}
const ARTISTS = { '/api/admin/artists': { ok: true, artists: [AURORE, BRUME, CYAN] }, ...APPLICATIONS, ...RECORDINGS }
const COLLECTIVES = { '/api/admin/collectives': { ok: true, collectives: [ONDES] }, ...APPLICATIONS }

function raEvent(id: string, title: string, start: string) {
  return { id, title, start, end: null, lineup: [], url: `https://ra.co/events/${id}`, flyer: null }
}

// Every one of Parking Radio's events, from the year 2000 on.
const RA_EVENTS_URL = '/api/admin/ra-events?from=2000-01-01T00%3A00-05%3A00'

// RA's events, as the server orders them: the upcoming ones the soonest first, and the past ones the most recent first.
// The past ones' numbers are close to each other, as Parking Radio's often are.
const RA_EVENTS = {
  [RA_EVENTS_URL]: {
    ok: true,
    upcoming: [raEvent('2300000', 'ONDES TAKEOVER', '2026-12-05T20:00:00-05:00'), raEvent('2400000', 'PLUS TARD', '2027-01-10T20:00:00-05:00')],
    // 23:30 on October 31 in Québec is already November 1 in UTC.
    past: [raEvent('6683745', 'HAUTE RIVE TAKEOVER', '2026-10-31T23:30:00-04:00'), raEvent('6683748', 'PLUS TÔT', '2026-09-01T20:00:00-04:00')],
  },
}

// What each option the open combobox shows says, e.g. an event's title and day, then its number.
const options = () =>
  screen
    .queryAllByRole('option')
    // Not those of the sets' statuses.
    .filter((option) => !option.closest('select'))
    .map((option) => spaced(option.textContent))

// Pastes `link` in the field named `name`, of `container`, and leaves it, which picks it.
function pasteLink(name: string, link: string, container: ReturnType<typeof within> = screen) {
  const field = container.getByRole('combobox', { name })
  act(() => field.focus())
  fireEvent.change(field, { target: { value: link } })
  fireEvent.blur(field)
}

const TRACKED = {
  createdAt: '2026-10-01T16:00:00.000Z',
  createdBy: 'admin@example.com',
  updatedBy: null,
  updatedAt: null,
  status: 'planned' as const,
  statusUpdatedBy: null,
  statusUpdatedAt: null,
}

function studioSet(id: string, fields: Partial<StudioSet>): StudioSet {
  return {
    id,
    performers: [],
    durationMinutes: null,
    performanceTypes: [],
    otherPerformanceType: '',
    genres: [],
    soundcloudTrack: null,
    youtubeVideo: null,
    youtubeVideoOffsetMs: 0,
    cover: null,
    applications: [],
    ...TRACKED,
    ...fields,
  }
}

// `session`, and its sets, with `status`.
const withStatus = (session: Session, status: Session['status']): Session => ({ ...session, status, sets: session.sets.map((set) => ({ ...set, status })) })

// Saturday, November 14th, 2026, from 21:00 to 1:00 in Québec: two sets, then one that's cancelled, whose performer was
// deleted.
const SESSION: Session = {
  id: 'session-1',
  start: '2026-11-15T02:00:00.000Z',
  end: '2026-11-15T06:00:00.000Z',
  durationMinutes: 240,
  type: 'takeover',
  takeover: { id: 'collective-1', name: 'Ondes' },
  application: { id: 'application-1', receivedAt: '2026-09-01T16:00:00.000Z' },
  name: '',
  title: 'ONDES TAKEOVER',
  raEvent: { id: '6683745', url: 'https://ra.co/events/6683745' },
  description: '',
  effectiveDescription: 'LIVE STREAMING FROM QUÉBEC CITY. SPACE OPEN TO PUBLIC',
  hasFlyer: false,
  assignees: [],
  sets: [
    studioSet('set-1', {
      performers: [
        { id: 'artist-1', name: 'Aurore' },
        { id: 'artist-2', name: 'Brume' },
      ],
      durationMinutes: 60,
      performanceTypes: ['dj'],
      genres: ['techno'],
      soundcloudTrack: { id: '123', url: 'https://soundcloud.com/parkingdotradio/ondes' },
      youtubeVideo: { id: 'dQw4w9WgXcQ', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
    }),
    studioSet('set-2', {
      performers: [{ id: 'artist-3', name: 'Cyan' }],
      durationMinutes: 90,
      performanceTypes: ['live-performance'],
      otherPerformanceType: 'Synthé',
      genres: ['ambient'],
      applications: [{ id: 'application-2', receivedAt: '2026-09-02T16:00:00.000Z', artistId: 'artist-3' }],
      status: 'done',
    }),
    studioSet('set-3', { durationMinutes: 60, status: 'cancelled' }),
  ],
  ...TRACKED,
  announced: false,
  announcedUpdatedBy: null,
  announcedUpdatedAt: null,
  notes: '',
  notesUpdatedBy: null,
  notesUpdatedAt: null,
}
const [SET, CYAN_SET] = SESSION.sets

// A session whose date isn't known yet, with two sets.
const UNDATED: Session = {
  ...SESSION,
  id: 'session-2',
  start: null,
  end: null,
  durationMinutes: 180,
  type: 'guest-mixes',
  takeover: null,
  application: null,
  name: '',
  title: 'GUEST MIXES',
  raEvent: null,
  sets: [
    studioSet('set-4', { performers: [{ id: 'artist-2', name: 'Brume' }], durationMinutes: 60 }),
    studioSet('set-5', { performers: [{ id: 'artist-3', name: 'Cyan' }], durationMinutes: 60 }),
  ],
  createdAt: '2026-10-05T16:00:00.000Z',
}

// As the server lists them: the session without a date first, then the latest first.
const SESSIONS: Session[] = [
  UNDATED,
  SESSION,
  {
    ...SESSION,
    id: 'session-3',
    start: '2026-10-03T00:00:00.000Z',
    end: '2026-10-03T01:00:00.000Z',
    durationMinutes: 60,
    type: 'other',
    takeover: null,
    application: null,
    name: 'SOIRÉE',
    title: 'SOIRÉE',
    raEvent: null,
    sets: [studioSet('set-6', {
        performers: [{ id: 'artist-2', name: 'Brume' }],
        durationMinutes: 60,
        status: 'done',
      })],
    status: 'done',
    announced: true,
  },
  { ...SESSION, id: 'session-4', start: '2026-09-01T00:00:00.000Z', end: '2026-09-01T01:00:00.000Z', durationMinutes: 60, type: 'live-performance', takeover: null, name: '', title: 'LIVE PERFORMANCE', raEvent: null, sets: [], status: 'cancelled' },
]
// The list of sessions, with all of them.
const LIST = { ...LOGGED_IN, '/api/admin/sessions': { ok: true, sessions: SESSIONS } }

function CurrentPath() {
  const location = useLocation()
  return <div data-testid="path">{location.pathname + location.search}</div>
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]} useTransitions={false}>
      <App />
      <CurrentPath />
    </MemoryRouter>,
  )
}

const rows = (table: HTMLElement | null = screen.queryByRole('table')) =>
  (table ? within(table).queryAllByRole('row') : [])
    .slice(1)
    // A dropdown by the option it shows. Not the cell with the handle that reorders the rows, which shows nothing else.
    .map((row) =>
      within(row)
        .getAllByRole('cell')
        .filter((cell) => !cell.querySelector('.admin-handle'))
        .map((cell) => cell.querySelector('select')?.selectedOptions[0].textContent ?? spaced(visibleText(cell))),
    )
const days = () => rows().map((row) => row[0])
// What the buttons of the group named `name` say, with how many sessions each one shows.
const counts = (name: string) => within(screen.getByRole('group', { name })).getAllByRole('button').map((button) => button.textContent)

async function expectSearch(query: string, found: string[]) {
  const field = await screen.findByRole('searchbox', { name: 'Rechercher' })
  fireEvent.change(field, { target: { value: query } })
  await waitFor(() => expect(days()).toEqual(found))
}

// The hour of the session's start or end, in its form, the first of its time's parts.
const timeHour = (when: 'Début' | 'Fin') => timeParts(timeField(when))[0]
// One of the programmation's time slots, in the group named "Plages horaires", e.g. "18 h – 22 h".
const slot = (label: string) => within(screen.getByRole('group', { name: 'Plages horaires' })).getByRole('button', { name: label })
// How long the session form says the session lasts, rather than what's said of the sets' handles after their table.
const lasts = () => within(screen.getByRole('group', { name: 'Quand' })).queryByRole('status')

// What was sent as the session's fields in a request to save one, as JSON in the "session" part.
function sentSession(request: RequestInit) {
  return JSON.parse((request.body as FormData).get('session') as string)
}

// The genres of the set whose form is open, as it shows them while they're folded, and those pinned, in order, once
// they're unfolded.
const genres = () => within(screen.getByRole('group', { name: 'Genres' }))
const foldedGenres = () => genres().getByRole('button', { name: 'modifier les genres' }).parentElement!.textContent!.replace(/ modifier$/, '')
const pinnedGenres = () => genres().queryAllByRole('button', { name: /^retirer / }).map((button) => button.getAttribute('aria-label')!.replace(/^retirer /, ''))

describe('The list of sessions', () => {
  it('says which day a session ends on, when it lasts several days, and on its page too', async () => {
    // From 18:00 on Friday to 2:00 on Sunday.
    const weekend = { ...SESSION, start: '2026-11-13T23:00:00.000Z', end: '2026-11-15T07:00:00.000Z', durationMinutes: 1920 }
    mockFetch({ ...PAGE, '/api/admin/sessions': { ok: true, sessions: [weekend] }, '/api/admin/sessions/session-1': { ok: true, session: weekend } })
    renderAt('/admin/sessions?status=all')

    await waitFor(() => expect(screen.getByRole('table')).toBeInTheDocument())
    expect(rows()[0].slice(0, 2)).toEqual(['ven. 13 nov. 2026', '18 h – dim. 15 nov., 2 h'])
    fireEvent.click(screen.getByRole('link', { name: named('ven. 13 nov. 2026') }))
    expect(await screen.findByText('du vendredi 13 novembre 2026 à 18 h au dimanche 15 novembre 2026 à 2 h')).toBeInTheDocument()
    expect(value('Durée')).toHaveTextContent(/^32 h$/)
  })

  it('lists every session, those without a date first, then the latest first, in Québec time', async () => {
    mockFetch(LIST)
    renderAt('/admin/sessions?status=all')

    await waitFor(() => expect(screen.getByRole('table')).toBeInTheDocument())
    expect(rows()).toEqual([
      ['date à déterminer', '3 h 00 min', 'GUEST MIXES', 'Guest mixes', 'Brume · Cyan', 'planifiée', 'non annoncée'],
      ['sam. 14 nov. 2026', '21 h – 1 h', 'ONDES TAKEOVER', 'Takeover', 'Aurore, Brume · Cyan', 'planifiée', 'non annoncée'],
      ['ven. 2 oct. 2026', '20 h – 21 h', 'SOIRÉE', 'Autre', 'Brume', 'jouée', 'annoncée'],
      ['lun. 31 août 2026', '20 h – 21 h', 'LIVE PERFORMANCE', 'Live performance', '', 'annulée', 'non annoncée'],
    ])
    // Done sessions are greyed out, and cancelled ones faded out in their own color.
    const sessionRows = screen.getAllByRole('row').slice(1)
    expect(sessionRows[0]).toHaveClass('admin-status-planned')
    expect(sessionRows[1]).toHaveClass('admin-status-planned')
    expect(sessionRows[2]).toHaveClass('admin-status-done')
    expect(sessionRows[3]).toHaveClass('admin-status-cancelled')
    expect(screen.getByRole('link', { name: named('sam. 14 nov. 2026') })).toHaveAttribute('href', '/admin/sessions/session-1?status=all')
    expect(screen.getByRole('link', { name: 'date à déterminer' })).toHaveAttribute('href', '/admin/sessions/session-2?status=all')
    expect(screen.getAllByRole('link', { name: 'Brume' })[0]).toHaveAttribute('href', '/admin/artistes/artist-2')
    expect(screen.getByRole('link', { name: 'Takeover' })).toHaveAttribute('href', '/admin/artistes/collectifs/collective-1')
    expect(screen.getByRole('link', { name: 'nouvelle session' })).toHaveAttribute('href', '/admin/sessions/nouvelle')
  })

  it('lists only the sessions with a status, once it is picked, counting those the search finds', async () => {
    mockFetch(LIST)
    renderAt('/admin/sessions?status=all')

    const filters = within(await screen.findByRole('group', { name: 'Statut' }))
    expect(filters.getAllByRole('button').map((button) => button.textContent)).toEqual(['toutes (4)', 'planifiées (2)', 'jouées (1)', 'annulées (1)'])
    fireEvent.click(filters.getByRole('button', { name: 'jouées (1)' }))
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/sessions\?status=done$/)
    expect(days()).toEqual(['ven. 2 oct. 2026'])

    fireEvent.click(filters.getByRole('button', { name: 'toutes (4)' }))
    await expectSearch('brume', ['date à déterminer', 'sam. 14 nov. 2026', 'ven. 2 oct. 2026'])
    expect(filters.getAllByRole('button').map((button) => button.textContent)).toEqual(['toutes (3)', 'planifiées (2)', 'jouées (1)', 'annulées (0)'])
  })

  it('lists only the announced sessions, or the others, once picked, each group of buttons counting what the other one and the search find', async () => {
    mockFetch(LIST)
    renderAt('/admin/sessions?status=all')

    const statuses = within(await screen.findByRole('group', { name: 'Statut' }))
    const announced = within(screen.getByRole('group', { name: 'Annonce' }))
    const labels = (group: typeof statuses) => group.getAllByRole('button').map((button) => button.textContent)
    expect(labels(announced)).toEqual(['toutes (4)', 'annoncées (1)', 'non annoncées (3)'])
    expect(announced.getByRole('button', { name: 'toutes (4)' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(announced.getByRole('button', { name: 'non annoncées (3)' }))
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/sessions\?status=all&announced=false$/)
    expect(days()).toEqual(['date à déterminer', 'sam. 14 nov. 2026', 'lun. 31 août 2026'])
    expect(labels(statuses)).toEqual(['toutes (3)', 'planifiées (2)', 'jouées (0)', 'annulées (1)'])

    fireEvent.click(statuses.getByRole('button', { name: 'planifiées (2)' }))
    expect(labels(announced)).toEqual(['toutes (2)', 'annoncées (0)', 'non annoncées (2)'])
    fireEvent.click(announced.getByRole('button', { name: 'annoncées (0)' }))
    expect(screen.getByText('Aucune session ne correspond à ces filtres.')).toBeInTheDocument()

    fireEvent.click(announced.getByRole('button', { name: 'toutes (2)' }))
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/sessions\?status=planned$/)
  })

  it('searches the sessions by title, type, takeover, performer, and day, written out or as the list shows it', async () => {
    mockFetch(LIST)
    renderAt('/admin/sessions?status=all')

    await expectSearch('soiree', ['ven. 2 oct. 2026'])
    await expectSearch('guest mixes', ['date à déterminer'])
    await expectSearch('autre', ['ven. 2 oct. 2026'])
    await expectSearch('ondes', ['sam. 14 nov. 2026'])
    await expectSearch('aurore', ['sam. 14 nov. 2026'])
    await expectSearch('samedi novembre', ['sam. 14 nov. 2026'])
    await expectSearch('14 nov', ['sam. 14 nov. 2026'])
    await expectSearch('nov 14', ['sam. 14 nov. 2026'])
    await expectSearch('31 août 2026', ['lun. 31 août 2026'])
    // What the list shows can be typed back.
    await expectSearch('sam 14', ['sam. 14 nov. 2026'])
    await expectSearch('ven. 2 oct.', ['ven. 2 oct. 2026'])
    // Not by "2" in "2026".
    await expectSearch('2 nov', [])
    await expectSearch('determiner', ['date à déterminer'])
    await expectSearch('personne', [])
    expect(screen.getByText('Aucune session ne correspond à la recherche.')).toBeInTheDocument()
  })

  it('does not find sessions by their notes, which are only for running them', async () => {
    const noted = SESSIONS.map((session) => (session.id === 'session-4' ? { ...session, notes: 'Prévoir le modulaire.' } : session))
    mockFetch({ ...LIST, '/api/admin/sessions': { ok: true, sessions: noted } })
    renderAt('/admin/sessions?status=all')

    await expectSearch('modulaire', [])
  })

  it('sorts the sessions by their columns, those without a date being the latest', async () => {
    mockFetch(LIST)
    renderAt('/admin/sessions?status=all')
    await waitFor(() => expect(rows()).toHaveLength(4))

    fireEvent.click(screen.getByRole('button', { name: 'Date' }))
    expect(days()).toEqual(['lun. 31 août 2026', 'ven. 2 oct. 2026', 'sam. 14 nov. 2026', 'date à déterminer'])
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/sessions\?status=all&sort=date&order=asc$/)
    fireEvent.click(screen.getByRole('button', { name: 'Nom' }))
    expect(rows().map((row) => row[2])).toEqual(['GUEST MIXES', 'LIVE PERFORMANCE', 'ONDES TAKEOVER', 'SOIRÉE'])
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/sessions\?status=all&sort=name&order=asc$/)
    fireEvent.click(screen.getByRole('button', { name: 'Statut' }))
    expect(rows().map((row) => row[5])).toEqual(['planifiée', 'planifiée', 'jouée', 'annulée'])
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/sessions\?status=all&sort=status&order=asc$/)
  })

  it('says when there are no sessions, or when they could not be loaded', async () => {
    mockFetch({ ...LOGGED_IN, '/api/admin/sessions': { ok: true, sessions: [] } })
    const { unmount } = renderAt('/admin/sessions')
    expect(await screen.findByText('Aucune session.')).toBeInTheDocument()
    unmount()

    mockFetch({ ...LOGGED_IN, '/api/admin/sessions': { ok: false, error: 'Boom' } })
    renderAt('/admin/sessions')
    expect(await screen.findByRole('alert')).toHaveTextContent("Les sessions n'ont pas pu être chargées : Boom")
  })
})

describe('Announcing a session from the list', () => {
  const PUT = 'PUT /api/admin/sessions/session-1/announced'
  const ANNOUNCED = { ...SESSION, announced: true, announcedUpdatedBy: 'admin@example.com', announcedUpdatedAt: '2026-11-15T04:00:00.000Z' }
  // SOIRÉE, which is announced, un-announced.
  const UNANNOUNCE_SOIREE = { 'PUT /api/admin/sessions/session-3/announced': { ok: true, session: { ...SESSIONS[2], announced: false } } }
  const select = (of: string) => screen.findByRole('combobox', { name: named(`Annonce : ${of}`) })

  it('offers « non annoncée » and « annoncée », by a name that tells the sessions apart', async () => {
    mockFetch(LIST)
    renderAt('/admin/sessions?status=all')

    const planned = await select('ONDES TAKEOVER, sam. 14 nov. 2026')
    expect(planned).toHaveValue('false')
    expect(within(planned).getAllByRole('option').map((option) => option.textContent)).toEqual(['non annoncée', 'annoncée'])
    expect(await select('SOIRÉE, ven. 2 oct. 2026')).toHaveValue('true')
    expect(screen.getAllByRole('combobox', { name: /^Annonce/ }).map((each) => spaced(each.getAttribute('aria-label')))).toEqual([
      'Annonce : GUEST MIXES, date à déterminer',
      'Annonce : ONDES TAKEOVER, sam. 14 nov. 2026',
      'Annonce : SOIRÉE, ven. 2 oct. 2026',
      'Annonce : LIVE PERFORMANCE, lun. 31 août 2026',
    ])
  })

  it("can't announce a session without a date, whose dropdown is greyed out, saying why, but keeps the focus", async () => {
    mockFetch(LIST)
    renderAt('/admin/sessions?status=all')

    const undated = await select('GUEST MIXES, date à déterminer')
    expect(undated).toHaveTextContent(/^non annoncée$/)
    expect(undated).toHaveAttribute('aria-disabled', 'true')
    expect(undated).toHaveAttribute('aria-expanded', 'false')
    expect(undated).not.toBeDisabled()
    expect(undated).toHaveAccessibleDescription("La session n'a pas de date.")
    undated.focus()
    expect(undated).toHaveFocus()
    fireEvent.click(undated)
    expect(undated).toHaveFocus()
    expect(requestsTo('PUT', '/api/admin/sessions/session-2/announced')).toHaveLength(0)
  })

  it('takes a session out of the announced ones once it is un-announced, without loading the list again', async () => {
    mockFetch({ ...LIST, ...UNANNOUNCE_SOIREE })
    renderAt('/admin/sessions?status=all&announced=true')

    fireEvent.change(await select('SOIRÉE, ven. 2 oct. 2026'), { target: { value: 'false' } })

    await waitFor(() => expect(rows()).toEqual([]))
    expect(screen.getByText('Aucune session ne correspond à ces filtres.')).toBeInTheDocument()
    expect(jsonBody(requestsTo('PUT', '/api/admin/sessions/session-3/announced')[0])).toEqual({ announced: false })
    expect(requestsTo('GET', '/api/admin/sessions')).toHaveLength(1)
    expect(counts('Annonce')).toEqual(['toutes (4)', 'annoncées (0)', 'non annoncées (4)'])
    expect(counts('Statut')).toEqual(['toutes (0)', 'planifiées (0)', 'jouées (0)', 'annulées (0)'])
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/sessions\?status=all&announced=true$/)
  })

  it('asks first when un-announcing a session with an event on RA, which keeps its value when it is not confirmed', async () => {
    const soiree = { ...SESSIONS[2], raEvent: SESSION.raEvent }
    mockFetch({ ...LIST, '/api/admin/sessions': { ok: true, sessions: [SESSIONS[0], SESSIONS[1], soiree, SESSIONS[3]] }, ...UNANNOUNCE_SOIREE })
    renderAt('/admin/sessions?status=all&announced=true')

    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    const changed = await select('SOIRÉE, ven. 2 oct. 2026')
    fireEvent.change(changed, { target: { value: 'false' } })
    expect(confirm).toHaveBeenLastCalledWith("L'événement sur RA ne sera pas modifié.\nRetirer l'annonce de la session ?")
    await waitFor(() => expect(changed).toBeEnabled())
    expect(changed).toHaveValue('true')
    expect(rows()).toHaveLength(1)
    expect(requestsTo('PUT', '/api/admin/sessions/session-3/announced')).toHaveLength(0)

    fireEvent.change(changed, { target: { value: 'false' } })
    expect(confirm).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(rows()).toEqual([]))
    expect(jsonBody(requestsTo('PUT', '/api/admin/sessions/session-3/announced')[0])).toEqual({ announced: false })
  })

  it('takes a session out of those that are not announced once it is announced', async () => {
    mockFetch({ ...LIST, [PUT]: { ok: true, session: ANNOUNCED } })
    renderAt('/admin/sessions?status=all&announced=false')

    fireEvent.change(await select('ONDES TAKEOVER, sam. 14 nov. 2026'), { target: { value: 'true' } })

    await waitFor(() => expect(days()).toEqual(['date à déterminer', 'lun. 31 août 2026']))
    expect(jsonBody(requestsTo('PUT', '/api/admin/sessions/session-1/announced')[0])).toEqual({ announced: true })
    expect(counts('Annonce')).toEqual(['toutes (4)', 'annoncées (2)', 'non annoncées (2)'])
  })

  it('keeps a session listed among all of them, with its new value', async () => {
    mockFetch({ ...LIST, [PUT]: { ok: true, session: ANNOUNCED } })
    renderAt('/admin/sessions?status=all')

    const changed = await select('ONDES TAKEOVER, sam. 14 nov. 2026')
    fireEvent.change(changed, { target: { value: 'true' } })

    await waitFor(() => expect(counts('Annonce')).toEqual(['toutes (4)', 'annoncées (2)', 'non annoncées (2)']))
    expect(changed).toHaveValue('true')
    expect(rows()).toHaveLength(4)
  })

  it('shows the value picked and keeps only that session from being changed while it is saved', async () => {
    mockFetch({ ...LIST, [PUT]: { ok: true, session: ANNOUNCED } })
    renderAt('/admin/sessions?status=all')

    const changed = await select('ONDES TAKEOVER, sam. 14 nov. 2026')
    const other = await select('SOIRÉE, ven. 2 oct. 2026')
    fireEvent.change(changed, { target: { value: 'true' } })

    expect(changed).toBeDisabled()
    expect(changed).toHaveValue('true')
    expect(other).toBeEnabled()
    await waitFor(() => expect(changed).toBeEnabled())
    expect(changed).toHaveValue('true')
  })

  it('says why it could not be changed, above the list, naming the session, which keeps its value, until the next change', async () => {
    mockFetch({ ...LIST, [PUT]: { ok: false, error: 'No such session' } })
    renderAt('/admin/sessions?status=all')

    const changed = await select('ONDES TAKEOVER, sam. 14 nov. 2026')
    fireEvent.change(changed, { target: { value: 'true' } })

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent("L'annonce de « ONDES TAKEOVER, sam. 14 nov. 2026 » n'a pas pu être changée : No such session")
    expect(Boolean(alert.compareDocumentPosition(screen.getByRole('table')) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true)
    await waitFor(() => expect(changed).toBeEnabled())
    expect(changed).toHaveValue('false')

    mockFetch({ ...LIST, ...UNANNOUNCE_SOIREE })
    const other = await select('SOIRÉE, ven. 2 oct. 2026')
    fireEvent.change(other, { target: { value: 'false' } })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await waitFor(() => expect(other).toBeEnabled())
  })
})

describe('The list of sessions, for a resident', () => {
  it("greys out the dropdowns of the sessions that aren't theirs, and « nouvelle session »", async () => {
    const sessions = SESSIONS.map((session) => (session.id === 'session-1' ? { ...session, assignees: [{ id: 'resident-id', email: 'resident@example.com' }] } : session))
    mockFetch({ ...LIST, '/api/admin/me': loggedInAs('resident'), '/api/admin/sessions': { ok: true, sessions } })
    renderAt('/admin/sessions?status=all')

    const why = 'Les résidents ne peuvent modifier que les sessions qui leur sont attribuées.'
    for (const name of ['Statut', 'Annonce']) {
      expect(await screen.findByRole('combobox', { name: named(`${name} : ONDES TAKEOVER, sam. 14 nov. 2026`) })).not.toHaveAttribute('aria-disabled')
      expectUnavailable(screen.getByRole('combobox', { name: named(`${name} : SOIRÉE, ven. 2 oct. 2026`) }), why)
    }
    // Before why it can't be announced.
    expectUnavailable(screen.getByRole('combobox', { name: named('Annonce : GUEST MIXES, date à déterminer') }), why)
    const add = screen.getByRole('button', { name: 'nouvelle session' })
    expectUnavailable(add, 'Les résidents ne peuvent pas créer de session.')
    fireEvent.click(add)
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/sessions\?status=all$/)
  })
})

describe("Changing a session's status from the list", () => {
  const select = (of: string) => screen.findByRole('combobox', { name: named(`Statut : ${of}`) })
  // ONDES TAKEOVER, done, its planned set with it.
  const PLAYED = { ...SESSION, status: 'done', sets: SESSION.sets.map((set) => (set.status === 'planned' ? { ...set, status: 'done' } : set)) }
  const CANCELLED = withStatus(SESSION, 'cancelled')

  it('offers « planifiée », « jouée » and « annulée », by a name that tells the sessions apart', async () => {
    mockFetch(LIST)
    renderAt('/admin/sessions?status=all')

    const planned = await select('ONDES TAKEOVER, sam. 14 nov. 2026')
    expect(planned).toHaveValue('planned')
    expect(within(planned).getAllByRole('option').map((option) => option.textContent)).toEqual(['planifiée', 'jouée', 'annulée'])
    expect(await select('SOIRÉE, ven. 2 oct. 2026')).toHaveValue('done')
    expect(await select('LIVE PERFORMANCE, lun. 31 août 2026')).toHaveValue('cancelled')
    expect(screen.getAllByRole('combobox', { name: /^Statut/ }).map((each) => spaced(each.getAttribute('aria-label')))).toEqual([
      'Statut : GUEST MIXES, date à déterminer',
      'Statut : ONDES TAKEOVER, sam. 14 nov. 2026',
      'Statut : SOIRÉE, ven. 2 oct. 2026',
      'Statut : LIVE PERFORMANCE, lun. 31 août 2026',
    ])
  })

  it('takes a session out of the planned ones once it is marked jouée, after asking, since it marks its planned sets, without loading the list again', async () => {
    mockFetch({ ...LIST, 'PUT /api/admin/sessions/session-1/status': { ok: true, session: PLAYED } })
    renderAt('/admin/sessions')

    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    const changed = await select('ONDES TAKEOVER, sam. 14 nov. 2026')
    fireEvent.change(changed, { target: { value: 'done' } })
    expect(confirm).toHaveBeenLastCalledWith('Le set planifié sera aussi marqué comme joué\u00a0:\n• Set de Aurore et Brume\nMarquer la session comme jouée ?')
    await waitFor(() => expect(changed).toBeEnabled())
    expect(changed).toHaveValue('planned')
    expect(requestsTo('PUT', '/api/admin/sessions/session-1/status')).toHaveLength(0)

    fireEvent.change(changed, { target: { value: 'done' } })
    await waitFor(() => expect(days()).toEqual(['date à déterminer']))
    expect(jsonBody(requestsTo('PUT', '/api/admin/sessions/session-1/status')[0])).toEqual({ status: 'done' })
    expect(requestsTo('GET', '/api/admin/sessions')).toHaveLength(1)
    expect(counts('Statut')).toEqual(['toutes (4)', 'planifiées (1)', 'jouées (2)', 'annulées (1)'])
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/sessions$/)
  })

  it('keeps a session listed among all of them, with its new status, once its cancelling is confirmed, naming its sets and saying that its event on RA stays', async () => {
    mockFetch({ ...LIST, 'PUT /api/admin/sessions/session-1/status': { ok: true, session: CANCELLED } })
    renderAt('/admin/sessions?status=all')

    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    const changed = await select('ONDES TAKEOVER, sam. 14 nov. 2026')
    fireEvent.change(changed, { target: { value: 'cancelled' } })
    expect(confirm).toHaveBeenLastCalledWith(
      "Ces sets seront aussi annulés\u00a0:\n• Set de Aurore et Brume\n• Set de Cyan (joué)\nL'événement sur RA ne sera pas modifié.\nAnnuler la session ?",
    )
    await waitFor(() => expect(changed).toBeEnabled())
    expect(changed).toHaveValue('planned')
    expect(requestsTo('PUT', '/api/admin/sessions/session-1/status')).toHaveLength(0)

    fireEvent.change(changed, { target: { value: 'cancelled' } })
    await waitFor(() => expect(counts('Statut')).toEqual(['toutes (4)', 'planifiées (1)', 'jouées (1)', 'annulées (2)']))
    expect(jsonBody(requestsTo('PUT', '/api/admin/sessions/session-1/status')[0])).toEqual({ status: 'cancelled' })
    expect(changed).toHaveValue('cancelled')
    expect(changed.closest('tr')).toHaveClass('admin-status-cancelled')
    expect(rows()).toHaveLength(4)
  })

  it('asks nothing when the change leaves the sets as they are', async () => {
    const live = SESSIONS[3]
    mockFetch({ ...LIST, 'PUT /api/admin/sessions/session-4/status': { ok: true, session: { ...live, status: 'planned' } } })
    renderAt('/admin/sessions?status=all')

    const confirm = vi.spyOn(window, 'confirm')
    const changed = await select('LIVE PERFORMANCE, lun. 31 août 2026')
    fireEvent.change(changed, { target: { value: 'planned' } })
    await waitFor(() => expect(changed.closest('tr')).toHaveClass('admin-status-planned'))
    expect(jsonBody(requestsTo('PUT', '/api/admin/sessions/session-4/status')[0])).toEqual({ status: 'planned' })
    expect(confirm).not.toHaveBeenCalled()
  })

  it('shows the status picked and keeps only that dropdown from being changed while it is saved', async () => {
    mockFetch({ ...LIST, 'PUT /api/admin/sessions/session-3/status': { ok: true, session: { ...SESSIONS[2], status: 'planned' } } })
    renderAt('/admin/sessions?status=all')

    const changed = await select('SOIRÉE, ven. 2 oct. 2026')
    fireEvent.change(changed, { target: { value: 'planned' } })

    expect(changed).toBeDisabled()
    expect(changed).toHaveValue('planned')
    expect(screen.getByRole('combobox', { name: named('Annonce : SOIRÉE, ven. 2 oct. 2026') })).toBeEnabled()
    expect(await select('ONDES TAKEOVER, sam. 14 nov. 2026')).toBeEnabled()
    await waitFor(() => expect(changed).toBeEnabled())
    expect(changed).toHaveValue('planned')
  })

  it('says why it could not be changed, above the list, naming the session and linking to the one in the way, which keeps its value', async () => {
    const error = { ok: false, error: 'Another session overlaps this one', session: SESSIONS[2], set: null }
    mockFetch({ ...LIST, 'PUT /api/admin/sessions/session-4/status': error })
    renderAt('/admin/sessions?status=cancelled')

    const changed = await select('LIVE PERFORMANCE, lun. 31 août 2026')
    fireEvent.change(changed, { target: { value: 'planned' } })

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(
      "Le statut de « LIVE PERFORMANCE, lun. 31 août 2026 » n'a pas pu être changé : Another session overlaps this one (SOIRÉE, ven. 2 oct. 2026)",
    )
    expect(within(alert).getByRole('link')).toHaveAttribute('href', '/admin/sessions/session-3')
    expect(Boolean(alert.compareDocumentPosition(screen.getByRole('table')) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true)
    await waitFor(() => expect(changed).toBeEnabled())
    expect(changed).toHaveValue('cancelled')
    expect(rows()).toHaveLength(1)
  })
})

describe('The default view of the list of sessions', () => {
  // A session that's still planned, though it's past.
  const PAST = { ...SESSION, id: 'session-5', start: '2026-01-11T01:00:00.000Z', end: '2026-01-11T02:00:00.000Z', durationMinutes: 60, sets: [] }
  const LIST = { ...LOGGED_IN, '/api/admin/sessions': { ok: true, sessions: [...SESSIONS, PAST] } }
  const SOONEST = ['sam. 10 janv. 2026', 'sam. 14 nov. 2026', 'date à déterminer']
  const header = () => screen.getByRole('columnheader', { name: 'Date' })

  it('opens on the planned sessions, the soonest first, past ones included, those without a date last', async () => {
    mockFetch(LIST)
    renderAt('/admin/sessions')

    await waitFor(() => expect(days()).toEqual(SOONEST))
    expect(header()).toHaveAttribute('aria-sort', 'ascending')
    expect(header()).toHaveTextContent('Date ↑')
    expect(screen.getByRole('button', { name: 'planifiées (3)' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/sessions$/)
  })

  it('is the same view once its status is picked with its button', async () => {
    mockFetch(LIST)
    renderAt('/admin/sessions?status=all')

    fireEvent.click(await screen.findByRole('button', { name: 'planifiées (3)' }))
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/sessions\?status=planned$/)
    expect(days()).toEqual(SOONEST)
    expect(header()).toHaveAttribute('aria-sort', 'ascending')
  })

  it('lists every session, or those with another status, the latest first', async () => {
    mockFetch(LIST)
    renderAt('/admin/sessions')

    fireEvent.click(await screen.findByRole('button', { name: 'toutes (5)' }))
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/sessions\?status=all$/)
    expect(days()).toEqual(['date à déterminer', 'sam. 14 nov. 2026', 'ven. 2 oct. 2026', 'lun. 31 août 2026', 'sam. 10 janv. 2026'])
    expect(header()).toHaveAttribute('aria-sort', 'descending')

    fireEvent.click(screen.getByRole('button', { name: 'jouées (1)' }))
    expect(header()).toHaveAttribute('aria-sort', 'descending')
  })

  it('sorts the other way around with the first click on the column', async () => {
    mockFetch(LIST)
    renderAt('/admin/sessions')

    await waitFor(() => expect(days()).toHaveLength(3))
    fireEvent.click(within(header()).getByRole('button'))
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/sessions\?sort=date&order=desc$/)
    expect(days()).toEqual([...SOONEST].reverse())
    expect(header()).toHaveAttribute('aria-sort', 'descending')
  })

  it('shows it for a status it does not know', async () => {
    mockFetch(LIST)
    renderAt('/admin/sessions?status=planifiee')

    await waitFor(() => expect(days()).toEqual(SOONEST))
  })

  it('says when there are none with its status, though there are others', async () => {
    const others = SESSIONS.filter((session) => session.status !== 'planned')
    mockFetch({ ...LIST, '/api/admin/sessions': { ok: true, sessions: others } })
    renderAt('/admin/sessions')

    expect(await screen.findByText('Aucune session avec ce statut.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'toutes (2)' })).toBeInTheDocument()
  })

  it('searches within it, while the buttons count what the search finds in every status', async () => {
    mockFetch(LIST)
    renderAt('/admin/sessions')

    await expectSearch('brume', ['sam. 14 nov. 2026', 'date à déterminer'])
    expect(
      within(screen.getByRole('group', { name: 'Statut' }))
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['toutes (3)', 'planifiées (2)', 'jouées (1)', 'annulées (0)'])
  })
})

// With its takeover's collective, which its sets' forms load.
// With what any set's form loads besides the artists and the applications.
const PAGE = { ...LOGGED_IN, ...RECORDINGS, '/api/admin/sessions/session-1': { ok: true, session: SESSION }, '/api/admin/collectives/collective-1': { ok: true, collective: ONDES } }
const setsTable = () => screen.getByRole('table', { name: 'Sets' })
// What the sets say when they add up to more than their session, if they do.
const tooLong = () => spaced(screen.queryByText(/Les sets durent /)?.textContent ?? null)
// What the session's record says for `label`.
const value = (label: string) =>
  [...screen.getByLabelText('Session').querySelectorAll(':scope > dt')].find((term) => term.textContent === label)!.nextElementSibling as HTMLElement

describe("A session's page", () => {
  it('shows everything about the session and its sets', async () => {
    mockFetch({ ...PAGE, '/api/admin/sessions/session-1': { ok: true, session: { ...SESSION, updatedBy: 'other@example.com', updatedAt: '2026-10-02T16:00:00.000Z' } } })
    renderAt('/admin/sessions/session-1')

    expect(await screen.findByRole('heading', { level: 1, name: 'ONDES TAKEOVER' })).toBeInTheDocument()
    expect(screen.getByText(/^Ajoutée par admin@example.com le/)).toBeInTheDocument()
    expect(screen.getByText(/^Modifiée par other@example.com le/)).toBeInTheDocument()
    expect(within(screen.getByRole('group', { name: 'Statut' })).getByRole('button', { name: 'planifiée' })).toHaveAttribute('aria-pressed', 'true')
    expect(value('Quand')).toHaveTextContent('samedi 14 novembre 2026, de 21 h à 1 h le lendemain')
    expect(value('Durée')).toHaveTextContent('4 h')
    expect(value('Type')).toHaveTextContent(/^Takeover$/)
    expect(within(value('Takeover de')).getByRole('link', { name: 'Ondes' })).toHaveAttribute('href', '/admin/artistes/collectifs/collective-1')
    expect(within(value('Candidature')).getByRole('link', { name: 'reçue le 1 septembre 2026' })).toHaveAttribute('href', '/admin/candidatures/application-1')
    // Faded out, since it's the name its type gives it.
    expect(value('Nom')).toHaveTextContent(/^ONDES TAKEOVER$/)
    expect(value('Nom')).toHaveClass('admin-generated')
    expect(within(value('Événement RA')).getByRole('link')).toHaveAttribute('href', 'https://ra.co/events/6683745')

    expect(rows(setsTable())).toEqual([
      ['1 h', 'Aurore, Brume', 'DJ', 'techno', 'SoundCloud · YouTube', 'planifié', 'déplacer modifier ×'],
      ['1 h 30', 'Cyan', 'Performance Live, autre : Synthé', 'ambient', 'Candidature', 'joué', 'déplacer modifier ×'],
      ['1 h', '-', '', '-', '', 'annulé', 'déplacer modifier ×'],
    ])
    const first = within(setsTable()).getAllByRole('row')[1]
    expect(within(first).getByRole('link', { name: 'Aurore' })).toHaveAttribute('href', '/admin/artistes/artist-1')
    expect(within(first).getByRole('link', { name: 'YouTube' })).toHaveAttribute('href', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    const second = within(setsTable()).getAllByRole('row')[2]
    const application = within(second).getByRole('link', { name: 'Candidature reçue le 2 septembre 2026' })
    expect(application).toHaveTextContent(/^Candidature$/)
    expect(application).toHaveAttribute('href', '/admin/candidatures/application-2')
    const cyan = screen.getByRole('combobox', { name: 'Statut : Set de Cyan' })
    expect(cyan).toHaveValue('done')
    expect(within(cyan).getAllByRole('option').map((option) => option.textContent)).toEqual(['planifié', 'joué', 'annulé'])
    expect(screen.queryByText(/on ne peut pas rétablir ses sets/)).not.toBeInTheDocument()
    const setRows = within(setsTable()).getAllByRole('row').slice(1)
    expect(setRows[0]).toHaveClass('admin-status-planned')
    expect(setRows[1]).toHaveClass('admin-status-done')
    expect(setRows[2]).toHaveClass('admin-status-cancelled')
    expect(screen.getByText('La session et ses sets seront supprimés pour de bon. Leurs artistes et le collectif de son takeover restent.')).toBeInTheDocument()
  })

  it('shows its description, faded out when it is the one its type gives it, and its flyer, or that it has none', async () => {
    mockFetch(PAGE)
    const first = renderAt('/admin/sessions/session-1')
    expect(await screen.findByRole('heading', { level: 1, name: 'ONDES TAKEOVER' })).toBeInTheDocument()
    expect(value('Description')).toHaveTextContent(/^LIVE STREAMING FROM QUÉBEC CITY\. SPACE OPEN TO PUBLIC$/)
    expect(value('Description')).toHaveClass('admin-generated')
    expect(value('Flyer')).toHaveTextContent(/^Pas de flyer$/)
    first.unmount()

    const own = { ...SESSION, description: 'Ligne 1\n\nLigne 2', effectiveDescription: 'Ligne 1\n\nLigne 2', hasFlyer: true, updatedAt: '2026-10-02T16:00:00.000Z' }
    mockFetch({ ...PAGE, '/api/admin/sessions/session-1': { ok: true, session: own } })
    const second = renderAt('/admin/sessions/session-1')
    expect(await screen.findByRole('heading', { level: 1, name: 'ONDES TAKEOVER' })).toBeInTheDocument()
    // With its line breaks.
    expect(value('Description').textContent).toBe('Ligne 1\n\nLigne 2')
    expect(value('Description')).not.toHaveClass('admin-generated')
    // At the server's larger size, linking to the flyer as it was sent.
    const flyer = `/api/admin/sessions/session-1/flyer?v=${encodeURIComponent('2026-10-02T16:00:00.000Z')}`
    expect(within(value('Flyer')).getByRole('img', { name: 'Flyer de ONDES TAKEOVER' })).toHaveAttribute('src', `${flyer}&width=1280`)
    expect(within(value('Flyer')).getByRole('link', { name: 'Flyer de ONDES TAKEOVER' })).toHaveAttribute('href', flyer)
    expect(screen.getByText('La session, son flyer et ses sets seront supprimés pour de bon. Leurs artistes et le collectif de son takeover restent.')).toBeInTheDocument()
    second.unmount()

    // A session of type other has none, unless it has its own.
    const other = { ...SESSION, type: 'other', name: 'ATELIER', title: 'ATELIER', takeover: null, effectiveDescription: '', hasFlyer: true, sets: [] }
    mockFetch({ ...LOGGED_IN, '/api/admin/sessions/session-1': { ok: true, session: other } })
    renderAt('/admin/sessions/session-1')
    expect(await screen.findByRole('heading', { level: 1, name: 'ATELIER' })).toBeInTheDocument()
    expect(value('Description')).toHaveTextContent(/^-$/)
    expect(screen.getByText('La session et son flyer seront supprimés pour de bon.')).toBeInTheDocument()
  })

  it("shows a session whose date isn't known, and its sets' durations", async () => {
    mockFetch({ ...LOGGED_IN, '/api/admin/sessions/session-2': { ok: true, session: UNDATED } })
    renderAt('/admin/sessions/session-2')

    expect(await screen.findByRole('heading', { level: 1, name: 'GUEST MIXES' })).toBeInTheDocument()
    expect(value('Quand')).toHaveTextContent('date à déterminer')
    expect(value('Durée')).toHaveTextContent('3 h')
    expect(value('Type')).toHaveTextContent(/^Guest mixes$/)
    expect(screen.queryByText('Takeover de', { selector: 'dt' })).not.toBeInTheDocument()
    expect(value('Événement RA')).toHaveTextContent('-')
    expect(rows(setsTable()).map((row) => row[0])).toEqual(['1 h', '1 h'])
    expect(screen.getByText('La session et ses sets seront supprimés pour de bon. Leurs artistes restent.')).toBeInTheDocument()
  })

  it('is titled by its own name, which it shows, and says what deleting it does', async () => {
    const named = { ...SESSION, name: 'VKT TAKEOVER', title: 'VKT TAKEOVER', sets: [] }
    mockFetch({ ...LOGGED_IN, '/api/admin/sessions/session-1': { ok: true, session: named } })
    const first = renderAt('/admin/sessions/session-1')
    expect(await screen.findByRole('heading', { level: 1, name: 'VKT TAKEOVER' })).toBeInTheDocument()
    expect(value('Nom')).toHaveTextContent(/^VKT TAKEOVER$/)
    expect(value('Nom')).not.toHaveClass('admin-generated')
    expect(screen.getByText('Aucun set.')).toBeInTheDocument()
    expect(screen.getByText('La session sera supprimée pour de bon. Le collectif de son takeover reste.')).toBeInTheDocument()
    first.unmount()

    const other = { ...SESSION, type: 'other', name: 'LISTENING PARTY', title: 'LISTENING PARTY', takeover: null, sets: [] }
    mockFetch({ ...LOGGED_IN, '/api/admin/sessions/session-1': { ok: true, session: other } })
    const second = renderAt('/admin/sessions/session-1')
    expect(await screen.findByRole('heading', { level: 1, name: 'LISTENING PARTY' })).toBeInTheDocument()
    expect(value('Type')).toHaveTextContent(/^Autre$/)
    expect(screen.getByText('La session sera supprimée pour de bon.')).toBeInTheDocument()
    second.unmount()

    // With sets whose performers were all deleted.
    mockFetch({ ...LOGGED_IN, '/api/admin/sessions/session-1': { ok: true, session: { ...SESSION, sets: [SESSION.sets[2]] } } })
    renderAt('/admin/sessions/session-1')
    expect(await screen.findByText('La session et ses sets seront supprimés pour de bon. Le collectif de son takeover reste.')).toBeInTheDocument()
  })

  it('changes the status, asking first when cancelling it cancels sets, saying that its event on RA stays', async () => {
    const cancelled = { ...SESSION, status: 'cancelled', statusUpdatedBy: 'admin@example.com', statusUpdatedAt: '2026-11-15T04:00:00.000Z' }
    cancelled.sets = SESSION.sets.map((set) => ({ ...set, status: 'cancelled' }))
    const reordered = { ...cancelled, sets: [cancelled.sets[1], cancelled.sets[0], cancelled.sets[2]] }
    mockFetch({ ...PAGE, 'PUT /api/admin/sessions/session-1/status': { ok: true, session: cancelled }, 'PUT /api/admin/sets/set-1/position': { ok: true, session: reordered } })
    renderAt('/admin/sessions/session-1')

    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    const statuses = within(await screen.findByRole('group', { name: 'Statut' }))
    fireEvent.click(statuses.getByRole('button', { name: 'annulée' }))
    // Those that aren't cancelled, saying which were played, then its event on RA.
    expect(confirm).toHaveBeenLastCalledWith(
      "Ces sets seront aussi annulés\u00a0:\n• Set de Aurore et Brume\n• Set de Cyan (joué)\nL'événement sur RA ne sera pas modifié.\nAnnuler la session ?",
    )
    expect(requestsTo('PUT', '/api/admin/sessions/session-1/status')).toHaveLength(0)

    fireEvent.click(statuses.getByRole('button', { name: 'annulée' }))
    await waitFor(() => expect(statuses.getByRole('button', { name: 'annulée' })).toHaveAttribute('aria-pressed', 'true'))
    expect(jsonBody(requestsTo('PUT', '/api/admin/sessions/session-1/status')[0])).toEqual({ status: 'cancelled' })
    expect(screen.getByText(/^Statut changé par admin@example.com le/)).toBeInTheDocument()

    // Sets can't be added to it, which the button says, greyed out. Its sets can't be un-cancelled: their statuses are
    // written out, and the page says why once, above them.
    const add = screen.getByRole('button', { name: 'ajouter un set' })
    expect(add).toHaveAttribute('aria-disabled', 'true')
    expect(add).toHaveAccessibleDescription('La session est annulée\u00a0: on ne peut pas lui ajouter de set.')
    fireEvent.click(add)
    expect(screen.queryByRole('heading', { name: 'Nouveau set' })).not.toBeInTheDocument()
    expect(within(setsTable()).queryByRole('combobox')).not.toBeInTheDocument()
    expect(rows(setsTable()).map((row) => row[5])).toEqual(['annulé', 'annulé', 'annulé'])
    const why = screen.getByText(/on ne peut pas rétablir ses sets/)
    expect(why.textContent).toBe('La session est annulée\u00a0: on ne peut pas rétablir ses sets.')
    expect(why.compareDocumentPosition(setsTable()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(visibleText(document.body).match(/La session est annulée/g)).toHaveLength(1)

    // Its sets can still be reordered.
    await moveWithKeyboard(screen.getByRole('button', { name: 'réordonner : Set de Aurore et Brume' }), 1)
    await waitFor(() => expect(requestsTo('PUT', '/api/admin/sets/set-1/position').map(jsonBody)).toEqual([{ position: 1 }]))
    await waitFor(() => expect(rows(setsTable()).map((row) => row[1])).toEqual(['Cyan', 'Aurore, Brume', '-']))
  })

  it("asks first when un-cancelling it, naming its sets, which stay cancelled, then brings back their dropdowns, and says nothing of sets it doesn't have", async () => {
    const sets = SESSION.sets.map((set) => ({ ...set, status: 'cancelled' as const }))
    const cancelled: Session = { ...SESSION, status: 'cancelled', sets }
    // Its sets stay cancelled.
    mockFetch({ ...PAGE, '/api/admin/sessions/session-1': { ok: true, session: cancelled }, 'PUT /api/admin/sessions/session-1/status': { ok: true, session: { ...cancelled, status: 'planned' } } })
    const page = renderAt('/admin/sessions/session-1')

    expect(await screen.findByText(/on ne peut pas rétablir ses sets/)).toBeInTheDocument()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    const planned = within(screen.getByRole('group', { name: 'Statut' })).getByRole('button', { name: 'planifiée' })
    fireEvent.click(planned)
    expect(confirm).toHaveBeenLastCalledWith('Ces sets resteront annulés\u00a0:\n• Set de Aurore et Brume\n• Set de Cyan\n• Set\nMarquer la session comme planifiée ?')
    expect(requestsTo('PUT', '/api/admin/sessions/session-1/status')).toHaveLength(0)
    fireEvent.click(planned)
    await waitFor(() => expect(within(setsTable()).getAllByRole('combobox')).toHaveLength(3))
    expect(screen.getByRole('combobox', { name: 'Statut : Set de Cyan' })).toHaveValue('cancelled')
    expect(screen.queryByText(/on ne peut pas rétablir ses sets/)).not.toBeInTheDocument()
    page.unmount()

    mockFetch({ ...PAGE, '/api/admin/sessions/session-1': { ok: true, session: { ...cancelled, sets: [] } } })
    renderAt('/admin/sessions/session-1')
    expect(await screen.findByText('Aucun set.')).toBeInTheDocument()
    expect(screen.queryByText(/on ne peut pas rétablir ses sets/)).not.toBeInTheDocument()
  })

  it('names the one set that cancelling a played session cancels, saying that it was played', async () => {
    const played: Session = { ...SESSION, raEvent: null, status: 'done', sets: [CYAN_SET, SESSION.sets[2]] }
    mockFetch({ ...PAGE, '/api/admin/sessions/session-1': { ok: true, session: played } })
    renderAt('/admin/sessions/session-1')

    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false)
    fireEvent.click(within(await screen.findByRole('group', { name: 'Statut' })).getByRole('button', { name: 'annulée' }))
    expect(confirm).toHaveBeenLastCalledWith('Ce set sera aussi annulé\u00a0:\n• Set de Cyan (joué)\nAnnuler la session ?')
    expect(requestsTo('PUT', '/api/admin/sessions/session-1/status')).toHaveLength(0)
  })

  it('asks first when cancelling a session with an event on RA, even without sets to cancel, but not once it is cancelled', async () => {
    const empty: Session = { ...SESSION, sets: [] }
    const cancelled: Session = { ...empty, status: 'cancelled' }
    mockFetch({ ...PAGE, '/api/admin/sessions/session-1': { ok: true, session: empty }, 'PUT /api/admin/sessions/session-1/status': { ok: true, session: cancelled } })
    renderAt('/admin/sessions/session-1')

    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    const statuses = within(await screen.findByRole('group', { name: 'Statut' }))
    fireEvent.click(statuses.getByRole('button', { name: 'annulée' }))
    expect(confirm).toHaveBeenLastCalledWith("L'événement sur RA ne sera pas modifié.\nAnnuler la session ?")
    expect(requestsTo('PUT', '/api/admin/sessions/session-1/status')).toHaveLength(0)
    fireEvent.click(statuses.getByRole('button', { name: 'annulée' }))
    await waitFor(() => expect(statuses.getByRole('button', { name: 'annulée' })).toHaveAttribute('aria-pressed', 'true'))
    expect(jsonBody(requestsTo('PUT', '/api/admin/sessions/session-1/status')[0])).toEqual({ status: 'cancelled' })

    // Cancelled already, it has nothing to ask.
    fireEvent.click(statuses.getByRole('button', { name: 'annulée' }))
    await waitFor(() => expect(requestsTo('PUT', '/api/admin/sessions/session-1/status')).toHaveLength(2))
    expect(confirm).toHaveBeenCalledTimes(2)
  })

  it('asks first when marking it jouée marks planned sets, naming them, and not when none is', async () => {
    const statusButton = async (name: string) => within(await screen.findByRole('group', { name: 'Statut' })).getByRole('button', { name })
    const done = (session: Session): Session => ({
      ...session,
      status: 'done',
      statusUpdatedBy: 'admin@example.com',
      statusUpdatedAt: '2026-11-15T04:00:00.000Z',
      sets: session.sets.map((set) => (set.status === 'planned' ? { ...set, status: 'done' } : set)),
    })
    mockFetch({ ...PAGE, 'PUT /api/admin/sessions/session-1/status': { ok: true, session: done(SESSION) } })
    const page = renderAt('/admin/sessions/session-1')

    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    fireEvent.click(await statusButton('jouée'))
    expect(confirm).toHaveBeenLastCalledWith('Le set planifié sera aussi marqué comme joué\u00a0:\n• Set de Aurore et Brume\nMarquer la session comme jouée ?')
    expect(requestsTo('PUT', '/api/admin/sessions/session-1/status')).toHaveLength(0)
    fireEvent.click(await statusButton('jouée'))
    await waitFor(async () => expect(await statusButton('jouée')).toHaveAttribute('aria-pressed', 'true'))
    expect(jsonBody(requestsTo('PUT', '/api/admin/sessions/session-1/status')[0])).toEqual({ status: 'done' })
    expect(screen.getByRole('combobox', { name: 'Statut : Set de Aurore et Brume' })).toHaveValue('done')
    page.unmount()

    // Several, each on a line of its own.
    mockFetch({ ...LOGGED_IN, '/api/admin/sessions/session-2': { ok: true, session: UNDATED } })
    const undated = renderAt('/admin/sessions/session-2')
    confirm.mockReturnValueOnce(false)
    fireEvent.click(await statusButton('jouée'))
    expect(confirm).toHaveBeenLastCalledWith('Les sets planifiés seront aussi marqués comme joués\u00a0:\n• Set de Brume\n• Set de Cyan\nMarquer la session comme jouée ?')
    expect(requestsTo('PUT', '/api/admin/sessions/session-2/status')).toHaveLength(0)
    undated.unmount()

    // Without planned sets, nothing to ask.
    confirm.mockClear()
    const played = { ...SESSION, sets: SESSION.sets.slice(1) }
    mockFetch({ ...PAGE, '/api/admin/sessions/session-1': { ok: true, session: played }, 'PUT /api/admin/sessions/session-1/status': { ok: true, session: done(played) } })
    renderAt('/admin/sessions/session-1')
    fireEvent.click(await statusButton('jouée'))
    await waitFor(() => expect(requestsTo('PUT', '/api/admin/sessions/session-1/status')).toHaveLength(1))
    expect(confirm).not.toHaveBeenCalled()
  })

  it('announces the session, and un-announces it, saying who did it', async () => {
    const announced = { ...SESSION, announced: true, announcedUpdatedBy: 'admin@example.com', announcedUpdatedAt: '2026-11-15T04:00:00.000Z' }
    mockFetch({ ...PAGE, 'PUT /api/admin/sessions/session-1/announced': { ok: true, session: announced } })
    renderAt('/admin/sessions/session-1')
    const confirm = vi.spyOn(window, 'confirm')

    const group = within(await screen.findByRole('group', { name: 'Annonce' }))
    expect(group.getAllByRole('button').map((button) => button.textContent)).toEqual(['non annoncée', 'annoncée'])
    // Under "Statut", after the status, rather than under a heading of its own.
    const follows = (before: HTMLElement, after: HTMLElement) => Boolean(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(screen.queryByRole('heading', { name: 'Annonce' })).not.toBeInTheDocument()
    expect(follows(screen.getByRole('group', { name: 'Statut' }), screen.getByRole('group', { name: 'Annonce' }))).toBe(true)
    expect(follows(screen.getByRole('group', { name: 'Annonce' }), screen.getByRole('heading', { level: 2, name: 'Session' }))).toBe(true)
    expect(group.getByRole('button', { name: 'non annoncée' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByText(/^Annonce changée par/)).not.toBeInTheDocument()
    fireEvent.click(group.getByRole('button', { name: 'annoncée' }))
    await waitFor(() => expect(group.getByRole('button', { name: 'annoncée' })).toHaveAttribute('aria-pressed', 'true'))
    expect(jsonBody(requestsTo('PUT', '/api/admin/sessions/session-1/announced')[0])).toEqual({ announced: true })
    // Without asking, though it has an event on RA.
    expect(confirm).not.toHaveBeenCalled()
    expect(screen.getByText(/^Annonce changée par admin@example.com le/)).toBeInTheDocument()
    // Neither the status, nor who changed it.
    expect(screen.queryByText(/^Statut changé par/)).not.toBeInTheDocument()
    expect(screen.queryByText(/^Modifiée par/)).not.toBeInTheDocument()
  })

  it('asks first when un-announcing a session with an event on RA, but not when it is not announced', async () => {
    const announced: Session = { ...SESSION, announced: true }
    mockFetch({ ...PAGE, '/api/admin/sessions/session-1': { ok: true, session: announced }, 'PUT /api/admin/sessions/session-1/announced': { ok: true, session: SESSION } })
    renderAt('/admin/sessions/session-1')

    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    const group = within(await screen.findByRole('group', { name: 'Annonce' }))
    fireEvent.click(group.getByRole('button', { name: 'non annoncée' }))
    expect(confirm).toHaveBeenLastCalledWith("L'événement sur RA ne sera pas modifié.\nRetirer l'annonce de la session ?")
    expect(requestsTo('PUT', '/api/admin/sessions/session-1/announced')).toHaveLength(0)
    expect(group.getByRole('button', { name: 'annoncée' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(group.getByRole('button', { name: 'non annoncée' }))
    await waitFor(() => expect(group.getByRole('button', { name: 'non annoncée' })).toHaveAttribute('aria-pressed', 'true'))
    expect(jsonBody(requestsTo('PUT', '/api/admin/sessions/session-1/announced')[0])).toEqual({ announced: false })

    // Not announced anymore, it has nothing to ask.
    fireEvent.click(group.getByRole('button', { name: 'non annoncée' }))
    await waitFor(() => expect(requestsTo('PUT', '/api/admin/sessions/session-1/announced')).toHaveLength(2))
    expect(confirm).toHaveBeenCalledTimes(2)
  })

  it("says why it couldn't be announced, under its buttons", async () => {
    mockFetch({ ...PAGE, 'PUT /api/admin/sessions/session-1/announced': { ok: false, error: 'An announced session has a start' } })
    renderAt('/admin/sessions/session-1')

    const group = within(await screen.findByRole('group', { name: 'Annonce' }))
    fireEvent.click(group.getByRole('button', { name: 'annoncée' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent("L'annonce n'a pas pu être changée : An announced session has a start")
    expect(alert.previousElementSibling).toBe(group.getByRole('button', { name: 'annoncée' }).closest('[role="group"]'))
    expect(group.getByRole('button', { name: 'non annoncée' })).toHaveAttribute('aria-pressed', 'true')
  })

  it("can't announce a session without a date, which its button says", async () => {
    mockFetch({ ...LOGGED_IN, '/api/admin/sessions/session-2': { ok: true, session: UNDATED } })
    renderAt('/admin/sessions/session-2')

    const button = within(await screen.findByRole('group', { name: 'Annonce' })).getByRole('button', { name: 'annoncée' })
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).toHaveAccessibleDescription("La session n'a pas de date.")
    fireEvent.click(button)
    expect(requestsTo('PUT', '/api/admin/sessions/session-2/announced')).toHaveLength(0)
  })

  it('says right away, in its form, that an announced session keeps its date', async () => {
    mockFetch({ ...LOGGED_IN, ...COLLECTIVES, ...RA_EVENTS, '/api/admin/sessions/session-1': { ok: true, session: { ...SESSION, announced: true } } })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    const undated = await screen.findByLabelText('date à déterminer')
    fireEvent.click(undated)
    expect(screen.getByRole('alert')).toHaveTextContent("Une session annoncée a une date : retirez d'abord son annonce.")
    expect(undated).toHaveAttribute('aria-invalid', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    expect(requestsTo('PATCH', '/api/admin/sessions/session-1')).toHaveLength(0)
    fireEvent.click(undated)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it("says why the status couldn't be changed, linking to the session it would overlap", async () => {
    const other = SESSIONS[2]
    // Un-cancelling it, since a cancelled session doesn't count, without sets, which would ask first.
    const cancelled = { ...SESSION, status: 'cancelled' as const, sets: [] }
    mockFetch({
      ...PAGE,
      '/api/admin/sessions/session-1': { ok: true, session: cancelled },
      'PUT /api/admin/sessions/session-1/status': { ok: false, error: 'Another session overlaps this one', session: other, set: null },
    })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(within(await screen.findByRole('group', { name: 'Statut' })).getByRole('button', { name: 'planifiée' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent("Le statut n'a pas pu être changé : Another session overlaps this one (SOIRÉE, ven. 2 oct. 2026)")
    expect(within(alert).getByRole('link')).toHaveAttribute('href', '/admin/sessions/session-3')
  })

  it("changes a set's status from its dropdown, saying above the sets why it couldn't, without naming the session it's on", async () => {
    // Its other sets are done or cancelled, so the session is done too.
    const done: Session = { ...SESSION, status: 'done', sets: [{ ...SET, status: 'done' }, CYAN_SET, SESSION.sets[2]] }
    mockFetch({ ...PAGE, 'PUT /api/admin/sets/set-1/status': { ok: true, session: done } })
    renderAt('/admin/sessions/session-1')

    const changed = await screen.findByRole('combobox', { name: 'Statut : Set de Aurore et Brume' })
    expect(changed.closest('tr')).toHaveClass('admin-status-planned')
    fireEvent.change(changed, { target: { value: 'done' } })
    // While it's saved, it shows the status picked, and no set can be changed.
    expect(changed).toHaveValue('done')
    for (const select of within(setsTable()).getAllByRole('combobox')) expect(select).toBeDisabled()
    await waitFor(() => expect(changed).toBeEnabled())
    expect(changed).toHaveValue('done')
    expect(changed.closest('tr')).toHaveClass('admin-status-done')
    expect(jsonBody(requestsTo('PUT', '/api/admin/sets/set-1/status')[0])).toEqual({ status: 'done' })
    expect(within(screen.getByRole('group', { name: 'Statut' })).getByRole('button', { name: 'jouée' })).toHaveAttribute('aria-pressed', 'true')

    // Back to the set's status when it can't be changed.
    mockFetch({ ...PAGE, 'PUT /api/admin/sets/set-3/status': { ok: false, error: 'This session is cancelled', session: SESSION, set: null } })
    const refused = screen.getByRole('combobox', { name: 'Statut : Set' })
    fireEvent.change(refused, { target: { value: 'planned' } })
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/^Le statut de « Set » n'a pas pu être changé : This session is cancelled$/)
    expect(within(alert).queryByRole('link')).not.toBeInTheDocument()
    expect(alert.compareDocumentPosition(setsTable()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await waitFor(() => expect(refused).toBeEnabled())
    expect(refused).toHaveValue('cancelled')
  })

  it('gives a dropdown the focus back once its status is saved, unless another control took it meanwhile', async () => {
    mockFetch({ ...PAGE, 'PUT /api/admin/sets/set-1/status': { ok: true, session: SESSION }, 'PUT /api/admin/sets/set-2/status': { ok: true, session: SESSION } })
    renderAt('/admin/sessions/session-1')

    // Browsers take the focus away from it while it's disabled, to the page itself, which jsdom doesn't, even with blur().
    const dropFocus = () => {
      document.body.tabIndex = -1
      document.body.focus()
      document.body.removeAttribute('tabindex')
    }
    const changed = await screen.findByRole('combobox', { name: 'Statut : Set de Aurore et Brume' })
    changed.focus()
    fireEvent.change(changed, { target: { value: 'done' } })
    dropFocus()
    expect(changed).not.toHaveFocus()
    await waitFor(() => expect(changed).toBeEnabled())
    expect(changed).toHaveFocus()

    const other = screen.getByRole('combobox', { name: 'Statut : Set de Cyan' })
    other.focus()
    fireEvent.change(other, { target: { value: 'planned' } })
    const edit = screen.getByRole('button', { name: 'modifier : Set de Cyan' })
    edit.focus()
    await waitFor(() => expect(other).toBeEnabled())
    expect(edit).toHaveFocus()
  })

  it("shows only the server's message when it names nothing in the way", async () => {
    mockFetch({ ...PAGE, 'PUT /api/admin/sets/set-1/status': { ok: false, error: 'This session is cancelled', session: null, set: null } })
    renderAt('/admin/sessions/session-1')

    fireEvent.change(await screen.findByRole('combobox', { name: 'Statut : Set de Aurore et Brume' }), { target: { value: 'cancelled' } })
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/^Le statut de « Set de Aurore et Brume » n'a pas pu être changé : This session is cancelled$/)
  })

  it('shows its assignees, and lets the team member add themselves to those it has then, which only changes them, and gets the focus', async () => {
    const louis = { id: 'admin-2', email: 'louis@example.com' }
    const zoe = { id: 'admin-4', email: 'zoe@example.com' }
    const answer = held()
    mockFetch({ ...PAGE, '/api/admin/sessions/session-1': { ok: true, session: { ...SESSION, assignees: [louis] } }, 'PATCH /api/admin/sessions/session-1': answer.body })
    renderAt('/admin/sessions/session-1')

    await screen.findByRole('heading', { level: 1, name: 'ONDES TAKEOVER' })
    expect(value('Responsable')).toHaveTextContent(/^louis@example.com m'attribuer$/)
    // Another team member was added meanwhile, whom it keeps.
    mockFetch({ ...PAGE, '/api/admin/sessions/session-1': { ok: true, session: { ...SESSION, assignees: [louis, zoe] } }, 'PATCH /api/admin/sessions/session-1': answer.body })
    fireEvent.click(within(value('Responsable')).getByRole('button', { name: "m'attribuer" }))
    expectBusy(within(value('Responsable')).getByRole('button', { name: "m'attribuer" }))
    await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sessions/session-1')).toHaveLength(1))
    expect(jsonBody(requestsTo('PATCH', '/api/admin/sessions/session-1')[0])).toEqual({ assignees: ['admin-2', 'admin-4', 'admin-id'] })
    const you = { id: 'admin-id', email: 'admin@example.com' }
    await answer.answer({ ok: true, session: { ...SESSION, assignees: [you, louis, zoe], updatedBy: 'admin@example.com', updatedAt: '2026-10-02T16:00:00.000Z' } })
    await waitFor(() => expect(value('Responsables')).toHaveTextContent(/^admin@example.com \(vous\), louis@example.com, zoe@example.com$/))
    expect(within(value('Responsables')).queryByRole('button')).not.toBeInTheDocument()
    // Which takes the focus from « m'attribuer », which is gone.
    expect(value('Responsables')).toHaveFocus()
  })

  it('only shows the assignees once the team member is already among them when « m\'attribuer » is pressed', async () => {
    mockFetch(PAGE)
    renderAt('/admin/sessions/session-1')
    await screen.findByRole('heading', { level: 1, name: 'ONDES TAKEOVER' })
    expect(value('Responsable')).toHaveTextContent(/^- m'attribuer$/)
    mockFetch({ ...PAGE, '/api/admin/sessions/session-1': { ok: true, session: { ...SESSION, assignees: [{ id: 'admin-id', email: 'admin@example.com' }] } } })
    fireEvent.click(within(value('Responsable')).getByRole('button', { name: "m'attribuer" }))
    await waitFor(() => expect(value('Responsable')).toHaveTextContent(/^admin@example.com \(vous\)$/))
    expect(requestsTo('PATCH', '/api/admin/sessions/session-1')).toHaveLength(0)
    expect(value('Responsable')).toHaveFocus()
  })

  it("names the team members who are its assignees, but doesn't offer « m'attribuer » to one of them", async () => {
    const assignees = [
      { id: 'admin-id', email: 'admin@example.com' },
      { id: 'admin-2', email: 'louis@example.com' },
    ]
    mockFetch({ ...PAGE, '/api/admin/sessions/session-1': { ok: true, session: { ...SESSION, assignees } } })
    renderAt('/admin/sessions/session-1')
    await screen.findByRole('heading', { level: 1, name: 'ONDES TAKEOVER' })
    expect(value('Responsables')).toHaveTextContent(/^admin@example.com \(vous\), louis@example.com$/)
    expect(within(value('Responsables')).queryByRole('button')).not.toBeInTheDocument()
  })

  it("says why the team member couldn't take a session", async () => {
    mockFetch({ ...PAGE, 'PATCH /api/admin/sessions/session-1': { ok: false, error: 'No such team member' } })
    renderAt('/admin/sessions/session-1')
    await screen.findByRole('heading', { level: 1, name: 'ONDES TAKEOVER' })
    fireEvent.click(within(value('Responsable')).getByRole('button', { name: "m'attribuer" }))
    expect(await within(value('Responsable')).findByRole('alert')).toHaveTextContent("La session n'a pas pu vous être attribuée")
    expect(value('Responsable')).toHaveTextContent(/^- m'attribuer/)
  })

  it('takes away an assignee who is no longer a team member who has accepted their invite once the team is loaded, as the server has, without sending it', async () => {
    const session = {
      ...SESSION,
      assignees: [
        { id: 'admin-2', email: 'louis@example.com' },
        { id: 'admin-9', email: 'revoque@example.com' },
      ],
    }
    const team = held()
    mockFetch({ ...PAGE, ...COLLECTIVES, ...RA_EVENTS, '/api/admin/sessions/session-1': { ok: true, session }, '/api/admin/team-members': team.body })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    const assignees = await screen.findByRole('group', { name: 'Responsables' })
    const picker = screen.getByRole('combobox', { name: 'Ajouter un responsable' })
    expect(picker).toBeDisabled()
    expect(within(assignees).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['louis@example.com×', 'revoque@example.com×'])
    await team.answer({ ok: true, total: ADMINS.length, teamMembers: ADMINS })
    expect(picker).toBeEnabled()
    expect(within(assignees).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['louis@example.com×'])
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'modifier' })).toBeInTheDocument())
    expect(requestsTo('PATCH', '/api/admin/sessions/session-1')).toHaveLength(0)

    // Adding someone only sends those who are still on the team.
    mockFetch({ ...PAGE, ...COLLECTIVES, ...RA_EVENTS, ...LOGGED_IN, '/api/admin/sessions/session-1': { ok: true, session }, 'PATCH /api/admin/sessions/session-1': { ok: true, session } })
    fireEvent.click(screen.getByRole('button', { name: 'modifier' }))
    const adding = await screen.findByRole('combobox', { name: 'Ajouter un responsable' })
    await waitFor(() => expect(adding).toBeEnabled())
    fireEvent.click(adding)
    fireEvent.mouseDown(screen.getByRole('option', { name: 'admin@example.com (vous)' }))
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sessions/session-1')).toHaveLength(1))
    expect(jsonBody(requestsTo('PATCH', '/api/admin/sessions/session-1')[0])).toEqual({ assignees: ['admin-2', 'admin-id'] })
  })

  it("lists an assignee who's picked in the team's order, which is the server's, whatever their email's punctuation", async () => {
    // As the server orders them, by email in its collation, which ignores punctuation, unlike comparing their characters.
    const team = [admin('admin-id', 'admin@example.com'), admin('admin-5', 'louis@example.com'), admin('admin-6', 'louis-marie@example.com')]
    const session = { ...SESSION, assignees: [{ id: 'admin-6', email: 'louis-marie@example.com' }] }
    mockFetch({ ...PAGE, ...COLLECTIVES, ...RA_EVENTS, '/api/admin/sessions/session-1': { ok: true, session }, '/api/admin/team-members': { ok: true, total: team.length, teamMembers: team } })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    const picker = await screen.findByRole('combobox', { name: 'Ajouter un responsable' })
    await waitFor(() => expect(picker).toBeEnabled())
    fireEvent.click(picker)
    fireEvent.mouseDown(screen.getByRole('option', { name: 'louis@example.com' }))
    const assignees = screen.getByRole('group', { name: 'Responsables' })
    expect(within(assignees).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['louis@example.com×', 'louis-marie@example.com×'])
  })

  it("keeps the session's assignees when the team members couldn't be loaded, which it says, and still removes them", async () => {
    const session = { ...SESSION, assignees: [{ id: 'admin-2', email: 'louis@example.com' }] }
    mockFetch({
      ...PAGE,
      ...COLLECTIVES,
      ...RA_EVENTS,
      '/api/admin/sessions/session-1': { ok: true, session },
      '/api/admin/team-members': { ok: false, error: 'Boom' },
      'PATCH /api/admin/sessions/session-1': { ok: true, session: SESSION },
    })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    expect(await screen.findByText(/^L'équipe n'a pas pu être chargée/)).toHaveTextContent('Boom')
    expect(screen.getByRole('combobox', { name: 'Ajouter un responsable' })).toBeDisabled()
    const assignees = screen.getByRole('group', { name: 'Responsables' })
    fireEvent.click(within(assignees).getByRole('button', { name: 'retirer louis@example.com' }))
    expect(assignees).toHaveTextContent('Aucun responsable')
    // The group gets the focus, since the field that adds one can't.
    expect(assignees).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sessions/session-1')).toHaveLength(1))
    expect(jsonBody(requestsTo('PATCH', '/api/admin/sessions/session-1')[0])).toEqual({ assignees: [] })
  })

  it("opens its form without waiting for its lists, whose fields are greyed out until they're loaded, keeping what's typed meanwhile", async () => {
    const changed = { ...SESSION, name: 'AUTRE', title: 'AUTRE', updatedBy: 'admin@example.com', updatedAt: '2026-10-02T16:00:00.000Z' }
    const team = held()
    const collectives = held()
    const applications = held()
    mockFetch({
      ...PAGE,
      ...RA_EVENTS,
      '/api/admin/team-members': team.body,
      '/api/admin/collectives': collectives.body,
      '/api/admin/applications': applications.body,
      'PATCH /api/admin/sessions/session-1': { ok: true, session: changed },
    })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    await screen.findByRole('group', { name: 'Quand' })
    const field = (name: string) => screen.getByRole('combobox', { name })
    // With what the session has, its application named by when it was received, rather than what the field says when
    // there's nothing to pick.
    expect(field('Ajouter un responsable')).toBeDisabled()
    expect(screen.getByRole('group', { name: 'Responsables' })).toHaveTextContent('Aucun responsable')
    expect(field('Collectif')).toBeDisabled()
    expect(field('Collectif')).toHaveValue('Ondes')
    expect(field('Candidature')).toBeDisabled()
    expect(field('Candidature')).toHaveValue('Reçue le 1 septembre 2026')
    expect(field('Événement RA')).toBeEnabled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Nom'), { target: { value: 'AUTRE' } })

    await team.answer({ ok: true, total: ADMINS.length, teamMembers: ADMINS })
    expect(field('Ajouter un responsable')).toBeEnabled()
    await collectives.answer({ ok: true, collectives: [ONDES] })
    // Until the applications are loaded too, since picking a collective picks its application.
    expect(field('Collectif')).toBeDisabled()
    await applications.answer(APPLICATIONS['/api/admin/applications'])
    expect(field('Collectif')).toBeEnabled()
    expect(field('Candidature')).toBeEnabled()
    expect(field('Candidature')).toHaveValue('Reçue le 1 septembre 2026')
    expect(screen.getByLabelText('Nom')).toHaveValue('AUTRE')

    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'AUTRE' })).toBeInTheDocument()
    expect(jsonBody(requestsTo('PATCH', '/api/admin/sessions/session-1')[0])).toEqual({ name: 'AUTRE' })
  })

  it('changes the session in a form in its place, sending only what changed', async () => {
    const changed = { ...SESSION, name: 'AUTRE', title: 'AUTRE', updatedBy: 'admin@example.com', updatedAt: '2026-10-02T16:00:00.000Z' }
    mockFetch({ ...PAGE, ...COLLECTIVES, ...RA_EVENTS, 'PATCH /api/admin/sessions/session-1': { ok: true, session: changed } })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    await screen.findByRole('group', { name: 'Début' })
    expect(dayInput('Début')).toHaveValue('2026-11-14')
    expect(shownTime(timeField('Début'))).toBe('21 h 00')
    expect(dayInput('Fin')).toHaveValue('2026-11-15')
    expect(shownTime(timeField('Fin'))).toBe('1 h 00')
    expect(lasts()).toHaveTextContent(/^Dure 4 h\.$/)
    expect(screen.getByRole('radio', { name: 'Takeover' })).toBeChecked()
    expect(screen.getByRole('combobox', { name: 'Collectif' })).toHaveValue('Ondes')
    // The name its type gives it shows while it has none of its own.
    expect(screen.getByLabelText('Nom')).toHaveValue('')
    expect(screen.getByLabelText('Nom')).toHaveAttribute('placeholder', 'ONDES TAKEOVER')
    // Once RA's events are read, the session's is named by its title and its day.
    await waitFor(() => expect(spaced(screen.getByRole<HTMLInputElement>('combobox', { name: 'Événement RA' }).value)).toBe('HAUTE RIVE TAKEOVER, sam. 31 oct. 2026'))
    // Offered once, by its title, rather than by its number too.
    fireEvent.click(screen.getByRole('combobox', { name: 'Événement RA' }))
    expect(options()).toEqual([
      'Aucun événement RA',
      'ONDES TAKEOVER, sam. 5 déc. 2026n° 2300000',
      'PLUS TARD, dim. 10 janv. 2027n° 2400000',
      'HAUTE RIVE TAKEOVER, sam. 31 oct. 2026n° 6683745',
      'PLUS TÔT, mar. 1 sept. 2026n° 6683748',
    ])
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Événement RA' }), { key: 'Escape' })

    // Picked from the team members who have accepted their invite, and listed by email.
    const assignees = screen.getByRole('group', { name: 'Responsables' })
    expect(assignees).toHaveTextContent('Aucun responsable')
    const picker = screen.getByRole('combobox', { name: 'Ajouter un responsable' })
    fireEvent.click(picker)
    expect(options()).toEqual(['admin@example.com (vous)', 'louis@example.com'])
    fireEvent.mouseDown(screen.getByRole('option', { name: 'louis@example.com' }))
    expect(picker).toHaveValue('')
    fireEvent.click(picker)
    expect(options()).toEqual(['admin@example.com (vous)'])
    fireEvent.mouseDown(screen.getByRole('option', { name: 'admin@example.com (vous)' }))
    expect(within(assignees).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['admin@example.com (vous)×', 'louis@example.com×'])
    // Removing one gives the focus to the next one's ×.
    fireEvent.click(within(assignees).getByRole('button', { name: 'retirer admin@example.com (vous)' }))
    expect(within(assignees).getByRole('button', { name: 'retirer louis@example.com' })).toHaveFocus()

    fireEvent.change(screen.getByLabelText('Nom'), { target: { value: 'AUTRE' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'AUTRE' })).toBeInTheDocument()
    expect(jsonBody(requestsTo('PATCH', '/api/admin/sessions/session-1')[0])).toEqual({ name: 'AUTRE', assignees: ['admin-2'] })
  })

  // Another collective, with an application of its own.
  const VAGUES: Collective = { ...ONDES, id: 'collective-2', name: 'Vagues', email: 'vagues@example.com' }
  const vagues = application('application-5', { collectiveId: 'collective-2' }, '2026-09-10T16:00:00.000Z', 'new', ['2026-12-12'])

  it("keeps what's typed but not picked in its search fields, which say so once left, and sends nothing until it's dropped", async () => {
    mockFetch({
      ...PAGE,
      ...RA_EVENTS,
      '/api/admin/collectives': { ok: true, collectives: [ONDES, VAGUES] },
      '/api/admin/applications': { ok: true, total: 5, applications: [vagues, ...APPLICATIONS_LIST] },
      'PATCH /api/admin/sessions/session-1': { ok: true, session: SESSION },
    })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    await screen.findByRole('combobox', { name: 'Candidature' })
    const fields = ['Ajouter un responsable', 'Candidature', 'Événement RA'].map((name) => screen.getByRole('combobox', { name }))
    for (const field of fields) {
      // Which leaves the field before it, and the group of the assignees.
      act(() => field.focus())
      fireEvent.change(field, { target: { value: 'zz' } })
      fireEvent.blur(field)
      expect(field).toHaveValue('zz')
      expect(field).toHaveAttribute('aria-invalid', 'true')
    }
    expect(screen.getByText('Choisissez un responsable dans la liste.')).toBeInTheDocument()
    expect(screen.getByText('Choisissez une candidature dans la liste.')).toBeInTheDocument()
    expect(screen.getByText('Choisissez un événement RA dans la liste.')).toBeInTheDocument()

    // Another collective, which would pick its application, leaves what's typed as it is.
    fireEvent.click(screen.getByRole('combobox', { name: 'Collectif' }))
    fireEvent.mouseDown(screen.getByRole('option', { name: /^Vagues/ }))
    expect(fields[1]).toHaveValue('zz')

    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(fields[0]).toHaveFocus())
    expect(requestsTo('PATCH', '/api/admin/sessions/session-1')).toHaveLength(0)

    for (const field of fields) fireEvent.keyDown(field, { key: 'Escape' })
    expect(fields[1]).toHaveValue('Reçue le 10 septembre 2026')
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sessions/session-1')).toHaveLength(1))
    expect(jsonBody(requestsTo('PATCH', '/api/admin/sessions/session-1')[0])).toEqual({ takeover: 'collective-2', application: 'application-5' })
  })

  it.each(['planned', 'cancelled'] as const)("greys out its collective's rejected applications unless the takeover is cancelled: %s", async (status) => {
    const rejected = application('application-6', { collectiveId: 'collective-1' }, '2026-09-10T16:00:00.000Z', 'rejected', ['2026-12-12'])
    const session = { ...SESSION, status, sets: SESSION.sets.map((set) => ({ ...set, status: status === 'cancelled' ? status : set.status })) }
    mockFetch({
      ...PAGE,
      ...RA_EVENTS,
      ...COLLECTIVES,
      '/api/admin/sessions/session-1': { ok: true, session },
      '/api/admin/applications': { ok: true, total: 5, applications: [rejected, ...APPLICATIONS_LIST] },
    })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    fireEvent.click(await screen.findByRole('combobox', { name: 'Candidature' }))
    const option = screen.getByRole('option', { name: /^Reçue le 10 septembre 2026/ })
    expect(option).toHaveTextContent('refusée')
    fireEvent.mouseDown(option)
    if (status === 'planned') expect(option).toHaveAttribute('aria-disabled', 'true')
    else expect(screen.getByRole('combobox', { name: 'Candidature' })).toHaveValue('Reçue le 10 septembre 2026')
  })

  it("picks a takeover's application among its collective's only, which it keeps while another type is picked, but only a takeover sends", async () => {
    const MAREES: Collective = { ...ONDES, id: 'collective-3', name: 'Marées', email: 'marees@example.com' }
    mockFetch({
      ...PAGE,
      ...RA_EVENTS,
      '/api/admin/collectives': { ok: true, collectives: [ONDES, VAGUES, MAREES] },
      '/api/admin/applications': { ok: true, total: 5, applications: [vagues, ...APPLICATIONS_LIST] },
      'PATCH /api/admin/sessions/session-1': { ok: true, session: SESSION },
    })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    const picker = () => screen.getByRole('combobox', { name: 'Candidature' })
    expect(await screen.findByRole('combobox', { name: 'Candidature' })).toHaveValue('Reçue le 1 septembre 2026')
    fireEvent.click(picker())
    expect(options()).toEqual(['Aucune candidature', 'Reçue le 1 septembre 2026retenue · 14 nov. 2026, 21 nov. 2026'])
    fireEvent.keyDown(picker(), { key: 'Escape' })

    // Another collective, without an application, takes it away, and it's no longer offered.
    fireEvent.click(screen.getByRole('combobox', { name: 'Collectif' }))
    fireEvent.mouseDown(screen.getByRole('option', { name: /^Marées/ }))
    expect(picker()).toHaveValue('')
    expect(picker()).toHaveAttribute('placeholder', 'Aucune candidature de ce collectif.')
    // One with a single new or accepted application gives it that one.
    fireEvent.click(screen.getByRole('combobox', { name: 'Collectif' }))
    fireEvent.mouseDown(screen.getByRole('option', { name: /^Vagues/ }))
    expect(picker()).toHaveValue('Reçue le 10 septembre 2026')
    fireEvent.click(picker())
    expect(options()).toEqual(['Aucune candidature', 'Reçue le 10 septembre 2026nouvelle · 12 déc. 2026'])
    fireEvent.keyDown(picker(), { key: 'Escape' })

    // Hidden with the collective for another type, and back with it.
    fireEvent.click(screen.getByRole('radio', { name: 'Guest mixes' }))
    expect(screen.queryByRole('combobox', { name: 'Candidature' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: 'Takeover' }))
    expect(picker()).toHaveValue('Reçue le 10 septembre 2026')
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sessions/session-1')).toHaveLength(1))
    // Still a takeover, whose type didn't change.
    expect(jsonBody(requestsTo('PATCH', '/api/admin/sessions/session-1')[0])).toEqual({ takeover: 'collective-2', application: 'application-5' })
  })

  it.each([
    ['planned', 'Reçue le 10 septembre 2026'],
    ['done', 'Aucune candidature'],
    ['cancelled', 'Aucune candidature'],
  ] as const)("doesn't pick a %s takeover's application as its form opens, nor with another collective unless it's planned", async (status, picked) => {
    const session = withStatus({ ...SESSION, application: null }, status)
    mockFetch({
      ...PAGE,
      ...RA_EVENTS,
      '/api/admin/sessions/session-1': { ok: true, session },
      '/api/admin/collectives': { ok: true, collectives: [ONDES, VAGUES] },
      '/api/admin/applications': { ok: true, total: 5, applications: [vagues, ...APPLICATIONS_LIST] },
    })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    // Ondes' only one, since the session can be meant to have none.
    expect(await screen.findByRole('combobox', { name: 'Candidature' })).toHaveValue('Aucune candidature')
    fireEvent.click(screen.getByRole('combobox', { name: 'Collectif' }))
    fireEvent.mouseDown(screen.getByRole('option', { name: /^Vagues/ }))
    expect(screen.getByRole('combobox', { name: 'Candidature' })).toHaveValue(picked)
  })

  it("keeps the takeover's application when the applications could not be loaded, which it says, and lets it be removed", async () => {
    mockFetch({ ...PAGE, ...RA_EVENTS, '/api/admin/collectives': { ok: true, collectives: [ONDES] }, '/api/admin/applications': { ok: false, error: 'Boom' } })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    expect(await screen.findByRole('alert')).toHaveTextContent("Les candidatures n'ont pas pu être chargées : Boom")
    expect(screen.getByRole('combobox', { name: 'Candidature' })).toHaveValue('Reçue le 1 septembre 2026')
    fireEvent.click(screen.getByRole('combobox', { name: 'Candidature' }))
    expect(options()).toEqual(['Aucune candidature', 'Reçue le 1 septembre 2026'])
  })

  it('sends no application for another type than a takeover', async () => {
    mockFetch({ ...PAGE, ...COLLECTIVES, ...RA_EVENTS, 'PATCH /api/admin/sessions/session-1': { ok: true, session: SESSION } })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    expect(await screen.findByRole('combobox', { name: 'Candidature' })).toHaveValue('Reçue le 1 septembre 2026')
    fireEvent.click(screen.getByRole('radio', { name: 'Guest mixes' }))
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sessions/session-1')).toHaveLength(1))
    expect(jsonBody(requestsTo('PATCH', '/api/admin/sessions/session-1')[0])).toMatchObject({ type: 'guest-mixes', takeover: null, application: null })
  })

  it("shows « - » for a takeover's application when it has none", async () => {
    mockFetch({ ...PAGE, '/api/admin/sessions/session-1': { ok: true, session: { ...SESSION, application: null } } })
    renderAt('/admin/sessions/session-1')
    expect(await screen.findByRole('heading', { level: 1, name: 'ONDES TAKEOVER' })).toBeInTheDocument()
    expect(value('Candidature')).toHaveTextContent(/^-$/)
  })

  it('changes its description and its flyer, which it can also remove, in the form', async () => {
    const withFlyer = { ...SESSION, hasFlyer: true }
    mockFetch({
      ...LOGGED_IN,
      ...COLLECTIVES,
      ...RA_EVENTS,
      '/api/admin/sessions/session-1': { ok: true, session: withFlyer },
      'PATCH /api/admin/sessions/session-1': { ok: true, session: withFlyer },
      'DELETE /api/admin/sessions/session-1/flyer': { ok: true, session: SESSION },
      'PUT /api/admin/sessions/session-1/flyer': { ok: true, session: withFlyer },
    })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    // The description its type gives it shows while it has none of its own, and can be taken as a start.
    const description = await screen.findByLabelText('Description')
    expect(description).toHaveValue('')
    expect(description).toHaveAttribute('placeholder', 'LIVE STREAMING FROM QUÉBEC CITY. SPACE OPEN TO PUBLIC')
    fireEvent.click(screen.getByRole('button', { name: 'reprendre le texte par défaut' }))
    expect(description).toHaveValue('LIVE STREAMING FROM QUÉBEC CITY. SPACE OPEN TO PUBLIC')
    expect(screen.queryByRole('button', { name: 'reprendre le texte par défaut' })).not.toBeInTheDocument()
    fireEvent.change(description, { target: { value: 'LIVE STREAMING FROM QUÉBEC CITY.\r\n\r\nSPECIAL  NIGHT ' } })
    // A synth meetup gives another one, and a session of type other none.
    fireEvent.click(screen.getByRole('radio', { name: 'Synth meetup' }))
    expect(description.getAttribute('placeholder')).toMatch(/^SYNTH MEETUPS\n\nRencontres hebdomadaires/)
    fireEvent.click(screen.getByRole('radio', { name: 'Autre' }))
    expect(description).not.toHaveAttribute('placeholder')
    expect(screen.queryByRole('button', { name: 'reprendre le texte par défaut' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: 'Takeover' }))

    // Its flyer is shown, and removed once the session is saved.
    expect(screen.getByRole('img', { name: 'Flyer actuel' })).toHaveAttribute('src', expect.stringMatching(/^\/api\/admin\/sessions\/session-1\/flyer\?v=/))
    fireEvent.click(screen.getByRole('button', { name: 'retirer le flyer' }))
    expect(screen.getByText(/Le flyer actuel sera retiré à l'enregistrement\./)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    // Its fields first, then the flyer.
    await waitFor(() => expect(requestsTo('DELETE', '/api/admin/sessions/session-1/flyer')).toHaveLength(1))
    expect(jsonBody(requestsTo('PATCH', '/api/admin/sessions/session-1')[0])).toMatchObject({ description: 'LIVE STREAMING FROM QUÉBEC CITY.\n\nSPECIAL  NIGHT' })
    expect(await screen.findByText('Pas de flyer')).toBeInTheDocument()

    // Another flyer replaces it, and is checked as soon as it's chosen.
    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    const input = await screen.findByLabelText('Flyer')
    fireEvent.change(input, { target: { files: [new File(['gif'], 'flyer.gif', { type: 'image/gif' })] } })
    expect(await screen.findByText('Le flyer doit être en JPEG, PNG ou WebP.')).toBeInTheDocument()
    const flyer = new File(['flyer'], 'flyer.png', { type: 'image/png' })
    fireEvent.change(input, { target: { files: [flyer] } })
    expect(screen.getByText(/^Facultatif\./)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(requestsTo('PUT', '/api/admin/sessions/session-1/flyer')).toHaveLength(1))
    // Only the flyer changed the second time.
    expect(requestsTo('PATCH', '/api/admin/sessions/session-1')).toHaveLength(1)
    const replaced = requestsTo('PUT', '/api/admin/sessions/session-1/flyer')[0].body as FormData
    expect(replaced.get('flyer')).toBeInstanceOf(File)
    expect((replaced.get('flyer') as File).name).toBe('flyer.png')
    expect(requestsTo('DELETE', '/api/admin/sessions/session-1/flyer')).toHaveLength(1)
  })

  it('keeps the form open when only the flyer is refused, showing the session as it was saved, and sends the flyer again', async () => {
    // With another team member's change since the form opened, of a field it doesn't change, which it then doesn't undo.
    const changed = { ...SESSION, name: 'NUIT SPÉCIALE', title: 'NUIT SPÉCIALE', description: 'Changée ailleurs.' }
    mockFetch({
      ...PAGE,
      ...COLLECTIVES,
      ...RA_EVENTS,
      'PATCH /api/admin/sessions/session-1': { ok: true, session: changed },
      'PUT /api/admin/sessions/session-1/flyer': { ok: false, error: 'The flyer is larger than 10 MB' },
    })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    fireEvent.change(await screen.findByLabelText('Nom'), { target: { value: 'NUIT SPÉCIALE' } })
    fireEvent.change(screen.getByLabelText('Flyer'), { target: { files: [new File(['flyer'], 'flyer.png', { type: 'image/png' })] } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('La session a été enregistrée, mais pas le flyer : The flyer is larger than 10 MB'))
    // The page shows the session as it was saved, under the form, which stays open.
    expect(screen.getByRole('heading', { level: 1, name: 'NUIT SPÉCIALE' })).toBeInTheDocument()
    expect(screen.getByLabelText('Nom')).toHaveValue('NUIT SPÉCIALE')

    mockFetch({
      ...PAGE,
      ...COLLECTIVES,
      ...RA_EVENTS,
      'PATCH /api/admin/sessions/session-1': { ok: true, session: changed },
      'PUT /api/admin/sessions/session-1/flyer': { ok: true, session: { ...changed, hasFlyer: true } },
    })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'modifier' })).toBeInTheDocument())
    // Its fields, saved already, aren't sent again, nor the description the form still has.
    expect(requestsTo('PATCH', '/api/admin/sessions/session-1')).toHaveLength(0)
    expect(requestsTo('PUT', '/api/admin/sessions/session-1/flyer')).toHaveLength(1)
    expect(screen.getByRole('img', { name: 'Flyer de NUIT SPÉCIALE' })).toBeInTheDocument()
  })

  it("doesn't send the flyer when the session's fields are refused", async () => {
    mockFetch({
      ...PAGE,
      ...COLLECTIVES,
      ...RA_EVENTS,
      'PATCH /api/admin/sessions/session-1': { ok: false, error: 'Another session overlaps this one', session: null, set: null },
    })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    await screen.findByRole('group', { name: 'Début' })
    fireEvent.change(dayInput('Début'), { target: { value: '2026-11-21' } })
    fireEvent.change(screen.getByLabelText('Flyer'), { target: { files: [new File(['flyer'], 'flyer.png', { type: 'image/png' })] } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("La session n'a pas pu être enregistrée : Another session overlaps this one"))
    expect(requestsTo('PUT', '/api/admin/sessions/session-1/flyer')).toHaveLength(0)
  })

  it('says so when its flyer could not be removed, keeping it and the form', async () => {
    const withFlyer = { ...SESSION, hasFlyer: true }
    mockFetch({
      ...PAGE,
      ...COLLECTIVES,
      ...RA_EVENTS,
      '/api/admin/sessions/session-1': { ok: true, session: withFlyer },
      'PATCH /api/admin/sessions/session-1': { ok: true, session: withFlyer },
      'DELETE /api/admin/sessions/session-1/flyer': { ok: false, error: 'Internal server error' },
    })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    fireEvent.click(await screen.findByRole('button', { name: 'retirer le flyer' }))
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    // Nothing else was changed, or sent.
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Le flyer n'a pas pu être enregistré : Internal server error"))
    expect(requestsTo('PATCH', '/api/admin/sessions/session-1')).toHaveLength(0)
    expect(screen.getByText(/Le flyer actuel sera retiré à l'enregistrement\./)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'annuler' }))
    expect(screen.getByRole('img', { name: 'Flyer de ONDES TAKEOVER' })).toBeInTheDocument()
  })

  it("keeps the session's event on RA when it isn't among those read from RA, and offers it until the form closes", async () => {
    const other = { ...SESSION, raEvent: { id: '1000000', url: 'https://ra.co/events/1000000' } }
    mockFetch({ ...LOGGED_IN, ...COLLECTIVES, ...RA_EVENTS, '/api/admin/sessions/session-1': { ok: true, session: other }, 'PATCH /api/admin/sessions/session-1': { ok: true, session: other } })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    const picker = await screen.findByRole('combobox', { name: 'Événement RA' })
    await waitFor(() => expect(picker).not.toHaveAttribute('placeholder', 'chargement des événements…'))
    expect(picker).toHaveValue('Événement RA n° 1000000')
    expect(screen.getByRole('link', { name: 'https://ra.co/events/1000000' })).toHaveAttribute('href', 'https://ra.co/events/1000000')
    fireEvent.click(picker)
    expect(options()).toEqual([
      'Aucun événement RA',
      'Événement RA n° 1000000',
      'ONDES TAKEOVER, sam. 5 déc. 2026n° 2300000',
      'PLUS TARD, dim. 10 janv. 2027n° 2400000',
      'HAUTE RIVE TAKEOVER, sam. 31 oct. 2026n° 6683745',
      'PLUS TÔT, mar. 1 sept. 2026n° 6683748',
    ])
    // It's found by its name and its number, like "Aucun événement RA" by its own.
    fireEvent.change(picker, { target: { value: 'événement' } })
    expect(options()).toEqual(['Aucun événement RA', 'Événement RA n° 1000000'])
    fireEvent.change(picker, { target: { value: '1000' } })
    expect(options()).toEqual(['Événement RA n° 1000000'])
    fireEvent.change(picker, { target: { value: 'https://ra.co/events/1000000' } })
    expect(options()).toEqual(['Événement RA n° 1000000'])

    // Removed, then picked again.
    fireEvent.change(picker, { target: { value: 'aucun' } })
    fireEvent.keyDown(picker, { key: 'Enter' })
    expect(picker).toHaveValue('Aucun événement RA')
    expect(screen.queryByRole('link', { name: /^https:\/\/ra\.co/ })).not.toBeInTheDocument()
    fireEvent.change(picker, { target: { value: '1000000' } })
    fireEvent.keyDown(picker, { key: 'Enter' })
    expect(picker).toHaveValue('Événement RA n° 1000000')

    // Kept, so that nothing changed, and nothing is sent.
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'modifier' })).toBeInTheDocument())
    expect(requestsTo('PATCH', '/api/admin/sessions/session-1')).toHaveLength(0)
    expect(value('Événement RA').querySelector('a')).toHaveAttribute('href', 'https://ra.co/events/1000000')
  })

  it('picks the event that a link pasted in "Événement RA" stands for once the field is left, but not one it doesn\'t offer', async () => {
    mockFetch({ ...PAGE, ...COLLECTIVES, ...RA_EVENTS, 'PATCH /api/admin/sessions/session-1': { ok: true, session: SESSION } })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    const picker = await screen.findByRole('combobox', { name: 'Événement RA' })
    await waitFor(() => expect(spaced((picker as HTMLInputElement).value)).toBe('HAUTE RIVE TAKEOVER, sam. 31 oct. 2026'))
    act(() => picker.focus())
    fireEvent.change(picker, { target: { value: 'fr.ra.co/events/2300000?utm=x' } })
    fireEvent.blur(picker)
    expect(spaced((picker as HTMLInputElement).value)).toBe('ONDES TAKEOVER, sam. 5 déc. 2026')
    expect(screen.queryByText('Choisissez un événement RA dans la liste.')).not.toBeInTheDocument()
    act(() => picker.focus())
    fireEvent.change(picker, { target: { value: 'https://ra.co/events/1000000' } })
    fireEvent.blur(picker)
    expect(await screen.findByText('Choisissez un événement RA dans la liste.')).toBeInTheDocument()
    fireEvent.keyDown(picker, { key: 'Escape' })

    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sessions/session-1')).toHaveLength(1))
    expect(jsonBody(requestsTo('PATCH', '/api/admin/sessions/session-1')[0])).toEqual({ raEvent: '2300000' })
  })

  it("keeps the session's event on RA while RA's events can't be read, which it says, and only lets it be removed", async () => {
    mockFetch({ ...PAGE, ...COLLECTIVES, [RA_EVENTS_URL]: { ok: false, error: 'The events cannot be read from RA.' }, 'PATCH /api/admin/sessions/session-1': { ok: true, session: SESSION } })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    expect(await screen.findByText("Les événements n'ont pas pu être lus sur RA : The events cannot be read from RA.")).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    const picker = screen.getByRole('combobox', { name: 'Événement RA' })
    expect(picker).toHaveValue('Événement RA n° 6683745')
    expect(screen.getByRole('link', { name: 'https://ra.co/events/6683745' })).toBeInTheDocument()
    fireEvent.click(picker)
    expect(options()).toEqual(['Aucun événement RA', 'Événement RA n° 6683745'])
    fireEvent.mouseDown(screen.getByRole('option', { name: 'Aucun événement RA' }))

    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sessions/session-1')).toHaveLength(1))
    expect(jsonBody(requestsTo('PATCH', '/api/admin/sessions/session-1')[0])).toMatchObject({ raEvent: null })
  })

  it('keeps a session that starts at the second 1:30 of the night clocks fall back where it is when its name changes', async () => {
    // 1:30 in winter time, an hour after the first 1:30, for 2 hours.
    const second = { ...SESSION, start: '2026-11-01T06:30:00.000Z', end: '2026-11-01T08:30:00.000Z', durationMinutes: 120, sets: [] }
    mockFetch({ ...LOGGED_IN, ...COLLECTIVES, ...RA_EVENTS, '/api/admin/sessions/session-1': { ok: true, session: second }, 'PATCH /api/admin/sessions/session-1': { ok: true, session: second } })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    await screen.findByRole('group', { name: 'Début' })
    expect(shownTime(timeField('Début'))).toBe('1 h 30')
    fireEvent.change(screen.getByLabelText('Nom'), { target: { value: 'AUTRE' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sessions/session-1')).toHaveLength(1))
    // Its « Quand » didn't change, so it isn't sent, and it stays at the second 1:30.
    expect(jsonBody(requestsTo('PATCH', '/api/admin/sessions/session-1')[0])).toEqual({ name: 'AUTRE' })
  })

  it('keeps a session that ends at the second 1:30 of the night clocks fall back where it ends while its end is unchanged', async () => {
    // From midnight, in summer time, to 1:30 in winter time.
    const second = { ...SESSION, start: '2026-11-01T04:00:00.000Z', end: '2026-11-01T06:30:00.000Z', durationMinutes: 150, sets: [] }
    mockFetch({ ...LOGGED_IN, ...COLLECTIVES, ...RA_EVENTS, '/api/admin/sessions/session-1': { ok: true, session: second }, 'PATCH /api/admin/sessions/session-1': { ok: true, session: second } })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    await screen.findByRole('group', { name: 'Début' })
    expect(shownTime(timeField('Fin'))).toBe('1 h 30')
    expect(lasts()).toHaveTextContent(/^Dure 2 h 30\.$/)
    // Changing only the start's time doesn't move the end.
    typeTime(timeField('Début'), '00:30')
    expect(lasts()).toHaveTextContent(/^Dure 2 h\.$/)
    typeTime(timeField('Début'), '00:00')
    // Moving the start's day moves the end's, and moving it back finds the end as it opened.
    fireEvent.change(dayInput('Début'), { target: { value: '2026-11-08' } })
    expect(dayInput('Fin')).toHaveValue('2026-11-08')
    expect(lasts()).toHaveTextContent(/^Dure 1 h 30\.$/)
    fireEvent.change(dayInput('Début'), { target: { value: '2026-11-01' } })
    expect(lasts()).toHaveTextContent(/^Dure 2 h 30\.$/)
    fireEvent.change(screen.getByLabelText('Nom'), { target: { value: 'AUTRE' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sessions/session-1')).toHaveLength(1))
    // Its start and its end are as they opened, so that only its name changed.
    expect(jsonBody(requestsTo('PATCH', '/api/admin/sessions/session-1')[0])).toEqual({ name: 'AUTRE' })
  })

  it.each([
    ['as it is', SESSION],
    // Which the API takes, though the form only shows minutes.
    ['when it starts at a second other than 0', { ...SESSION, start: '2026-11-15T02:00:30.000Z', end: '2026-11-15T06:00:30.000Z' }],
    ['without a date', { ...SESSION, start: null, end: null }],
  ])('sends nothing, and only closes the form, when the session is saved without changes, %s', async (_, session) => {
    mockFetch({ ...PAGE, ...COLLECTIVES, ...RA_EVENTS, '/api/admin/sessions/session-1': { ok: true, session } })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    await screen.findByRole('group', { name: 'Quand' })
    fireEvent.change(screen.getByLabelText('Nom'), { target: { value: '  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'modifier' })).toBeInTheDocument())
    expect(requestsTo('PATCH', '/api/admin/sessions/session-1')).toHaveLength(0)
    expect(screen.queryByText(/^Modifiée par/)).not.toBeInTheDocument()
  })

  it('sends its start and its duration together when only its end changes', async () => {
    mockFetch({ ...PAGE, ...COLLECTIVES, ...RA_EVENTS, 'PATCH /api/admin/sessions/session-1': { ok: true, session: SESSION } })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    await screen.findByRole('group', { name: 'Début' })
    typeTime(timeField('Fin'), '02:00')
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sessions/session-1')).toHaveLength(1))
    expect(jsonBody(requestsTo('PATCH', '/api/admin/sessions/session-1')[0])).toEqual({ start: '2026-11-14T21:00-05:00', durationMinutes: 300 })
  })

  it.each([
    ['as it opened', () => {}, []],
    ['with another field changed', () => fireEvent.change(screen.getByLabelText('Nom'), { target: { value: 'NUIT SPÉCIALE' } }), [{ name: 'NUIT SPÉCIALE' }]],
  ])("doesn't undo another team member's change that its status shows since its form opened, when it's saved %s", async (_, change, sent) => {
    // Another team member changed its description and its end meanwhile, which its status's answer shows.
    const changed: Session = { ...SESSION, status: 'done', description: 'Changée ailleurs.', effectiveDescription: 'Changée ailleurs.', end: '2026-11-15T07:00:00.000Z', durationMinutes: 300 }
    mockFetch({
      ...PAGE,
      ...COLLECTIVES,
      ...RA_EVENTS,
      'PUT /api/admin/sessions/session-1/status': { ok: true, session: changed },
      'PATCH /api/admin/sessions/session-1': { ok: true, session: changed },
    })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    await screen.findByRole('group', { name: 'Quand' })
    vi.spyOn(window, 'confirm').mockReturnValueOnce(true)
    const played = within(screen.getByRole('group', { name: 'Statut' })).getByRole('button', { name: 'jouée' })
    fireEvent.click(played)
    await waitFor(() => expect(played).toHaveAttribute('aria-pressed', 'true'))
    change()
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'modifier' })).toBeInTheDocument())
    expect(requestsTo('PATCH', '/api/admin/sessions/session-1').map(jsonBody)).toEqual(sent)
    expect(screen.getByText('Changée ailleurs.')).toBeInTheDocument()
  })

  it("starts its form from the session as it was when it opened, even when its status changes while the form's lists load", async () => {
    // Another team member changed its description meanwhile, which its status's answer shows.
    const changed: Session = { ...SESSION, status: 'done', description: 'Changée ailleurs.', effectiveDescription: 'Changée ailleurs.' }
    const collectives = held()
    mockFetch({ ...PAGE, ...COLLECTIVES, ...RA_EVENTS, '/api/admin/collectives': collectives.body, 'PUT /api/admin/sessions/session-1/status': { ok: true, session: changed } })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    vi.spyOn(window, 'confirm').mockReturnValueOnce(true)
    const played = within(screen.getByRole('group', { name: 'Statut' })).getByRole('button', { name: 'jouée' })
    fireEvent.click(played)
    await waitFor(() => expect(played).toHaveAttribute('aria-pressed', 'true'))
    await collectives.answer({ ok: true, collectives: [ONDES] })
    await screen.findByRole('group', { name: 'Quand' })
    expect(screen.getByLabelText('Description')).toHaveValue('')
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'modifier' })).toBeInTheDocument())
    expect(requestsTo('PATCH', '/api/admin/sessions/session-1')).toHaveLength(0)
  })

  it('goes through the years a date field gives as a year is typed, saying what is wrong', async () => {
    mockFetch({ ...PAGE, ...COLLECTIVES, ...RA_EVENTS })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    await screen.findByRole('group', { name: 'Début' })
    fireEvent.change(dayInput('Fin'), { target: { value: '0002-11-15' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    expect(await screen.findByText('La fin doit être après le début.')).toBeInTheDocument()
    fireEvent.change(dayInput('Fin'), { target: { value: '2026-11-15' } })
    fireEvent.change(dayInput('Début'), { target: { value: '0002-11-14' } })
    expect(await screen.findByText('Une session a lieu entre les années 2000 et 2999.')).toBeInTheDocument()
    expect(dayInput('Fin')).toHaveValue('0002-11-15')
    expect(requestsTo('PATCH', '/api/admin/sessions/session-1')).toHaveLength(0)
  })

  it('moves an overnight session to another day, its end with it, and back', async () => {
    mockFetch({ ...PAGE, ...COLLECTIVES, ...RA_EVENTS, 'PATCH /api/admin/sessions/session-1': { ok: true, session: SESSION } })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    await screen.findByRole('group', { name: 'Début' })
    fireEvent.change(dayInput('Début'), { target: { value: '2026-11-21' } })
    expect(dayInput('Fin')).toHaveValue('2026-11-22')
    fireEvent.change(dayInput('Début'), { target: { value: '2026-11-14' } })
    expect(dayInput('Fin')).toHaveValue('2026-11-15')
    expect(lasts()).toHaveTextContent(/^Dure 4 h\.$/)
    fireEvent.change(dayInput('Début'), { target: { value: '2026-11-21' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sessions/session-1')).toHaveLength(1))
    // Its « Quand » counts as one field, sent whole, its duration included.
    expect(jsonBody(requestsTo('PATCH', '/api/admin/sessions/session-1')[0])).toEqual({ start: '2026-11-21T21:00-05:00', durationMinutes: 240 })
  })

  it("moves an overnight session into one of the programmation's time slots, on its start's day, which shows as picked", async () => {
    mockFetch({ ...PAGE, ...COLLECTIVES, ...RA_EVENTS, 'PATCH /api/admin/sessions/session-1': { ok: true, session: SESSION } })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    await screen.findByRole('group', { name: 'Début' })
    const slots = within(screen.getByRole('group', { name: 'Plages horaires' })).getAllByRole('button')
    expect(slots.map((button) => button.textContent)).toEqual(['11 h – 15 h', '13 h – 17 h', '18 h – 22 h'])
    expect(slots.filter((button) => button.getAttribute('aria-pressed') === 'true')).toEqual([])
    fireEvent.click(slot('18 h – 22 h'))
    expect(slot('18 h – 22 h')).toHaveAttribute('aria-pressed', 'true')
    expect(shownTime(timeField('Début'))).toBe('18 h 00')
    expect(dayInput('Fin')).toHaveValue('2026-11-14')
    expect(shownTime(timeField('Fin'))).toBe('22 h 00')
    expect(lasts()).toHaveTextContent(/^Dure 4 h\.$/)
    // The times can still be changed, and the slot then isn't picked anymore.
    typeTime(timeField('Fin'), '23:00')
    expect(slot('18 h – 22 h')).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(slot('18 h – 22 h'))
    // Picking a slot doesn't send the form.
    expect(requestsTo('PATCH', '/api/admin/sessions/session-1')).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sessions/session-1')).toHaveLength(1))
    expect(jsonBody(requestsTo('PATCH', '/api/admin/sessions/session-1')[0])).toMatchObject({ start: '2026-11-14T18:00-05:00', durationMinutes: 240 })
  })

  it('says when its sets add up to more than the session, cancelled ones included, and no longer once one is deleted', async () => {
    // Until 23:00, with sets of 2 h 15, a cancelled one included, and one whose duration isn't known.
    const [first, , cancelled] = SESSION.sets
    const crowded: Session = {
      ...SESSION,
      end: '2026-11-15T04:00:00.000Z',
      durationMinutes: 120,
      sets: [
        first,
        studioSet('set-4', { performers: [{ id: 'artist-4', name: 'Dune' }], durationMinutes: 45 }),
        { ...cancelled, durationMinutes: 30 },
        studioSet('set-5', { performers: [{ id: 'artist-5', name: 'Écume' }] }),
      ],
    }
    const withoutDune = { ...crowded, sets: crowded.sets.filter((set) => set.id !== 'set-4') }
    mockFetch({ ...LOGGED_IN, '/api/admin/sessions/session-1': { ok: true, session: crowded }, 'DELETE /api/admin/sets/set-4': { ok: true, session: withoutDune } })
    renderAt('/admin/sessions/session-1')

    await screen.findByRole('table', { name: 'Sets' })
    expect(tooLong()).toBe('\u26a0\ufe0e Les sets durent 2 h 15, plus que la session (2 h).')
    const warning = screen.getByText(/Les sets durent /)
    expect(warning).toHaveAttribute('role', 'status')
    expect(warning).toHaveClass('admin-warning')
    expect(rows(setsTable()).map((row) => row[0])).toEqual(['1 h', '45 min', '30 min', 'à déterminer'])

    // Without Dune's set, as the server then has the session.
    vi.spyOn(window, 'confirm').mockReturnValueOnce(true)
    fireEvent.click(screen.getByRole('button', { name: 'supprimer : Set de Dune' }))
    await waitFor(() => expect(rows(setsTable())).toHaveLength(3))
    expect(tooLong()).toBeNull()
  })

  it('says nothing of its sets when they add up to no more than the session', async () => {
    mockFetch(PAGE)
    renderAt('/admin/sessions/session-1')
    await screen.findByRole('table', { name: 'Sets' })
    expect(tooLong()).toBeNull()
  })

  // Holds back the answers to the requests that save a set's place, which are still made, until what this returns is
  // called.
  function holdMoves() {
    const answered = vi.mocked(fetch).getMockImplementation()!
    let release = () => {}
    const released = new Promise<void>((resolve) => (release = resolve))
    vi.mocked(fetch).mockImplementation(async (input, options) => {
      const response = answered(input, options)
      if ((input instanceof Request ? input.url : String(input)).endsWith('/position')) await released
      return response
    })
    return release
  }

  it("moves a set where it's dropped, showing it there while it's saved, with a request per drop, its handle keeping the focus", async () => {
    const [first, cyan, cancelled] = SESSION.sets
    const session = (...sets: StudioSet[]): Session => ({ ...SESSION, sets })
    mockFetch({
      ...LOGGED_IN,
      '/api/admin/sessions/session-1': { ok: true, session: session(first, cyan, cancelled) },
      // As the server then has the session, the status of the set of Cyan changed by another team member meanwhile.
      'PUT /api/admin/sets/set-1/position': { ok: true, session: session({ ...cyan, status: 'cancelled' }, cancelled, first) },
    })
    const answer = holdMoves()
    renderAt('/admin/sessions/session-1')

    await screen.findByRole('table', { name: 'Sets' })
    const handle = screen.getByRole('button', { name: 'réordonner : Set de Aurore et Brume' })
    expect(handle).not.toHaveAttribute('aria-disabled')
    // Put back with Escape, which sends nothing.
    await moveWithKeyboard(handle, 1, { cancel: true })
    expect(rows(setsTable()).map((row) => row[1])).toEqual(['Aurore, Brume', 'Cyan', '-'])

    // Moved down two places, to the end, where it shows while that's saved, with a single request. Its handle keeps the
    // focus, greyed out, like the others, and the sets' other controls can't be used, until it's saved.
    await moveWithKeyboard(handle, 2)
    expect(rows(setsTable()).map((row) => row[1])).toEqual(['Cyan', '-', 'Aurore, Brume'])
    expect(requestsTo('PUT', '/api/admin/sets/set-1/position').map(jsonBody)).toEqual([{ position: 2 }])
    expect(requestsTo('PUT', '/api/admin/sets/set-2/position')).toHaveLength(0)
    expect(handle).toHaveFocus()
    for (const each of screen.getAllByRole('button', { name: /^réordonner : / })) expect(each).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('combobox', { name: 'Statut : Set de Cyan' })).toBeDisabled()
    expectBusy(screen.getByRole('button', { name: 'supprimer : Set de Cyan' }))
    // Picking it up again does nothing.
    await moveWithKeyboard(handle, -1)
    expect(rows(setsTable()).map((row) => row[1])).toEqual(['Cyan', '-', 'Aurore, Brume'])
    expect(requestsTo('PUT', '/api/admin/sets/set-1/position')).toHaveLength(1)

    answer()
    await waitFor(() => expect(handle).not.toHaveAttribute('aria-disabled'))
    expect(rows(setsTable()).map((row) => [row[1], row[5]])).toEqual([
      ['Cyan', 'annulé'],
      ['-', 'annulé'],
      ['Aurore, Brume', 'planifié'],
    ])
    expect(handle).toHaveFocus()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it("puts a set back where it was when its place can't be saved, saying why, its handle keeping the focus", async () => {
    mockFetch({ ...PAGE, 'PUT /api/admin/sets/set-1/position': { ok: false, error: 'Boom' }, 'PUT /api/admin/sets/set-3/position': { ok: false, error: 'Boom' } })
    renderAt('/admin/sessions/session-1')

    await screen.findByRole('table', { name: 'Sets' })
    const handle = screen.getByRole('button', { name: 'réordonner : Set de Aurore et Brume' })
    await moveWithKeyboard(handle, 1)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/^Le set « Set de Aurore et Brume » n'a pas pu être déplacé : Boom$/)
    expect(alert.compareDocumentPosition(setsTable()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(rows(setsTable()).map((row) => row[1])).toEqual(['Aurore, Brume', 'Cyan', '-'])
    expect(requestsTo('PUT', '/api/admin/sets/set-1/position').map(jsonBody)).toEqual([{ position: 1 }])
    expect(handle).not.toHaveAttribute('aria-disabled')
    expect(handle).toHaveFocus()

    // Moved up, to the start, then put back at the end, which puts its row back in the page.
    const last = screen.getByRole('button', { name: 'réordonner : Set' })
    await moveWithKeyboard(last, -2)
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/^Le set « Set » n'a pas pu être déplacé : Boom$/))
    expect(rows(setsTable()).map((row) => row[1])).toEqual(['Aurore, Brume', 'Cyan', '-'])
    expect(requestsTo('PUT', '/api/admin/sets/set-3/position').map(jsonBody)).toEqual([{ position: 0 }])
    expect(last).toHaveFocus()
  })

  it("doesn't put a set back over what the server answered for another change while its place was saved", async () => {
    const [first, cyan, cancelled] = SESSION.sets
    const changed = { ...SESSION, sets: [first, { ...cyan, durationMinutes: 45 }, cancelled] }
    mockFetch({ ...PAGE, ...ARTISTS, 'PUT /api/admin/sets/set-1/position': { ok: false, error: 'Boom' }, 'PATCH /api/admin/sets/set-2': { ok: true, session: changed } })
    const answer = holdMoves()
    renderAt('/admin/sessions/session-1')

    await screen.findByRole('table', { name: 'Sets' })
    await moveWithKeyboard(screen.getByRole('button', { name: 'réordonner : Set de Aurore et Brume' }), 1)
    // The set of Cyan saved from its form meanwhile.
    fireEvent.click(screen.getByRole('button', { name: 'modifier : Set de Cyan' }))
    await screen.findByRole('heading', { name: 'Set de Cyan' })
    const duration = within(screen.getByRole('group', { name: 'Durée' }))
    fireEvent.change(duration.getByLabelText('heures'), { target: { value: '0' } })
    fireEvent.change(duration.getByLabelText('minutes'), { target: { value: '45' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(rows(setsTable()).map((row) => row.slice(0, 2))).toEqual([['1 h', 'Aurore, Brume'], ['45 min', 'Cyan'], ['1 h', '-']]))

    answer()
    expect(await screen.findByRole('alert')).toHaveTextContent(/n'a pas pu être déplacé : Boom$/)
    expect(rows(setsTable()).map((row) => row.slice(0, 2))).toEqual([['1 h', 'Aurore, Brume'], ['45 min', 'Cyan'], ['1 h', '-']])
  })

  it("has one form open at a time, the session's or a set's", async () => {
    mockFetch({ ...PAGE, ...COLLECTIVES, ...RA_EVENTS, ...ARTISTS })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    expect(await screen.findByLabelText('Nom')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'ajouter un set' }))
    expect(await screen.findByRole('heading', { name: 'Nouveau set' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Nom')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'modifier : Set de Cyan' }))
    expect(await screen.findByRole('heading', { level: 3, name: 'Set de Cyan' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Nouveau set' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'annuler' }))
    expect(screen.queryByRole('heading', { level: 3 })).not.toBeInTheDocument()
  })

  it('shows the notes under the status and the announcement, as they were written, and who last changed them, or only « ajouter une note »', async () => {
    const noted = { ...SESSION, notes: 'Prévoir le modulaire.\nDeux micros.', notesUpdatedBy: 'other@example.com', notesUpdatedAt: '2026-10-06T16:00:00.000Z' }
    mockFetch({ ...PAGE, '/api/admin/sessions/session-1': { ok: true, session: noted } })
    const { unmount } = renderAt('/admin/sessions/session-1')

    const notes = await screen.findByText(/^Prévoir le modulaire\./)
    expect(notes.textContent).toBe('Prévoir le modulaire.\nDeux micros.')
    expect(notes).toHaveClass('admin-text')
    expect(screen.getByText(/^Notes modifiées par/)).toHaveTextContent(/^Notes modifiées par other@example.com le 6 octobre 2026 .* modifier$/)
    expect(screen.getByRole('button', { name: 'modifier les notes' })).toHaveTextContent(/^modifier$/)
    expect(screen.queryByRole('button', { name: 'ajouter une note' })).not.toBeInTheDocument()
    // After the announcement, before the session's details.
    expect(screen.getByRole('group', { name: 'Annonce' }).compareDocumentPosition(notes)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(screen.getByRole('heading', { level: 2, name: 'Session' }).compareDocumentPosition(notes)).toBe(Node.DOCUMENT_POSITION_PRECEDING)
    unmount()

    mockFetch(PAGE)
    renderAt('/admin/sessions/session-1')
    expect(await screen.findByRole('button', { name: 'ajouter une note' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'modifier les notes' })).not.toBeInTheDocument()
    expect(screen.queryByText(/modifiées par/)).not.toBeInTheDocument()
  })

  it('adds notes in their place, then gives the focus to « modifier », which replaces « ajouter une note », without saying the session changed', async () => {
    const noted = { ...SESSION, notes: 'Deux micros.', notesUpdatedBy: 'other@example.com', notesUpdatedAt: '2026-10-06T16:00:00.000Z' }
    mockFetch({ ...PAGE, 'PUT /api/admin/sessions/session-1/notes': { ok: true, session: noted } })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'ajouter une note' }))
    const field = screen.getByRole('textbox', { name: 'Notes' })
    expect(field).toHaveValue('')
    expect(field).toHaveFocus()
    fireEvent.change(field, { target: { value: 'Deux micros.' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(screen.getByText('Deux micros.')).toBeInTheDocument())
    expect(jsonBody(requestsTo('PUT', '/api/admin/sessions/session-1/notes')[0])).toEqual({ notes: 'Deux micros.' })
    expect(screen.queryByRole('textbox', { name: 'Notes' })).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'modifier les notes' })).toHaveFocus())
    expect(screen.getByText(/^Notes modifiées par/)).toHaveTextContent(/^Notes modifiées par other@example.com le 6 octobre 2026/)
    expect(screen.queryByText(/^Modifiée par/)).not.toBeInTheDocument()
  })

  it('opens the notes with the cursor at their end, since they are added to', async () => {
    const notes = 'Prévoir le modulaire.\nDeux micros.'
    mockFetch({ ...PAGE, '/api/admin/sessions/session-1': { ok: true, session: { ...SESSION, notes } } })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier les notes' }))
    const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Notes' })
    expect(field).toHaveFocus()
    expect([field.selectionStart, field.selectionEnd]).toEqual([notes.length, notes.length])
  })

  it('removes the notes, and gives the focus to « ajouter une note », which replaces « modifier »', async () => {
    const noted = { ...SESSION, notes: 'Deux micros.', notesUpdatedBy: 'other@example.com', notesUpdatedAt: '2026-10-06T16:00:00.000Z' }
    mockFetch({
      ...PAGE,
      '/api/admin/sessions/session-1': { ok: true, session: noted },
      'PUT /api/admin/sessions/session-1/notes': { ok: true, session: { ...noted, notes: '' } },
    })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier les notes' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Notes' }), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'ajouter une note' })).toHaveFocus())
    expect(screen.queryByText('Deux micros.')).not.toBeInTheDocument()
    expect(screen.queryByText(/modifiées par/)).not.toBeInTheDocument()
  })

  it('says why the notes could not be saved, and keeps the field as it is', async () => {
    mockFetch({ ...PAGE, 'PUT /api/admin/sessions/session-1/notes': { ok: false, error: 'No such session' } })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'ajouter une note' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Notes' }), { target: { value: 'Deux micros.' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Les notes n'ont pas pu être enregistrées : No such session"))
    expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveValue('Deux micros.')
  })

  it('saves the notes while the announcement is saved, and keeps both once both are', async () => {
    const announcing = held()
    const noted = { ...SESSION, notes: 'Deux micros.', notesUpdatedBy: 'admin@example.com', notesUpdatedAt: '2026-10-06T16:00:00.000Z' }
    mockFetch({
      ...PAGE,
      'PUT /api/admin/sessions/session-1/announced': announcing.body,
      'PUT /api/admin/sessions/session-1/notes': { ok: true, session: noted },
    })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(within(await screen.findByRole('group', { name: 'Annonce' })).getByRole('button', { name: 'annoncée' }))
    fireEvent.click(screen.getByRole('button', { name: 'ajouter une note' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Notes' }), { target: { value: 'Deux micros.' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(screen.getByText('Deux micros.')).toBeInTheDocument())

    // The announcement's response, which the server made before the notes were saved, doesn't put back the notes it had.
    await announcing.answer({ ok: true, session: { ...SESSION, announced: true } })
    expect(within(screen.getByRole('group', { name: 'Annonce' })).getByRole('button', { name: 'annoncée' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('Deux micros.')).toBeInTheDocument()
  })

  it("closes the notes when the session or a set is changed, and the other way around, losing what wasn't saved, since only one form is open at a time", async () => {
    mockFetch({ ...PAGE, ...COLLECTIVES, ...RA_EVENTS, ...ARTISTS })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'ajouter une note' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Notes' }), { target: { value: 'Deux micros.' } })
    fireEvent.click(screen.getByRole('button', { name: 'modifier' }))
    expect(await screen.findByLabelText('Nom')).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Notes' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'ajouter une note' }))
    expect(screen.queryByLabelText('Nom')).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveValue('')
    fireEvent.click(screen.getByRole('button', { name: 'modifier : Set de Cyan' }))
    expect(await screen.findByRole('heading', { level: 3, name: 'Set de Cyan' })).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Notes' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'ajouter une note' }))
    expect(screen.queryByRole('heading', { level: 3, name: 'Set de Cyan' })).not.toBeInTheDocument()
  })

  it("keeps the session's form open when the notes' save answers after it opened, and gives the focus back to the notes only when they're closed", async () => {
    const saved = held()
    const noted = { ...SESSION, notes: 'Deux micros.', notesUpdatedBy: 'admin@example.com', notesUpdatedAt: '2026-10-06T16:00:00.000Z' }
    mockFetch({ ...PAGE, ...COLLECTIVES, ...RA_EVENTS, 'PUT /api/admin/sessions/session-1/notes': saved.body })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'ajouter une note' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Notes' }), { target: { value: 'Deux micros.' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    const modify = screen.getByRole('button', { name: 'modifier' })
    modify.focus()
    fireEvent.click(modify)
    expect(await screen.findByLabelText('Nom')).toBeInTheDocument()
    await saved.answer({ ok: true, session: noted })
    expect(screen.getByText('Deux micros.')).toBeInTheDocument()
    expect(screen.getByLabelText('Nom')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'modifier les notes' })).not.toHaveFocus()

    fireEvent.click(screen.getByRole('button', { name: 'modifier les notes' }))
    expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: 'annuler' }))
    expect(screen.getByRole('button', { name: 'modifier les notes' })).toHaveFocus()
  })

  it("closes a new set's form once the session is cancelled, since it can't be added to anymore", async () => {
    const cancelled = { ...SESSION, status: 'cancelled' as const, sets: SESSION.sets.map((set) => ({ ...set, status: 'cancelled' as const })) }
    mockFetch({ ...PAGE, ...ARTISTS, 'PUT /api/admin/sessions/session-1/status': { ok: true, session: cancelled } })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'ajouter un set' }))
    expect(await screen.findByRole('heading', { name: 'Nouveau set' })).toBeInTheDocument()
    vi.spyOn(window, 'confirm').mockReturnValueOnce(true)
    fireEvent.click(within(screen.getByRole('group', { name: 'Statut' })).getByRole('button', { name: 'annulée' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Nouveau set' })).not.toBeInTheDocument())
  })

  it("gives a session without a date a day and a start, its end filled in from its duration", async () => {
    const dated = { ...UNDATED, start: '2026-11-15T02:00:00.000Z', end: '2026-11-15T05:00:00.000Z' }
    mockFetch({ ...LOGGED_IN, ...COLLECTIVES, ...RA_EVENTS, '/api/admin/sessions/session-2': { ok: true, session: UNDATED }, 'PATCH /api/admin/sessions/session-2': { ok: true, session: dated } })
    renderAt('/admin/sessions/session-2')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    expect(await screen.findByLabelText('date à déterminer')).toBeChecked()
    expect(within(screen.getByRole('group', { name: 'Durée' })).getByLabelText('heures')).toHaveValue(3)
    fireEvent.click(screen.getByLabelText('date à déterminer'))
    // Once the start has its day and its time, the end is filled in, both its day and its time.
    fireEvent.change(dayInput('Début'), { target: { value: '2026-11-14' } })
    expect(dayInput('Fin')).toHaveValue('2026-11-14')
    expect(shownTime(timeField('Fin'))).toBe('–– h ––')
    typeTime(timeField('Début'), '21:00')
    expect(dayInput('Fin')).toHaveValue('2026-11-15')
    expect(shownTime(timeField('Fin'))).toBe('0 h 00')
    expect(lasts()).toHaveTextContent(/^Dure 3 h\.$/)
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sessions/session-2')).toHaveLength(1))
    // Its « Quand », whole, though its duration is the same.
    expect(jsonBody(requestsTo('PATCH', '/api/admin/sessions/session-2')[0])).toEqual({ start: '2026-11-14T21:00-05:00', durationMinutes: 180 })
    expect(await screen.findByText('samedi 14 novembre 2026, de 21 h à 0 h le lendemain')).toBeInTheDocument()
  })

  it('deletes the session once confirmed, and goes back to the list', async () => {
    mockFetch({ ...PAGE, 'DELETE /api/admin/sessions/session-1': { ok: true }, '/api/admin/sessions': { ok: true, sessions: [] } })
    const page = renderAt('/admin/sessions/session-1')

    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    fireEvent.click(await screen.findByRole('button', { name: 'supprimer la session' }))
    expect(requestsTo('DELETE', '/api/admin/sessions/session-1')).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'supprimer la session' }))
    // Saying that its event on RA stays.
    expect(confirm).toHaveBeenLastCalledWith("L'événement sur RA ne sera pas modifié.\nSupprimer définitivement cette session et ses 3 sets ?")
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/sessions$/))
    page.unmount()

    // Without an event on RA, only the question.
    mockFetch({ ...LOGGED_IN, '/api/admin/sessions/session-2': { ok: true, session: UNDATED } })
    renderAt('/admin/sessions/session-2')
    confirm.mockReturnValueOnce(false)
    fireEvent.click(await screen.findByRole('button', { name: 'supprimer la session' }))
    expect(confirm).toHaveBeenLastCalledWith('Supprimer définitivement cette session et ses 2 sets ?')
    expect(requestsTo('DELETE', '/api/admin/sessions/session-2')).toHaveLength(0)
  })

  it("lets residents change the sessions they're among the assignees of, their flyer and their sets, but not delete them, nor change their assignees", async () => {
    const assignees = [
      { id: 'resident-id', email: 'resident@example.com' },
      { id: 'staff-id', email: 'staff@example.com' },
    ]
    const mine = { ...SESSION, hasFlyer: true, assignees }
    mockFetch({
      ...PAGE,
      ...COLLECTIVES,
      ...RA_EVENTS,
      '/api/admin/me': loggedInAs('resident'),
      '/api/admin/team-members': {
        ok: true,
        total: 2,
        teamMembers: [
          { ...ADMINS[0], id: 'resident-id', email: 'resident@example.com', role: 'resident' },
          { ...ADMINS[0], id: 'staff-id', email: 'staff@example.com', role: 'staff' },
        ],
      },
      '/api/admin/sessions/session-1': { ok: true, session: mine },
      'DELETE /api/admin/sessions/session-1/flyer': { ok: true, session: { ...mine, hasFlyer: false } },
      'DELETE /api/admin/sets/set-1': { ok: true, session: { ...mine, sets: mine.sets.filter(({ id }) => id !== 'set-1') } },
      '/api/admin/sessions': { ok: true, sessions: [] },
    })
    renderAt('/admin/sessions/session-1')

    const set = 'Set de Aurore et Brume'
    for (const name of ['planifiée', 'non annoncée', 'ajouter une note', 'ajouter un set', `déplacer : ${set}`, `modifier : ${set}`, `supprimer : ${set}`]) {
      expectUsable(await screen.findByRole('button', { name }))
    }
    expectUsable(screen.getByRole('button', { name: `réordonner : ${set}` }))
    expectUnavailable(screen.getByRole('button', { name: 'supprimer la session' }), 'Les résidents ne peuvent pas supprimer une session.')

    expect(value('Responsables')).toHaveTextContent(/^resident@example.com \(vous\), staff@example.com$/)
    fireEvent.click(screen.getByRole('button', { name: 'modifier' }))
    // Its assignees are only shown.
    const cant = "Les résidents ne peuvent pas changer les responsables d'une session."
    expectUnavailable(await screen.findByRole('combobox', { name: 'Ajouter un responsable' }), cant)
    const assigned = screen.getByRole('group', { name: 'Responsables' })
    for (const name of ['retirer resident@example.com (vous)', 'retirer staff@example.com']) expectUnavailable(await within(assigned).findByRole('button', { name }), cant)
    const removeFlyer = await screen.findByRole('button', { name: 'retirer le flyer' })
    expectUsable(removeFlyer)
    fireEvent.click(removeFlyer)
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(requestsTo('DELETE', '/api/admin/sessions/session-1/flyer')).toHaveLength(1))
    expect(requestsTo('PATCH', '/api/admin/sessions/session-1')).toEqual([])

    vi.spyOn(window, 'confirm').mockReturnValueOnce(true)
    fireEvent.click(screen.getByRole('button', { name: `supprimer : ${set}` }))
    await waitFor(() => expect(screen.queryByRole('button', { name: `supprimer : ${set}` })).toBeNull())
    expect(requestsTo('DELETE', '/api/admin/sets/set-1')).toHaveLength(1)
  })

  it("greys out for residents what changes a session that isn't theirs, saying why, without saying it otherwise", async () => {
    const theirs = { ...SESSION, raEvent: null, assignees: [{ id: 'staff-id', email: 'staff@example.com' }] }
    mockFetch({ ...PAGE, ...RA_EVENTS, '/api/admin/me': loggedInAs('resident'), '/api/admin/sessions/session-1': { ok: true, session: theirs } })
    // Not even from an application.
    renderAt('/admin/sessions/session-1?application=application-2')

    const why = 'Les résidents ne peuvent modifier que les sessions qui leur sont attribuées.'
    for (const name of ['planifiée', 'jouée', 'annulée', 'non annoncée', 'annoncée', 'ajouter une note', 'modifier', 'Publier sur RA', 'ajouter un set']) {
      expectUnavailable(await screen.findByRole('button', { name }), why)
    }
    for (const set of ['Set de Aurore et Brume', 'Set de Cyan']) {
      for (const name of [`réordonner : ${set}`, `déplacer : ${set}`, `modifier : ${set}`, `supprimer : ${set}`]) {
        expectUnavailable(screen.getByRole('button', { name }), why)
      }
      expectUnavailable(screen.getByRole('combobox', { name: `Statut : ${set}` }), why)
    }
    expectUnavailable(screen.getByRole('button', { name: 'supprimer la session' }), 'Les résidents ne peuvent pas supprimer une session.')
    expect(screen.queryByRole('heading', { name: /Nouveau set/ })).toBeNull()
    expect(document.body).not.toHaveTextContent(/attribuée\./)

    fireEvent.click(screen.getByRole('button', { name: 'modifier' }))
    fireEvent.click(screen.getByRole('button', { name: 'déplacer : Set de Aurore et Brume' }))
    expect(screen.queryByRole('button', { name: 'enregistrer' })).toBeNull()
    expect(screen.queryByRole('combobox', { name: 'Session' })).toBeNull()
  })

  it("lets staff change a session that isn't theirs, and delete it and its sets", async () => {
    const others = { ...SESSION, raEvent: null, assignees: [{ id: 'resident-id', email: 'resident@example.com' }] }
    mockFetch({ ...PAGE, ...RA_EVENTS, '/api/admin/me': loggedInAs('staff'), '/api/admin/sessions/session-1': { ok: true, session: others } })
    renderAt('/admin/sessions/session-1')

    for (const name of ['planifiée', 'jouée', 'annulée', 'non annoncée', 'annoncée', 'ajouter une note', 'modifier', 'ajouter un set']) {
      expectUsable(await screen.findByRole('button', { name }))
    }
    // Only for the rules.
    expectUnavailable(screen.getByRole('button', { name: 'Publier sur RA' }), 'La session est terminée.')
    for (const set of ['Set de Aurore et Brume', 'Set de Cyan']) {
      for (const name of [`réordonner : ${set}`, `déplacer : ${set}`, `modifier : ${set}`, `supprimer : ${set}`]) expectUsable(screen.getByRole('button', { name }))
      expectUsable(screen.getByRole('combobox', { name: `Statut : ${set}` }))
    }
    expectUsable(screen.getByRole('button', { name: 'supprimer la session' }))
  })

  it.each([[], [{ id: 'staff-id', email: 'staff@example.com' }]])("doesn't let residents take a session, with or without assignees: %j", async (...assignees) => {
    mockFetch({ ...PAGE, ...RA_EVENTS, '/api/admin/me': loggedInAs('resident'), '/api/admin/sessions/session-1': { ok: true, session: { ...SESSION, assignees } } })
    renderAt('/admin/sessions/session-1')
    expectUnavailable(await screen.findByRole('button', { name: "m'attribuer" }), "Les résidents ne peuvent pas changer les responsables d'une session.")
    fireEvent.click(screen.getByRole('button', { name: "m'attribuer" }))
    expect(requestsTo('PATCH', '/api/admin/sessions/session-1')).toEqual([])
  })

  it('says when the session could not be loaded', async () => {
    mockFetch({ ...LOGGED_IN, '/api/admin/sessions/session-1': { ok: false, error: 'No such session' } })
    renderAt('/admin/sessions/session-1')
    expect(await screen.findByRole('alert')).toHaveTextContent("La session n'a pas pu être chargée : No such session")
  })
})

describe('Going through the list from a session’s page', () => {
  // A session that's still planned, though it's past, and isn't announced. The planned ones, the soonest first, are then
  // this one, ONDES TAKEOVER (session-1), and GUEST MIXES, without a date (session-2).
  const PAST: Session = { ...SESSION, id: 'session-5', start: '2026-01-11T01:00:00.000Z', end: '2026-01-11T02:00:00.000Z', durationMinutes: 60, sets: [] }
  const ALL = [...SESSIONS, PAST]

  // The list, as `listed`, and each of its sessions' pages.
  function pages(listed = ALL) {
    return {
      ...PAGE,
      '/api/admin/sessions': { ok: true, sessions: listed },
      ...Object.fromEntries(listed.map((each) => [`/api/admin/sessions/${each.id}`, { ok: true, session: each }])),
    }
  }
  // Where the session is in the list, as it's shown, e.g. "2 / 3".
  const POSITION = /^\d+ \/ \d+$/
  const position = () => screen.findByText(POSITION)
  const href = (name: string) => screen.getByRole('link', { name }).getAttribute('href')
  const title = (name: string) => waitFor(() => expect(screen.getByRole('heading', { level: 1, name })).toBeInTheDocument())

  it('is where the links of the list lead, which keep its status, even for the default view, whether its sessions are announced, its search and its order', async () => {
    mockFetch(pages())
    renderAt('/admin/sessions')

    expect(await screen.findByRole('link', { name: named('sam. 14 nov. 2026') })).toHaveAttribute('href', '/admin/sessions/session-1?status=planned')
    fireEvent.click(screen.getByRole('button', { name: /^non annoncées/ }))
    fireEvent.change(screen.getByRole('searchbox', { name: 'Rechercher' }), { target: { value: 'ondes' } })
    fireEvent.click(screen.getByRole('button', { name: 'Nom' }))
    await waitFor(() =>
      expect(screen.getByRole('link', { name: named('sam. 14 nov. 2026') })).toHaveAttribute(
        'href',
        '/admin/sessions/session-1?status=planned&announced=false&search=ondes&sort=name&order=asc',
      ),
    )
  })

  it('goes from one session to the next, keeping the list’s parameters, and the focus on the arrows', async () => {
    mockFetch(pages())
    renderAt('/admin/sessions/session-1?status=planned')

    expect(await position()).toHaveTextContent('2 / 3')
    // Read as "2 sur 3", which also describes the arrows.
    expect(screen.getByText('2 sur 3')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'suivante →' })).toHaveAccessibleDescription('2 sur 3')
    expect(href('← précédente')).toBe('/admin/sessions/session-5?status=planned')
    expect(href('suivante →')).toBe('/admin/sessions/session-2?status=planned')
    expect(href('← sessions')).toBe('/admin/sessions?status=planned')

    fireEvent.click(screen.getByRole('link', { name: 'suivante →' }))
    await title('GUEST MIXES')
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/sessions\/session-2\?status=planned$/)
    expect(await position()).toHaveTextContent('3 / 3')
    expect(href('← précédente')).toBe('/admin/sessions/session-1?status=planned')
    expect(href('← sessions')).toBe('/admin/sessions?status=planned')
    // The last one has no next one: the focus goes to its précédente. Its suivante is only greyed out, without a tooltip,
    // since its place says why, and clicking it does nothing.
    await waitFor(() => expect(screen.getByRole('link', { name: '← précédente' })).toHaveFocus())
    const next = screen.getByRole('button', { name: 'suivante →' })
    expect(next).toBeDisabled()
    expect(next).not.toHaveAccessibleDescription()
    const path = screen.getByTestId('path').textContent
    fireEvent.click(next)
    expect(screen.getByTestId('path').textContent).toBe(path)
  })

  it('has no previous one at the start of the list', async () => {
    mockFetch(pages())
    renderAt('/admin/sessions/session-5?status=planned')

    expect(await position()).toHaveTextContent('1 / 3')
    const previous = screen.getByRole('button', { name: '← précédente' })
    expect(previous).toBeDisabled()
    expect(previous).not.toHaveAccessibleDescription()
    expect(href('suivante →')).toBe('/admin/sessions/session-1?status=planned')
  })

  it('goes through every session in the order of the list for that status: those without a date first, then the latest first', async () => {
    mockFetch(pages())
    const { unmount } = renderAt('/admin/sessions/session-1?status=all')

    expect(await position()).toHaveTextContent('2 / 5')
    expect(href('← précédente')).toBe('/admin/sessions/session-2?status=all')
    expect(href('suivante →')).toBe('/admin/sessions/session-3?status=all')
    unmount()

    renderAt('/admin/sessions/session-2?status=all')
    expect(await position()).toHaveTextContent('1 / 5')
    expect(screen.getByRole('button', { name: '← précédente' })).toBeDisabled()
  })

  it('goes through what the search finds among the sessions announced or not, in the order of the list, and leads back to it as it was', async () => {
    mockFetch(pages())
    // Brume's sessions that aren't announced, by name, the last first: ONDES TAKEOVER, then GUEST MIXES, but not SOIRÉE,
    // which is announced.
    const query = '?status=all&announced=false&search=brume&sort=name&order=desc'
    renderAt(`/admin/sessions/session-2${query}`)

    expect(await position()).toHaveTextContent('2 / 2')
    expect(href('← précédente')).toBe(`/admin/sessions/session-1${query}`)
    expect(screen.getByRole('button', { name: 'suivante →' })).toBeDisabled()
    expect(href('← sessions')).toBe(`/admin/sessions${query}`)
  })

  // Without the list's parameters, e.g. from Calendrier, with a status that the list doesn't know, or with only whether
  // the sessions are announced, or only a search.
  it.each(['', '?status=bogus', '?announced=false', '?search=ondes'])('has no list to go through without a status the list knows: "%s"', async (query) => {
    mockFetch(pages())
    renderAt(`/admin/sessions/session-1${query}`)

    await title('ONDES TAKEOVER')
    expect(screen.queryByRole('link', { name: /précédente|suivante/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /précédente|suivante/ })).not.toBeInTheDocument()
    expect(screen.queryByText(POSITION)).not.toBeInTheDocument()
    // Back to the list's default view.
    expect(href('← sessions')).toBe('/admin/sessions')
    expect(requestsTo('GET', '/api/admin/sessions')).toHaveLength(0)
  })

  it('keeps its place in the list once it has left it, e.g. when coming back to it once it was announced', async () => {
    mockFetch(pages(ALL.map((each) => (each.id === 'session-1' ? { ...each, announced: true } : each))))
    renderAt('/admin/sessions/session-1?status=planned&announced=false')

    expect(await position()).toHaveTextContent('2 / 3')
    expect(href('← précédente')).toBe('/admin/sessions/session-5?status=planned&announced=false')
    expect(href('suivante →')).toBe('/admin/sessions/session-2?status=planned&announced=false')
  })

  it('keeps its place once it is announced, which the next one’s précédente then skips', async () => {
    const announced = { ...SESSION, announced: true }
    const query = '?status=planned&announced=false'
    mockFetch({ ...pages(), 'PUT /api/admin/sessions/session-1/announced': { ok: true, session: announced } })
    renderAt(`/admin/sessions/session-1${query}`)

    expect(await position()).toHaveTextContent('2 / 3')
    const group = within(screen.getByRole('group', { name: 'Annonce' }))
    fireEvent.click(group.getByRole('button', { name: 'annoncée' }))
    await waitFor(() => expect(group.getByRole('button', { name: 'annoncée' })).toHaveAttribute('aria-pressed', 'true'))
    expect(screen.getByText('2 / 3')).toBeInTheDocument()
    expect(href('suivante →')).toBe(`/admin/sessions/session-2${query}`)
    expect(requestsTo('GET', '/api/admin/sessions')).toHaveLength(1)

    // The next one's page loads the list again, which it has left.
    mockFetch(pages(ALL.map((each) => (each.id === 'session-1' ? announced : each))))
    fireEvent.click(screen.getByRole('link', { name: 'suivante →' }))
    await title('GUEST MIXES')
    expect(await position()).toHaveTextContent('2 / 2')
    expect(href('← précédente')).toBe(`/admin/sessions/session-5${query}`)
  })

  it('keeps the list’s parameters once the form that the address opened is closed, which précédente and suivante leave out', async () => {
    mockFetch({ ...pages(), ...ARTISTS })
    renderAt('/admin/sessions/session-1?status=planned&application=application-3')

    await screen.findByRole('heading', { name: 'Nouveau set' })
    expect(await position()).toHaveTextContent('2 / 3')
    expect(href('suivante →')).toBe('/admin/sessions/session-2?status=planned')
    fireEvent.click(within(screen.getByRole('region', { name: 'Nouveau set' })).getByRole('button', { name: 'annuler' }))
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/sessions\/session-1\?status=planned$/)
  })

  it('goes back to the list as it was once the session is deleted', async () => {
    mockFetch({ ...pages(), 'DELETE /api/admin/sessions/session-1': { ok: true } })
    vi.spyOn(window, 'confirm').mockReturnValueOnce(true)
    renderAt('/admin/sessions/session-1?status=planned&search=ondes')

    await position()
    fireEvent.click(screen.getByRole('button', { name: 'supprimer la session' }))
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/sessions\?status=planned&search=ondes$/))
  })

  // Answers every request but those to `url`, which never are.
  function neverAnswering(url: string) {
    const answer = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation((input, options) =>
      String(input instanceof Request ? input.url : input).endsWith(url) ? new Promise(() => {}) : answer(input, options),
    )
  }

  it('can’t go to the previous or next one for a moment, while the list loads', async () => {
    mockFetch(pages())
    neverAnswering('/api/admin/sessions')
    renderAt('/admin/sessions/session-1?status=planned')

    await title('ONDES TAKEOVER')
    expect(screen.getByRole('button', { name: '← précédente' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'suivante →' })).toBeDisabled()
    expect(screen.queryByText(POSITION)).not.toBeInTheDocument()
  })

  it('can’t go to the previous or next one for a moment while the session loads, and loads the list meanwhile', async () => {
    mockFetch(pages())
    neverAnswering('/api/admin/sessions/session-1')
    renderAt('/admin/sessions/session-1?status=planned')

    await waitFor(() => expect(requestsTo('GET', '/api/admin/sessions')).toHaveLength(1))
    expect(screen.getByRole('button', { name: '← précédente' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'suivante →' })).toBeDisabled()
    expect(screen.queryByText(POSITION)).not.toBeInTheDocument()
    expect(href('← sessions')).toBe('/admin/sessions?status=planned')
  })

  it('says when the list could not be loaded', async () => {
    mockFetch({ ...pages(), '/api/admin/sessions': { ok: false, error: 'Boom' } })
    renderAt('/admin/sessions/session-1?status=planned')

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("La liste des sessions n'a pas pu être chargée : Boom"))
    expect(screen.getByRole('heading', { level: 1, name: 'ONDES TAKEOVER' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /précédente|suivante/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /précédente|suivante/ })).not.toBeInTheDocument()
  })

  it('has nothing to go through when the session could not be loaded, but leads back to the list as it was', async () => {
    mockFetch({ ...pages(), '/api/admin/sessions/session-1': { ok: false, error: 'No such session' } })
    renderAt('/admin/sessions/session-1?status=planned&search=ondes')

    expect(await screen.findByRole('alert')).toHaveTextContent("La session n'a pas pu être chargée : No such session")
    expect(screen.queryByRole('link', { name: /précédente|suivante/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /précédente|suivante/ })).not.toBeInTheDocument()
    expect(screen.queryByText(POSITION)).not.toBeInTheDocument()
    expect(href('← sessions')).toBe('/admin/sessions?status=planned&search=ondes')
  })
})

describe("A session's event on RA", () => {
  const PUBLICATION_URL = '/api/admin/sessions/session-1/ra-publication'
  const UNPUBLISHED = { ...SESSION, raEvent: null }
  const UNPUBLISHED_PAGE = { ...PAGE, '/api/admin/sessions/session-1': { ok: true, session: UNPUBLISHED } }
  const SAVED = { ...SESSION, raEvent: { id: '2400000', url: 'https://ra.co/events/2400000' } }
  // RA's events, with SESSION's on its day.
  const ON_ITS_DAY = { ...RA_EVENTS[RA_EVENTS_URL], past: [raEvent('6683745', 'ONDES TAKEOVER', '2026-11-14T21:00:00-05:00')] }
  const warning = () => screen.queryByText(/n'a pas lieu le jour de la session/)

  // Before SESSION, which can then be published.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-01T12:00:00.000Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  const publishButton = () => within(value('Événement RA')).getByRole('button', { name: 'Publier sur RA' })
  const openButton = () => screen.getByRole('button', { name: 'Ouvrir RA' })

  async function openPanel() {
    await screen.findByRole('heading', { level: 1 })
    fireEvent.click(publishButton())
    await screen.findByRole('button', { name: 'Ouvrir RA' })
  }

  // The session's page, its panel open, with the tab « Ouvrir RA » opens, before it's sent to RA's form, and the
  // server's answer to the token's request, `token`, e.g. held back.
  async function openPanelWithTab(token: Body | Promise<Body>) {
    mockFetch({ ...UNPUBLISHED_PAGE, [`POST ${PUBLICATION_URL}`]: token })
    const tab = { opener: window as Window | null, closed: false, close: vi.fn(), location: { replace: vi.fn() } }
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window)
    renderAt('/admin/sessions/session-1')
    await openPanel()
    return { tab, open }
  }

  it('names its event by its title and day, linking to it, once the session has one', async () => {
    const events = held()
    mockFetch({ ...PAGE, [RA_EVENTS_URL]: events.body })
    renderAt('/admin/sessions/session-1')
    await screen.findByRole('heading', { level: 1, name: 'ONDES TAKEOVER' })
    // Its address until RA's events are read.
    expect(value('Événement RA')).toHaveTextContent(/^https:\/\/ra\.co\/events\/6683745$/)
    await events.answer(ON_ITS_DAY)
    const link = within(value('Événement RA')).getByRole('link', { name: named('ONDES TAKEOVER, sam. 14 nov. 2026') })
    expect(link).toHaveAttribute('href', 'https://ra.co/events/6683745')
    expect(warning()).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Publier sur RA' })).not.toBeInTheDocument()
  })

  it("warns when its event doesn't start on the session's day", async () => {
    mockFetch({ ...PAGE, ...RA_EVENTS, '/api/admin/sessions/session-1': { ok: true, session: SAVED } })
    renderAt('/admin/sessions/session-1')
    await screen.findByRole('heading', { level: 1, name: 'ONDES TAKEOVER' })
    const link = await within(value('Événement RA')).findByRole('link', { name: named('PLUS TARD, dim. 10 janv. 2027') })
    expect(link).toHaveAttribute('href', 'https://ra.co/events/2400000')
    expect(warning()).toHaveTextContent("⚠\ufe0e L'événement RA n'a pas lieu le jour de la session.")
  })

  it("shows its event's address when RA's events can't be read, or it isn't among them", async () => {
    const expectAddress = async (session: Session, events: Body) => {
      mockFetch({ ...PAGE, '/api/admin/sessions/session-1': { ok: true, session }, [RA_EVENTS_URL]: events })
      const page = renderAt('/admin/sessions/session-1')
      await waitFor(() => expect(requestsTo('GET', RA_EVENTS_URL)).toHaveLength(1))
      // Once the answer is rendered.
      await act(async () => {})
      expect(value('Événement RA')).toHaveTextContent(new RegExp(`^https://ra\\.co/events/${session.raEvent!.id}$`))
      expect(within(value('Événement RA')).getByRole('link')).toHaveAttribute('href', session.raEvent!.url)
      page.unmount()
    }
    await expectAddress(SESSION, { ok: false, error: 'Events are unavailable right now' })
    // Another promoter's.
    await expectAddress({ ...SESSION, raEvent: { id: '1000000', url: 'https://ra.co/events/1000000' } }, RA_EVENTS[RA_EVENTS_URL])
  })

  it("doesn't warn of an event that starts on the session's day in Québec, or of one of a session without a date", async () => {
    const expectNoWarning = async (session: Session) => {
      mockFetch({ ...PAGE, ...RA_EVENTS, [`/api/admin/sessions/${session.id}`]: { ok: true, session } })
      const page = renderAt(`/admin/sessions/${session.id}`)
      // 6683745 starts at 23:30 on October 31 in Québec, already November 1 in UTC.
      await screen.findByRole('link', { name: named('HAUTE RIVE TAKEOVER, sam. 31 oct. 2026') })
      expect(warning()).not.toBeInTheDocument()
      page.unmount()
    }
    // On October 31 at 19:00 in Québec, still October 31 in UTC.
    await expectNoWarning({ ...SESSION, start: '2026-10-31T23:00:00.000Z', end: '2026-11-01T03:00:00.000Z' })
    await expectNoWarning({ ...UNDATED, raEvent: SESSION.raEvent })
  })

  it('opens a panel under "Événement RA", which says to log in to RA first, and where to create the event by hand', async () => {
    mockFetch(UNPUBLISHED_PAGE)
    renderAt('/admin/sessions/session-1')
    await screen.findByRole('heading', { level: 1, name: 'ONDES TAKEOVER' })
    expect(value('Événement RA')).toHaveTextContent(/^- Publier sur RA$/)
    await openPanel()
    expect(openButton()).toHaveFocus()

    expect(within(value('Événement RA')).getByRole('link', { name: 'sur RA' })).toHaveAttribute('href', 'https://ra.co/pro/event/create')
    expect(value('Événement RA')).toHaveTextContent(
      "« Ouvrir RA » ouvre le formulaire de RA, où le favori « Parking Radio → RA » vous montre l'événement, puis le crée et l'enregistre dans la session. Assurez-vous d'être connecté au bon compte RA avant de cliquer sur « Ouvrir RA ».",
    )
    expect(value('Événement RA')).toHaveTextContent(
      "Si le favori ne fonctionne pas, créez l'événement sur RA à la main d'après la page de la session, puis choisissez-le dans « Événement RA » avec « modifier ».",
    )
    expect(within(value('Événement RA')).getByText('avant').tagName).toBe('STRONG')
    expect(within(value('Événement RA')).queryByRole('link', { name: 'Intégrations' })).not.toBeInTheDocument()
    expect(within(value('Événement RA')).queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.queryByText(/^Attention/)).not.toBeInTheDocument()
    // Nothing is asked of the server until « Ouvrir RA » is clicked.
    expect(requestsTo('POST', PUBLICATION_URL)).toHaveLength(0)

    // Closing it gives the focus back to « Publier sur RA ».
    fireEvent.click(screen.getByRole('button', { name: 'annuler' }))
    expect(value('Événement RA')).toHaveTextContent(/^- Publier sur RA$/)
    expect(publishButton()).toHaveFocus()
    expect(requestsTo('POST', PUBLICATION_URL)).toHaveLength(0)
  })

  it("opens a tab right away, then sends it to RA's form with a token for the session, once the server gives it", async () => {
    const token = held()
    const { tab, open } = await openPanelWithTab(token.body)

    fireEvent.click(openButton())
    expect(open).toHaveBeenCalledWith('', '_blank')
    // RA's page can't reach the session's.
    expect(tab.opener).toBeNull()
    await waitFor(() => expect(requestsTo('POST', PUBLICATION_URL)).toHaveLength(1))
    expectBusy(openButton())
    expect(tab.location.replace).not.toHaveBeenCalled()

    await token.answer({ ok: true, token: 'the-token' })
    expect(tab.location.replace).toHaveBeenCalledWith('https://ra.co/pro/event/create#parking-radio=the-token')
    expectUsable(openButton())
    expect(tab.close).not.toHaveBeenCalled()
  })

  it("closes the tab, and says why, when the server doesn't give a token", async () => {
    // E.g. once the session has ended, by the server's clock.
    const { tab } = await openPanelWithTab({ ok: false, error: 'This session has ended' })

    fireEvent.click(openButton())
    expect(await screen.findByRole('alert')).toHaveTextContent("La publication sur RA n'a pas pu être préparée : This session has ended")
    expect(tab.close).toHaveBeenCalled()
    expect(tab.location.replace).not.toHaveBeenCalled()
  })

  it('does nothing more once the tab is closed, and says when the browser opens none', async () => {
    const token = held()
    const { tab, open } = await openPanelWithTab(token.body)

    fireEvent.click(openButton())
    await waitFor(() => expect(requestsTo('POST', PUBLICATION_URL)).toHaveLength(1))
    tab.closed = true
    await token.answer({ ok: true, token: 'the-token' })
    expectUsable(openButton())
    expect(tab.location.replace).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    open.mockReturnValue(null)
    fireEvent.click(openButton())
    expect(await screen.findByRole('alert')).toHaveTextContent("RA n'a pas pu s'ouvrir dans un nouvel onglet.")
    expect(requestsTo('POST', PUBLICATION_URL)).toHaveLength(1)
  })

  it("can't publish a session that has no date, is cancelled, played or over", async () => {
    const expectUnpublished = async (session: Session, why: string) => {
      mockFetch({ ...PAGE, [`/api/admin/sessions/${session.id}`]: { ok: true, session } })
      const page = renderAt(`/admin/sessions/${session.id}`)
      await screen.findByRole('heading', { level: 1 })
      expectUnavailable(publishButton(), why)
      // The panel doesn't open.
      fireEvent.click(publishButton())
      expect(screen.queryByRole('button', { name: 'Ouvrir RA' })).not.toBeInTheDocument()
      expect(requestsTo('POST', `/api/admin/sessions/${session.id}/ra-publication`)).toHaveLength(0)
      page.unmount()
    }
    await expectUnpublished(UNDATED, "La session n'a pas de date.")
    await expectUnpublished({ ...UNPUBLISHED, status: 'cancelled' }, 'La session est annulée.')
    await expectUnpublished({ ...UNPUBLISHED, status: 'done' }, 'La session a été jouée.')
    // Once its end has passed, though it's still planned.
    vi.setSystemTime(new Date(SESSION.end!))
    await expectUnpublished(UNPUBLISHED, 'La session est terminée.')
  })

  it('can publish a planned session until its end has passed', async () => {
    vi.setSystemTime(new Date(Date.parse(SESSION.end!) - 1))
    mockFetch(UNPUBLISHED_PAGE)
    renderAt('/admin/sessions/session-1')
    await openPanel()
    expectUsable(openButton())
  })

  it("can't open RA once the session is marked as played while the panel is open", async () => {
    const empty: Session = { ...UNPUBLISHED, sets: [] }
    mockFetch({
      ...PAGE,
      '/api/admin/sessions/session-1': { ok: true, session: empty },
      'PUT /api/admin/sessions/session-1/status': { ok: true, session: { ...empty, status: 'done' } },
    })
    renderAt('/admin/sessions/session-1')
    await openPanel()
    fireEvent.click(within(screen.getByRole('group', { name: 'Statut' })).getByRole('button', { name: 'jouée' }))
    await waitFor(() => expectUnavailable(openButton(), 'La session a été jouée.'))
    fireEvent.click(openButton())
    expect(requestsTo('POST', PUBLICATION_URL)).toHaveLength(0)
  })

  it('warns, outside production, that the event will be created on RA all the same', async () => {
    mockFetch({ ...UNPUBLISHED_PAGE, '/api/config': { ...CONFIG, environment: 'test' } })
    renderAt('/admin/sessions/session-1')
    await openPanel()
    expect(await screen.findByText("Attention : l'événement sera vraiment créé sur RA, à partir d'une session de TEST.")).toBeInTheDocument()
    // The bookmarklet's name, as Intégrations gives it.
    expect(value('Événement RA')).toHaveTextContent('où le favori « Parking Radio → RA [TEST] » vous montre')
  })
})

describe("A set's form", () => {
  const SET_PAGE = { ...PAGE, ...ARTISTS }

  // Opens a new set's form, and waits until its artists can be picked, once what it picks from is loaded, unless `usable`
  // is false, e.g. when the artists can't be loaded.
  async function openNew({ usable = true } = {}) {
    fireEvent.click(await screen.findByRole('button', { name: 'ajouter un set' }))
    await screen.findByRole('heading', { name: 'Nouveau set' })
    if (usable) await waitFor(() => expect(screen.getByRole('combobox', { name: 'Ajouter un artiste' })).toBeEnabled())
  }

  function pick(name: string) {
    fireEvent.click(screen.getByRole('combobox', { name: 'Ajouter un artiste' }))
    fireEvent.mouseDown(screen.getByRole('option', { name: new RegExp(`^${name}`) }))
  }

  // The hours and minutes of the set's duration in its form.
  const duration = () => within(screen.getByRole('group', { name: 'Durée' }))
  const durationValues = () => [duration().getByLabelText('heures'), duration().getByLabelText('minutes')].map((input) => (input as HTMLInputElement).value)

  // A performer's "Candidature", which screen readers name after them.
  const applicationPicker = (name: string) => screen.getByRole('combobox', { name: `Candidature de ${name}` })
  // What it shows, with spaces for the date's non-breaking ones.
  const applicationValue = (name: string) => spaced((applicationPicker(name) as HTMLInputElement).value)

  it('adds a set after the others, for what is left of the session, with its performance types and its artists’ genres, and closes', async () => {
    const added = { ...SESSION, sets: [...SESSION.sets, studioSet('set-9', { performers: [{ id: 'artist-3', name: 'Cyan' }], durationMinutes: 30 })] }
    mockFetch({ ...SET_PAGE, 'POST /api/admin/sessions/session-1/sets': { ok: true, session: added } })
    renderAt('/admin/sessions/session-1')

    await openNew()
    // Its sets last 3 h 30, the cancelled one included, which keeps its place: half an hour is left.
    expect(durationValues()).toEqual(['0', '30'])

    pick('Cyan')
    pick('Aurore')
    // Those in the set aren't offered again.
    const picker = screen.getByRole('combobox', { name: 'Ajouter un artiste' })
    fireEvent.click(picker)
    expect(options()).toEqual(['Brumebrume@example.com'])
    fireEvent.change(picker, { target: { value: 'cyan' } })
    expect(options()).toEqual([])
    expect(screen.getByRole('listbox')).toHaveTextContent(/^aucun résultat$/)
    fireEvent.keyDown(picker, { key: 'Escape' })
    fireEvent.click(screen.getByLabelText('DJ'))

    // Their first genres, in the order of a collective's genres, up to 3.
    expect(foldedGenres()).toBe('house, techno, acid')
    // Aurore first, dragged up by her handle, and her genres with her.
    await moveWithKeyboard(screen.getByRole('button', { name: 'réordonner Aurore' }), -1)
    expect(foldedGenres()).toBe('techno, house, acid')

    fireEvent.click(screen.getByRole('button', { name: 'ajouter le set' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Nouveau set' })).not.toBeInTheDocument())
    expect(rows(setsTable())).toHaveLength(4)
    expect(jsonBody(requestsTo('POST', '/api/admin/sessions/session-1/sets')[0])).toEqual({
      performers: [{ id: 'artist-1' }, { id: 'artist-3' }],
      durationMinutes: 30,
      performanceTypes: ['dj'],
      otherPerformanceType: '',
      genres: ['techno', 'house', 'acid'],
      soundcloudTrack: null,
      youtubeVideo: null,
      youtubeVideoOffsetMs: 0,
      // Aurore's, picked as she was added, Cyan's being planned already.
      applications: ['application-3'],
    })
  })

  it('folds its genres behind « modifier », which unfolds them for good while the form is open, focusing the tags', async () => {
    mockFetch(SET_PAGE)
    renderAt('/admin/sessions/session-1')

    await openNew()
    expect(foldedGenres()).toBe('-')
    expect(screen.queryByRole('group', { name: 'Tous les genres' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'modifier les genres' }))
    expect(screen.getByRole('group', { name: 'Tous les genres' })).toHaveFocus()
    expect(screen.queryByRole('button', { name: 'modifier les genres' })).not.toBeInTheDocument()
    pick('Aurore')
    expect(pinnedGenres()).toEqual(['techno', 'acid'])
    expect(screen.queryByRole('button', { name: 'modifier les genres' })).not.toBeInTheDocument()

    // Folded again in the next form.
    fireEvent.click(screen.getByRole('button', { name: 'annuler' }))
    await openNew()
    expect(foldedGenres()).toBe('-')
  })

  it("takes its performers' genres each time they change, replacing those picked by hand", async () => {
    mockFetch(SET_PAGE)
    renderAt('/admin/sessions/session-1')

    await openNew()
    pick('Aurore')
    expect(foldedGenres()).toBe('techno, acid')
    fireEvent.click(screen.getByRole('button', { name: 'modifier les genres' }))
    fireEvent.click(within(screen.getByRole('group', { name: 'Tous les genres' })).getByRole('button', { name: 'ambient' }))
    fireEvent.click(screen.getByRole('button', { name: 'retirer techno' }))
    expect(pinnedGenres()).toEqual(['acid', 'ambient'])
    pick('Cyan')
    expect(pinnedGenres()).toEqual(['techno', 'house', 'acid'])
    fireEvent.click(screen.getByRole('button', { name: 'retirer Aurore' }))
    expect(pinnedGenres()).toEqual(['house', 'techno'])
    fireEvent.click(screen.getByRole('button', { name: 'retirer Cyan' }))
    expect(pinnedGenres()).toEqual([])
  })

  it("opens a set with its genres as they are, which become its performers' once they change, even none, and even when it's done", async () => {
    const artists = { '/api/admin/artists': { ok: true, artists: [AURORE, BRUME, { ...CYAN, genres: [] }] } }
    mockFetch({ ...SET_PAGE, ...artists, 'PATCH /api/admin/sets/set-2': { ok: true, session: SESSION } })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier : Set de Cyan' }))
    await screen.findByRole('heading', { name: 'Set de Cyan' })
    // Not its performer's, who has none.
    expect(foldedGenres()).toBe('ambient')
    pick('Aurore')
    expect(foldedGenres()).toBe('techno, acid')
    fireEvent.click(screen.getByRole('button', { name: 'retirer Aurore' }))
    expect(foldedGenres()).toBe('-')
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sets/set-2')).toHaveLength(1))
    // Its performers are as they were: only its genres changed.
    expect(jsonBody(requestsTo('PATCH', '/api/admin/sets/set-2')[0])).toEqual({ genres: [] })
  })

  it('shows the session as the server has it once a set is added, which can make it planifiée again', async () => {
    const played: Session = { ...SESSION, status: 'done', sets: [CYAN_SET, SESSION.sets[2]] }
    const reopened: Session = {
      ...played,
      status: 'planned',
      statusUpdatedBy: 'admin@example.com',
      statusUpdatedAt: '2026-11-15T04:00:00.000Z',
      sets: [...played.sets, studioSet('set-9', { performers: [{ id: 'artist-1', name: 'Aurore' }], durationMinutes: 30 })],
    }
    mockFetch({ ...SET_PAGE, '/api/admin/sessions/session-1': { ok: true, session: played }, 'POST /api/admin/sessions/session-1/sets': { ok: true, session: reopened } })
    renderAt('/admin/sessions/session-1')

    await openNew()
    pick('Aurore')
    fireEvent.click(screen.getByRole('button', { name: 'ajouter le set' }))
    await waitFor(() => expect(rows(setsTable())).toHaveLength(3))
    expect(within(screen.getByRole('group', { name: 'Statut' })).getByRole('button', { name: 'planifiée' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('changes a set, its duration included, even when the sets then add up to more than the session', async () => {
    mockFetch({ ...SET_PAGE, 'PATCH /api/admin/sets/set-2': { ok: true, session: SESSION } })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier : Set de Cyan' }))
    await screen.findByRole('heading', { name: 'Set de Cyan' })
    expect(durationValues()).toEqual(['1', '30'])
    expect(screen.getByLabelText('Performance Live')).toBeChecked()
    expect(screen.getByLabelText('Autre')).toHaveValue('Synthé')
    expect(foldedGenres()).toBe('ambient')
    expect(screen.getByText(/^Ajouté par admin@example.com le/)).toBeInTheDocument()

    expect(screen.getByLabelText('Décalage de la vidéo')).toHaveValue('')
    fireEvent.change(duration().getByLabelText('heures'), { target: { value: '5' } })
    fireEvent.change(screen.getByLabelText('Décalage de la vidéo'), { target: { value: '-4,5' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sets/set-2')).toHaveLength(1))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    // Only what changed.
    expect(jsonBody(requestsTo('PATCH', '/api/admin/sets/set-2')[0])).toEqual({ durationMinutes: 330, youtubeVideoOffsetMs: -4500 })
  })

  it("opens without waiting for its lists, its artists and its application greyed out until they're loaded, while the rest can be filled in", async () => {
    const artists = held()
    const applications = held()
    mockFetch({ ...PAGE, '/api/admin/artists': artists.body, '/api/admin/applications': applications.body, 'PATCH /api/admin/sets/set-2': { ok: true, session: SESSION } })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier : Set de Cyan' }))
    await screen.findByRole('heading', { name: 'Set de Cyan' })
    const picker = screen.getByRole('combobox', { name: 'Ajouter un artiste' })
    expect(picker).toBeDisabled()
    // Rather than saying that the artists couldn't be loaded.
    expect(picker).toHaveAttribute('placeholder', 'choisir un artiste…')
    expectBusy(screen.getByRole('button', { name: 'retirer Cyan' }))
    expect(screen.getByRole('button', { name: 'réordonner Cyan' })).toHaveAttribute('aria-disabled', 'true')
    // Its own, named in short by when it was received.
    expect(applicationPicker('Cyan')).toBeDisabled()
    expect(applicationValue('Cyan')).toBe('reçue le 2 sept. 2026')
    fireEvent.change(duration().getByLabelText('heures'), { target: { value: '2' } })
    pasteLink('SoundCloud', 'https://soundcloud.com/parkingdotradio/cyan')

    await applications.answer(APPLICATIONS['/api/admin/applications'])
    expect(applicationPicker('Cyan')).toBeEnabled()
    expect(applicationValue('Cyan')).toBe('reçue le 2 sept. 2026')
    // Until the artists are loaded too, since the performers give the set its genres.
    expect(picker).toBeDisabled()
    expectBusy(screen.getByRole('button', { name: 'retirer Cyan' }))
    await artists.answer(ARTISTS['/api/admin/artists'])
    expect(picker).toBeEnabled()
    expectUsable(screen.getByRole('button', { name: 'retirer Cyan' }))
    expect(screen.getByRole('button', { name: 'réordonner Cyan' })).not.toHaveAttribute('aria-disabled')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sets/set-2')).toHaveLength(1))
    expect(jsonBody(requestsTo('PATCH', '/api/admin/sets/set-2')[0])).toEqual({
      durationMinutes: 150,
      soundcloudTrack: 'https://soundcloud.com/parkingdotradio/cyan',
    })
  })

  it('sends nothing, and only closes the form, when a set is saved without changes', async () => {
    mockFetch(SET_PAGE)
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier : Set de Cyan' }))
    await screen.findByRole('heading', { name: 'Set de Cyan' })
    fireEvent.change(screen.getByLabelText('Autre'), { target: { value: ' Synthé ' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Set de Cyan' })).not.toBeInTheDocument())
    expect(requestsTo('PATCH', '/api/admin/sets/set-2')).toHaveLength(0)
  })

  it.each([
    ['as it opened', () => {}, []],
    ['with another field changed', () => fireEvent.change(screen.getByLabelText('Décalage de la vidéo'), { target: { value: '12' } }), [{ youtubeVideoOffsetMs: 12000 }]],
  ])("doesn't undo another team member's change that its status shows since its form opened, when it's saved %s", async (_, change, sent) => {
    // Another team member changed its duration and its other performance type meanwhile, which its status's answer shows.
    const changed: Session = { ...SESSION, sets: [SET, { ...CYAN_SET, status: 'planned', durationMinutes: 120, otherPerformanceType: 'Modulaire' }, SESSION.sets[2]] }
    mockFetch({ ...SET_PAGE, 'PUT /api/admin/sets/set-2/status': { ok: true, session: changed }, 'PATCH /api/admin/sets/set-2': { ok: true, session: changed } })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier : Set de Cyan' }))
    await screen.findByRole('heading', { name: 'Set de Cyan' })
    const status = screen.getByRole('combobox', { name: 'Statut : Set de Cyan' })
    fireEvent.change(status, { target: { value: 'planned' } })
    await waitFor(() => expect(status).toBeEnabled())
    expect(status).toHaveValue('planned')
    change()
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Set de Cyan' })).not.toBeInTheDocument())
    expect(requestsTo('PATCH', '/api/admin/sets/set-2').map(jsonBody)).toEqual(sent)
  })

  it('adds a set without a duration, or with one of more than a day, in a session without a date too', async () => {
    mockFetch({ ...LOGGED_IN, ...ARTISTS, '/api/admin/sessions/session-2': { ok: true, session: UNDATED }, 'POST /api/admin/sessions/session-2/sets': { ok: true, session: UNDATED } })
    renderAt('/admin/sessions/session-2')

    await openNew()
    // An hour of the 3 hours is left.
    expect(durationValues()).toEqual(['1', '0'])
    pick('Brume')
    fireEvent.change(duration().getByLabelText('heures'), { target: { value: '25' } })
    fireEvent.change(duration().getByLabelText('minutes'), { target: { value: '75' } })
    fireEvent.click(screen.getByRole('button', { name: 'ajouter le set' }))
    expect(await screen.findByText('La durée est invalide.')).toBeInTheDocument()
    expect(requestsTo('POST', '/api/admin/sessions/session-2/sets')).toHaveLength(0)
    fireEvent.change(duration().getByLabelText('minutes'), { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: 'ajouter le set' }))
    await waitFor(() => expect(requestsTo('POST', '/api/admin/sessions/session-2/sets')).toHaveLength(1))
    expect(jsonBody(requestsTo('POST', '/api/admin/sessions/session-2/sets')[0])).toMatchObject({ durationMinutes: 1501 })
    await openNew()
    pick('Brume')

    fireEvent.change(duration().getByLabelText('heures'), { target: { value: '' } })
    fireEvent.change(duration().getByLabelText('minutes'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'ajouter le set' }))
    await waitFor(() => expect(requestsTo('POST', '/api/admin/sessions/session-2/sets')).toHaveLength(2))
    expect(jsonBody(requestsTo('POST', '/api/admin/sessions/session-2/sets')[1])).toMatchObject({ durationMinutes: null })
  })

  it("starts without a duration when the session's sets fill it", async () => {
    const full = { ...SESSION, sets: [{ ...SET, durationMinutes: 240 }] }
    mockFetch({ ...SET_PAGE, '/api/admin/sessions/session-1': { ok: true, session: full } })
    renderAt('/admin/sessions/session-1')

    await openNew()
    expect(durationValues()).toEqual(['', ''])
  })

  it("shows the server's error, linking to another session's set it names, but not to the session it's on", async () => {
    mockFetch({ ...SET_PAGE, 'POST /api/admin/sessions/session-1/sets': { ok: false, error: "This YouTube video is another set's", session: SESSIONS[2], set: SESSIONS[2].sets[0] } })
    renderAt('/admin/sessions/session-1')

    await openNew()
    pick('Brume')
    pasteLink('YouTube', 'https://youtu.be/EEEEEEEEEEE')
    fireEvent.click(screen.getByRole('button', { name: 'ajouter le set' }))
    let alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent("Le set n'a pas pu être ajouté : This YouTube video is another set's (Set de Brume, SOIRÉE, ven. 2 oct. 2026)")
    expect(within(alert).getByRole('link')).toHaveAttribute('href', '/admin/sessions/session-3')

    // A set of this session is named without a link.
    mockFetch({ ...SET_PAGE, 'POST /api/admin/sessions/session-1/sets': { ok: false, error: "This YouTube video is another set's", session: SESSION, set: CYAN_SET } })
    fireEvent.click(screen.getByRole('button', { name: 'ajouter le set' }))
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(/^Le set n'a pas pu être ajouté : This YouTube video is another set's \(Set de Cyan\)$/),
    )
    alert = screen.getByRole('alert')
    expect(within(alert).queryByRole('link')).not.toBeInTheDocument()

    // A cancelled session has its own session in the way, which isn't named.
    mockFetch({ ...SET_PAGE, 'POST /api/admin/sessions/session-1/sets': { ok: false, error: 'This session is cancelled', session: SESSION, set: null } })
    fireEvent.click(screen.getByRole('button', { name: 'ajouter le set' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/^Le set n'a pas pu être ajouté : This session is cancelled$/))
  })

  it('says what is wrong with the links once they are left, and sends nothing', async () => {
    mockFetch(SET_PAGE)
    renderAt('/admin/sessions/session-1')

    await openNew()
    pick('Brume')
    // A link that the server doesn't take, e.g. the ones SoundCloud's app shares, or a video's id alone.
    pasteLink('SoundCloud', 'https://on.soundcloud.com/AbCdE')
    expect(await screen.findByText('Choisissez une piste dans la liste, ou collez son lien sur soundcloud.com.')).toBeInTheDocument()
    pasteLink('YouTube', 'EEEEEEEEEEE')
    expect(screen.getByText('Choisissez une vidéo dans la liste, ou collez son lien.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'ajouter le set' }))
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'SoundCloud' })).toHaveFocus())
    expect(requestsTo('POST', '/api/admin/sessions/session-1/sets')).toHaveLength(0)
  })

  describe('its track and its video', () => {
    const field = (name: 'SoundCloud' | 'YouTube') => screen.getByRole<HTMLInputElement>('combobox', { name })
    const shown = (name: 'SoundCloud' | 'YouTube') => spaced(field(name).value)
    const unavailable = () =>
      screen
        .getAllByRole('option')
        .filter((option) => option.getAttribute('aria-disabled') === 'true')
        .map((option) => spaced(option.textContent))

    async function openAuroreAndBrume() {
      fireEvent.click(await screen.findByRole('button', { name: 'modifier : Set de Aurore et Brume' }))
      await screen.findByRole('heading', { name: 'Set de Aurore et Brume' })
    }

    it("lists Parking Radio's tracks and videos, the most recent first, other sets' greyed out with their names, and keeps the set's own", async () => {
      mockFetch({ ...SET_PAGE, 'PATCH /api/admin/sets/set-1': { ok: true, session: SESSION } })
      renderAt('/admin/sessions/session-1')

      await openAuroreAndBrume()
      // Its own track, by its title and the day it was uploaded, though it was renamed since it was given to it.
      await waitFor(() => expect(shown('SoundCloud')).toBe('AURORE & BRUME | ONDES TAKEOVER, lun. 16 nov. 2026'))
      expect(screen.getByRole('link', { name: 'https://soundcloud.com/parkingdotradio/ondes' })).toBeInTheDocument()
      fireEvent.click(field('SoundCloud'))
      expect(options()).toEqual([
        'Aucune piste SoundCloud',
        'CYAN | parking.radio | 2026.11.14, lun. 16 nov. 2026',
        'AURORE & BRUME | ONDES TAKEOVER, lun. 16 nov. 2026',
        // Another set of this session, named as on its page.
        'CYAN | ONDES TAKEOVER, lun. 16 nov. 2026Set de Cyan',
        'BRUME | parking.radio | 2026.10.02, dim. 4 oct. 2026Set de Brume, SOIRÉE, ven. 2 oct. 2026',
        'ANNULÉ | parking.radio, mer. 2 sept. 2026Set de Cyan, SOIRÉE, ven. 2 oct. 2026 (annulé)',
      ])
      expect(unavailable()).toEqual(options().slice(3))
      // Which picks nothing: the field still shows its own, while the list is open.
      fireEvent.mouseDown(screen.getByRole('option', { name: /^BRUME \| parking\.radio/ }))
      expect(spaced(field('SoundCloud').placeholder)).toBe('AURORE & BRUME | ONDES TAKEOVER, lun. 16 nov. 2026')
      // None, then its own again, which is no change.
      fireEvent.mouseDown(screen.getByRole('option', { name: 'Aucune piste SoundCloud' }))
      expect(shown('SoundCloud')).toBe('Aucune piste SoundCloud')
      expect(screen.queryByRole('link', { name: /^https:\/\/soundcloud\.com/ })).not.toBeInTheDocument()
      fireEvent.click(field('SoundCloud'))
      fireEvent.mouseDown(screen.getByRole('option', { name: /^AURORE & BRUME/ }))

      // A live is dated by when it started, and another video by when it was published.
      expect(shown('YouTube')).toBe('AURORE & BRUME | ONDES TAKEOVER, sam. 14 nov. 2026')
      fireEvent.click(field('YouTube'))
      expect(options()).toEqual([
        'Aucune vidéo YouTube',
        'CYAN | parking.radio | 2026.11.14, sam. 14 nov. 2026',
        'AURORE & BRUME | ONDES TAKEOVER, sam. 14 nov. 2026',
        'ENTREVUE AVEC BRUME, dim. 1 nov. 2026',
        'BRUME | parking.radio | 2026.10.02, ven. 2 oct. 2026Set de Brume, SOIRÉE, ven. 2 oct. 2026',
      ])
      expect(unavailable()).toEqual(options().slice(4))
      fireEvent.mouseDown(screen.getByRole('option', { name: /^ENTREVUE AVEC BRUME/ }))
      expect(screen.getByRole('link', { name: 'https://www.youtube.com/watch?v=BBBBBBBBBBB' })).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
      await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sets/set-1')).toHaveLength(1))
      expect(jsonBody(requestsTo('PATCH', '/api/admin/sets/set-1')[0])).toEqual({ youtubeVideo: 'https://www.youtube.com/watch?v=BBBBBBBBBBB' })
    })

    it('searches them by title and by day, written out, and takes links, which find those listed, as the server reduces them', async () => {
      mockFetch({ ...SET_PAGE, 'POST /api/admin/sessions/session-1/sets': { ok: true, session: SESSION } })
      renderAt('/admin/sessions/session-1')

      await openNew()
      pick('Brume')
      await waitFor(() => expect(field('SoundCloud')).toHaveAttribute('placeholder', 'choisir une piste, ou coller son lien…'))
      fireEvent.click(field('SoundCloud'))
      fireEvent.change(field('SoundCloud'), { target: { value: 'brume' } })
      expect(options()).toEqual([
        'AURORE & BRUME | ONDES TAKEOVER, lun. 16 nov. 2026Set de Aurore et Brume',
        'BRUME | parking.radio | 2026.10.02, dim. 4 oct. 2026Set de Brume, SOIRÉE, ven. 2 oct. 2026',
      ])
      fireEvent.change(field('SoundCloud'), { target: { value: 'dimanche 4 oct' } })
      expect(options()).toEqual(['BRUME | parking.radio | 2026.10.02, dim. 4 oct. 2026Set de Brume, SOIRÉE, ven. 2 oct. 2026'])
      // A link, without its `https://`, with parameters.
      fireEvent.change(field('SoundCloud'), { target: { value: 'www.soundcloud.com/parkingdotradio/cyan-live?si=abc' } })
      expect(options()).toEqual(['CYAN | parking.radio | 2026.11.14, lun. 16 nov. 2026'])
      // One that isn't listed, e.g. another account's, offered as itself, as the server reduces it.
      fireEvent.change(field('SoundCloud'), { target: { value: 'https://m.soundcloud.com/ailleurs/un-set/?si=abc' } })
      expect(options()).toEqual(['https://soundcloud.com/ailleurs/un-set'])
      fireEvent.keyDown(field('SoundCloud'), { key: 'Enter' })
      expect(field('SoundCloud')).toHaveValue('https://soundcloud.com/ailleurs/un-set')
      expect(screen.getByRole('link', { name: 'https://soundcloud.com/ailleurs/un-set' })).toBeInTheDocument()
      // Still offered, once it's picked.
      fireEvent.change(field('SoundCloud'), { target: { value: 'ailleurs' } })
      expect(options()).toEqual(['https://soundcloud.com/ailleurs/un-set'])
      fireEvent.keyDown(field('SoundCloud'), { key: 'Escape' })

      // A short link to a video that's listed, picked once the field is left.
      pasteLink('YouTube', 'youtu.be/AAAAAAAAAAA?si=abc')
      expect(shown('YouTube')).toBe('CYAN | parking.radio | 2026.11.14, sam. 14 nov. 2026')

      fireEvent.click(screen.getByRole('button', { name: 'ajouter le set' }))
      await waitFor(() => expect(requestsTo('POST', '/api/admin/sessions/session-1/sets')).toHaveLength(1))
      expect(jsonBody(requestsTo('POST', '/api/admin/sessions/session-1/sets')[0])).toMatchObject({
        soundcloudTrack: 'https://soundcloud.com/ailleurs/un-set',
        youtubeVideo: 'https://www.youtube.com/watch?v=AAAAAAAAAAA',
      })
    })

    it("names the set whose track or video a link pasted leads to once it's left, and sends nothing", async () => {
      mockFetch(SET_PAGE)
      renderAt('/admin/sessions/session-1')

      await openNew()
      pick('Brume')
      await waitFor(() => expect(field('SoundCloud')).toHaveAttribute('placeholder', 'choisir une piste, ou coller son lien…'))
      act(() => field('SoundCloud').focus())
      fireEvent.change(field('SoundCloud'), { target: { value: 'https://soundcloud.com/parkingdotradio/brume' } })
      // Found, but greyed out.
      expect(unavailable()).toEqual(['BRUME | parking.radio | 2026.10.02, dim. 4 oct. 2026Set de Brume, SOIRÉE, ven. 2 oct. 2026'])
      fireEvent.keyDown(field('SoundCloud'), { key: 'Enter' })
      fireEvent.blur(field('SoundCloud'))
      expect(await screen.findByText("Cette piste est celle d'un autre set (Set de Brume, SOIRÉE, ven. 2 oct. 2026).")).toBeInTheDocument()
      // One of this session's sets, named as on its page.
      await waitFor(() => expect(field('YouTube')).toHaveAttribute('placeholder', 'choisir une vidéo, ou coller son lien…'))
      pasteLink('YouTube', 'https://www.youtube.com/live/dQw4w9WgXcQ')
      expect(screen.getByText("Cette vidéo est celle d'un autre set (Set de Aurore et Brume).")).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'ajouter le set' }))
      await waitFor(() => expect(field('SoundCloud')).toHaveFocus())
      expect(requestsTo('POST', '/api/admin/sessions/session-1/sets')).toHaveLength(0)
    })

    it("keeps the set's own links, and takes others, until the lists are read, or when they can't be, which they say", async () => {
      const videos = held()
      mockFetch({
        ...SET_PAGE,
        '/api/admin/radio/soundcloud-tracks': { ok: false, error: 'The credentials of the SoundCloud app have not been entered yet' },
        '/api/admin/video/youtube-videos': videos.body,
        'PATCH /api/admin/sets/set-1': { ok: true, session: SESSION },
      })
      renderAt('/admin/sessions/session-1')

      await openAuroreAndBrume()
      // Without saying to paste a link, which the server would read from SoundCloud, which it can't either.
      const failed = await screen.findByText(/^Les pistes n'ont pas pu être lues sur SoundCloud/)
      expect(spaced(failed.textContent)).toBe("Les pistes n'ont pas pu être lues sur SoundCloud : The credentials of the SoundCloud app have not been entered yet.")
      expect(field('SoundCloud')).toHaveValue('https://soundcloud.com/parkingdotradio/ondes')
      fireEvent.click(field('SoundCloud'))
      expect(options()).toEqual(['Aucune piste SoundCloud', 'https://soundcloud.com/parkingdotradio/ondes'])
      fireEvent.keyDown(field('SoundCloud'), { key: 'Escape' })

      expect(field('YouTube')).toHaveAttribute('placeholder', 'chargement des vidéos…')
      expect(field('YouTube')).toHaveValue('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
      pasteLink('YouTube', 'https://youtu.be/EEEEEEEEEEE')
      expect(field('YouTube')).toHaveValue('https://www.youtube.com/watch?v=EEEEEEEEEEE')
      fireEvent.click(field('YouTube'))
      expect(options()).toEqual(['Aucune vidéo YouTube', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=EEEEEEEEEEE'])
      fireEvent.keyDown(field('YouTube'), { key: 'Escape' })
      await videos.answer({ ok: false, error: "YouTube's videos cannot be read right now" })
      const notRead = screen.getByText(/^Les vidéos n'ont pas pu être lues sur YouTube/)
      expect(spaced(notRead.textContent)).toBe("Les vidéos n'ont pas pu être lues sur YouTube : YouTube's videos cannot be read right now. Collez le lien de la vidéo.")

      fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
      await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sets/set-1')).toHaveLength(1))
      expect(jsonBody(requestsTo('PATCH', '/api/admin/sets/set-1')[0])).toEqual({ youtubeVideo: 'https://www.youtube.com/watch?v=EEEEEEEEEEE' })
    })
  })

  it('says that its artists are missing only once it is sent, but a duration that is wrong once it is left', async () => {
    mockFetch(SET_PAGE)
    renderAt('/admin/sessions/session-1')

    await openNew()
    act(() => screen.getByRole('combobox', { name: 'Ajouter un artiste' }).focus())
    act(() => duration().getByLabelText('heures').focus())
    fireEvent.change(duration().getByLabelText('heures'), { target: { value: '0' } })
    fireEvent.change(duration().getByLabelText('minutes'), { target: { value: '0' } })
    expect(document.querySelectorAll('.admin-field-error')).toHaveLength(0)
    act(() => screen.getByLabelText('SoundCloud').focus())
    expect(screen.getByText('La durée est invalide.')).toBeInTheDocument()
    expect(screen.queryByText('Choisissez au moins un artiste.')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'ajouter le set' }))
    expect(await screen.findByText('Choisissez au moins un artiste.')).toBeInTheDocument()
    expect(requestsTo('POST', '/api/admin/sessions/session-1/sets')).toHaveLength(0)
  })

  it("says that an artist or an application typed but not picked is wrong once it is left, even without artists, and sends nothing", async () => {
    mockFetch(SET_PAGE)
    renderAt('/admin/sessions/session-1')

    await openNew()
    pick('Aurore')
    const artist = screen.getByRole('combobox', { name: 'Ajouter un artiste' })
    const application = applicationPicker('Aurore')
    act(() => artist.focus())
    fireEvent.change(artist, { target: { value: 'zz' } })
    // Within "Artistes", which isn't left yet.
    act(() => application.focus())
    expect(screen.queryByText('Choisissez un artiste dans la liste.')).not.toBeInTheDocument()
    fireEvent.change(application, { target: { value: 'zz' } })
    act(() => screen.getByLabelText('SoundCloud').focus())
    expect(screen.getByText('Choisissez un artiste dans la liste.')).toBeInTheDocument()
    expect(screen.getByText('Choisissez une candidature dans la liste.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'ajouter le set' }))
    // Hers comes first, under her name.
    await waitFor(() => expect(application).toHaveFocus())
    expect(requestsTo('POST', '/api/admin/sessions/session-1/sets')).toHaveLength(0)
  })

  it('counts a duration that can not be read as wrong once it is left, rather than as left empty', async () => {
    mockFetch(SET_PAGE)
    renderAt('/admin/sessions/session-1')

    await openNew()
    const hours = duration().getByLabelText('heures')
    fireEvent.change(duration().getByLabelText('minutes'), { target: { value: '' } })
    act(() => hours.focus())
    typeUnreadable(hours)
    act(() => screen.getByLabelText('SoundCloud').focus())
    expect(screen.getByText('La durée est invalide.')).toBeInTheDocument()
    expect(hours).toHaveAttribute('aria-invalid', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'ajouter le set' }))
    expect(await screen.findByText('Choisissez au moins un artiste.')).toBeInTheDocument()
    expect(screen.getByText('La durée est invalide.')).toBeInTheDocument()
    expect(requestsTo('POST', '/api/admin/sessions/session-1/sets')).toHaveLength(0)

    // Emptied, it isn't known, which is fine.
    clearUnreadable(hours)
    expect(screen.queryByText('La durée est invalide.')).not.toBeInTheDocument()
  })

  it('takes a performer again to change a set whose performers were all deleted', async () => {
    mockFetch(SET_PAGE)
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier : Set' }))
    await screen.findByRole('heading', { name: 'Set' })
    expect(durationValues()).toEqual(['1', '0'])
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    expect(await screen.findByText('Choisissez au moins un artiste.')).toBeInTheDocument()
    expect(requestsTo('PATCH', '/api/admin/sets/set-3')).toHaveLength(0)
  })

  it("deletes a set with the × of its row once confirmed, closing its form if it's open, or says why it couldn't", async () => {
    mockFetch({ ...SET_PAGE, 'DELETE /api/admin/sets/set-2': { ok: true, session: { ...SESSION, sets: SESSION.sets.filter(({ id }) => id !== 'set-2') } } })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier : Set de Cyan' }))
    expect(await screen.findByRole('heading', { level: 3, name: 'Set de Cyan' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /supprimer le set/ })).not.toBeInTheDocument()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    fireEvent.click(screen.getByRole('button', { name: 'supprimer : Set de Cyan' }))
    expect(confirm).toHaveBeenLastCalledWith('Supprimer définitivement ce set (Set de Cyan) ?')
    expect(requestsTo('DELETE', '/api/admin/sets/set-2')).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'supprimer : Set de Cyan' }))
    // The focus goes to the next set's ×, in the commit that removes the row.
    expect(await focusedOnceSeen(() => expect(rows(setsTable())).toHaveLength(2))).toBe(screen.getByRole('button', { name: 'supprimer : Set' }))
    expect(screen.queryByRole('heading', { level: 3 })).not.toBeInTheDocument()

    mockFetch({ ...SET_PAGE, 'DELETE /api/admin/sets/set-3': { ok: false, error: 'Boom' } })
    vi.spyOn(window, 'confirm').mockReturnValueOnce(true)
    fireEvent.click(screen.getByRole('button', { name: 'supprimer : Set' }))
    expect(await screen.findByRole('alert')).toHaveTextContent("Le set « Set » n'a pas pu être supprimé : Boom")
    expect(rows(setsTable())).toHaveLength(2)
  })

  it("moves the focus to the previous set's × once the last one is deleted, or to the heading once there are none", async () => {
    const two = { ...SESSION, sets: [SET, CYAN_SET] }
    mockFetch({
      ...SET_PAGE,
      '/api/admin/sessions/session-1': { ok: true, session: two },
      'DELETE /api/admin/sets/set-2': { ok: true, session: { ...two, sets: [SET] } },
      'DELETE /api/admin/sets/set-1': { ok: true, session: { ...two, sets: [] } },
    })
    renderAt('/admin/sessions/session-1')

    vi.spyOn(window, 'confirm').mockReturnValue(true)
    fireEvent.click(await screen.findByRole('button', { name: 'supprimer : Set de Cyan' }))
    expect(await focusedOnceSeen(() => expect(rows(setsTable())).toHaveLength(1))).toBe(
      screen.getByRole('button', { name: 'supprimer : Set de Aurore et Brume' }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'supprimer : Set de Aurore et Brume' }))
    expect(await focusedOnceSeen(() => screen.getByText('Aucun set.'))).toBe(screen.getByRole('heading', { level: 2, name: 'Sets' }))
  })

  it('shows the session as the server has it once a set is deleted, which can make it jouée', async () => {
    const [, cyan, cancelled] = SESSION.sets
    const played = { ...SESSION, status: 'done' as const, statusUpdatedBy: 'admin@example.com', statusUpdatedAt: '2026-11-15T04:00:00.000Z', sets: [cyan, cancelled] }
    mockFetch({ ...SET_PAGE, 'DELETE /api/admin/sets/set-1': { ok: true, session: played } })
    renderAt('/admin/sessions/session-1')

    vi.spyOn(window, 'confirm').mockReturnValueOnce(true)
    fireEvent.click(await screen.findByRole('button', { name: 'supprimer : Set de Aurore et Brume' }))
    await waitFor(() => expect(rows(setsTable())).toHaveLength(2))
    expect(within(screen.getByRole('group', { name: 'Statut' })).getByRole('button', { name: 'jouée' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText(/^Statut changé par admin@example.com le/)).toBeInTheDocument()
  })

  it("closes the form of a set opened while it's being deleted, rather than showing a new set's", async () => {
    mockFetch({ ...SET_PAGE, 'DELETE /api/admin/sets/set-2': { ok: true, session: { ...SESSION, sets: SESSION.sets.filter(({ id }) => id !== 'set-2') } } })
    renderAt('/admin/sessions/session-1')

    vi.spyOn(window, 'confirm').mockReturnValue(true)
    fireEvent.click(await screen.findByRole('button', { name: 'supprimer : Set de Cyan' }))
    fireEvent.click(screen.getByRole('button', { name: 'modifier : Set de Cyan' }))
    await waitFor(() => expect(rows(setsTable())).toHaveLength(2))
    expect(screen.queryByRole('heading', { level: 3 })).not.toBeInTheDocument()
  })

  it("picks each performer's application among their own, which goes with them once they're taken out", async () => {
    // Brume's is planned already, so that it isn't picked as she's added back.
    const applications = APPLICATIONS_LIST.map((each) => (each.id === 'application-4' ? { ...each, status: 'planned' as const } : each))
    mockFetch({ ...SET_PAGE, '/api/admin/applications': { ok: true, total: 4, applications }, 'PATCH /api/admin/sets/set-1': { ok: true, session: SESSION } })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier : Set de Aurore et Brume' }))
    expect(await screen.findByRole('heading', { name: 'Set de Aurore et Brume' })).toBeInTheDocument()
    // On each one's line, without a label to see.
    for (const name of ['Aurore', 'Brume']) {
      expect(applicationPicker(name).closest('.admin-ordered-text')).toHaveTextContent(new RegExp(`^${name}`))
      expect((applicationPicker(name) as HTMLInputElement).labels![0]).toHaveClass('visually-hidden')
      expect(applicationPicker(name)).toHaveValue('aucune candidature')
    }
    // Their own, each named in short by when it was received, with its status and dates.
    fireEvent.click(applicationPicker('Aurore'))
    expect(options()).toEqual(['aucune candidature', 'reçue le 15 août 2026nouvelle · 14 nov. 2026, 21 nov. 2026, 28 nov. 2026 (+1)'])
    fireEvent.mouseDown(screen.getByRole('option', { name: /^reçue le 15\saoût\s2026/ }))
    expect(applicationValue('Aurore')).toBe('reçue le 15 août 2026')
    fireEvent.click(applicationPicker('Brume'))
    expect(options()).toEqual(['aucune candidature', 'reçue le 20 août 2026planifiée · 5 déc. 2026'])
    fireEvent.mouseDown(screen.getByRole('option', { name: /^reçue le 20\saoût\s2026/ }))

    // Taking Aurore out of the set takes hers away, and leaves Brume's.
    fireEvent.click(screen.getByRole('button', { name: 'retirer Aurore' }))
    expect(screen.queryByRole('combobox', { name: 'Candidature de Aurore' })).not.toBeInTheDocument()
    expect(applicationValue('Brume')).toBe('reçue le 20 août 2026')
    // Adding her back picks hers again, as her only new one.
    pick('Aurore')
    expect(applicationValue('Aurore')).toBe('reçue le 15 août 2026')
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sets/set-1')).toHaveLength(1))
    // In no order.
    expect(jsonBody(requestsTo('PATCH', '/api/admin/sets/set-1')[0])).toMatchObject({
      performers: [{ id: 'artist-2' }, { id: 'artist-1' }],
      applications: ['application-3', 'application-4'],
    })
  })

  it('sends nothing for a set of several applications that is saved as it opened, and only what changed otherwise', async () => {
    const both = [
      { id: 'application-3', receivedAt: '2026-08-15T16:00:00.000Z', artistId: 'artist-1' },
      { id: 'application-4', receivedAt: '2026-08-20T16:00:00.000Z', artistId: 'artist-2' },
    ]
    const session = { ...SESSION, sets: [{ ...SET, applications: both }, ...SESSION.sets.slice(1)] }
    mockFetch({ ...SET_PAGE, '/api/admin/sessions/session-1': { ok: true, session }, 'PATCH /api/admin/sets/set-1': { ok: true, session } })
    renderAt('/admin/sessions/session-1')

    // Its links name each one after its artist.
    await screen.findByRole('button', { name: 'modifier : Set de Aurore et Brume' })
    const links = within(setsTable()).getAllByRole('link', { name: /^Candidature de/ })
    expect(links.map((link) => [link.textContent, link.getAttribute('aria-label'), link.getAttribute('href')])).toEqual([
      ['Candidature de Aurore', 'Candidature de Aurore, reçue le 15 août 2026', '/admin/candidatures/application-3'],
      ['Candidature de Brume', 'Candidature de Brume, reçue le 20 août 2026', '/admin/candidatures/application-4'],
    ])

    fireEvent.click(screen.getByRole('button', { name: 'modifier : Set de Aurore et Brume' }))
    await screen.findByRole('heading', { name: 'Set de Aurore et Brume' })
    await waitFor(() => expect(applicationPicker('Aurore')).toBeEnabled())
    expect(applicationValue('Aurore')).toBe('reçue le 15 août 2026')
    expect(applicationValue('Brume')).toBe('reçue le 20 août 2026')
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Set de Aurore et Brume' })).not.toBeInTheDocument())
    expect(requestsTo('PATCH', '/api/admin/sets/set-1')).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: 'modifier : Set de Aurore et Brume' }))
    await screen.findByRole('heading', { name: 'Set de Aurore et Brume' })
    await waitFor(() => expect(applicationPicker('Brume')).toBeEnabled())
    fireEvent.click(applicationPicker('Brume'))
    fireEvent.mouseDown(screen.getByRole('option', { name: 'aucune candidature' }))
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sets/set-1')).toHaveLength(1))
    expect(jsonBody(requestsTo('PATCH', '/api/admin/sets/set-1')[0])).toEqual({ applications: ['application-3'] })
  })

  // As Brume's application is rejected.
  const WITH_REJECTED = {
    '/api/admin/applications': {
      ok: true,
      total: APPLICATIONS_LIST.length,
      applications: APPLICATIONS_LIST.map((each) => (each.id === 'application-4' ? { ...each, status: 'rejected', decision: 'rejected' } : each)),
    },
  }
  const brumes = () => screen.getByRole('option', { name: /^reçue le 20\saoût\s2026/ })

  // Opens the form of the set of Aurore and Brume, with its session and its sets that have `status`, and Brume's applications.
  async function openWithRejected(status: Session['status']) {
    const session = { ...SESSION, status, sets: SESSION.sets.map((set) => ({ ...set, status })) }
    mockFetch({ ...SET_PAGE, ...WITH_REJECTED, '/api/admin/sessions/session-1': { ok: true, session } })
    renderAt('/admin/sessions/session-1')
    fireEvent.click(await screen.findByRole('button', { name: 'modifier : Set de Aurore et Brume' }))
    await screen.findByRole('heading', { name: 'Set de Aurore et Brume' })
    await waitFor(() => expect(applicationPicker('Brume')).toBeEnabled())
    fireEvent.click(applicationPicker('Brume'))
  }

  it("greys out its performers' rejected applications, which a planned set can't have", async () => {
    await openWithRejected('planned')
    expect(brumes()).toHaveTextContent('refusée')
    expect(brumes()).toHaveAttribute('aria-disabled', 'true')
    fireEvent.mouseDown(brumes())
    expect(screen.getByRole('listbox')).toBeVisible()
  })

  it("lets a cancelled set have its performers' rejected applications", async () => {
    await openWithRejected('cancelled')
    expect(brumes()).not.toHaveAttribute('aria-disabled')
    fireEvent.mouseDown(brumes())
    expect(applicationValue('Brume')).toBe('reçue le 20 août 2026')
  })

  it('shows only the name of a performer without any to pick', async () => {
    const onlyBrumes = APPLICATIONS_LIST.filter((application) => application.artistId === 'artist-2')
    mockFetch({ ...SET_PAGE, '/api/admin/applications': { ok: true, total: 1, applications: onlyBrumes } })
    renderAt('/admin/sessions/session-1')

    await openNew()
    expect(screen.queryByRole('combobox', { name: /^Candidature/ })).not.toBeInTheDocument()
    pick('Aurore')
    expect(screen.queryByRole('combobox', { name: /^Candidature/ })).not.toBeInTheDocument()
    // Brume's, her only one, is picked as she's added.
    pick('Brume')
    expect(applicationValue('Brume')).toBe('reçue le 20 août 2026')
    expect(screen.queryByRole('combobox', { name: 'Candidature de Aurore' })).not.toBeInTheDocument()
  })

  it("picks an added artist's only new or accepted application, and leaves the others' as they are, even as they're reordered", async () => {
    mockFetch({ ...SET_PAGE, 'POST /api/admin/sessions/session-1/sets': { ok: true, session: SESSION } })
    renderAt('/admin/sessions/session-1')

    await openNew()
    pick('Aurore')
    expect(applicationValue('Aurore')).toBe('reçue le 15 août 2026')
    fireEvent.click(applicationPicker('Aurore'))
    fireEvent.mouseDown(screen.getByRole('option', { name: 'aucune candidature' }))
    // Brume's is picked as she's added, and Aurore's stays as it was picked.
    pick('Brume')
    expect(applicationValue('Brume')).toBe('reçue le 20 août 2026')
    expect(applicationValue('Aurore')).toBe('aucune candidature')
    // Cyan's is planned already.
    pick('Cyan')
    expect(applicationValue('Cyan')).toBe('aucune candidature')
    await moveWithKeyboard(screen.getByRole('button', { name: 'réordonner Cyan' }), -1)
    expect(['Aurore', 'Cyan', 'Brume'].map(applicationValue)).toEqual([
      'aucune candidature',
      'aucune candidature',
      'reçue le 20 août 2026',
    ])
    fireEvent.click(screen.getByRole('button', { name: 'ajouter le set' }))
    await waitFor(() => expect(requestsTo('POST', '/api/admin/sessions/session-1/sets')).toHaveLength(1))
    expect(jsonBody(requestsTo('POST', '/api/admin/sessions/session-1/sets')[0])).toMatchObject({
      performers: [{ id: 'artist-1' }, { id: 'artist-3' }, { id: 'artist-2' }],
      applications: ['application-4'],
    })
  })

  it("picks none for an added artist who has several that are new or accepted, or a planned one, which can be picked by hand", async () => {
    const brumes = application('application-6', { artistId: 'artist-2' }, '2026-09-05T16:00:00.000Z', 'new', ['2026-12-12'])
    mockFetch({ ...SET_PAGE, '/api/admin/applications': { ok: true, total: 5, applications: [brumes, ...APPLICATIONS_LIST] } })
    renderAt('/admin/sessions/session-1')

    await openNew()
    pick('Brume')
    expect(applicationValue('Brume')).toBe('aucune candidature')
    pick('Cyan')
    expect(applicationValue('Cyan')).toBe('aucune candidature')
    fireEvent.click(applicationPicker('Cyan'))
    fireEvent.mouseDown(screen.getByRole('option', { name: /^reçue le 2\ssept.\s2026/ }))
    expect(applicationValue('Cyan')).toBe('reçue le 2 sept. 2026')
  })

  it.each(['done', 'cancelled'] as const)("takes a %s set's application away with its artist, and picks none for an artist who's added", async (status) => {
    mockFetch({ ...SET_PAGE, '/api/admin/sessions/session-1': { ok: true, session: withStatus(SESSION, status) } })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier : Set de Cyan' }))
    await screen.findByRole('heading', { name: 'Set de Cyan' })
    expect(applicationValue('Cyan')).toBe('reçue le 2 sept. 2026')
    // Not Aurore's, though it's her only one.
    pick('Aurore')
    expect(applicationValue('Aurore')).toBe('aucune candidature')
    expect(applicationValue('Cyan')).toBe('reçue le 2 sept. 2026')
    fireEvent.click(screen.getByRole('button', { name: 'retirer Cyan' }))
    expect(screen.queryByRole('combobox', { name: 'Candidature de Cyan' })).not.toBeInTheDocument()
    fireEvent.click(applicationPicker('Aurore'))
    expect(options()).toEqual(['aucune candidature', 'reçue le 15 août 2026nouvelle · 14 nov. 2026, 21 nov. 2026, 28 nov. 2026 (+1)'])
  })

  it.each([
    ['planned', 'reçue le 15 août 2026'],
    ['done', 'aucune candidature'],
    ['cancelled', 'aucune candidature'],
  ] as const)("doesn't pick a %s set's applications as its form opens, nor once an artist is added unless it's planned", async (status, picked) => {
    mockFetch({ ...LOGGED_IN, ...ARTISTS, '/api/admin/sessions/session-2': { ok: true, session: withStatus(UNDATED, status) } })
    renderAt('/admin/sessions/session-2')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier : Set de Brume' }))
    await screen.findByRole('heading', { name: 'Set de Brume' })
    // Not Brume's only one, since the set can be meant to have none.
    await waitFor(() => expect(applicationPicker('Brume')).toBeEnabled())
    expect(applicationValue('Brume')).toBe('aucune candidature')
    pick('Aurore')
    expect(applicationValue('Aurore')).toBe(picked)
    expect(applicationValue('Brume')).toBe('aucune candidature')
  })

  it('picks no application for a cancelled set in a planned session', async () => {
    mockFetch(SET_PAGE)
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier : Set' }))
    await screen.findByRole('heading', { name: 'Set' })
    pick('Aurore')
    expect(applicationValue('Aurore')).toBe('aucune candidature')
  })

  it("picks a new set's application in a done session", async () => {
    mockFetch({ ...LOGGED_IN, ...ARTISTS, '/api/admin/sessions/session-2': { ok: true, session: withStatus(UNDATED, 'done') } })
    renderAt('/admin/sessions/session-2')

    await openNew()
    pick('Aurore')
    expect(applicationValue('Aurore')).toBe('reçue le 15 août 2026')
  })

  it('offers no application but none to an added artist when the applications could not be loaded', async () => {
    mockFetch({ ...PAGE, ...ARTISTS, '/api/admin/applications': { ok: false, error: 'Boom' } })
    renderAt('/admin/sessions/session-1')

    await openNew()
    expect(screen.getByRole('alert')).toHaveTextContent("Les candidatures n'ont pas pu être chargées : Boom")
    pick('Aurore')
    // Rather than saying that Aurore has none, which the form doesn't know.
    expect(applicationValue('Aurore')).toBe('aucune candidature')
    fireEvent.click(applicationPicker('Aurore'))
    expect(options()).toEqual(['aucune candidature'])
  })

  it("keeps each performer's own application when the applications could not be loaded, which it says, and lets it be removed", async () => {
    mockFetch({ ...PAGE, ...ARTISTS, '/api/admin/applications': { ok: false, error: 'Boom' }, 'PATCH /api/admin/sets/set-2': { ok: true, session: SESSION } })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier : Set de Cyan' }))
    expect(await screen.findByRole('alert')).toHaveTextContent("Les candidatures n'ont pas pu être chargées : Boom")
    expect(applicationValue('Cyan')).toBe('reçue le 2 sept. 2026')
    pick('Aurore')
    expect(applicationValue('Aurore')).toBe('aucune candidature')
    expect(applicationValue('Cyan')).toBe('reçue le 2 sept. 2026')
    fireEvent.click(applicationPicker('Cyan'))
    expect(options()).toEqual(['aucune candidature', 'reçue le 2 sept. 2026'])
    fireEvent.mouseDown(screen.getByRole('option', { name: 'aucune candidature' }))
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sets/set-2')).toHaveLength(1))
    expect(jsonBody(requestsTo('PATCH', '/api/admin/sets/set-2')[0])).toMatchObject({ applications: [] })
  })

  it('says when the artists could not be loaded', async () => {
    mockFetch({ ...PAGE, ...APPLICATIONS, '/api/admin/artists': { ok: false, error: 'Boom' } })
    renderAt('/admin/sessions/session-1')

    await openNew({ usable: false })
    expect(await screen.findByRole('alert')).toHaveTextContent("Les artistes n'ont pas pu être chargés : Boom")
    expect(screen.getByRole('combobox', { name: 'Ajouter un artiste' })).toBeDisabled()

    // Its performers' genres aren't known: taking one out leaves the set's as they are.
    fireEvent.click(screen.getByRole('button', { name: 'modifier : Set de Aurore et Brume' }))
    await screen.findByRole('heading', { name: 'Set de Aurore et Brume' })
    // Once the artists couldn't be loaded.
    await waitFor(() => expectUsable(screen.getByRole('button', { name: 'retirer Brume' })))
    fireEvent.click(screen.getByRole('button', { name: 'retirer Brume' }))
    expect(foldedGenres()).toBe('techno')
  })

  describe("in a takeover's set", () => {
    const LE_BRUME = artist('artist-4', 'Le Brume', ['ambient'])
    // Ondes' artists, out of the order of their names, one of whom was deleted since.
    const members = [
      { id: 'artist-3', name: 'Cyan' },
      { id: 'artist-1', name: 'Aurore' },
      { id: 'artist-9', name: 'Zéphyr' },
      { id: 'artist-4', name: 'Le Brume' },
    ]
    const TAKEOVER_PAGE = {
      ...PAGE,
      ...APPLICATIONS,
      '/api/admin/artists': { ok: true, artists: [AURORE, BRUME, CYAN, LE_BRUME] },
      '/api/admin/collectives/collective-1': { ok: true, collective: { ...ONDES, members } },
    }
    const picker = () => screen.getByRole('combobox', { name: 'Ajouter un artiste' })

    it("picks a member's own application, never its collective's", async () => {
      mockFetch(TAKEOVER_PAGE)
      renderAt('/admin/sessions/session-1')

      await openNew()
      pick('Le Brume')
      expect(screen.queryByRole('combobox', { name: 'Candidature de Le Brume' })).not.toBeInTheDocument()
      pick('Aurore')
      expect(applicationValue('Aurore')).toBe('reçue le 15 août 2026')
    })

    it("offers its collective's artists first, in its order, marked with its name, which stay first while a name is typed, but not the set's", async () => {
      mockFetch(TAKEOVER_PAGE)
      renderAt('/admin/sessions/session-1')

      await openNew()
      pick('Cyan')
      fireEvent.click(picker())
      expect(options()).toEqual(['AuroreOndes', 'Le BrumeOndes', 'Brumebrume@example.com'])
      fireEvent.keyDown(picker(), { key: 'Escape' })

      // Ahead of Brume, whose name starts with it.
      fireEvent.change(picker(), { target: { value: 'brume' } })
      expect(options()).toEqual(['Le BrumeOndes', 'Brumebrume@example.com'])
      fireEvent.keyDown(picker(), { key: 'Enter' })
      expect(screen.getByRole('button', { name: 'retirer Le Brume' })).toBeInTheDocument()
    })

    it("shows right away, but its artists can't be picked until its collective is loaded, since they come first", async () => {
      const collective = held()
      mockFetch({ ...TAKEOVER_PAGE, '/api/admin/collectives/collective-1': collective.body })
      renderAt('/admin/sessions/session-1')

      await openNew({ usable: false })
      // Once the artists and the applications are loaded, which this set's form has none to show of.
      await waitFor(() => expect(requestsTo('GET', '/api/admin/applications')).toHaveLength(1))
      await act(async () => {})
      expect(picker()).toBeDisabled()
      expect(picker()).toHaveAttribute('placeholder', 'choisir un artiste…')

      await collective.answer({ ok: true, collective: { ...ONDES, members } })
      expect(picker()).toBeEnabled()
      fireEvent.click(picker())
      expect(options()).toEqual(['CyanOndes', 'AuroreOndes', 'Le BrumeOndes', 'Brumebrume@example.com'])
    })

    it('says when its collective could not be loaded, and offers the artists as in other sets', async () => {
      mockFetch({ ...TAKEOVER_PAGE, '/api/admin/collectives/collective-1': { ok: false, error: 'Boom' } })
      renderAt('/admin/sessions/session-1')

      await openNew()
      expect(screen.getByRole('alert')).toHaveTextContent("Le collectif du takeover n'a pas pu être chargé : Boom")
      fireEvent.click(picker())
      expect(options()).toEqual(['Auroreaurore@example.com', 'Brumebrume@example.com', 'Cyancyan@example.com', 'Le Brumele brume@example.com'])
    })

    it("doesn't load a collective for another type's set", async () => {
      mockFetch({ ...TAKEOVER_PAGE, '/api/admin/sessions/session-1': { ok: true, session: { ...SESSION, type: 'guest-mixes', takeover: null, application: null, title: 'GUEST MIXES' } } })
      renderAt('/admin/sessions/session-1')

      await openNew()
      fireEvent.click(picker())
      expect(options()).toEqual(['Auroreaurore@example.com', 'Brumebrume@example.com', 'Cyancyan@example.com', 'Le Brumele brume@example.com'])
      expect(requestsTo('GET', '/api/admin/collectives/collective-1')).toEqual([])
    })
  })
})

describe('Moving a set to another session', () => {
  // The next Saturday, from 21:00 to 22:00 in Québec, with a set of an hour, which is planned.
  const NEXT: Session = {
    ...UNDATED,
    id: 'session-5',
    start: '2026-11-22T02:00:00.000Z',
    end: '2026-11-22T03:00:00.000Z',
    durationMinutes: 60,
    name: 'SOIRÉE SUIVANTE',
    title: 'SOIRÉE SUIVANTE',
    sets: [studioSet('set-7', { performers: [{ id: 'artist-2', name: 'Brume' }], durationMinutes: 60 })],
  }
  const CANCELLED = SESSIONS[3]
  const MOVE_PAGE = { ...PAGE, ...ARTISTS, '/api/admin/sessions': { ok: true, total: 5, sessions: [UNDATED, NEXT, ...SESSIONS.slice(1)] } }
  const picker = () => screen.getByRole('combobox', { name: 'Session' })
  const go = () => screen.getByRole('button', { name: 'déplacer' })
  const notice = () => screen.queryByText(/a été déplacé dans la session/)

  it("only offers a resident their own sessions", async () => {
    const mine = (session: Session) => ({ ...session, assignees: [{ id: 'resident-id', email: 'resident@example.com' }] })
    mockFetch({
      ...MOVE_PAGE,
      '/api/admin/me': loggedInAs('resident'),
      '/api/admin/sessions/session-1': { ok: true, session: mine(SESSION) },
      '/api/admin/sessions': { ok: true, total: 5, sessions: [UNDATED, mine(NEXT), mine(SESSION), ...SESSIONS.slice(2)] },
    })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'déplacer : Set de Aurore et Brume' }))
    await waitFor(() => expect(picker()).toHaveAttribute('placeholder', 'choisir une session…'))
    fireEvent.click(picker())
    expect(options()).toEqual(['SOIRÉE SUIVANTE, sam. 21 nov. 202621 h – 22 h'])
  })

  it('picks the session among the others, the planned ones first, moves the set there, and says where it went, the focus on the next set', async () => {
    const left = { ...SESSION, status: 'done' as const, sets: [CYAN_SET, SESSION.sets[2]] }
    mockFetch({ ...MOVE_PAGE, 'PUT /api/admin/sets/set-1/session': { ok: true, session: { ...NEXT, sets: [...NEXT.sets, SET] }, previousSession: left } })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'déplacer : Set de Aurore et Brume' }))
    expect(screen.getByRole('heading', { level: 3, name: 'Déplacer le set de Aurore et Brume' })).toBeInTheDocument()
    await waitFor(() => expect(picker()).toHaveAttribute('placeholder', 'choisir une session…'))
    expect(picker()).toHaveFocus()
    expect(go()).toHaveAttribute('aria-disabled', 'true')
    expect(go()).toHaveAccessibleDescription("Choisissez d'abord une session.")

    // Not the session itself: the planned ones in the order of the list's default view, then the others, in the order
    // of its « toutes » view, with their status.
    fireEvent.click(picker())
    expect(options()).toEqual([
      'SOIRÉE SUIVANTE, sam. 21 nov. 202621 h – 22 h',
      'GUEST MIXES, date à déterminer3 h 00 min',
      'SOIRÉE, ven. 2 oct. 202620 h – 21 h · jouée',
      'LIVE PERFORMANCE, lun. 31 août 202620 h – 21 h · annulée',
    ])
    // Searched as the list of sessions is.
    fireEvent.change(picker(), { target: { value: 'samedi' } })
    expect(options()).toEqual(['SOIRÉE SUIVANTE, sam. 21 nov. 202621 h – 22 h'])
    fireEvent.mouseDown(screen.getByRole('option', { name: /^SOIRÉE SUIVANTE/ }))
    expect(go()).not.toHaveAttribute('aria-disabled')
    fireEvent.click(go())

    // The focus goes to the next set's « déplacer », in the commit that removes the row.
    expect(await focusedOnceSeen(() => expect(rows(setsTable())).toHaveLength(2))).toBe(screen.getByRole('button', { name: 'déplacer : Set de Cyan' }))
    expect(jsonBody(requestsTo('PUT', '/api/admin/sets/set-1/session')[0])).toEqual({ session: 'session-5' })
    expect(screen.queryByRole('heading', { level: 3 })).not.toBeInTheDocument()
    // The session it left, as the server then has it, which is now jouée.
    expect(within(screen.getByRole('group', { name: 'Statut' })).getByRole('button', { name: 'jouée' })).toHaveAttribute('aria-pressed', 'true')
    expect(notice()).toHaveTextContent(/^Le set de Aurore et Brume a été déplacé dans la session SOIRÉE SUIVANTE, sam\. 21 nov\. 2026\.$/)
    expect(within(notice()!).getByRole('link')).toHaveAttribute('href', '/admin/sessions/session-5')
    // It doesn't say that the sets of the session the set went to now add up to more than it: that session's page does.
    expect(screen.queryByText(/⚠/)).not.toBeInTheDocument()

    // Until another form opens.
    fireEvent.click(screen.getByRole('button', { name: 'ajouter un set' }))
    expect(notice()).not.toBeInTheDocument()
  })

  it("can't move the set while what's typed isn't picked, which the field says", async () => {
    mockFetch(MOVE_PAGE)
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'déplacer : Set de Aurore et Brume' }))
    await waitFor(() => expect(picker()).toHaveAttribute('placeholder', 'choisir une session…'))
    fireEvent.change(picker(), { target: { value: 'samedi' } })
    fireEvent.keyDown(picker(), { key: 'Enter' })
    fireEvent.change(picker(), { target: { value: 'zz' } })
    fireEvent.blur(picker())
    expect(screen.getByText('Choisissez une session dans la liste.', { selector: '.admin-field-error' })).toBeInTheDocument()
    expectUnavailable(go(), 'Choisissez une session dans la liste.')
    fireEvent.click(go())
    expect(requestsTo('PUT', '/api/admin/sets/set-1/session')).toEqual([])
  })

  it("moves the focus to the previous set's « déplacer » once the last one is moved, or to the heading once there are none", async () => {
    const two = { ...SESSION, sets: [SET, CYAN_SET] }
    mockFetch({
      ...MOVE_PAGE,
      '/api/admin/sessions/session-1': { ok: true, session: two },
      'PUT /api/admin/sets/set-2/session': { ok: true, session: { ...NEXT, sets: [...NEXT.sets, CYAN_SET] }, previousSession: { ...two, sets: [SET] } },
      'PUT /api/admin/sets/set-1/session': { ok: true, session: { ...NEXT, sets: [...NEXT.sets, CYAN_SET, SET] }, previousSession: { ...two, sets: [] } },
    })
    renderAt('/admin/sessions/session-1')

    for (const [name, next] of [
      ['Set de Cyan', () => screen.getByRole('button', { name: 'déplacer : Set de Aurore et Brume' })],
      ['Set de Aurore et Brume', () => screen.getByRole('heading', { level: 2, name: 'Sets' })],
    ] as const) {
      fireEvent.click(await screen.findByRole('button', { name: `déplacer : ${name}` }))
      await waitFor(() => expect(picker()).toHaveAttribute('placeholder', 'choisir une session…'))
      fireEvent.click(picker())
      fireEvent.mouseDown(screen.getByRole('option', { name: /^SOIRÉE SUIVANTE/ }))
      fireEvent.click(go())
      expect(await focusedOnceSeen(() => expect(screen.queryByRole('heading', { level: 3 })).not.toBeInTheDocument())).toBe(next())
      expect(notice()).toBeInTheDocument()
    }
  })

  it("can't move a set that isn't cancelled to a cancelled session, which it says, but moves a cancelled one, and says why the server refused", async () => {
    mockFetch({
      ...MOVE_PAGE,
      'PUT /api/admin/sets/set-3/session': { ok: false, error: 'This session is cancelled', session: CANCELLED, set: null },
    })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'déplacer : Set de Cyan' }))
    await waitFor(() => expect(picker()).toHaveAttribute('placeholder', 'choisir une session…'))
    fireEvent.click(picker())
    fireEvent.mouseDown(screen.getByRole('option', { name: /^LIVE PERFORMANCE/ }))
    expect(go()).toHaveAttribute('aria-disabled', 'true')
    expect(go()).toHaveAccessibleDescription('La session est annulée : on ne peut pas y déplacer le set.')
    fireEvent.click(go())
    expect(requestsTo('PUT', '/api/admin/sets/set-2/session')).toHaveLength(0)
    // A session that's played can be picked.
    fireEvent.click(picker())
    fireEvent.mouseDown(screen.getByRole('option', { name: /^SOIRÉE,/ }))
    expect(go()).not.toHaveAttribute('aria-disabled')

    // Closed, the focus goes back to the button that opened it.
    fireEvent.click(screen.getByRole('button', { name: 'annuler' }))
    expect(screen.queryByRole('heading', { level: 3 })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'déplacer : Set de Cyan' })).toHaveFocus()

    fireEvent.click(screen.getByRole('button', { name: 'déplacer : Set' }))
    await waitFor(() => expect(picker()).toHaveAttribute('placeholder', 'choisir une session…'))
    fireEvent.click(picker())
    fireEvent.mouseDown(screen.getByRole('option', { name: /^LIVE PERFORMANCE/ }))
    expect(go()).not.toHaveAttribute('aria-disabled')
    fireEvent.click(go())
    // In the panel, which stays open, naming the session in the way, linked.
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(
      /^Le set « Set » n'a pas pu être déplacé dans une autre session : This session is cancelled \(LIVE PERFORMANCE, lun\. 31 août 2026\)$/,
    )
    expect(within(alert).getByRole('link')).toHaveAttribute('href', '/admin/sessions/session-4')
    expect(screen.getByRole('heading', { level: 3, name: 'Déplacer le set' })).toBeInTheDocument()
    expect(rows(setsTable())).toHaveLength(3)
  })

  it("is one of the forms open one at a time, closed once its set is deleted, and says when the sessions can't be loaded", async () => {
    mockFetch({
      ...MOVE_PAGE,
      '/api/admin/sessions': { ok: false, error: 'Boom' },
      'DELETE /api/admin/sets/set-2': { ok: true, session: { ...SESSION, sets: SESSION.sets.filter(({ id }) => id !== 'set-2') } },
    })
    renderAt('/admin/sessions/session-1')

    fireEvent.click(await screen.findByRole('button', { name: 'déplacer : Set de Cyan' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Les sessions n'ont pas pu être chargées : Boom"))
    fireEvent.click(picker())
    expect(options()).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'modifier : Set de Cyan' }))
    expect(await screen.findByRole('heading', { level: 3, name: 'Set de Cyan' })).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Session' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'déplacer : Set de Cyan' }))
    expect(screen.getByRole('heading', { level: 3, name: 'Déplacer le set de Cyan' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 3, name: 'Set de Cyan' })).not.toBeInTheDocument()
    vi.spyOn(window, 'confirm').mockReturnValueOnce(true)
    fireEvent.click(screen.getByRole('button', { name: 'supprimer : Set de Cyan' }))
    await waitFor(() => expect(rows(setsTable())).toHaveLength(2))
    expect(screen.queryByRole('heading', { level: 3 })).not.toBeInTheDocument()
  })
})

// Fills a new session's form in, from 21:00 on Saturday, November 14, 2026, to 1:00 the next day, as guest mixes, unless
// it's told otherwise.
async function fillIn({ day = '2026-11-14', start = '21:00', endDay = '2026-11-15', end = '01:00', type = 'Guest mixes' as string | null } = {}) {
  await screen.findByRole('group', { name: 'Début' })
  fireEvent.change(dayInput('Début'), { target: { value: day } })
  typeTime(timeField('Début'), start)
  fireEvent.change(dayInput('Fin'), { target: { value: endDay } })
  typeTime(timeField('Fin'), end)
  if (type) fireEvent.click(screen.getByRole('radio', { name: type }))
}

describe('Adding a session', () => {
  const NEW = { ...LOGGED_IN, ...COLLECTIVES, ...RA_EVENTS }

  it('adds a session, from its start to its end, each a day and a time, with the team member as its only assignee, and goes to its page', async () => {
    mockFetch({ ...NEW, 'POST /api/admin/sessions': { ok: true, session: SESSION } })
    renderAt('/admin/sessions/nouvelle')

    await fillIn()
    const assigned = within(screen.getByRole('group', { name: 'Responsables' })).getAllByRole('listitem')
    expect(assigned.map((item) => item.textContent)).toEqual(['admin@example.com (vous)×'])
    expect(lasts()).toHaveTextContent(/^Dure 4 h\.$/)
    fireEvent.change(screen.getByLabelText('Nom'), { target: { value: '  HAUTE   RIVE ' } })
    fireEvent.click(screen.getByRole('button', { name: 'ajouter la session' }))

    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/sessions\/session-1$/))
    expect(sentSession(requestsTo('POST', '/api/admin/sessions')[0])).toEqual({
      start: '2026-11-14T21:00-05:00',
      durationMinutes: 240,
      type: 'guest-mixes',
      takeover: null,
      application: null,
      name: 'HAUTE RIVE',
      raEvent: null,
      description: '',
      assignees: ['admin-id'],
      sets: [],
    })
  })

  it("fills its times in from one of the programmation's time slots, picked before its day, or only its duration without a date", async () => {
    mockFetch({ ...NEW, 'POST /api/admin/sessions': { ok: true, session: SESSION } })
    renderAt('/admin/sessions/nouvelle')

    await screen.findByRole('group', { name: 'Début' })
    fireEvent.click(slot('13 h – 17 h'))
    expect(slot('13 h – 17 h')).toHaveAttribute('aria-pressed', 'true')
    expect(shownTime(timeField('Début'))).toBe('13 h 00')
    expect(shownTime(timeField('Fin'))).toBe('17 h 00')
    // The end takes the start's day once it has one.
    fireEvent.change(dayInput('Début'), { target: { value: '2026-11-14' } })
    expect(dayInput('Fin')).toHaveValue('2026-11-14')
    expect(slot('13 h – 17 h')).toHaveAttribute('aria-pressed', 'true')

    // Without a date, a slot only gives the session its length, and none shows as picked.
    fireEvent.click(screen.getByLabelText('date à déterminer'))
    const duration = within(screen.getByRole('group', { name: 'Durée' }))
    fireEvent.change(duration.getByLabelText('heures'), { target: { value: '2' } })
    expect(slot('13 h – 17 h')).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(slot('11 h – 15 h'))
    expect(duration.getByLabelText('heures')).toHaveValue(4)
    expect(duration.getByLabelText('minutes')).toHaveValue(0)
    expect(slot('11 h – 15 h')).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(screen.getByRole('radio', { name: 'Guest mixes' }))
    fireEvent.click(screen.getByRole('button', { name: 'ajouter la session' }))
    await waitFor(() => expect(requestsTo('POST', '/api/admin/sessions')).toHaveLength(1))
    expect(sentSession(requestsTo('POST', '/api/admin/sessions')[0])).toMatchObject({ start: null, durationMinutes: 240 })
  })

  it('adds a session with its own description, of at most 5000 characters, and a flyer', async () => {
    mockFetch({ ...NEW, 'POST /api/admin/sessions': { ok: true, session: SESSION } })
    renderAt('/admin/sessions/nouvelle')

    await fillIn()
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'x'.repeat(5001) } })
    fireEvent.blur(screen.getByLabelText('Description'))
    expect(screen.getByText('La description dépasse 5000 caractères.')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: ' Une soirée.\n\nDeux salles. ' } })
    fireEvent.change(screen.getByLabelText('Flyer'), { target: { files: [new File(['flyer'], 'flyer.jpg', { type: 'image/jpeg' })] } })
    fireEvent.click(screen.getByRole('button', { name: 'ajouter la session' }))

    await waitFor(() => expect(requestsTo('POST', '/api/admin/sessions')).toHaveLength(1))
    const sent = requestsTo('POST', '/api/admin/sessions')[0].body as FormData
    expect(JSON.parse(sent.get('session') as string)).toMatchObject({ description: 'Une soirée.\n\nDeux salles.' })
    expect((sent.get('flyer') as File).name).toBe('flyer.jpg')
  })

  it('needs a type, picked among them in order, a collective for a takeover only, and a name for another kind of session', async () => {
    mockFetch({ ...NEW, 'POST /api/admin/sessions': { ok: true, session: SESSION } })
    renderAt('/admin/sessions/nouvelle')

    await fillIn({ type: null })
    const types = within(screen.getByRole('group', { name: 'Type' }))
    expect(types.getAllByRole('radio').map((radio) => radio.parentElement!.textContent)).toEqual(['Guest mixes', 'Live performance', 'Takeover', 'Synth meetup', 'Autre'])
    expect(types.getAllByRole('radio').filter((radio) => (radio as HTMLInputElement).checked)).toEqual([])
    expect(screen.getByLabelText('Nom')).toHaveAttribute('placeholder', 'p. ex. LISTENING PARTY')
    fireEvent.click(screen.getByRole('button', { name: 'ajouter la session' }))
    expect(await screen.findByText('Choisissez le type de la session.')).toBeInTheDocument()

    // Only a takeover has a collective, which it needs, and which gives it its name.
    expect(screen.queryByRole('combobox', { name: 'Collectif' })).not.toBeInTheDocument()
    fireEvent.click(types.getByRole('radio', { name: 'Takeover' }))
    expect(screen.queryByText('Choisissez le type de la session.')).not.toBeInTheDocument()
    expect(await screen.findByText('Choisissez le collectif du takeover.')).toBeInTheDocument()
    expect(screen.getByLabelText('Nom')).toHaveAttribute('placeholder', 'NOM DU COLLECTIF TAKEOVER')
    const collective = screen.getByRole('combobox', { name: 'Collectif' })
    fireEvent.click(collective)
    fireEvent.mouseDown(screen.getByRole('option', { name: /^Ondes/ }))
    expect(screen.getByLabelText('Nom')).toHaveAttribute('placeholder', 'ONDES TAKEOVER')

    // Another type doesn't send it, but keeps it while the form is open.
    fireEvent.click(types.getByRole('radio', { name: 'Synth meetup' }))
    expect(screen.queryByRole('combobox', { name: 'Collectif' })).not.toBeInTheDocument()
    expect(screen.getByLabelText('Nom')).toHaveAttribute('placeholder', 'SYNTH MEETUPS')
    fireEvent.click(types.getByRole('radio', { name: 'Takeover' }))
    expect(screen.getByRole('combobox', { name: 'Collectif' })).toHaveValue('Ondes')

    fireEvent.click(types.getByRole('radio', { name: 'Autre' }))
    expect(screen.getByLabelText('Nom')).toHaveAttribute('placeholder', 'p. ex. LISTENING PARTY')
    expect(await screen.findByText('Indiquez le nom de la session.')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Nom'), { target: { value: 'ATELIER DE DJing' } })
    fireEvent.click(screen.getByRole('button', { name: 'ajouter la session' }))
    await waitFor(() => expect(requestsTo('POST', '/api/admin/sessions')).toHaveLength(1))
    expect(sentSession(requestsTo('POST', '/api/admin/sessions')[0])).toMatchObject({ type: 'other', takeover: null, name: 'ATELIER DE DJing' })
  })

  it('says that something is missing only once the form is sent, but what is wrong once its field, or « Quand », is left', async () => {
    mockFetch(NEW)
    renderAt('/admin/sessions/nouvelle')

    // Picking the start's day, then leaving « Quand », says nothing of the times, which are missing, nor does leaving the
    // name of an "Autre".
    await screen.findByRole('group', { name: 'Début' })
    act(() => dayInput('Début').focus())
    fireEvent.change(dayInput('Début'), { target: { value: '2026-11-14' } })
    act(() => screen.getByRole('radio', { name: 'Autre' }).focus())
    fireEvent.click(screen.getByRole('radio', { name: 'Autre' }))
    act(() => screen.getByLabelText('Nom').focus())
    act(() => screen.getByLabelText('Description').focus())
    expect(document.querySelectorAll('.admin-field-error')).toHaveLength(0)

    // An end before the start is wrong, which shows once « Quand » is left, rather than as it's typed.
    typeTime(timeField('Début'), '21:00')
    typeTime(timeField('Fin'), '20:00')
    expect(screen.queryByText('La fin doit être après le début.')).not.toBeInTheDocument()
    act(() => screen.getByLabelText('Description').focus())
    expect(screen.getByText('La fin doit être après le début.')).toBeInTheDocument()

    // So is a duration of nothing, unlike one that's left empty.
    fireEvent.click(screen.getByLabelText('date à déterminer'))
    const hours = within(screen.getByRole('group', { name: 'Durée' })).getByLabelText('heures')
    act(() => hours.focus())
    act(() => screen.getByLabelText('Description').focus())
    expect(document.querySelectorAll('.admin-field-error')).toHaveLength(0)
    fireEvent.change(hours, { target: { value: '0' } })
    act(() => hours.focus())
    act(() => screen.getByLabelText('Description').focus())
    expect(screen.getByText('La durée est invalide.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'ajouter la session' }))
    expect(await screen.findByText('Indiquez le nom de la session.')).toBeInTheDocument()
    expect(requestsTo('POST', '/api/admin/sessions')).toHaveLength(0)
  })

  it('counts a day or a time that is only partly typed as wrong once « Quand » is left, rather than as missing', async () => {
    mockFetch(NEW)
    renderAt('/admin/sessions/nouvelle')

    await screen.findByRole('group', { name: 'Début' })
    act(() => dayInput('Début').focus())
    typeUnreadable(dayInput('Début'))
    typeTime(timeField('Début'), '21')
    expect(shownTime(timeField('Début'))).toBe('21 h ––')
    act(() => screen.getByLabelText('Description').focus())
    expect(screen.getByText('La date de début est invalide.')).toBeInTheDocument()
    expect(dayInput('Début')).toHaveAttribute('aria-invalid', 'true')
    expect(timeHour('Début')).toHaveAttribute('aria-invalid', 'true')

    clearUnreadable(dayInput('Début'))
    fireEvent.change(dayInput('Début'), { target: { value: '2026-11-14' } })
    expect(screen.getByText("L'heure de début est invalide.")).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'ajouter la session' }))
    await waitFor(() => expect(timeHour('Début')).toHaveFocus())
    expect(screen.queryByText("Indiquez l'heure de début.")).not.toBeInTheDocument()
    expect(requestsTo('POST', '/api/admin/sessions')).toHaveLength(0)
  })

  it('forgets a day that can not be read once « date à déterminer » hides it, since it then shows none', async () => {
    mockFetch(NEW)
    renderAt('/admin/sessions/nouvelle')

    await screen.findByRole('group', { name: 'Début' })
    typeUnreadable(dayInput('Début'))
    fireEvent.click(screen.getByLabelText('date à déterminer'))
    fireEvent.click(screen.getByLabelText('date à déterminer'))
    expect(dayInput('Début')).toHaveValue('')
    fireEvent.click(screen.getByRole('button', { name: 'ajouter la session' }))
    expect(await screen.findByText('Choisissez la date de début.')).toBeInTheDocument()
    expect(screen.queryByText('La date de début est invalide.')).not.toBeInTheDocument()
  })

  it("adds a session whose date isn't known, keeping how long its times said it lasts", async () => {
    mockFetch({ ...NEW, 'POST /api/admin/sessions': { ok: true, session: UNDATED } })
    renderAt('/admin/sessions/nouvelle')

    await fillIn({ start: '20:00', endDay: '2026-11-14', end: '23:30' })
    fireEvent.click(screen.getByLabelText('date à déterminer'))
    const duration = within(screen.getByRole('group', { name: 'Durée' }))
    expect(duration.getByLabelText('heures')).toHaveValue(3)
    expect(duration.getByLabelText('minutes')).toHaveValue(30)
    expect(screen.queryByRole('group', { name: 'Début' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'ajouter la session' }))

    await waitFor(() => expect(requestsTo('POST', '/api/admin/sessions')).toHaveLength(1))
    expect(sentSession(requestsTo('POST', '/api/admin/sessions')[0])).toMatchObject({ start: null, durationMinutes: 210 })
  })

  it('needs the duration of a session without a date, which can be more than a day', async () => {
    mockFetch({ ...NEW, 'POST /api/admin/sessions': { ok: true, session: UNDATED } })
    renderAt('/admin/sessions/nouvelle')

    fireEvent.click(await screen.findByLabelText('date à déterminer'))
    fireEvent.click(screen.getByRole('radio', { name: 'Guest mixes' }))
    fireEvent.click(screen.getByRole('button', { name: 'ajouter la session' }))
    expect(await screen.findByText('Indiquez la durée de la session.')).toBeInTheDocument()
    fireEvent.change(within(screen.getByRole('group', { name: 'Durée' })).getByLabelText('heures'), { target: { value: '150' } })
    fireEvent.click(screen.getByRole('button', { name: 'ajouter la session' }))
    await waitFor(() => expect(requestsTo('POST', '/api/admin/sessions')).toHaveLength(1))
    expect(sentSession(requestsTo('POST', '/api/admin/sessions')[0])).toMatchObject({ start: null, durationMinutes: 9000 })
  })

  it("fills the end in from the duration once the start's time, then its day, are entered after un-checking « date à déterminer »", async () => {
    mockFetch(NEW)
    renderAt('/admin/sessions/nouvelle')

    fireEvent.click(await screen.findByLabelText('date à déterminer'))
    fireEvent.change(within(screen.getByRole('group', { name: 'Durée' })).getByLabelText('heures'), { target: { value: '2' } })
    fireEvent.change(within(screen.getByRole('group', { name: 'Durée' })).getByLabelText('minutes'), { target: { value: '30' } })
    fireEvent.click(screen.getByLabelText('date à déterminer'))
    typeTime(timeField('Début'), '23:00')
    expect(shownTime(timeField('Fin'))).toBe('–– h ––')
    fireEvent.change(dayInput('Début'), { target: { value: '2026-11-14' } })
    expect(dayInput('Fin')).toHaveValue('2026-11-15')
    expect(shownTime(timeField('Fin'))).toBe('1 h 30')
    expect(lasts()).toHaveTextContent(/^Dure 2 h 30\.$/)
  })

  it('leaves an end time that is only partly typed, which is not empty, once the start is entered', async () => {
    mockFetch(NEW)
    renderAt('/admin/sessions/nouvelle')

    fireEvent.click(await screen.findByLabelText('date à déterminer'))
    fireEvent.change(within(screen.getByRole('group', { name: 'Durée' })).getByLabelText('heures'), { target: { value: '2' } })
    fireEvent.click(screen.getByLabelText('date à déterminer'))
    typeTime(timeField('Fin'), '01')
    typeTime(timeField('Début'), '23:00')
    fireEvent.change(dayInput('Début'), { target: { value: '2026-11-14' } })
    expect(dayInput('Fin')).toHaveValue('2026-11-14')
    expect(shownTime(timeField('Fin'))).toBe('1 h ––')
    act(() => screen.getByLabelText('Description').focus())
    expect(screen.getByText("L'heure de fin est invalide.")).toBeInTheDocument()
  })

  it('adds a session that lasts several days', async () => {
    mockFetch({ ...NEW, 'POST /api/admin/sessions': { ok: true, session: SESSION } })
    renderAt('/admin/sessions/nouvelle')

    await fillIn({ day: '2026-11-13', start: '18:00', endDay: '2026-11-15', end: '02:00' })
    expect(lasts()).toHaveTextContent(/^Dure 32 h\.$/)
    fireEvent.click(screen.getByRole('button', { name: 'ajouter la session' }))
    await waitFor(() => expect(requestsTo('POST', '/api/admin/sessions')).toHaveLength(1))
    expect(sentSession(requestsTo('POST', '/api/admin/sessions')[0])).toMatchObject({ start: '2026-11-13T18:00-05:00', durationMinutes: 1920 })
  })

  it("refuses an end that isn't after the start, rather than moving it to the next day", async () => {
    mockFetch(NEW)
    renderAt('/admin/sessions/nouvelle')

    await fillIn({ endDay: '2026-11-14' })
    fireEvent.click(screen.getByRole('button', { name: 'ajouter la session' }))
    expect(await screen.findByText('La fin doit être après le début.')).toBeInTheDocument()
    expect(timeHour('Fin')).toHaveAttribute('aria-invalid', 'true')
    expect(lasts()).not.toBeInTheDocument()
    expect(requestsTo('POST', '/api/admin/sessions')).toHaveLength(0)
  })

  it("gives the end the start's day, then keeps its distance in days from it, even when the start's day is only partly typed, or cleared, on the way", async () => {
    mockFetch(NEW)
    renderAt('/admin/sessions/nouvelle')

    await screen.findByRole('group', { name: 'Début' })
    fireEvent.change(dayInput('Début'), { target: { value: '2026-11-14' } })
    expect(dayInput('Fin')).toHaveValue('2026-11-14')
    // Changed by hand, it keeps that distance.
    fireEvent.change(dayInput('Fin'), { target: { value: '2026-11-16' } })
    fireEvent.change(dayInput('Début'), { target: { value: '2026-11-20' } })
    expect(dayInput('Fin')).toHaveValue('2026-11-22')
    // As a day is typed.
    typeUnreadable(dayInput('Début'))
    expect(dayInput('Fin')).toHaveValue('2026-11-22')
    clearUnreadable(dayInput('Début'))
    expect(dayInput('Fin')).toHaveValue('2026-11-22')
    fireEvent.change(dayInput('Début'), { target: { value: '2026-11-02' } })
    fireEvent.change(dayInput('Début'), { target: { value: '2026-11-27' } })
    expect(dayInput('Fin')).toHaveValue('2026-11-29')
  })

  it("refuses a time that the clocks skip, at the start or at the end", async () => {
    mockFetch(NEW)
    renderAt('/admin/sessions/nouvelle')

    const skipped = "Cette heure n'existe pas cette nuit-là, au passage à l'heure d'été."
    await fillIn({ day: '2026-03-08', start: '02:30', endDay: '2026-03-08', end: '04:00' })
    fireEvent.click(screen.getByRole('button', { name: 'ajouter la session' }))
    expect(await screen.findByText(skipped)).toBeInTheDocument()
    expect(timeHour('Début')).toHaveAttribute('aria-invalid', 'true')

    await fillIn({ day: '2026-03-07', start: '23:00', endDay: '2026-03-08', end: '02:30' })
    expect(await screen.findByText(skipped)).toBeInTheDocument()
    expect(timeHour('Fin')).toHaveAttribute('aria-invalid', 'true')
    expect(requestsTo('POST', '/api/admin/sessions')).toHaveLength(0)
  })

  it('picks the event on RA among every one read from RA, the upcoming ones first, found by title, day or number', async () => {
    mockFetch({ ...NEW, 'POST /api/admin/sessions': { ok: true, session: SESSION } })
    renderAt('/admin/sessions/nouvelle')
    await fillIn()

    expect(screen.queryByLabelText("Lien de l'événement")).not.toBeInTheDocument()
    const picker = screen.getByRole('combobox', { name: 'Événement RA' })
    await waitFor(() => expect(picker).not.toHaveAttribute('placeholder', 'chargement des événements…'))
    expect(requestsTo('GET', RA_EVENTS_URL)).toHaveLength(1)
    expect(picker).toHaveValue('Aucun événement RA')
    fireEvent.click(picker)
    // Each by the day it starts on in Québec, e.g. October 31, though it's November 1 in UTC.
    expect(options()).toEqual([
      'Aucun événement RA',
      'ONDES TAKEOVER, sam. 5 déc. 2026n° 2300000',
      'PLUS TARD, dim. 10 janv. 2027n° 2400000',
      'HAUTE RIVE TAKEOVER, sam. 31 oct. 2026n° 6683745',
      'PLUS TÔT, mar. 1 sept. 2026n° 6683748',
    ])

    const found = (query: string) => {
      fireEvent.change(picker, { target: { value: query } })
      return options()
    }
    expect(found('plus')).toEqual(['PLUS TARD, dim. 10 janv. 2027n° 2400000', 'PLUS TÔT, mar. 1 sept. 2026n° 6683748'])
    expect(found('31 oct')).toEqual(['HAUTE RIVE TAKEOVER, sam. 31 oct. 2026n° 6683745'])
    expect(found('samedi 5 décembre 2026')).toEqual(['ONDES TAKEOVER, sam. 5 déc. 2026n° 2300000'])
    expect(found('haute 31 oct')).toEqual(['HAUTE RIVE TAKEOVER, sam. 31 oct. 2026n° 6683745'])
    // As an event's day is shown, with "mar" for mardi, or by its weekday and day alone.
    expect(found('mar 1 sept')).toEqual(['PLUS TÔT, mar. 1 sept. 2026n° 6683748'])
    expect(found('mar 1')).toEqual(['PLUS TÔT, mar. 1 sept. 2026n° 6683748'])
    expect(found('mar. 1 sept. 2026')).toEqual(['PLUS TÔT, mar. 1 sept. 2026n° 6683748'])
    // A number, or part of one, exactly, without the typos titles allow for.
    expect(found('8374')).toEqual(['HAUTE RIVE TAKEOVER, sam. 31 oct. 2026n° 6683745', 'PLUS TÔT, mar. 1 sept. 2026n° 6683748'])
    expect(found('45')).toEqual(['HAUTE RIVE TAKEOVER, sam. 31 oct. 2026n° 6683745'])
    // Digits are searched in titles and days too, e.g. a year, or a day of the month.
    expect(found('2026')).toEqual([
      'ONDES TAKEOVER, sam. 5 déc. 2026n° 2300000',
      'HAUTE RIVE TAKEOVER, sam. 31 oct. 2026n° 6683745',
      'PLUS TÔT, mar. 1 sept. 2026n° 6683748',
    ])
    expect(found('5')).toEqual(['ONDES TAKEOVER, sam. 5 déc. 2026n° 2300000', 'HAUTE RIVE TAKEOVER, sam. 31 oct. 2026n° 6683745'])
    // A link to an event's page finds that one, if it's offered.
    expect(found('https://www.ra.co/events/6683745/?ref=x')).toEqual(['HAUTE RIVE TAKEOVER, sam. 31 oct. 2026n° 6683745'])
    expect(found('ra.co/events/2300000')).toEqual(['ONDES TAKEOVER, sam. 5 déc. 2026n° 2300000'])
    expect(found('https://ra.co/events/1234567')).toEqual([])
    expect(found(' 6683748 ')).toEqual(['PLUS TÔT, mar. 1 sept. 2026n° 6683748'])
    fireEvent.keyDown(picker, { key: 'Enter' })
    expect(spaced((picker as HTMLInputElement).value)).toBe('PLUS TÔT, mar. 1 sept. 2026')
    expect(screen.getByRole('link', { name: 'https://ra.co/events/6683748' })).toHaveAttribute('href', 'https://ra.co/events/6683748')

    fireEvent.click(screen.getByRole('button', { name: 'ajouter la session' }))
    await waitFor(() => expect(requestsTo('POST', '/api/admin/sessions')).toHaveLength(1))
    expect(sentSession(requestsTo('POST', '/api/admin/sessions')[0])).toMatchObject({ raEvent: '6683748' })
  })

  it('starts as the takeover of the collective of the link that leads to it, sent by its id, unless it is unknown', async () => {
    mockFetch({ ...NEW, 'POST /api/admin/sessions': { ok: true, session: SESSION } })
    const first = renderAt('/admin/sessions/nouvelle?takeover=collective-1')
    expect(await screen.findByRole('combobox', { name: 'Collectif' })).toHaveValue('Ondes')
    expect(screen.getByRole('radio', { name: 'Takeover' })).toBeChecked()
    // Its application, the collective's only one, is picked with it.
    expect(screen.getByRole('combobox', { name: 'Candidature' })).toHaveValue('Reçue le 1 septembre 2026')
    fireEvent.click(screen.getByRole('combobox', { name: 'Candidature' }))
    expect(options()).toEqual(['Aucune candidature', 'Reçue le 1 septembre 2026retenue · 14 nov. 2026, 21 nov. 2026'])
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Candidature' }), { key: 'Escape' })
    await fillIn({ type: null })
    fireEvent.click(screen.getByRole('button', { name: 'ajouter la session' }))
    await waitFor(() => expect(requestsTo('POST', '/api/admin/sessions')).toHaveLength(1))
    expect(sentSession(requestsTo('POST', '/api/admin/sessions')[0])).toMatchObject({ type: 'takeover', takeover: 'collective-1', application: 'application-1' })
    first.unmount()

    renderAt('/admin/sessions/nouvelle?takeover=unknown')
    expect(await screen.findByRole('radio', { name: 'Takeover' })).not.toBeChecked()
    expect(screen.queryByRole('combobox', { name: 'Collectif' })).not.toBeInTheDocument()
  })

  it('waits for the collectives and the applications it starts from as a takeover, but not for the team', async () => {
    const applications = held()
    const team = held()
    mockFetch({ ...NEW, '/api/admin/applications': applications.body, '/api/admin/team-members': team.body })
    renderAt('/admin/sessions/nouvelle?takeover=collective-1')

    await waitFor(() => expect(requestsTo('GET', '/api/admin/collectives')).toHaveLength(1))
    // Time enough for the form to show, if it didn't wait.
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(screen.queryByRole('group', { name: 'Quand' })).not.toBeInTheDocument()

    await applications.answer(APPLICATIONS['/api/admin/applications'])
    expect(await screen.findByRole('combobox', { name: 'Collectif' })).toHaveValue('Ondes')
    expect(screen.getByRole('combobox', { name: 'Candidature' })).toHaveValue('Reçue le 1 septembre 2026')
    expect(screen.getByRole('combobox', { name: 'Ajouter un responsable' })).toBeDisabled()
    expect(screen.getByRole('group', { name: 'Responsables' })).toHaveTextContent('admin@example.com (vous)')
  })

  it("picks the application of the collective of the link as when the collective is picked in the form", async () => {
    const VAGUES: Collective = { ...ONDES, id: 'collective-2', name: 'Vagues', email: 'vagues@example.com' }
    mockFetch({ ...NEW, '/api/admin/collectives': { ok: true, collectives: [ONDES, VAGUES] } })
    renderAt('/admin/sessions/nouvelle?takeover=collective-1')

    const picker = await screen.findByRole('combobox', { name: 'Candidature' })
    expect(picker).toHaveValue('Reçue le 1 septembre 2026')
    // Taken away with another collective, which has none, and picked again with Ondes.
    fireEvent.click(screen.getByRole('combobox', { name: 'Collectif' }))
    fireEvent.mouseDown(screen.getByRole('option', { name: /^Vagues/ }))
    expect(picker).toHaveValue('')
    expect(picker).toHaveAttribute('placeholder', 'Aucune candidature de ce collectif.')
    fireEvent.click(screen.getByRole('combobox', { name: 'Collectif' }))
    fireEvent.mouseDown(screen.getByRole('option', { name: /^Ondes/ }))
    expect(picker).toHaveValue('Reçue le 1 septembre 2026')
  })

  it("says when there is no application to pick, before the takeover's collective is picked, or when it has none", async () => {
    const VAGUES: Collective = { ...ONDES, id: 'collective-2', name: 'Vagues', email: 'vagues@example.com' }
    mockFetch({ ...NEW, '/api/admin/collectives': { ok: true, collectives: [ONDES, VAGUES] } })
    renderAt('/admin/sessions/nouvelle')

    fireEvent.click(await screen.findByRole('radio', { name: 'Takeover' }))
    const picker = screen.getByRole('combobox', { name: 'Candidature' })
    expect(picker).toHaveValue('')
    expect(picker).toHaveAttribute('placeholder', "Choisissez d'abord le collectif.")
    fireEvent.click(screen.getByRole('combobox', { name: 'Collectif' }))
    fireEvent.mouseDown(screen.getByRole('option', { name: /^Vagues/ }))
    expect(picker).toHaveValue('')
    expect(picker).toHaveAttribute('placeholder', 'Aucune candidature de ce collectif.')
    // Ondes' only one is picked with it.
    fireEvent.click(screen.getByRole('combobox', { name: 'Collectif' }))
    fireEvent.mouseDown(screen.getByRole('option', { name: /^Ondes/ }))
    expect(picker).toHaveValue('Reçue le 1 septembre 2026')
  })

  it('offers no application but none when the applications could not be loaded, which it says', async () => {
    mockFetch({ ...NEW, '/api/admin/applications': { ok: false, error: 'Boom' } })
    renderAt('/admin/sessions/nouvelle?takeover=collective-1')

    expect(await screen.findByRole('alert')).toHaveTextContent("Les candidatures n'ont pas pu être chargées : Boom")
    // Rather than saying that the collective has none, which the form doesn't know.
    expect(screen.getByRole('combobox', { name: 'Candidature' })).toHaveValue('Aucune candidature')
    fireEvent.click(screen.getByRole('combobox', { name: 'Candidature' }))
    expect(options()).toEqual(['Aucune candidature'])
  })

  it("shows the server's error, linking to the session it would overlap", async () => {
    mockFetch({ ...NEW, 'POST /api/admin/sessions': { ok: false, error: 'Another session overlaps this one', session: SESSION, set: null } })
    renderAt('/admin/sessions/nouvelle')

    await fillIn()
    fireEvent.click(screen.getByRole('button', { name: 'ajouter la session' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent("La session n'a pas pu être ajoutée : Another session overlaps this one (ONDES TAKEOVER, sam. 14 nov. 2026)")
    expect(within(alert).getByRole('link')).toHaveAttribute('href', '/admin/sessions/session-1')
  })

  it('says when the collectives could not be loaded', async () => {
    mockFetch({ ...NEW, '/api/admin/collectives': { ok: false, error: 'Boom' } })
    renderAt('/admin/sessions/nouvelle')

    expect(await screen.findByRole('alert')).toHaveTextContent("Les collectifs n'ont pas pu être chargés : Boom")
    fireEvent.click(screen.getByRole('radio', { name: 'Takeover' }))
    expect(screen.getByRole('combobox', { name: 'Collectif' })).toBeDisabled()
  })

  it('starts without a type when the collectives could not be loaded, even from a collective', async () => {
    mockFetch({ ...NEW, '/api/admin/collectives': { ok: false, error: 'Boom' } })
    renderAt('/admin/sessions/nouvelle?takeover=collective-1')

    expect(await screen.findByRole('alert')).toHaveTextContent("Les collectifs n'ont pas pu être chargés : Boom")
    expect(screen.getByRole('radio', { name: 'Takeover' })).not.toBeChecked()
  })
})

describe("A new session's sets", () => {
  const NEW = { ...LOGGED_IN, ...COLLECTIVES, ...RA_EVENTS, ...ARTISTS }

  // The open set's form, under its title.
  const setForm = (title: string) => within(screen.getByRole('region', { name: title }))

  // Adds a set of `performer` in a new set's form, at the times it starts with, unless `fill` changes them, or other
  // fields.
  async function addSet(performer: string, fill: (form: ReturnType<typeof setForm>) => void = () => {}) {
    fireEvent.click(screen.getByRole('button', { name: 'ajouter un set' }))
    await screen.findByRole('heading', { name: 'Nouveau set' })
    const form = setForm('Nouveau set')
    fireEvent.click(form.getByRole('combobox', { name: 'Ajouter un artiste' }))
    fireEvent.mouseDown(form.getByRole('option', { name: new RegExp(`^${performer}`) }))
    fill(form)
    fireEvent.click(form.getByRole('button', { name: 'ajouter le set' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Nouveau set' })).not.toBeInTheDocument())
  }

  const setsTable = () => screen.getByRole('table', { name: 'Sets' })

  // The hours and minutes of the duration in the set's form `form`.
  const durationIn = (form: ReturnType<typeof setForm>) =>
    within(form.getByRole('group', { name: 'Durée' }))
      .getAllByRole('spinbutton')
      .map((input) => (input as HTMLInputElement).value)
  const lasting = (hours: string, minutes: string) => (form: ReturnType<typeof setForm>) => {
    const group = within(form.getByRole('group', { name: 'Durée' }))
    fireEvent.change(group.getByLabelText('heures'), { target: { value: hours } })
    fireEvent.change(group.getByLabelText('minutes'), { target: { value: minutes } })
  }

  it('lists sets in the order they are added, which dragging them changes, and sends them with the session in that order', async () => {
    mockFetch({ ...NEW, 'POST /api/admin/sessions': { ok: true, session: SESSION } })
    renderAt('/admin/sessions/nouvelle')

    await fillIn()
    expect(screen.getByText('Aucun set.')).toBeInTheDocument()
    await addSet('Brume', lasting('1', '30'))
    // An hour, since 2 h 30 of the 4 hours are left.
    fireEvent.click(screen.getByRole('button', { name: 'ajouter un set' }))
    await screen.findByRole('heading', { name: 'Nouveau set' })
    expect(durationIn(setForm('Nouveau set'))).toEqual(['1', '0'])
    fireEvent.click(setForm('Nouveau set').getByRole('button', { name: 'annuler' }))
    await addSet('Cyan')
    await addSet('Aurore', (form) => {
      lasting('', '')(form)
      pasteLink('YouTube', 'https://youtu.be/EEEEEEEEEEE', form)
    })

    expect(rows(setsTable()).map((row) => row.slice(0, 2))).toEqual([
      ['1 h 30', 'Brume'],
      ['1 h', 'Cyan'],
      ['à déterminer', 'Aurore'],
    ])
    expect(within(setsTable()).getByRole('link', { name: 'YouTube' })).toHaveAttribute('href', 'https://www.youtube.com/watch?v=EEEEEEEEEEE')

    fireEvent.click(screen.getByRole('button', { name: 'modifier : Set de Brume' }))
    await screen.findByRole('heading', { name: 'Set de Brume' })
    expect(durationIn(setForm('Set de Brume'))).toEqual(['1', '30'])
    lasting('1', '0')(setForm('Set de Brume'))
    fireEvent.click(setForm('Set de Brume').getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Set de Brume' })).not.toBeInTheDocument())
    expect(rows(setsTable())[0][0]).toBe('1 h')

    // Moved down two places with its handle, which keeps the focus, while another set's form is open, which stays that
    // set's, though it's moved up.
    fireEvent.click(screen.getByRole('button', { name: 'modifier : Set de Cyan' }))
    await screen.findByRole('heading', { name: 'Set de Cyan' })
    await moveWithKeyboard(screen.getByRole('button', { name: 'réordonner : Set de Brume' }), 2)
    expect(rows(setsTable()).map((row) => row[1])).toEqual(['Cyan', 'Aurore', 'Brume'])
    expect(screen.getByRole('button', { name: 'réordonner : Set de Brume' })).toHaveFocus()
    lasting('0', '45')(setForm('Set de Cyan'))
    fireEvent.click(setForm('Set de Cyan').getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Set de Cyan' })).not.toBeInTheDocument())
    expect(rows(setsTable()).map((row) => row.slice(0, 2))).toEqual([
      ['45 min', 'Cyan'],
      ['à déterminer', 'Aurore'],
      ['1 h', 'Brume'],
    ])
    fireEvent.click(screen.getByRole('button', { name: 'retirer : Set de Cyan' }))
    expect(rows(setsTable()).map((row) => row[1])).toEqual(['Aurore', 'Brume'])

    fireEvent.click(screen.getByRole('button', { name: 'ajouter la session' }))
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/sessions\/session-1$/))
    const empty = { performanceTypes: [], otherPerformanceType: '', soundcloudTrack: null, youtubeVideoOffsetMs: 0 }
    // With their artists' genres and applications, picked as they were added.
    expect(sentSession(requestsTo('POST', '/api/admin/sessions')[0]).sets).toEqual([
      { ...empty, performers: [{ id: 'artist-1' }], durationMinutes: null, genres: ['techno', 'acid'], youtubeVideo: 'https://www.youtube.com/watch?v=EEEEEEEEEEE', applications: ['application-3'] },
      { ...empty, performers: [{ id: 'artist-2' }], durationMinutes: 60, genres: ['ambient'], youtubeVideo: null, applications: ['application-4'] },
    ])
  })

  it('says when its sets add up to more than the session, once its times are known', async () => {
    mockFetch(NEW)
    renderAt('/admin/sessions/nouvelle')

    await fillIn()
    await addSet('Aurore', lasting('3', '30'))
    expect(tooLong()).toBeNull()
    await addSet('Brume', lasting('1', '0'))
    expect(tooLong()).toBe('\u26a0\ufe0e Les sets durent 4 h 30, plus que la session (4 h).')
    // Longer, until 2:00.
    typeTime(timeField('Fin'), '02:00')
    expect(tooLong()).toBeNull()
    typeTime(timeField('Fin'), '01:00')
    expect(tooLong()).not.toBeNull()
    // Nothing while they aren't.
    fireEvent.change(dayInput('Début'), { target: { value: '' } })
    expect(tooLong()).toBeNull()
  })

  it("lists sets before the session's times are known, for an hour by default, then for what's left of the session", async () => {
    mockFetch(NEW)
    renderAt('/admin/sessions/nouvelle')

    fireEvent.click(await screen.findByRole('button', { name: 'ajouter un set' }))
    await screen.findByRole('heading', { name: 'Nouveau set' })
    expect(durationIn(setForm('Nouveau set'))).toEqual(['1', '0'])
    // The form keeps what it opened with once the session's times are known.
    await fillIn()
    expect(durationIn(setForm('Nouveau set'))).toEqual(['1', '0'])
    fireEvent.click(setForm('Nouveau set').getByRole('button', { name: 'annuler' }))

    await addSet('Aurore', lasting('3', '30'))
    fireEvent.click(screen.getByRole('button', { name: 'ajouter un set' }))
    await screen.findByRole('heading', { name: 'Nouveau set' })
    expect(durationIn(setForm('Nouveau set'))).toEqual(['0', '30'])
    fireEvent.click(setForm('Nouveau set').getByRole('button', { name: 'annuler' }))

    // Not valid anymore: they can still be changed.
    fireEvent.change(dayInput('Début'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'modifier : Set de Aurore' }))
    await screen.findByRole('heading', { name: 'Set de Aurore' })
    expect(durationIn(setForm('Set de Aurore'))).toEqual(['3', '30'])
    // Without a hint under its duration.
    expect(setForm('Set de Aurore').queryByText(/La session dure|La durée de la session|Laissez vide/)).not.toBeInTheDocument()
  })

  it("can't be sent with a set's form open, which it says", async () => {
    mockFetch({ ...NEW, 'POST /api/admin/sessions': { ok: true, session: SESSION } })
    renderAt('/admin/sessions/nouvelle')

    await fillIn()
    await addSet('Aurore')
    const submit = screen.getByRole('button', { name: 'ajouter la session' })
    fireEvent.click(screen.getByRole('button', { name: 'ajouter un set' }))
    await screen.findByRole('heading', { name: 'Nouveau set' })
    expect(submit).toHaveAttribute('aria-disabled', 'true')
    expect(submit).toHaveAccessibleDescription("Ajoutez d'abord le set, ou annulez-le.")
    fireEvent.click(screen.getByRole('button', { name: 'modifier : Set de Aurore' }))
    await screen.findByRole('heading', { name: 'Set de Aurore' })
    expect(submit).toHaveAccessibleDescription("Enregistrez d'abord le set, ou annulez-le.")
    fireEvent.click(submit)
    expect(requestsTo('POST', '/api/admin/sessions')).toHaveLength(0)

    fireEvent.click(setForm('Set de Aurore').getByRole('button', { name: 'annuler' }))
    expect(submit).not.toHaveAttribute('aria-disabled')
    fireEvent.click(submit)
    await waitFor(() => expect(requestsTo('POST', '/api/admin/sessions')).toHaveLength(1))
  })

  it("keeps what's changed in a set's form when another set is taken out of the list, and moves the focus to the next set's ×", async () => {
    mockFetch(NEW)
    renderAt('/admin/sessions/nouvelle')

    await fillIn()
    await addSet('Aurore')
    await addSet('Brume')
    await addSet('Cyan')
    fireEvent.click(screen.getByRole('button', { name: 'modifier : Set de Brume' }))
    await screen.findByRole('heading', { name: 'Set de Brume' })
    // Its genres are folded, as in a session's page's sets.
    expect(foldedGenres()).toBe('ambient')
    lasting('1', '30')(setForm('Set de Brume'))

    // Aurore's, before it in the list: the focus goes to the next set's ×.
    fireEvent.click(screen.getByRole('button', { name: 'retirer : Set de Aurore' }))
    expect(screen.getByRole('button', { name: 'retirer : Set de Brume' })).toHaveFocus()
    expect(durationIn(setForm('Set de Brume'))).toEqual(['1', '30'])
    fireEvent.click(setForm('Set de Brume').getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Set de Brume' })).not.toBeInTheDocument())
    expect(rows(setsTable()).map((row) => row.slice(0, 2))).toEqual([
      ['1 h 30', 'Brume'],
      ['1 h', 'Cyan'],
    ])

    // The last one's: the previous set's ×, then the heading of the sets once there are none.
    fireEvent.click(screen.getByRole('button', { name: 'retirer : Set de Cyan' }))
    expect(screen.getByRole('button', { name: 'retirer : Set de Brume' })).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: 'retirer : Set de Brume' }))
    expect(screen.getByRole('heading', { name: 'Sets' })).toHaveFocus()
    expect(screen.getByText('Aucun set.')).toBeInTheDocument()
  })

  it('opens the pages its sets link to in a new tab, so that the form is not left', async () => {
    mockFetch(NEW)
    renderAt('/admin/sessions/nouvelle')

    await fillIn()
    await addSet('Aurore', (form) => {
      fireEvent.click(form.getByRole('combobox', { name: 'Candidature de Aurore' }))
      fireEvent.mouseDown(form.getByRole('option', { name: /^reçue le 15\saoût\s2026/ }))
    })
    for (const name of ['Aurore', 'Candidature reçue le 15 août 2026']) {
      expect(within(setsTable()).getByRole('link', { name })).toHaveAttribute('target', '_blank')
    }
  })

  it("can't be changed while the session is sent", async () => {
    let answer: (value: Response) => void = () => {}
    mockFetch(NEW)
    const answered = vi.mocked(fetch).getMockImplementation()!
    // The session is sent until it's answered.
    vi.mocked(fetch).mockImplementation((input, options) =>
      (input instanceof Request ? input.method : options?.method) === 'POST' ? new Promise((resolve) => (answer = resolve)) : answered(input, options),
    )
    renderAt('/admin/sessions/nouvelle')

    await fillIn()
    await addSet('Aurore')
    fireEvent.click(screen.getByRole('button', { name: 'ajouter la session' }))
    await waitFor(() => expectBusy(screen.getByRole('button', { name: 'ajouter un set' })))
    expectBusy(screen.getByRole('button', { name: 'modifier : Set de Aurore' }))
    expectBusy(screen.getByRole('button', { name: 'retirer : Set de Aurore' }))
    expect(screen.getByRole('button', { name: 'réordonner : Set de Aurore' })).toHaveAttribute('aria-disabled', 'true')
    answer(Response.json({ ok: false, error: 'Boom' }, { status: 500 }))
    await waitFor(() => expectUsable(screen.getByRole('button', { name: 'ajouter un set' })))
  })

  it("names the set the server refuses, and what's in the way, another session's set, linked, or another of the sets", async () => {
    const refusing = (error: object) => mockFetch({ ...NEW, 'POST /api/admin/sessions': { ok: false, ...error } })
    refusing({ error: "This YouTube video is another set's", session: null, set: null, setIndex: 1, otherSetIndex: 0 })
    renderAt('/admin/sessions/nouvelle')

    await fillIn()
    await addSet('Aurore')
    await addSet('Brume')
    fireEvent.click(screen.getByRole('button', { name: 'ajouter la session' }))
    let alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/^Le set de Brume n'a pas pu être ajouté : This YouTube video is another set's \(Set de Aurore\)$/)
    expect(within(alert).queryByRole('link')).not.toBeInTheDocument()

    refusing({ error: "This YouTube video is another set's", session: SESSIONS[2], set: SESSIONS[2].sets[0], setIndex: 0 })
    fireEvent.click(screen.getByRole('button', { name: 'ajouter la session' }))
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        "Le set de Aurore n'a pas pu être ajouté : This YouTube video is another set's (Set de Brume, SOIRÉE, ven. 2 oct. 2026)",
      ),
    )
    alert = screen.getByRole('alert')
    expect(within(alert).getByRole('link')).toHaveAttribute('href', '/admin/sessions/session-3')

    refusing({ error: 'No such artist', setIndex: 1 })
    fireEvent.click(screen.getByRole('button', { name: 'ajouter la session' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/^Le set de Brume n'a pas pu être ajouté : No such artist$/))

    // About the session itself.
    refusing({ error: 'Another session overlaps this one', session: SESSIONS[2], set: null })
    fireEvent.click(screen.getByRole('button', { name: 'ajouter la session' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/^La session n'a pas pu être ajoutée : Another session overlaps this one \(SOIRÉE/))
  })

  it("offers the artists of the takeover's collective first in a set's form, which follows the collective and the type", async () => {
    const VAGUES: Collective = { ...ONDES, id: 'collective-2', name: 'Vagues', email: 'vagues@example.com', members: [{ id: 'artist-3', name: 'Cyan' }, { id: 'artist-2', name: 'Brume' }] }
    mockFetch({ ...NEW, '/api/admin/collectives': { ok: true, collectives: [ONDES, VAGUES] } })
    renderAt('/admin/sessions/nouvelle')

    await fillIn({ type: 'Takeover' })
    fireEvent.click(screen.getByRole('combobox', { name: 'Collectif' }))
    fireEvent.mouseDown(screen.getByRole('option', { name: /^Ondes/ }))
    fireEvent.click(screen.getByRole('button', { name: 'ajouter un set' }))
    await screen.findByRole('heading', { name: 'Nouveau set' })
    const form = setForm('Nouveau set')
    const picker = () => form.getByRole('combobox', { name: 'Ajouter un artiste' })
    fireEvent.click(picker())
    fireEvent.mouseDown(form.getByRole('option', { name: /^Cyan/ }))
    lasting('0', '45')(form)
    fireEvent.click(picker())
    expect(options()).toEqual(['AuroreOndes', 'Brumebrume@example.com'])
    fireEvent.keyDown(picker(), { key: 'Escape' })

    // The set's form follows it, with what it has.
    fireEvent.click(screen.getByRole('combobox', { name: 'Collectif' }))
    fireEvent.mouseDown(screen.getByRole('option', { name: /^Vagues/ }))
    expect(form.getByRole('button', { name: 'retirer Cyan' })).toBeInTheDocument()
    expect(durationIn(form)).toEqual(['0', '45'])
    fireEvent.click(picker())
    expect(options()).toEqual(['BrumeVagues', 'Auroreaurore@example.com'])
    fireEvent.keyDown(picker(), { key: 'Escape' })
    fireEvent.click(screen.getByRole('radio', { name: 'Guest mixes' }))
    fireEvent.click(picker())
    expect(options()).toEqual(['Auroreaurore@example.com', 'Brumebrume@example.com'])
  })
})

describe('From an application', () => {
  // Aurore's, with something else she'd do.
  const AURORES = { ...APPLICATIONS_LIST[3], performanceTypes: ['dj', 'vinyl'], otherPerformanceType: 'Synthé', timeSlots: [{ start: '18:00', end: '22:00' }] } satisfies Application
  const LIST = APPLICATIONS_LIST.map((application) => (application.id === AURORES.id ? AURORES : application))
  const WITH_AURORES = { ...ARTISTS, '/api/admin/applications': { ok: true, total: LIST.length, applications: LIST } }
  const path = () => screen.getByTestId('path')
  const newSet = () => within(screen.getByRole('region', { name: 'Nouveau set' }))

  describe("on a session's page", () => {
    const SET_PAGE = { ...PAGE, ...WITH_AURORES }

    it('opens a new set filled in from it, for what is left of the session, focused, and removes it from the address once saved', async () => {
      const added = { ...SESSION, sets: [...SESSION.sets, studioSet('set-9', { performers: [{ id: 'artist-1', name: 'Aurore' }], durationMinutes: 30 })] }
      mockFetch({ ...SET_PAGE, 'POST /api/admin/sessions/session-1/sets': { ok: true, session: added } })
      renderAt('/admin/sessions/session-1?application=application-3')

      expect(await screen.findByRole('heading', { name: 'Nouveau set' })).toHaveFocus()
      expect(newSet().getByRole('button', { name: 'retirer Aurore' })).toBeInTheDocument()
      expect(spaced((newSet().getByRole('combobox', { name: 'Candidature de Aurore' }) as HTMLInputElement).value)).toBe('reçue le 15 août 2026')
      expect(newSet().getByLabelText('DJ')).toBeChecked()
      expect(newSet().getByLabelText('Vinyl')).toBeChecked()
      expect(within(newSet().getByRole('group', { name: 'Durée' })).getByLabelText('minutes')).toHaveValue(30)
      fireEvent.click(newSet().getByRole('button', { name: 'ajouter le set' }))

      await waitFor(() => expect(requestsTo('POST', '/api/admin/sessions/session-1/sets')).toHaveLength(1))
      expect(jsonBody(requestsTo('POST', '/api/admin/sessions/session-1/sets')[0])).toEqual({
        performers: [{ id: 'artist-1' }],
        durationMinutes: 30,
        performanceTypes: ['dj', 'vinyl'],
        otherPerformanceType: 'Synthé',
        // Aurore's.
        genres: ['techno', 'acid'],
        soundcloudTrack: null,
        youtubeVideo: null,
        youtubeVideoOffsetMs: 0,
        applications: ['application-3'],
      })
      await waitFor(() => expect(screen.queryByRole('heading', { name: 'Nouveau set' })).not.toBeInTheDocument())
      expect(path()).toHaveTextContent(/^\/admin\/sessions\/session-1$/)
    })

    it("doesn't wait for the takeover's collective, until which its artists can't be picked", async () => {
      const collective = held()
      mockFetch({ ...SET_PAGE, '/api/admin/collectives/collective-1': collective.body })
      renderAt('/admin/sessions/session-1?application=application-3')

      expect(await screen.findByRole('heading', { name: 'Nouveau set' })).toHaveFocus()
      expect(newSet().getByRole('button', { name: 'retirer Aurore' })).toBeInTheDocument()
      expect(spaced((newSet().getByRole('combobox', { name: 'Candidature de Aurore' }) as HTMLInputElement).value)).toBe('reçue le 15 août 2026')
      const picker = newSet().getByRole('combobox', { name: 'Ajouter un artiste' })
      expect(picker).toBeDisabled()
      await collective.answer({ ok: true, collective: ONDES })
      expect(picker).toBeEnabled()
    })

    it('removes it from the address once the form is cancelled, or another one opens, which starts empty', async () => {
      mockFetch(SET_PAGE)
      const first = renderAt('/admin/sessions/session-1?application=application-3')
      await screen.findByRole('heading', { name: 'Nouveau set' })
      fireEvent.click(newSet().getByRole('button', { name: 'annuler' }))
      expect(screen.queryByRole('heading', { name: 'Nouveau set' })).not.toBeInTheDocument()
      expect(path()).toHaveTextContent(/^\/admin\/sessions\/session-1$/)
      first.unmount()

      renderAt('/admin/sessions/session-1?application=application-3')
      await screen.findByRole('heading', { name: 'Nouveau set' })
      fireEvent.click(screen.getByRole('button', { name: 'ajouter un set' }))
      expect(path()).toHaveTextContent(/^\/admin\/sessions\/session-1$/)
      await waitFor(() => expect(newSet().getByRole('combobox', { name: 'Ajouter un artiste' })).toBeEnabled())
      expect(newSet().queryByRole('button', { name: 'retirer Aurore' })).not.toBeInTheDocument()
      expect(newSet().queryByRole('combobox', { name: /^Candidature/ })).not.toBeInTheDocument()
    })

    it("opens nothing for an application that doesn't exist, or a collective's, or in a cancelled session", async () => {
      mockFetch(SET_PAGE)
      for (const application of ['unknown', 'application-1']) {
        const page = renderAt(`/admin/sessions/session-1?application=${application}`)
        await waitFor(() => expect(requestsTo('GET', '/api/admin/applications').length).toBeGreaterThan(0))
        await screen.findByRole('heading', { name: 'Sets' })
        expect(screen.queryByRole('heading', { name: 'Nouveau set' })).not.toBeInTheDocument()
        page.unmount()
        vi.mocked(fetch).mockClear()
      }

      mockFetch({ ...SET_PAGE, '/api/admin/sessions/session-1': { ok: true, session: { ...SESSION, status: 'cancelled' } } })
      renderAt('/admin/sessions/session-1?application=application-3')
      await screen.findByRole('heading', { name: 'Sets' })
      expect(screen.queryByRole('heading', { name: 'Nouveau set' })).not.toBeInTheDocument()
      expect(requestsTo('GET', '/api/admin/applications')).toHaveLength(0)
    })

    it('opens a new set without it when the applications could not be loaded, which it says', async () => {
      mockFetch({ ...SET_PAGE, '/api/admin/applications': { ok: false, error: 'Boom' } })
      renderAt('/admin/sessions/session-1?application=application-3')

      expect(await screen.findByRole('heading', { name: 'Nouveau set' })).toHaveFocus()
      expect(screen.getByRole('alert')).toHaveTextContent("Les candidatures n'ont pas pu être chargées : Boom")
      expect(newSet().queryByRole('button', { name: 'retirer Aurore' })).not.toBeInTheDocument()
    })
  })

  describe('on "nouvelle session"', () => {
    const NEW = { ...LOGGED_IN, ...COLLECTIVES, ...RA_EVENTS, ...WITH_AURORES }
    const reminder = () => within(screen.getByRole('region', { name: 'Candidature' }))

    it("lists a set filled in from an artist's application, whose duration isn't known, under when the artist would like to play", async () => {
      mockFetch({ ...NEW, 'POST /api/admin/sessions': { ok: true, session: SESSION } })
      renderAt('/admin/sessions/nouvelle?application=application-3')

      expect(await screen.findByRole('link', { name: 'Reçue le 15 août 2026' })).toHaveAttribute('href', '/admin/candidatures/application-3')
      expect(reminder().getByRole('link')).toHaveAttribute('target', '_blank')
      expect(reminder().getAllByRole('listitem').map((item) => item.textContent)).toEqual([
        'samedi 14 novembre 2026',
        'samedi 21 novembre 2026',
        'samedi 28 novembre 2026',
        'samedi 5 décembre 2026',
      ])
      expect(reminder().getByText('18 h – 22 h')).toBeInTheDocument()
      // Which doesn't fill in the session's times.
      expect(dayInput('Début')).toHaveValue('')
      expect(shownTime(timeField('Début'))).toBe('–– h ––')
      expect(rows(screen.getByRole('table', { name: 'Sets' })).map((row) => row.slice(0, 3))).toEqual([['à déterminer', 'Aurore', 'DJ, Vinyl, autre : Synthé']])
      expect(requestsTo('GET', '/api/admin/applications')).toHaveLength(1)

      await fillIn()
      fireEvent.click(screen.getByRole('button', { name: 'ajouter la session' }))
      await waitFor(() => expect(requestsTo('POST', '/api/admin/sessions')).toHaveLength(1))
      expect(sentSession(requestsTo('POST', '/api/admin/sessions')[0])).toMatchObject({
        type: 'guest-mixes',
        application: null,
        sets: [
          {
            performers: [{ id: 'artist-1' }],
            durationMinutes: null,
            performanceTypes: ['dj', 'vinyl'],
            otherPerformanceType: 'Synthé',
            // Aurore's.
            genres: ['techno', 'acid'],
            soundcloudTrack: null,
            youtubeVideo: null,
            applications: ['application-3'],
          },
        ],
      })
    })

    it('changes the set it lists, or takes it out of the list, like any other', async () => {
      mockFetch({ ...NEW, 'POST /api/admin/sessions': { ok: true, session: SESSION } })
      renderAt('/admin/sessions/nouvelle?application=application-3')

      await fillIn()
      fireEvent.click(await screen.findByRole('button', { name: 'modifier : Set de Aurore' }))
      await screen.findByRole('heading', { name: 'Set de Aurore' })
      const form = within(screen.getByRole('region', { name: 'Set de Aurore' }))
      expect(within(form.getByRole('group', { name: 'Durée' })).getByLabelText('heures')).toHaveValue(null)
      expect(spaced((form.getByRole('combobox', { name: 'Candidature de Aurore' }) as HTMLInputElement).value)).toBe('reçue le 15 août 2026')
      pasteLink('YouTube', 'https://youtu.be/EEEEEEEEEEE', form)
      fireEvent.click(form.getByRole('button', { name: 'enregistrer' }))
      await waitFor(() => expect(screen.queryByRole('heading', { name: 'Set de Aurore' })).not.toBeInTheDocument())
      const table = screen.getByRole('table', { name: 'Sets' })
      expect(rows(table)).toHaveLength(1)
      expect(within(table).getByRole('link', { name: 'YouTube' })).toHaveAttribute('href', 'https://www.youtube.com/watch?v=EEEEEEEEEEE')

      fireEvent.click(screen.getByRole('button', { name: 'retirer : Set de Aurore' }))
      expect(screen.getByText('Aucun set.')).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'Sets' })).toHaveFocus()
      fireEvent.click(screen.getByRole('button', { name: 'ajouter la session' }))
      await waitFor(() => expect(requestsTo('POST', '/api/admin/sessions')).toHaveLength(1))
      expect(sentSession(requestsTo('POST', '/api/admin/sessions')[0]).sets).toEqual([])
    })

    it("starts as the takeover of a collective's application, in place of the takeover of the address, linked to it", async () => {
      const VAGUES: Collective = { ...ONDES, id: 'collective-2', name: 'Vagues', email: 'vagues@example.com' }
      mockFetch({ ...NEW, '/api/admin/collectives': { ok: true, collectives: [ONDES, VAGUES] }, 'POST /api/admin/sessions': { ok: true, session: SESSION } })
      renderAt('/admin/sessions/nouvelle?takeover=collective-2&application=application-1')

      expect(await screen.findByRole('combobox', { name: 'Collectif' })).toHaveValue('Ondes')
      expect(screen.getByRole('radio', { name: 'Takeover' })).toBeChecked()
      expect(screen.getByRole('combobox', { name: 'Candidature' })).toHaveValue('Reçue le 1 septembre 2026')
      expect(reminder().getAllByRole('listitem').map((item) => item.textContent)).toEqual(['samedi 14 novembre 2026', 'samedi 21 novembre 2026'])
      expect(screen.getByText('Aucun set.')).toBeInTheDocument()

      await fillIn({ type: null })
      fireEvent.click(screen.getByRole('button', { name: 'ajouter la session' }))
      await waitFor(() => expect(requestsTo('POST', '/api/admin/sessions')).toHaveLength(1))
      expect(sentSession(requestsTo('POST', '/api/admin/sessions')[0])).toMatchObject({ type: 'takeover', takeover: 'collective-1', application: 'application-1', sets: [] })
    })

    it("ignores an application that doesn't exist, keeping the takeover of the address", async () => {
      mockFetch(NEW)
      renderAt('/admin/sessions/nouvelle?takeover=collective-1&application=unknown')

      expect(await screen.findByRole('combobox', { name: 'Collectif' })).toHaveValue('Ondes')
      // The collective's own, as without the application.
      expect(screen.getByRole('combobox', { name: 'Candidature' })).toHaveValue('Reçue le 1 septembre 2026')
      expect(screen.queryByRole('region', { name: 'Candidature' })).not.toBeInTheDocument()
      expect(screen.getByText('Aucun set.')).toBeInTheDocument()
    })

    it('starts without it when the applications, or the artists, could not be loaded, which it says', async () => {
      mockFetch({ ...NEW, '/api/admin/applications': { ok: false, error: 'Boom' } })
      const first = renderAt('/admin/sessions/nouvelle?application=application-3')
      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Les candidatures n'ont pas pu être chargées : Boom"))
      expect(screen.getByText('Aucun set.')).toBeInTheDocument()
      first.unmount()

      mockFetch({ ...NEW, '/api/admin/artists': { ok: false, error: 'Boom' } })
      renderAt('/admin/sessions/nouvelle?application=application-3')
      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Les artistes n'ont pas pu être chargés : Boom"))
      expect(screen.getByText('Aucun set.')).toBeInTheDocument()
      expect(screen.queryByRole('region', { name: 'Candidature' })).not.toBeInTheDocument()
    })
  })
})
