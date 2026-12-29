import { act, fireEvent, render, screen, waitFor, waitForElementToBeRemoved, within } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, useLocation } from 'react-router'
import type { InitialEntry } from 'react-router'
import type { Application } from '../../application-fields'
import App from '../../app'
import type { Artist } from '../../artist-profile'
import type { Collective } from '../../collective-profile'
import type { Session, StudioSet } from '../../session-fields'
import { clearUnreadable, expectBetween, expectUnavailable, expectUsable, held, jsonBody, lineUnder, loggedInAs, mockFetch, named, requestsTo, shownTime, spaced, timeParts, trackScrolling, typeTime, typeUnreadable } from '../../test-utils'

// The admin pages load on demand (see AdminPage in shell.tsx): load them up front, so that no test waits for them.
beforeAll(() => import('./admin-pages'))

const LOGGED_IN = { '/api/admin/me': loggedInAs('admin') }

function artist(id: string, name: string): Artist {
  return {
    id,
    hasPhoto: true,
    createdAt: '2026-10-01T16:00:00.000Z',
    createdBy: 'admin@example.com',
    name,
    country: 'CA',
    city: 'Montréal',
    genres: ['techno'],
    bio: 'Une bio.',
    links: { soundcloud: name.toLowerCase() },
    email: `${name.toLowerCase()}@example.com`,
    phone: '514 555 0101',
    updatedBy: null,
    updatedAt: null,
    collectives: [],
  }
}

const AURORE: Artist = { ...artist('artist-1', 'Aurore'), genres: ['techno', 'ambient'] }
// A team member left out her city, genres and email.
const BRUME: Artist = { ...artist('artist-2', 'Brume'), city: '', genres: [], email: null }
// A collective, of Brume and Aurore, whose genres are theirs.
const ONDES: Collective = {
  id: 'collective-1',
  hasPhoto: false,
  createdAt: '2026-10-01T16:00:00.000Z',
  createdBy: 'admin@example.com',
  name: 'Ondes',
  members: [
    { id: 'artist-2', name: 'Brume' },
    { id: 'artist-1', name: 'Aurore' },
  ],
  country: 'CA',
  city: 'Québec',
  description: '',
  links: {},
  email: 'ondes@example.com',
  phone: '',
  updatedBy: null,
  updatedAt: null,
}
// Who applications can be for: the artists, and the collectives.
const ARTISTS = { '/api/admin/artists': { ok: true, artists: [AURORE, BRUME] }, '/api/admin/collectives': { ok: true, collectives: [ONDES] } }

const APPLICATION: Application = {
  id: 'application-1',
  artistId: 'artist-1',
  collectiveId: null,
  receivedAt: '2026-10-05T16:00:00.000Z',
  createdAt: '2026-10-05T16:00:00.000Z',
  createdBy: 'admin@example.com',
  dates: ['2026-12-10', '2026-12-17', '2027-01-07', '2027-01-14'],
  timeSlots: [{ start: '18:00', end: '22:00' }],
  performanceTypes: ['dj'],
  otherPerformanceType: 'Vinyle seulement',
  details: 'Une question ?\nUne autre.',
  updatedBy: null,
  updatedAt: null,
  status: 'new',
  decision: 'new',
  decisionUpdatedBy: null,
  decisionUpdatedAt: null,
  notes: '',
  notesUpdatedBy: null,
  notesUpdatedAt: null,
  sets: [],
  sessions: [],
}

// A set, or a session, that comes from an application, with `status`, in `session`, or as `session`.
type LinkedSession = Application['sets'][number]['session']
const linkedSet = (status: string, session: LinkedSession = { id: 'session-1', title: 'GUEST MIXES', start: null }, id = 'set-1') => ({ id, durationMinutes: 60, status, session })
const linkedSession = (status: string, session: LinkedSession = { id: 'session-1', title: 'ONDES TAKEOVER', start: null }) => ({ ...session, end: null, durationMinutes: 240, status })

// The most recently received first, as the server lists them. The last one came by email in March, and was created after
// the others.
const APPLICATIONS: Application[] = [
  { ...APPLICATION, id: 'application-4', receivedAt: '2026-10-08T16:00:00.000Z', createdAt: '2026-10-08T16:00:00.000Z', dates: ['2026-10-29'], performanceTypes: ['vinyl'], otherPerformanceType: '', status: 'done' },
  { ...APPLICATION, id: 'application-3', artistId: 'artist-2', receivedAt: '2026-10-07T16:00:00.000Z', createdAt: '2026-10-07T16:00:00.000Z', dates: ['2026-11-05'], performanceTypes: ['rap'], status: 'rejected' },
  { ...APPLICATION, id: 'application-2', receivedAt: '2026-10-06T16:00:00.000Z', createdAt: '2026-10-06T16:00:00.000Z', dates: ['2026-11-12'], performanceTypes: ['full-band'], otherPerformanceType: '', status: 'accepted' },
  { ...APPLICATION, receivedAt: '2026-03-28T14:00:00.000Z', createdAt: '2026-10-09T16:00:00.000Z' },
]

function CurrentPath() {
  const location = useLocation()
  return <div data-testid="path">{location.pathname + location.search}</div>
}

// The app at `entry`, e.g. a path. Rendering it again keeps where it is.
const appAt = (entry: InitialEntry) => (
  // Without transitions, like the app (see main.tsx).
  <MemoryRouter initialEntries={[entry]} useTransitions={false}>
    <App />
    <CurrentPath />
  </MemoryRouter>
)

function renderAt(entry: InitialEntry) {
  return render(appAt(entry))
}

// What a profile shows for `term`.
const described = (term: string) => screen.getByText(term, { selector: 'dt' }).nextElementSibling
const rows = () =>
  screen
    .queryAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('cell').map((cell) => cell.querySelector('select')?.selectedOptions[0].textContent ?? spaced(cell.textContent)))
const received = () => rows().map((row) => row[0])
// What the buttons that filter the list by status say.
const counts = () =>
  within(screen.getByRole('group', { name: 'Statut' }))
    .getAllByRole('button')
    .map((button) => button.textContent)

// Searches for `query`, and waits for the list to show `found`, by when they were received.
async function expectSearch(query: string, found: string[]) {
  const field = await screen.findByRole('searchbox', { name: 'Rechercher' })
  fireEvent.change(field, { target: { value: query } })
  expect(field).toHaveValue(query)
  await waitFor(() => expect(received()).toEqual(found))
}


describe('The list of applications', () => {
  it('lists every application, the most recently received first, with when it was received and its artist', async () => {
    mockFetch({ ...LOGGED_IN, ...ARTISTS, '/api/admin/applications': { ok: true, applications: APPLICATIONS } })
    renderAt('/admin/candidatures?status=all')

    await waitFor(() => expect(screen.getByRole('table')).toBeInTheDocument())
    // Brume's genres are left out, and so is her city, which leaves her country.
    expect(rows()).toEqual([
      ['8 octobre 2026', 'Aurore', 'Montréal, Canada', 'techno, ambient', '29 oct. 2026', 'Vinyl', 'jouée'],
      ['7 octobre 2026', 'Brume', 'Canada', '-', '5 nov. 2026', 'Rap, autre : Vinyle seulement', 'refusée'],
      ['6 octobre 2026', 'Aurore', 'Montréal, Canada', 'techno, ambient', '12 nov. 2026', 'Full Band', 'retenue'],
      ['28 mars 2026', 'Aurore', 'Montréal, Canada', 'techno, ambient', '10 déc. 2026, 17 déc. 2026, 7 janv. 2027 (+1)', 'DJ, autre : Vinyle seulement', 'nouvelle'],
    ])
    // Colored by status on the whole row, but only the status of a new one is bold.
    const statusRows = screen.getAllByRole('row').slice(1)
    expect(statusRows[0]).toHaveClass('admin-status-done')
    expect(statusRows[1]).toHaveClass('admin-status-rejected')
    expect(statusRows[2]).toHaveClass('admin-status-accepted')
    expect(statusRows[3]).toHaveClass('admin-status-new')
    expect(within(statusRows[3]).getAllByRole('cell').at(-1)).toHaveClass('admin-status')
    expect(screen.getByRole('link', { name: '28 mars 2026' })).toHaveAttribute('href', '/admin/candidatures/application-1?status=all')
    expect(screen.getByRole('link', { name: 'Brume' })).toHaveAttribute('href', '/admin/artistes/artist-2')
    expect(screen.getByRole('link', { name: 'nouvelle candidature' })).toHaveAttribute('href', '/admin/candidatures/nouvelle')
  })

  it("doesn't let residents create an application", async () => {
    mockFetch({ ...LOGGED_IN, ...ARTISTS, '/api/admin/me': loggedInAs('resident'), '/api/admin/applications': { ok: true, applications: APPLICATIONS } })
    renderAt('/admin/candidatures?status=all')

    await waitFor(() => expect(screen.getByRole('table')).toBeInTheDocument())
    const create = screen.getByRole('button', { name: 'nouvelle candidature' })
    expectUnavailable(create, 'Les résidents ne peuvent pas créer de candidature.')
    fireEvent.click(create)
    expect(screen.getByTestId('path').textContent).toBe('/admin/candidatures?status=all')
  })

  it('lists only the applications with a status, once it is picked', async () => {
    mockFetch({ ...LOGGED_IN, ...ARTISTS, '/api/admin/applications': { ok: true, applications: APPLICATIONS } })
    renderAt('/admin/candidatures?status=all')

    const filters = within(await screen.findByRole('group', { name: 'Statut' }))
    expect(counts()).toEqual([
      'toutes (4)',
      'nouvelles (1)',
      'retenues (1)',
      'planifiées (0)',
      'jouées (1)',
      'refusées (1)',
    ])
    expect(filters.getByRole('button', { name: 'toutes (4)' })).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(filters.getByRole('button', { name: 'retenues (1)' }))
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/candidatures\?status=accepted$/)
    expect(filters.getByRole('button', { name: 'retenues (1)' })).toHaveAttribute('aria-pressed', 'true')
    expect(rows().map((row) => row[0])).toEqual(['6 octobre 2026'])

    fireEvent.click(filters.getByRole('button', { name: 'toutes (4)' }))
    expect(rows()).toHaveLength(4)
  })

  it('lists the applications of collectives, with their cities and their artists’ genres, saying that they are collectives', async () => {
    const applications = [
      { ...APPLICATION, id: 'application-5', artistId: null, collectiveId: 'collective-1' },
      { ...APPLICATION, id: 'application-6', artistId: 'artist-1' },
    ]
    mockFetch({ ...LOGGED_IN, ...ARTISTS, '/api/admin/applications': { ok: true, applications } })
    renderAt('/admin/candidatures?status=all')

    await waitFor(() => expect(screen.getByRole('table')).toBeInTheDocument())
    expect(rows().map((row) => row.slice(1, 4))).toEqual([
      ['Ondes (collectif)', 'Québec, Canada', 'techno, ambient'],
      ['Aurore', 'Montréal, Canada', 'techno, ambient'],
    ])
    expect(screen.getByRole('link', { name: 'Ondes' })).toHaveAttribute('href', '/admin/artistes/collectifs/collective-1')
    expect(screen.getByRole('link', { name: 'Aurore' })).toHaveAttribute('href', '/admin/artistes/artist-1')
  })

  it('links a status that sets or sessions give to the first set or session with it, as its page lists them', async () => {
    // As the server lists them: the sessions without a date first, then the most recent first, so that a planned session
    // whose day has passed comes after a newer one that's done.
    const undated: LinkedSession = { id: 'session-3', title: 'GUEST MIXES', start: null }
    const newer: LinkedSession = { id: 'session-2', title: 'SOIRÉE', start: '2026-10-03T00:00:00.000Z' }
    const older: LinkedSession = { id: 'session-1', title: 'ONDES TAKEOVER', start: '2026-09-13T00:00:00.000Z' }
    const applications = [
      { ...APPLICATION, id: 'application-5', status: 'planned', sets: [linkedSet('cancelled', undated, 'set-3'), linkedSet('done', newer, 'set-2'), linkedSet('planned', older, 'set-1')] },
      { ...APPLICATION, id: 'application-6', artistId: null, collectiveId: 'collective-1', status: 'done', sessions: [linkedSession('cancelled', undated), linkedSession('done', newer)] },
      // Whose session has no date yet.
      { ...APPLICATION, id: 'application-7', artistId: null, collectiveId: 'collective-1', status: 'planned', sessions: [linkedSession('planned', undated)] },
    ]
    mockFetch({ ...LOGGED_IN, ...ARTISTS, '/api/admin/applications': { ok: true, applications } })
    renderAt('/admin/candidatures?status=all')

    expect(await screen.findByRole('link', { name: named('planifiée : ONDES TAKEOVER, sam. 12 sept. 2026') })).toHaveAttribute('href', '/admin/sessions/session-1')
    expect(screen.getByRole('link', { name: named('jouée : SOIRÉE, ven. 2 oct. 2026') })).toHaveAttribute('href', '/admin/sessions/session-2')
    expect(screen.getByRole('link', { name: 'planifiée : GUEST MIXES, date à déterminer' })).toHaveAttribute('href', '/admin/sessions/session-3')
    expect(rows().map((row) => row.at(-1))).toEqual(['planifiée', 'jouée', 'planifiée'])
  })

  it('lists the applications without their collectives when those could not be loaded', async () => {
    const applications = [{ ...APPLICATION, id: 'application-5', artistId: null, collectiveId: 'collective-1' }, APPLICATION]
    mockFetch({
      ...LOGGED_IN,
      ...ARTISTS,
      '/api/admin/collectives': { ok: false, error: 'Boom' },
      '/api/admin/applications': { ok: true, applications },
    })
    renderAt('/admin/candidatures?status=all')

    await waitFor(() => expect(screen.getByRole('table')).toBeInTheDocument())
    expect(screen.getByRole('alert')).toHaveTextContent("Les collectifs n'ont pas pu être chargés : Boom")
    expect(rows().map((row) => row.slice(1, 4))).toEqual([
      ['collectif inconnu', '', ''],
      ['Aurore', 'Montréal, Canada', 'techno, ambient'],
    ])
    expect(screen.getByRole('link', { name: 'collectif inconnu' })).toHaveAttribute('href', '/admin/artistes/collectifs/collective-1')
  })

  it('lists the applications without their artists when those could not be loaded', async () => {
    mockFetch({ ...LOGGED_IN, ...ARTISTS, '/api/admin/artists': { ok: false, error: 'Boom' }, '/api/admin/applications': { ok: true, applications: APPLICATIONS } })
    renderAt('/admin/candidatures?status=all')

    await waitFor(() => expect(screen.getByRole('table')).toBeInTheDocument())
    expect(screen.getByRole('alert')).toHaveTextContent("Les artistes n'ont pas pu être chargés : Boom")
    // Their places and genres are unknown too, rather than left out.
    expect(rows().map((row) => row.slice(1, 4))).toEqual(Array(4).fill(['artiste inconnu', '', '']))
  })

  it("leaves a collective's genres blank, rather than left out, when the artists could not be loaded", async () => {
    const applications = [{ ...APPLICATION, artistId: null, collectiveId: 'collective-1' }]
    mockFetch({ ...LOGGED_IN, ...ARTISTS, '/api/admin/artists': { ok: false, error: 'Boom' }, '/api/admin/applications': { ok: true, applications } })
    renderAt('/admin/candidatures?status=all')

    await waitFor(() => expect(screen.getByRole('table')).toBeInTheDocument())
    expect(screen.getByRole('alert')).toHaveTextContent("Les artistes n'ont pas pu être chargés : Boom")
    expect(rows().map((row) => row.slice(1, 4))).toEqual([['Ondes (collectif)', 'Québec, Canada', '']])
  })

  it('says when there are no applications', async () => {
    mockFetch({ ...LOGGED_IN, ...ARTISTS, '/api/admin/applications': { ok: true, applications: [] } })
    renderAt('/admin/candidatures?status=new')

    await waitFor(() => expect(screen.getByText('Aucune candidature.')).toBeInTheDocument())
  })

  it('says when the applications could not be loaded', async () => {
    mockFetch({ ...LOGGED_IN, ...ARTISTS, '/api/admin/applications': { ok: false, error: 'Boom' } })
    renderAt('/admin/candidatures')

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Les candidatures n'ont pas pu être chargées : Boom"))
  })
})

describe('Searching the list of applications', () => {
  // Details of their own for one of them, to find it by them, and none for one that would say "autre" otherwise.
  const DETAILS: Record<string, string> = { 'application-2': 'Disponible en soirée.', 'application-4': '' }
  const SEARCHED = APPLICATIONS.map((application) => ({ ...application, details: DETAILS[application.id] ?? application.details }))
  const LISTED = { ...LOGGED_IN, ...ARTISTS, '/api/admin/applications': { ok: true, applications: SEARCHED } }

  it('finds applications by their artist', async () => {
    mockFetch(LISTED)
    renderAt('/admin/candidatures?status=all')

    await expectSearch('brume', ['7 octobre 2026'])
    await expectSearch('aurore@example.com', ['8 octobre 2026', '6 octobre 2026', '28 mars 2026'])
  })

  it('finds the applications of collectives by the collective, its artists’ names and their genres', async () => {
    const collectives = { ...APPLICATION, id: 'application-5', artistId: null, collectiveId: 'collective-1', receivedAt: '2026-10-09T16:00:00.000Z' }
    mockFetch({ ...LISTED, '/api/admin/applications': { ok: true, applications: [collectives, ...SEARCHED] } })
    renderAt('/admin/candidatures?status=all')

    await expectSearch('ondes', ['9 octobre 2026'])
    await expectSearch('quebec', ['9 octobre 2026'])
    await expectSearch('brume', ['9 octobre 2026', '7 octobre 2026'])
    await expectSearch('ambient', ['9 octobre 2026', '8 octobre 2026', '6 octobre 2026', '28 mars 2026'])
  })

  it('finds applications by their performance types and details', async () => {
    mockFetch(LISTED)
    renderAt('/admin/candidatures?status=all')

    await expectSearch('rap', ['7 octobre 2026'])
    // "Vinyl", and "Vinyle seulement" for the others.
    await expectSearch('vinyl', ['8 octobre 2026', '7 octobre 2026', '28 mars 2026'])
    await expectSearch('soiree', ['6 octobre 2026'])
    // Those with something else they'd do, as the list says.
    await expectSearch('autre', ['7 octobre 2026', '28 mars 2026'])
  })

  it('does not find applications by their notes, which are only for the team to read', async () => {
    const noted = SEARCHED.map((application) => (application.id === 'application-3' ? { ...application, notes: 'À rappeler en mars.' } : application))
    mockFetch({ ...LISTED, '/api/admin/applications': { ok: true, applications: noted } })
    renderAt('/admin/candidatures?status=all')

    await expectSearch('rappeler', [])
  })

  it('finds applications by the days their artists would like to play, by month, weekday or day', async () => {
    mockFetch(LISTED)
    renderAt('/admin/candidatures?status=all')

    // The first one would like to play on Thursdays in December and January, the others on a Thursday each, in October
    // and November.
    await expectSearch('decembre', ['28 mars 2026'])
    await expectSearch('novembre', ['7 octobre 2026', '6 octobre 2026'])
    await expectSearch('janvier 2027', ['28 mars 2026'])
    await expectSearch('jeudi', ['8 octobre 2026', '7 octobre 2026', '6 octobre 2026', '28 mars 2026'])
    await expectSearch('12 novembre', ['6 octobre 2026'])
    // Not when they were received.
    await expectSearch('mars', [])
  })

  it('finds applications by a day of the month with a month or a weekday, only on that day, written as it may be typed', async () => {
    const on = (day: number, dates: string[], changes: Partial<Application> = {}) => ({
      ...APPLICATION,
      id: `application-${day}`,
      receivedAt: `2026-10-0${day}T16:00:00.000Z`,
      createdAt: `2026-10-0${day}T16:00:00.000Z`,
      dates,
      ...changes,
    })
    const applications = [
      on(6, ['2026-11-12'], { details: 'Dispo le samedi 26 ou le dimanche 27.' }),
      on(5, ['2026-12-26']),
      on(4, ['2026-11-26', '2026-12-03'], { details: 'J’ai décidé de postuler.' }),
      on(3, ['2025-12-26'], { artistId: 'artist-2' }),
      on(2, ['2026-12-11', '2026-12-21', '2027-03-01']),
      on(1, ['2026-12-01']),
    ]
    mockFetch({ ...LISTED, '/api/admin/applications': { ok: true, applications } })
    renderAt('/admin/candidatures?status=all')

    // Not by "26" in "2026", or another day, or "dec" in "décidé".
    await expectSearch('dec 26', ['5 octobre 2026', '3 octobre 2026'])
    await expectSearch('26 déc', ['5 octobre 2026', '3 octobre 2026'])
    await expectSearch('Déc. 26', ['5 octobre 2026', '3 octobre 2026'])
    await expectSearch('26 décembre 2026', ['5 octobre 2026'])
    await expectSearch('dec 26 2025', ['3 octobre 2026'])
    await expectSearch('brume 26 dec', ['3 octobre 2026'])
    await expectSearch('1 déc', ['1 octobre 2026'])
    await expectSearch('1er decembre', ['1 octobre 2026'])
    await expectSearch('01 dec', ['1 octobre 2026'])
    await expectSearch('31 nov', [])
    // "3 déc", then "26", which is in "2026".
    await expectSearch('3 déc 26', ['4 octobre 2026'])
    // "déc 3", then "nov 26".
    await expectSearch('déc 3 nov 26', ['4 octobre 2026'])

    // A weekday and a day, before or after it: Saturday, December 26th, 2026, not the other 26ths, nor "samedi 26" in
    // details.
    await expectSearch('sam 26', ['5 octobre 2026'])
    await expectSearch('26 samedi', ['5 octobre 2026'])
    await expectSearch('déc 26 sam', ['5 octobre 2026'])
    await expectSearch('jeu 26', ['4 octobre 2026'])
    await expectSearch('jeu 26 jeu 3', ['4 octobre 2026'])
    // Not Friday, December 11th.
    await expectSearch('ven 1', [])
    await expectSearch('lun 26 déc 2026', [])
    // "mar" is mardi or mars, unless it's with another month or weekday: Tuesday, December 1st, 2026, and Monday, March
    // 1st, 2027.
    await expectSearch('mar 1', ['2 octobre 2026', '1 octobre 2026'])
    await expectSearch('1 mar', ['2 octobre 2026', '1 octobre 2026'])
    await expectSearch('mar 1 2026', ['1 octobre 2026'])
    await expectSearch('1 mar 2027', ['2 octobre 2026'])
    await expectSearch('mar 1 déc', ['1 octobre 2026'])
    await expectSearch('mar. 1 déc. 2026', ['1 octobre 2026'])
    await expectSearch('lun 1 mar', ['2 octobre 2026'])
    await expectSearch('mars 1', ['2 octobre 2026'])
    // Without a day, words.
    await expectSearch('mar', ['2 octobre 2026', '1 octobre 2026'])
    await expectSearch('mardi', ['1 octobre 2026'])
    await expectSearch('1 déc mar', ['1 octobre 2026'])
  })

  it('counts the applications the search finds, by status, and keeps both in the URL', async () => {
    mockFetch(LISTED)
    renderAt('/admin/candidatures?status=all')

    await expectSearch('aurore', ['8 octobre 2026', '6 octobre 2026', '28 mars 2026'])
    const filters = within(screen.getByRole('group', { name: 'Statut' }))
    expect(counts()).toEqual([
      'toutes (3)',
      'nouvelles (1)',
      'retenues (1)',
      'planifiées (0)',
      'jouées (1)',
      'refusées (0)',
    ])

    fireEvent.click(filters.getByRole('button', { name: 'retenues (1)' }))
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/candidatures\?status=accepted&search=aurore$/)
    expect(received()).toEqual(['6 octobre 2026'])
  })

  it('says there are none with a status, rather than that none matches, when there are none with it at all', async () => {
    mockFetch(LISTED)
    renderAt('/admin/candidatures?status=planned&search=aurore')

    await waitFor(() => expect(screen.getByText('Aucune candidature avec ce statut.')).toBeInTheDocument())
  })

  it('says when no application matches', async () => {
    mockFetch(LISTED)
    renderAt('/admin/candidatures?status=all&search=zzzzzz')

    await waitFor(() => expect(screen.getByText('Aucune candidature ne correspond à la recherche.')).toBeInTheDocument())
    expect(screen.getByRole('searchbox', { name: 'Rechercher' })).toHaveValue('zzzzzz')
  })

  it('still finds applications by what they say when the artists could not be loaded', async () => {
    mockFetch({ ...LOGGED_IN, '/api/admin/artists': { ok: false, error: 'Boom' }, '/api/admin/applications': { ok: true, applications: SEARCHED } })
    renderAt('/admin/candidatures?status=all&search=soiree')

    await waitFor(() => expect(received()).toEqual(['6 octobre 2026']))
  })
})

describe('Changing the status of an application from the list', () => {
  const LISTED = { ...LOGGED_IN, ...ARTISTS, '/api/admin/applications': { ok: true, applications: APPLICATIONS } }
  // The one that's new.
  const OLDEST = APPLICATIONS.at(-1)!
  const PUT = 'PUT /api/admin/applications/application-1/decision'
  const select = (of: string) => screen.findByRole('combobox', { name: `Statut : Candidature de ${of}` })

  it('offers what team members decide, by a name that tells the applications apart, and only shows the status sets give', async () => {
    mockFetch(LISTED)
    renderAt('/admin/candidatures?status=all')

    const first = await select('Aurore, reçue le 28 mars 2026')
    expect(first).toHaveValue('new')
    expect(within(first).getAllByRole('option').map((option) => option.textContent)).toEqual(['nouvelle', 'retenue', 'refusée'])
    // The one that's done, by its sets, has no dropdown.
    expect(rows()[0].at(-1)).toBe('jouée')
    expect(screen.getAllByRole('combobox').map((each) => each.getAttribute('aria-label'))).toEqual([
      'Statut : Candidature de Brume, reçue le 7 octobre 2026',
      'Statut : Candidature de Aurore, reçue le 6 octobre 2026',
      'Statut : Candidature de Aurore, reçue le 28 mars 2026',
    ])
  })

  it('only offers the statuses it would then show: not « nouvelle » while it has sets, all of them cancelled', async () => {
    const accepted = { ...APPLICATION, receivedAt: '2026-03-28T14:00:00.000Z', status: 'accepted', sets: [linkedSet('cancelled')] }
    mockFetch({ ...LISTED, '/api/admin/applications': { ok: true, applications: [accepted] } })
    renderAt('/admin/candidatures?status=all')

    const options = within(await select('Aurore, reçue le 28 mars 2026')).getAllByRole('option')
    expect(options.map((option) => option.textContent)).toEqual(['retenue', 'refusée'])
  })

  it('names an application whose artist is not known by what the list shows instead', async () => {
    mockFetch({ ...LOGGED_IN, '/api/admin/artists': { ok: false, error: 'Boom' }, '/api/admin/collectives': { ok: true, collectives: [] }, '/api/admin/applications': { ok: true, applications: [APPLICATION] } })
    renderAt('/admin/candidatures')

    expect(await select('artiste inconnu, reçue le 5 octobre 2026')).toBeInTheDocument()
  })

  it('takes an application out of the status shown once it is changed, without loading the list again', async () => {
    mockFetch({ ...LISTED, [PUT]: { ok: true, application: { ...OLDEST, status: 'accepted' } } })
    renderAt('/admin/candidatures')

    fireEvent.change(await select('Aurore, reçue le 28 mars 2026'), { target: { value: 'accepted' } })

    await waitFor(() => expect(rows()).toEqual([]))
    expect(screen.getByText('Aucune candidature avec ce statut.')).toBeInTheDocument()
    expect(jsonBody(requestsTo('PUT', '/api/admin/applications/application-1/decision')[0])).toEqual({ decision: 'accepted' })
    expect(requestsTo('GET', '/api/admin/applications')).toHaveLength(1)
    expect(counts()).toEqual(['toutes (4)', 'nouvelles (0)', 'retenues (2)', 'planifiées (0)', 'jouées (1)', 'refusées (1)'])
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/candidatures$/)
  })

  it('keeps an application listed with its new status and color among all of them', async () => {
    mockFetch({ ...LISTED, [PUT]: { ok: true, application: { ...OLDEST, status: 'rejected' } } })
    renderAt('/admin/candidatures?status=all')

    const changed = await select('Aurore, reçue le 28 mars 2026')
    expect(changed.closest('tr')).toHaveClass('admin-status-new')
    fireEvent.change(changed, { target: { value: 'rejected' } })

    await waitFor(() => expect(changed.closest('tr')).toHaveClass('admin-status-rejected'))
    expect(changed).toHaveValue('rejected')
    expect(rows()).toHaveLength(4)
    expect(counts()).toEqual(['toutes (4)', 'nouvelles (0)', 'retenues (1)', 'planifiées (0)', 'jouées (1)', 'refusées (2)'])
  })

  it('shows the status picked and keeps only that application from being changed while it is saved', async () => {
    mockFetch({ ...LISTED, [PUT]: { ok: true, application: { ...OLDEST, status: 'rejected' } } })
    renderAt('/admin/candidatures?status=all')

    const changed = await select('Aurore, reçue le 28 mars 2026')
    const other = await select('Brume, reçue le 7 octobre 2026')
    fireEvent.change(changed, { target: { value: 'rejected' } })

    expect(changed).toBeDisabled()
    expect(changed).toHaveValue('rejected')
    expect(other).toBeEnabled()
    await waitFor(() => expect(changed).toBeEnabled())
    expect(changed).toHaveValue('rejected')
  })

  it('says why a status could not be changed, under its row, or above the list while the application is not listed, naming it, which keeps its status', async () => {
    const scrolledTo = trackScrolling()
    mockFetch({ ...LISTED, [PUT]: { ok: false, error: 'No such application' } })
    renderAt('/admin/candidatures')

    const changed = await select('Aurore, reçue le 28 mars 2026')
    fireEvent.change(changed, { target: { value: 'accepted' } })

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent("Le statut de « Candidature de Aurore, reçue le 28 mars 2026 » n'a pas pu être changé : No such application"),
    )
    await waitFor(() => expect(changed).toBeEnabled())
    expect(changed).toHaveValue('new')
    expect(received()).toEqual(['28 mars 2026', expect.stringMatching(/^Le statut de/)])
    expect(lineUnder(changed)).toContainElement(screen.getByRole('alert'))
    expect(lineUnder(changed)).toHaveClass('admin-status-new')
    expect(scrolledTo).toEqual([lineUnder(changed)!.querySelector('td > div')])

    fireEvent.click(within(screen.getByRole('group', { name: 'Statut' })).getByRole('button', { name: /^jouées/ }))
    expect(received()).toEqual(['8 octobre 2026'])
    expectBetween(screen.getByRole('alert'), screen.getByRole('group', { name: 'Statut' }), screen.getByRole('table'))
  })
})

describe('The default view of the list of applications', () => {
  // Another new one, received after the others.
  const LATEST = { ...APPLICATION, id: 'application-5', receivedAt: '2026-10-09T16:00:00.000Z', createdAt: '2026-10-09T16:00:00.000Z' }
  const LISTED = { ...LOGGED_IN, ...ARTISTS, '/api/admin/applications': { ok: true, applications: [LATEST, ...APPLICATIONS] } }
  const header = () => screen.getByRole('columnheader', { name: 'Reçue le' })

  it('opens on the new applications, the oldest received first', async () => {
    mockFetch(LISTED)
    renderAt('/admin/candidatures')

    await waitFor(() => expect(received()).toEqual(['28 mars 2026', '9 octobre 2026']))
    expect(header()).toHaveAttribute('aria-sort', 'ascending')
    expect(header()).toHaveTextContent('Reçue le ↑')
    expect(screen.getByRole('button', { name: 'nouvelles (2)' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/candidatures$/)
  })

  it('is the same view once its status is picked with its button', async () => {
    mockFetch(LISTED)
    renderAt('/admin/candidatures?status=all')

    fireEvent.click(await screen.findByRole('button', { name: 'nouvelles (2)' }))
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/candidatures\?status=new$/)
    expect(received()).toEqual(['28 mars 2026', '9 octobre 2026'])
    expect(header()).toHaveAttribute('aria-sort', 'ascending')
  })

  it('lists every application, or those with another status, the most recently received first', async () => {
    mockFetch(LISTED)
    renderAt('/admin/candidatures')

    fireEvent.click(await screen.findByRole('button', { name: 'toutes (5)' }))
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/candidatures\?status=all$/)
    expect(received()).toEqual(['9 octobre 2026', '8 octobre 2026', '7 octobre 2026', '6 octobre 2026', '28 mars 2026'])
    expect(header()).toHaveAttribute('aria-sort', 'descending')

    fireEvent.click(screen.getByRole('button', { name: 'jouées (1)' }))
    expect(header()).toHaveAttribute('aria-sort', 'descending')
  })

  it('lists the accepted ones the oldest received first too, until the first click on the column', async () => {
    const accepted = { ...APPLICATION, id: 'application-6', receivedAt: '2026-10-10T16:00:00.000Z', createdAt: '2026-10-10T16:00:00.000Z', status: 'accepted' }
    mockFetch({ ...LISTED, '/api/admin/applications': { ok: true, applications: [accepted, ...APPLICATIONS] } })
    renderAt('/admin/candidatures?status=accepted')

    await waitFor(() => expect(received()).toEqual(['6 octobre 2026', '10 octobre 2026']))
    expect(header()).toHaveAttribute('aria-sort', 'ascending')
    expect(header()).toHaveTextContent('Reçue le ↑')

    fireEvent.click(within(header()).getByRole('button'))
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/candidatures\?status=accepted&sort=received&order=desc$/)
    expect(received()).toEqual(['10 octobre 2026', '6 octobre 2026'])
    expect(header()).toHaveAttribute('aria-sort', 'descending')
  })

  it('sorts the other way around with the first click on the column, and then keeps to it', async () => {
    mockFetch(LISTED)
    renderAt('/admin/candidatures')

    await waitFor(() => expect(received()).toHaveLength(2))
    fireEvent.click(within(header()).getByRole('button'))
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/candidatures\?sort=received&order=desc$/)
    expect(received()).toEqual(['9 octobre 2026', '28 mars 2026'])
    expect(header()).toHaveAttribute('aria-sort', 'descending')
  })

  it('starts from the oldest when the column is sorted by again, or the URL does not say which way', async () => {
    mockFetch(LISTED)
    const { unmount } = renderAt('/admin/candidatures')

    fireEvent.click(await screen.findByRole('button', { name: 'Artiste' }))
    fireEvent.click(within(header()).getByRole('button'))
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/candidatures\?sort=received&order=asc$/)
    expect(received()).toEqual(['28 mars 2026', '9 octobre 2026'])
    unmount()

    renderAt('/admin/candidatures?sort=received')
    await waitFor(() => expect(received()).toEqual(['28 mars 2026', '9 octobre 2026']))
    expect(header()).toHaveAttribute('aria-sort', 'ascending')
  })

  it('says when there are none with its status, though there are others', async () => {
    const others = APPLICATIONS.filter((application) => application.status !== 'new')
    mockFetch({ ...LISTED, '/api/admin/applications': { ok: true, applications: others } })
    renderAt('/admin/candidatures')

    expect(await screen.findByText('Aucune candidature avec ce statut.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'toutes (3)' })).toBeInTheDocument()
  })

  it('searches within it, while the buttons count what the search finds in every status', async () => {
    mockFetch(LISTED)
    renderAt('/admin/candidatures')

    await expectSearch('aurore', ['28 mars 2026', '9 octobre 2026'])
    expect(counts()).toEqual(['toutes (4)', 'nouvelles (2)', 'retenues (1)', 'planifiées (0)', 'jouées (1)', 'refusées (0)'])
  })
})

describe('Sorting the list of applications', () => {
  const LISTED = { ...LOGGED_IN, ...ARTISTS, '/api/admin/applications': { ok: true, applications: APPLICATIONS } }

  it('lists the most recently received first, then the other way around', async () => {
    mockFetch(LISTED)
    renderAt('/admin/candidatures?status=all')

    const header = await screen.findByRole('columnheader', { name: 'Reçue le' })
    expect(header).toHaveAttribute('aria-sort', 'descending')
    expect(screen.getAllByRole('columnheader').map((header) => header.textContent)).toEqual(['Reçue le ↓', 'Artiste', 'Ville', 'Genres', 'Dates', 'Prestations', 'Statut'])
    // There's no order to genres or performance types.
    expect(within(screen.getByRole('columnheader', { name: 'Genres' })).queryByRole('button')).not.toBeInTheDocument()
    expect(within(screen.getByRole('columnheader', { name: 'Prestations' })).queryByRole('button')).not.toBeInTheDocument()

    fireEvent.click(within(header).getByRole('button'))
    expect(header).toHaveAttribute('aria-sort', 'ascending')
    expect(received()).toEqual(['28 mars 2026', '6 octobre 2026', '7 octobre 2026', '8 octobre 2026'])
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/candidatures\?status=all&sort=received&order=asc$/)
  })

  it('sorts the applications the way their column first sorts them when the URL does not say which way', async () => {
    mockFetch(LISTED)
    renderAt('/admin/candidatures?status=all&sort=received')

    await waitFor(() => expect(screen.getByRole('columnheader', { name: 'Reçue le' })).toHaveAttribute('aria-sort', 'descending'))
    expect(received()).toEqual(['8 octobre 2026', '7 octobre 2026', '6 octobre 2026', '28 mars 2026'])
  })

  it('ignores a column, a direction or a status that the URL gives but it does not know', async () => {
    mockFetch(LISTED)
    const { unmount } = renderAt('/admin/candidatures?sort=ville&order=desc&status=nouvelle')

    await waitFor(() => expect(screen.getByRole('columnheader', { name: 'Reçue le' })).toHaveAttribute('aria-sort', 'ascending'))
    expect(received()).toEqual(['28 mars 2026'])
    expect(screen.getByRole('button', { name: 'nouvelles (1)' })).toHaveAttribute('aria-pressed', 'true')
    unmount()

    renderAt('/admin/candidatures?status=all&sort=city&order=up')
    await waitFor(() => expect(screen.getByRole('columnheader', { name: 'Ville' })).toHaveAttribute('aria-sort', 'ascending'))
  })

  it('ignores the parameters of old addresses, which were in French', async () => {
    mockFetch(LISTED)
    renderAt('/admin/candidatures?recherche=aurore&tri=ville&ordre=desc&statut=accepted')

    await waitFor(() => expect(screen.getByRole('columnheader', { name: 'Reçue le' })).toHaveAttribute('aria-sort', 'ascending'))
    expect(received()).toEqual(['28 mars 2026'])
    expect(screen.getByRole('button', { name: 'nouvelles (1)' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('searchbox', { name: 'Rechercher' })).toHaveValue('')
  })

  it('sorts the applications by artist, each artist’s the most recently received first', async () => {
    mockFetch(LISTED)
    renderAt('/admin/candidatures?status=all')

    fireEvent.click(await screen.findByRole('button', { name: 'Artiste' }))
    expect(rows().map((row) => row.slice(0, 2))).toEqual([
      ['8 octobre 2026', 'Aurore'],
      ['6 octobre 2026', 'Aurore'],
      ['28 mars 2026', 'Aurore'],
      ['7 octobre 2026', 'Brume'],
    ])
  })

  it('sorts the applications of collectives by their names, with those of artists', async () => {
    const collectives = { ...APPLICATION, id: 'application-5', artistId: null, collectiveId: 'collective-1', receivedAt: '2026-10-09T16:00:00.000Z' }
    mockFetch({ ...LISTED, '/api/admin/applications': { ok: true, applications: [collectives, ...APPLICATIONS] } })
    renderAt('/admin/candidatures?status=all')

    fireEvent.click(await screen.findByRole('button', { name: 'Artiste' }))
    expect(rows().map((row) => row[1])).toEqual(['Aurore', 'Aurore', 'Aurore', 'Brume', 'Ondes (collectif)'])
    fireEvent.click(screen.getByRole('button', { name: 'Ville' }))
    expect(rows().map((row) => row[2])).toEqual(['Canada', 'Montréal, Canada', 'Montréal, Canada', 'Montréal, Canada', 'Québec, Canada'])
  })

  it('sorts the applications by their artists’ places, those left out first', async () => {
    mockFetch(LISTED)
    renderAt('/admin/candidatures?status=all')

    fireEvent.click(await screen.findByRole('button', { name: 'Ville' }))
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/candidatures\?status=all&sort=city&order=asc$/)
    expect(rows().map((row) => [row[0], row[2]])).toEqual([
      ['7 octobre 2026', 'Canada'],
      ['8 octobre 2026', 'Montréal, Canada'],
      ['6 octobre 2026', 'Montréal, Canada'],
      ['28 mars 2026', 'Montréal, Canada'],
    ])
  })

  it('sorts the applications by the first day their artists would like to play', async () => {
    mockFetch(LISTED)
    renderAt('/admin/candidatures?status=all&sort=received&order=asc')

    fireEvent.click(await screen.findByRole('button', { name: 'Dates' }))
    expect(rows().map((row) => row[4])).toEqual(['29 oct. 2026', '5 nov. 2026', '12 nov. 2026', '10 déc. 2026, 17 déc. 2026, 7 janv. 2027 (+1)'])
  })

  it('sorts the applications by status, in the order they usually go through them', async () => {
    mockFetch(LISTED)
    renderAt('/admin/candidatures?status=all')

    fireEvent.click(await screen.findByRole('button', { name: 'Statut' }))
    expect(rows().map((row) => row[6])).toEqual(['nouvelle', 'retenue', 'jouée', 'refusée'])
  })
})

describe('An application’s page', () => {
  const PAGE = {
    ...LOGGED_IN,
    '/api/admin/applications/application-1': { ok: true, application: APPLICATION },
    '/api/admin/artists/artist-1': { ok: true, artist: AURORE },
  }

  it('says when the artist sent the application themselves', async () => {
    mockFetch({ ...PAGE, '/api/admin/applications/application-1': { ok: true, application: { ...APPLICATION, createdBy: null } } })
    renderAt('/admin/candidatures/application-1')

    await waitFor(() => expect(screen.getByText(/^Envoyée par/)).toBeInTheDocument())
    expect(screen.getByText(/^Envoyée par/)).toHaveTextContent('Envoyée par le formulaire « appliquer » le 5 octobre 2026.')
  })

  it('says when the application was received, when that is not the day it was created', async () => {
    const received = { ...APPLICATION, receivedAt: '2026-03-28T14:00:00.000Z' }
    mockFetch({ ...PAGE, '/api/admin/applications/application-1': { ok: true, application: received } })
    renderAt('/admin/candidatures/application-1')

    await waitFor(() => expect(screen.getByText(/^Reçue le/)).toHaveTextContent('Reçue le 28 mars 2026.'))
    expect(screen.getByText(/^Créée par/)).toHaveTextContent(/^Créée par admin@example.com le 5 octobre 2026/)
  })

  it('says once when the application was received and created the same day', async () => {
    // E.g. if the team member who created it picked that day, which is received at its start.
    const received = { ...APPLICATION, receivedAt: new Date('2026-10-05T00:00').toISOString(), createdAt: new Date('2026-10-05T12:00').toISOString() }
    mockFetch({ ...PAGE, '/api/admin/applications/application-1': { ok: true, application: received } })
    renderAt('/admin/candidatures/application-1')

    await waitFor(() => expect(screen.getByText(/^Créée par/)).toHaveTextContent(/^Créée par admin@example.com le 5 octobre 2026/))
    expect(screen.queryByText(/^Reçue le/)).not.toBeInTheDocument()
  })

  it('shows the application, and who the artist is', async () => {
    mockFetch(PAGE)
    renderAt('/admin/candidatures/application-1')

    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Candidature de Aurore' })).toBeInTheDocument())
    expect(screen.getByText(/^Créée par/)).toHaveTextContent(/^Créée par admin@example.com le 5 octobre 2026/)
    // It was received the day it was created, which is said once.
    expect(screen.queryByText(/^Reçue le/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'nouvelle' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('heading', { level: 2, name: 'Artiste' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Aurore' })).toHaveAttribute('href', '/admin/artistes/artist-1')
    expect(screen.getByText('Genres', { selector: 'dt' }).nextElementSibling).toHaveTextContent('techno, ambient')
    expect(screen.getByRole('link', { name: 'aurore@example.com' })).toHaveAttribute('href', 'mailto:aurore@example.com')
    expect(screen.getByText(/^La candidature sera supprimée/)).toHaveTextContent(/^La candidature sera supprimée pour de bon\. L'artiste reste\.$/)
    expect(screen.getByRole('heading', { level: 2, name: 'Sets' })).toBeInTheDocument()
    expect(screen.getByText('Aucun set.')).toBeInTheDocument()
    expect(screen.getByText('jeudi 10 décembre 2026')).toBeInTheDocument()
    expect(screen.getByText('jeudi 14 janvier 2027')).toBeInTheDocument()
    expect(screen.getByText('18 h – 22 h')).toBeInTheDocument()
    expect(screen.getByText('DJ, autre : Vinyle seulement')).toBeInTheDocument()
    expect(screen.getByText(/^Une question/)).toHaveTextContent('Une question ? Une autre.')
  })

  it('shows the artist as their page does, with their photo, links, collectives and bio, but not who added or changed them', async () => {
    const changed: Artist = {
      ...AURORE,
      bio: `${'mot '.repeat(187)}dernier mot`,
      collectives: [{ id: 'collective-1', name: 'Ondes' }],
      updatedBy: 'admin@example.com',
      updatedAt: '2026-10-06T16:00:00.000Z',
    }
    mockFetch({ ...PAGE, '/api/admin/artists/artist-1': { ok: true, artist: changed } })
    renderAt('/admin/candidatures/application-1')

    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Candidature de Aurore' })).toBeInTheDocument())
    expect(described('Nom')).toHaveTextContent('Aurore (artiste)')
    expect(screen.getByRole('img', { name: 'Photo de Aurore' }).getAttribute('src')).toMatch(/^\/api\/admin\/artists\/artist-1\/photo\?v=/)
    expect(screen.getByRole('link', { name: 'Ondes' })).toHaveAttribute('href', '/admin/artistes/collectifs/collective-1')
    expect(described('Ville')).toHaveTextContent('Montréal, Canada')
    expect(screen.getByRole('link', { name: 'aurore' })).toHaveAttribute('href', 'https://soundcloud.com/aurore')
    expect(described('Téléphone')).toHaveTextContent('514 555 0101')
    // Cut, like on their page.
    expect(described('Bio')).toHaveTextContent(/^mot mot .* mot… lire la suite$/)
    expect(screen.queryByText(/ajouté par/)).not.toBeInTheDocument()
    expect(screen.queryByText(/^Modifié par/)).not.toBeInTheDocument()
  })

  it('says when an application has no time slot, performance type or details', async () => {
    const bare = { ...APPLICATION, timeSlots: [], performanceTypes: [], otherPerformanceType: '', details: '' }
    mockFetch({ ...PAGE, '/api/admin/applications/application-1': { ok: true, application: bare } })
    renderAt('/admin/candidatures/application-1')

    await waitFor(() => expect(screen.getByText('à toute heure')).toBeInTheDocument())
    expect(screen.getAllByText('—')).toHaveLength(2)
  })

  it('changes the status, and says who did', async () => {
    const accepted = { ...APPLICATION, status: 'accepted', decisionUpdatedBy: 'other@example.com', decisionUpdatedAt: '2026-10-06T16:00:00.000Z' }
    mockFetch({ ...PAGE, 'PUT /api/admin/applications/application-1/decision': { ok: true, application: accepted } })
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'retenue' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'retenue' })).toHaveAttribute('aria-pressed', 'true'))
    expect(screen.getByRole('button', { name: 'nouvelle' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByText(/^Changé par/)).toHaveTextContent(/^Changé par other@example.com le 6 octobre 2026/)
    expect(jsonBody(requestsTo('PUT', '/api/admin/applications/application-1/decision')[0])).toEqual({ decision: 'accepted' })
  })

  const COLLECTIVES = { artistId: null, collectiveId: 'collective-1' }

  it.each([
    ['new, without sets', { status: 'new' }, 'nouvelle', ['nouvelle', 'retenue', 'refusée']],
    ['accepted, with only cancelled sets', { status: 'accepted', sets: [linkedSet('cancelled')] }, 'retenue', ['retenue', 'refusée']],
    ['rejected, with only cancelled sets', { status: 'rejected', sets: [linkedSet('cancelled')] }, 'refusée', ['retenue', 'refusée']],
    ['planned, by its sets', { status: 'planned', sets: [linkedSet('planned')] }, 'planifiée', []],
    ['done, by its sessions', { status: 'done', ...COLLECTIVES, sessions: [linkedSession('done')] }, 'jouée', []],
  ])('shows every status, its own pressed, and only lets the statuses it then shows be picked: %s', async (_, changes, pressed, pickable) => {
    mockFetch({ ...PAGE, '/api/admin/applications/application-1': { ok: true, application: { ...APPLICATION, ...changes } } })
    renderAt('/admin/candidatures/application-1')

    const buttons = within(await screen.findByRole('group', { name: 'Statut' })).getAllByRole('button')
    expect(buttons.map((button) => button.textContent)).toEqual(['nouvelle', 'retenue', 'planifiée', 'jouée', 'refusée'])
    expect(buttons.filter((button) => button.getAttribute('aria-pressed') === 'true').map((button) => button.textContent)).toEqual([pressed])
    expect(buttons.filter((button) => button.getAttribute('aria-disabled') !== 'true').map((button) => button.textContent)).toEqual(pickable)
  })

  it('says why a status cannot be picked, about its sets or its sessions', async () => {
    const accepted = { ...APPLICATION, ...COLLECTIVES, status: 'accepted', sessions: [linkedSession('cancelled')] }
    mockFetch({ ...PAGE, '/api/admin/applications/application-1': { ok: true, application: accepted } })
    renderAt('/admin/candidatures/application-1')

    expect(await screen.findByRole('button', { name: 'nouvelle' })).toHaveAccessibleDescription("Elle reste retenue tant qu'elle a des sessions, même annulées.")
    expect(screen.getByRole('button', { name: 'planifiée' })).toHaveAccessibleDescription('Une candidature est planifiée quand une de ses sessions est planifiée.')
    expect(screen.getByRole('button', { name: 'jouée' })).toHaveAccessibleDescription("Une candidature est jouée quand une de ses sessions a été jouée, et qu'aucune n'est planifiée.")
  })

  it('says which team member decided, unless its sets give it its status, which no team member chose', async () => {
    const decided = { decisionUpdatedBy: 'other@example.com', decisionUpdatedAt: '2026-10-06T16:00:00.000Z' }
    const planned = { ...APPLICATION, ...decided, status: 'planned', sets: [linkedSet('planned')] }
    mockFetch({ ...PAGE, '/api/admin/applications/application-1': { ok: true, application: planned } })
    renderAt('/admin/candidatures/application-1')

    expect(await screen.findByRole('button', { name: 'nouvelle' })).toHaveAccessibleDescription("Son statut vient de ses sets tant que l'un d'eux est planifié ou joué.")
    expect(screen.queryByText(/^Changé par/)).not.toBeInTheDocument()
  })

  it('says when the status could not be changed', async () => {
    mockFetch({ ...PAGE, 'PUT /api/admin/applications/application-1/decision': { ok: false, error: 'No such application' } })
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'refusée' }))

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Le statut n'a pas pu être changé : No such application"))
    expect(screen.getByRole('button', { name: 'nouvelle' })).toHaveAttribute('aria-pressed', 'true')
    // Under its buttons, rather than under the notes.
    const status = screen.getByRole('group', { name: 'Statut' })
    expectBetween(screen.getByRole('alert'), status, screen.getByRole('button', { name: 'ajouter une note' }))
    fireEvent.click(screen.getByRole('button', { name: 'ajouter une note' }))
    expectBetween(screen.getByRole('alert'), status, screen.getByRole('textbox', { name: 'Notes' }))
  })

  it("says why it couldn't be deleted above its button, which keeps the focus, whatever is said of its status", async () => {
    mockFetch({
      ...PAGE,
      'PUT /api/admin/applications/application-1/decision': { ok: false, error: 'Bang' },
      'DELETE /api/admin/applications/application-1': { ok: false, error: 'Boom' },
    })
    renderAt('/admin/candidatures/application-1')
    vi.spyOn(window, 'confirm').mockReturnValue(true)

    const remove = await screen.findByRole('button', { name: 'supprimer la candidature' })
    remove.focus()
    fireEvent.click(remove)
    const why = await screen.findByText("La candidature n'a pas pu être supprimée : Boom")
    expect(why).toHaveAttribute('role', 'alert')
    expectBetween(why, screen.getByRole('heading', { name: 'Supprimer' }), remove)
    expect(remove).toHaveFocus()

    // Neither takes the other's place.
    fireEvent.click(screen.getByRole('button', { name: 'refusée' }))
    expect(await screen.findByText("Le statut n'a pas pu être changé : Bang")).toBeInTheDocument()
    expect(why).toBeInTheDocument()
  })

  it('shows the notes under the status, as they were written, line breaks included, and who last changed them, or only « ajouter une note »', async () => {
    const noted = { ...APPLICATION, notes: 'Belle démo.\nÀ rappeler en mars.', notesUpdatedBy: 'other@example.com', notesUpdatedAt: '2026-10-06T16:00:00.000Z' }
    mockFetch({ ...PAGE, '/api/admin/applications/application-1': { ok: true, application: noted } })
    const { unmount } = renderAt('/admin/candidatures/application-1')

    const notes = await screen.findByText(/^Belle démo\./)
    expect(notes.textContent).toBe('Belle démo.\nÀ rappeler en mars.')
    expect(notes).toHaveClass('admin-text')
    expect(screen.getByText(/^Notes modifiées par/)).toHaveTextContent(/^Notes modifiées par other@example.com le 6 octobre 2026 .* modifier$/)
    expect(screen.getByRole('button', { name: 'modifier les notes' })).toHaveTextContent(/^modifier$/)
    expect(screen.queryByRole('button', { name: 'ajouter une note' })).not.toBeInTheDocument()
    // Within the status, before the artist.
    expect(screen.getAllByRole('heading', { level: 2 })[1]).toHaveTextContent('Artiste')
    expect(screen.getByRole('heading', { name: 'Statut' }).compareDocumentPosition(notes)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(screen.getByRole('heading', { name: 'Artiste' }).compareDocumentPosition(notes)).toBe(Node.DOCUMENT_POSITION_PRECEDING)
    unmount()

    mockFetch(PAGE)
    renderAt('/admin/candidatures/application-1')
    expect(await screen.findByRole('button', { name: 'ajouter une note' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'modifier les notes' })).not.toBeInTheDocument()
    expect(screen.queryByText(/modifiées par/)).not.toBeInTheDocument()
  })

  it('adds notes in their place, then gives the focus to « modifier », which replaces « ajouter une note », without saying the application changed', async () => {
    const noted = { ...APPLICATION, notes: 'Refusée : pas de date.', notesUpdatedBy: 'other@example.com', notesUpdatedAt: '2026-10-06T16:00:00.000Z' }
    mockFetch({ ...PAGE, 'PUT /api/admin/applications/application-1/notes': { ok: true, application: noted } })
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'ajouter une note' }))
    const field = screen.getByRole('textbox', { name: 'Notes' })
    expect(field).toHaveValue('')
    expect(field).toHaveFocus()
    // The rest of the page stays.
    expect(screen.getByRole('heading', { level: 2, name: 'Candidature' })).toBeInTheDocument()
    fireEvent.change(field, { target: { value: 'Refusée : pas de date.' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitForElementToBeRemoved(field)
    expect(screen.getByText('Refusée : pas de date.')).toBeInTheDocument()
    expect(jsonBody(requestsTo('PUT', '/api/admin/applications/application-1/notes')[0])).toEqual({ notes: 'Refusée : pas de date.' })
    await waitFor(() => expect(screen.getByRole('button', { name: 'modifier les notes' })).toHaveFocus())
    expect(screen.getByText(/^Notes modifiées par/)).toHaveTextContent(/^Notes modifiées par other@example.com le 6 octobre 2026/)
    expect(screen.queryByText(/^Modifiée par/)).not.toBeInTheDocument()
  })

  it('closes the field without sending anything with « annuler », or when the notes did not change', async () => {
    mockFetch({ ...PAGE, '/api/admin/applications/application-1': { ok: true, application: { ...APPLICATION, notes: 'Belle démo.' } } })
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier les notes' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Notes' }), { target: { value: 'Autre chose.' } })
    fireEvent.click(screen.getByRole('button', { name: 'annuler' }))
    expect(screen.getByText('Belle démo.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'modifier les notes' })).toHaveFocus()

    fireEvent.click(screen.getByRole('button', { name: 'modifier les notes' }))
    expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveValue('Belle démo.')
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    expect(screen.queryByRole('textbox', { name: 'Notes' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'modifier les notes' })).toHaveFocus()
    expect(requestsTo('PUT', '/api/admin/applications/application-1/notes')).toHaveLength(0)
  })

  it('opens the notes with the cursor at their end, since they are added to', async () => {
    const notes = 'Écouté le mix : solide.\nÀ rappeler en janvier.'
    mockFetch({ ...PAGE, '/api/admin/applications/application-1': { ok: true, application: { ...APPLICATION, notes } } })
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier les notes' }))
    const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Notes' })
    expect(field).toHaveFocus()
    expect([field.selectionStart, field.selectionEnd]).toEqual([notes.length, notes.length])
  })

  it('removes the notes, and gives the focus to « ajouter une note », which replaces « modifier »', async () => {
    const noted = { ...APPLICATION, notes: 'Belle démo.', notesUpdatedBy: 'other@example.com', notesUpdatedAt: '2026-10-06T16:00:00.000Z' }
    mockFetch({
      ...PAGE,
      '/api/admin/applications/application-1': { ok: true, application: noted },
      'PUT /api/admin/applications/application-1/notes': { ok: true, application: { ...noted, notes: '' } },
    })
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier les notes' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Notes' }), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'ajouter une note' })).toHaveFocus())
    expect(screen.queryByText('Belle démo.')).not.toBeInTheDocument()
    expect(screen.queryByText(/modifiées par/)).not.toBeInTheDocument()
  })

  it('says why the notes could not be saved, and keeps the field as it is', async () => {
    mockFetch({ ...PAGE, 'PUT /api/admin/applications/application-1/notes': { ok: false, error: 'No such application' } })
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'ajouter une note' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Notes' }), { target: { value: 'À rappeler.' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Les notes n'ont pas pu être enregistrées : No such application"))
    expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveValue('À rappeler.')
    expectUsable(screen.getByRole('button', { name: 'enregistrer' }))
  })

  it('saves the notes while a status is saved, and keeps both once both are', async () => {
    const decided = held()
    const noted = { ...APPLICATION, notes: 'À rappeler.', notesUpdatedBy: 'admin@example.com', notesUpdatedAt: '2026-10-06T16:00:00.000Z' }
    mockFetch({
      ...PAGE,
      'PUT /api/admin/applications/application-1/decision': decided.body,
      'PUT /api/admin/applications/application-1/notes': { ok: true, application: noted },
    })
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'retenue' }))
    fireEvent.click(screen.getByRole('button', { name: 'ajouter une note' }))
    const field = screen.getByRole('textbox', { name: 'Notes' })
    fireEvent.change(field, { target: { value: 'À rappeler.' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitForElementToBeRemoved(field)
    expect(screen.getByText('À rappeler.')).toBeInTheDocument()

    // The status's response, which the server made before the notes were saved, doesn't put back the notes it had.
    await decided.answer({ ok: true, application: { ...APPLICATION, status: 'accepted' } })
    expect(screen.getByRole('button', { name: 'retenue' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('À rappeler.')).toBeInTheDocument()
  })

  it('closes the notes when the application is changed, and the other way around, losing what was not saved, since only one form is open at a time', async () => {
    mockFetch(PAGE)
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'ajouter une note' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Notes' }), { target: { value: 'À rappeler.' } })
    fireEvent.click(screen.getByRole('button', { name: 'modifier' }))
    expect(screen.queryByRole('textbox', { name: 'Notes' })).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Questions ou détails'), { target: { value: 'Corrigé.' } })

    fireEvent.click(screen.getByRole('button', { name: 'ajouter une note' }))
    expect(screen.queryByLabelText('Questions ou détails')).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveValue('')
    fireEvent.click(screen.getByRole('button', { name: 'annuler' }))
    fireEvent.click(screen.getByRole('button', { name: 'modifier' }))
    expect(screen.getByLabelText('Questions ou détails')).toHaveValue('Une question ?\nUne autre.')
    expect(screen.getByRole('button', { name: 'ajouter une note' })).toBeInTheDocument()
  })

  it("keeps the application's form open when the notes' save answers after it opened, and gives the focus back to the notes only when they're closed", async () => {
    const saved = held()
    const noted = { ...APPLICATION, notes: 'À rappeler.', notesUpdatedBy: 'admin@example.com', notesUpdatedAt: '2026-10-06T16:00:00.000Z' }
    mockFetch({ ...PAGE, 'PUT /api/admin/applications/application-1/notes': saved.body })
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'ajouter une note' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Notes' }), { target: { value: 'À rappeler.' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    const modify = screen.getByRole('button', { name: 'modifier' })
    modify.focus()
    fireEvent.click(modify)
    await saved.answer({ ok: true, application: noted })
    expect(screen.getByText('À rappeler.')).toBeInTheDocument()
    expect(screen.getByLabelText('Questions ou détails')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'modifier les notes' })).not.toHaveFocus()

    fireEvent.click(screen.getByRole('button', { name: 'modifier les notes' }))
    expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: 'annuler' }))
    expect(screen.getByRole('button', { name: 'modifier les notes' })).toHaveFocus()
  })

  it('changes the application in a form in place of « Candidature », while the rest of the page stays, and its status can still be changed', async () => {
    const accepted = { ...APPLICATION, status: 'accepted', decision: 'accepted', decisionUpdatedBy: 'admin@example.com', decisionUpdatedAt: '2026-10-06T16:00:00.000Z' }
    mockFetch({ ...PAGE, 'PUT /api/admin/applications/application-1/decision': { ok: true, application: accepted } })
    renderAt('/admin/candidatures/application-1')

    // Once the artist is loaded too.
    await screen.findByRole('heading', { level: 1, name: 'Candidature de Aurore' })
    fireEvent.click(screen.getByRole('button', { name: 'modifier' }))
    expect(screen.queryByText('Type de prestation', { selector: 'dt' })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Candidature de Aurore' })).toBeInTheDocument()
    for (const section of ['Statut', 'Artiste', 'Candidature', 'Sets', 'Supprimer']) {
      expect(screen.getByRole('heading', { level: 2, name: section })).toBeInTheDocument()
    }
    expect(screen.getByRole('link', { name: 'Aurore' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'ajouter une note' })).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Questions ou détails'), { target: { value: 'Corrigé.' } })

    fireEvent.click(screen.getByRole('button', { name: 'retenue' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'retenue' })).toHaveAttribute('aria-pressed', 'true'))
    expect(screen.getByLabelText('Questions ou détails')).toHaveValue('Corrigé.')
  })

  it('changes the application', async () => {
    const changed = { ...APPLICATION, details: 'Corrigé.', updatedBy: 'other@example.com', updatedAt: '2026-10-06T16:00:00.000Z' }
    mockFetch({ ...PAGE, 'PATCH /api/admin/applications/application-1': { ok: true, application: changed } })
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    expect(screen.getByLabelText('Reçue le')).toHaveValue('2026-10-05')
    expect(screen.getByLabelText('Date 4')).toHaveValue('2027-01-14')
    expect(screen.getByLabelText('DJ')).toBeChecked()
    expect(screen.getByLabelText('Rap')).not.toBeChecked()
    expect(screen.getByLabelText('Performance Live')).not.toBeChecked()
    expect(screen.getByLabelText('Autre')).toHaveValue('Vinyle seulement')
    fireEvent.click(screen.getByRole('button', { name: 'retirer la date 1' }))
    fireEvent.click(screen.getByRole('button', { name: 'ajouter une date' }))
    fireEvent.change(screen.getByLabelText('Date 4'), { target: { value: '2027-02-04' } })
    fireEvent.click(screen.getByRole('button', { name: 'retirer la plage 1' }))
    fireEvent.click(screen.getByLabelText('Rap'))
    fireEvent.change(screen.getByLabelText('Autre'), { target: { value: 'Vinyle, surtout' } })
    const details = screen.getByLabelText('Questions ou détails')
    fireEvent.change(details, { target: { value: 'Corrigé.' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitForElementToBeRemoved(details)
    expect(screen.getByText('Corrigé.')).toBeInTheDocument()
    // Without when it was received, which didn't change, so that the server keeps the time too.
    expect(jsonBody(requestsTo('PATCH', '/api/admin/applications/application-1')[0])).toEqual({
      dates: ['2026-12-17', '2027-01-07', '2027-01-14', '2027-02-04'],
      timeSlots: [],
      // By their ids.
      performanceTypes: ['dj', 'rap'],
      otherPerformanceType: 'Vinyle, surtout',
      details: 'Corrigé.',
    })
    expect(screen.getByText(/^Modifiée par/)).toHaveTextContent(/^Modifiée par other@example.com le 6 octobre 2026/)
  })

  it('sends only what changed of the application', async () => {
    mockFetch({ ...PAGE, 'PATCH /api/admin/applications/application-1': { ok: true, application: { ...APPLICATION, details: 'Corrigé.' } } })
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    const details = screen.getByLabelText('Questions ou détails')
    fireEvent.change(details, { target: { value: 'Corrigé.' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitForElementToBeRemoved(details)
    expect(screen.getByText('Corrigé.')).toBeInTheDocument()
    expect(requestsTo('PATCH', '/api/admin/applications/application-1').map(jsonBody)).toEqual([{ details: 'Corrigé.' }])
  })

  it.each([
    ['as it is', () => {}],
    [
      'with an empty time slot, spaces around its text, and a field changed then put back',
      () => {
        fireEvent.click(screen.getByRole('button', { name: 'ajouter une plage horaire' }))
        fireEvent.change(screen.getByLabelText('Autre'), { target: { value: '  Vinyle seulement ' } })
        fireEvent.click(screen.getByLabelText('Rap'))
        fireEvent.click(screen.getByLabelText('Rap'))
      },
    ],
  ])('sends nothing, and only closes the form, when the application is saved %s', async (_, change) => {
    mockFetch(PAGE)
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    change()
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'modifier' })).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: 'enregistrer' })).not.toBeInTheDocument()
    expect(requestsTo('PATCH', '/api/admin/applications/application-1')).toHaveLength(0)
    expect(screen.queryByText(/^Modifiée par/)).not.toBeInTheDocument()
  })

  it.each([
    ['as it opened', () => {}, []],
    ['with another field changed', () => fireEvent.change(screen.getByLabelText('Autre'), { target: { value: 'Cassettes' } }), [{ otherPerformanceType: 'Cassettes' }]],
  ])("doesn't undo another team member's change that its status shows since its form opened, when it's saved %s", async (_, change, sent) => {
    // Another team member changed its details and when it was received meanwhile, which its status's answer shows.
    const changed = { ...APPLICATION, status: 'accepted', details: 'Changé ailleurs.', receivedAt: '2026-10-01T16:00:00.000Z' }
    mockFetch({
      ...PAGE,
      'PUT /api/admin/applications/application-1/decision': { ok: true, application: changed },
      'PATCH /api/admin/applications/application-1': { ok: true, application: changed },
    })
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    fireEvent.click(screen.getByRole('button', { name: 'retenue' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'retenue' })).toHaveAttribute('aria-pressed', 'true'))
    change()
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'modifier' })).toBeInTheDocument())
    expect(requestsTo('PATCH', '/api/admin/applications/application-1').map(jsonBody)).toEqual(sent)
    expect(screen.getByText('Changé ailleurs.')).toBeInTheDocument()
  })

  it('opens its form with the application as the page last showed it', async () => {
    const changed = { ...APPLICATION, status: 'accepted', details: 'Changé ailleurs.' }
    mockFetch({ ...PAGE, 'PUT /api/admin/applications/application-1/decision': { ok: true, application: changed } })
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'retenue' }))
    await waitFor(() => expect(screen.getByText('Changé ailleurs.')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'modifier' }))

    expect(screen.getByLabelText('Questions ou détails')).toHaveValue('Changé ailleurs.')
  })

  it('changes when the application was received, to the start of the day picked', async () => {
    mockFetch({ ...PAGE, 'PATCH /api/admin/applications/application-1': { ok: true, application: APPLICATION } })
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    fireEvent.change(screen.getByLabelText('Reçue le'), { target: { value: '2026-03-28' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(requestsTo('PATCH', '/api/admin/applications/application-1')).toHaveLength(1))
    // Its midnight in Québec time, like the admin pages show dates, with Québec's offset then.
    expect(jsonBody(requestsTo('PATCH', '/api/admin/applications/application-1')[0]).receivedAt).toBe('2026-03-28T00:00-04:00')
  })

  it("shows and sends the day the application was received in Québec time, whatever the browser's time zone", async () => {
    // Loaded again in Tokyo's time zone, since formatters keep the one they're created in, where the application was
    // received on October 6, and created on October 7.
    const application = { ...APPLICATION, receivedAt: '2026-10-05T23:30:00-04:00', createdAt: '2026-10-06T16:00:00-04:00' }
    vi.stubEnv('TZ', 'Asia/Tokyo')
    vi.resetModules()
    try {
      const { default: TokyoApp } = await import('../../app')
      const { MemoryRouter: TokyoRouter } = await import('react-router')
      mockFetch({
        ...PAGE,
        '/api/admin/applications/application-1': { ok: true, application },
        'PATCH /api/admin/applications/application-1': { ok: true, application },
      })
      render(
        <TokyoRouter initialEntries={['/admin/candidatures/application-1']} useTransitions={false}>
          <TokyoApp />
        </TokyoRouter>,
      )

      expect(await screen.findByText(/^Reçue le/)).toHaveTextContent('Reçue le 5 octobre 2026.')
      fireEvent.click(screen.getByRole('button', { name: 'modifier' }))
      expect(screen.getByLabelText('Reçue le')).toHaveValue('2026-10-05')
      fireEvent.change(screen.getByLabelText('Reçue le'), { target: { value: '2026-01-15' } })
      fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

      await waitFor(() => expect(requestsTo('PATCH', '/api/admin/applications/application-1')).toHaveLength(1))
      expect(jsonBody(requestsTo('PATCH', '/api/admin/applications/application-1')[0]).receivedAt).toBe('2026-01-15T00:00-05:00')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('needs a day when the application was received, which is not in the future', async () => {
    mockFetch(PAGE)
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    const received = screen.getByLabelText('Reçue le')
    fireEvent.change(received, { target: { value: '2099-01-01' } })
    fireEvent.blur(received)
    expect(screen.getByText('La date de réception ne peut pas être dans le futur.')).toBeInTheDocument()
    expect(received).toHaveAttribute('aria-invalid', 'true')

    // Browsers let years have more digits than the server takes.
    fireEvent.change(received, { target: { value: '20260-03-28' } })
    expect(screen.getByText('La date de réception est invalide.')).toBeInTheDocument()

    // Emptied, it's missing, which only shows once the form is sent.
    fireEvent.change(received, { target: { value: '' } })
    fireEvent.blur(received)
    expect(screen.queryByText('Choisissez le jour où la candidature a été reçue.')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    expect(screen.getByText('Choisissez le jour où la candidature a été reçue.')).toBeInTheDocument()
    await waitFor(() => expect(received).toHaveFocus())
    expect(requestsTo('PATCH', '/api/admin/applications/application-1')).toHaveLength(0)
  })

  it('sends the performance types in the order of the list, whatever order they were checked in', async () => {
    mockFetch({ ...PAGE, 'PATCH /api/admin/applications/application-1': { ok: true, application: APPLICATION } })
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    fireEvent.click(screen.getByLabelText('Full Band'))
    fireEvent.click(screen.getByLabelText('Vinyl'))
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(requestsTo('PATCH', '/api/admin/applications/application-1')).toHaveLength(1))
    expect(jsonBody(requestsTo('PATCH', '/api/admin/applications/application-1')[0]).performanceTypes).toEqual(['dj', 'vinyl', 'full-band'])
  })

  it('says what is wrong with a time slot once the time slots are left, and sends nothing', async () => {
    mockFetch(PAGE)
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    fireEvent.click(screen.getByRole('button', { name: 'ajouter une plage horaire' }))
    const start = screen.getByRole('group', { name: 'Début de la plage 2' })
    const end = screen.getByRole('group', { name: 'Fin de la plage 2' })
    // A time's hour, the first of its parts, which say whether it's invalid.
    const hour = (time: HTMLElement) => timeParts(time)[0]
    typeTime(start, '23:00')
    // Going from the start to the end of the slot isn't leaving the time slots.
    act(() => hour(end).focus())
    expect(screen.queryByText('Une des plages horaires est invalide.')).not.toBeInTheDocument()
    typeTime(end, '21:00')
    act(() => screen.getByLabelText('Questions ou détails').focus())
    expect(screen.getByText('Une des plages horaires est invalide.')).toBeInTheDocument()
    expect(hour(start)).toHaveAttribute('aria-invalid', 'true')
    expect(hour(screen.getByRole('group', { name: 'Début de la plage 1' }))).not.toHaveAttribute('aria-invalid')

    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(hour(start)).toHaveFocus())
    expect(requestsTo('PATCH', '/api/admin/applications/application-1')).toHaveLength(0)
  })

  it('needs at least one date', async () => {
    mockFetch(PAGE)
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    for (const index of [4, 3, 2]) fireEvent.click(screen.getByRole('button', { name: `retirer la date ${index}` }))
    fireEvent.change(screen.getByLabelText('Date 1'), { target: { value: '' } })
    // Left without any, they're missing, which only shows once the form is sent.
    act(() => screen.getByLabelText('Date 1').focus())
    act(() => screen.getByLabelText('Questions ou détails').focus())
    expect(screen.queryByText('Choisissez au moins une date.')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    expect(screen.getByText('Choisissez au moins une date.')).toBeInTheDocument()
    expect(requestsTo('PATCH', '/api/admin/applications/application-1')).toHaveLength(0)
  })

  it('takes dates that are all left empty for none, which is missing', async () => {
    mockFetch(PAGE)
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    for (const index of [4, 3]) fireEvent.click(screen.getByRole('button', { name: `retirer la date ${index}` }))
    fireEvent.change(screen.getByLabelText('Date 1'), { target: { value: '' } })
    fireEvent.change(screen.getByLabelText('Date 2'), { target: { value: '' } })
    act(() => screen.getByLabelText('Date 2').focus())
    act(() => screen.getByLabelText('Questions ou détails').focus())
    expect(screen.queryByText('Une des dates est invalide.')).not.toBeInTheDocument()
    expect(screen.queryByText('Choisissez au moins une date.')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    expect(screen.getByText('Choisissez au moins une date.')).toBeInTheDocument()
    expect(requestsTo('PATCH', '/api/admin/applications/application-1')).toHaveLength(0)
  })

  it('counts a date that is left empty as wrong, rather than dropping it', async () => {
    mockFetch(PAGE)
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    fireEvent.click(screen.getByRole('button', { name: 'ajouter une date' }))
    // Next to the other dates, it's wrong, rather than missing, which shows once the dates are left.
    act(() => screen.getByLabelText('Date 5').focus())
    act(() => screen.getByLabelText('Questions ou détails').focus())
    expect(screen.getByText('Une des dates est invalide.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    expect(screen.getByText('Une des dates est invalide.')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByLabelText('Date 5')).toHaveFocus())
    expect(requestsTo('PATCH', '/api/admin/applications/application-1')).toHaveLength(0)
  })

  it('counts a date that can not be read, e.g. only partly typed, as wrong, rather than as left empty', async () => {
    mockFetch(PAGE)
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    for (const index of [4, 3, 2]) fireEvent.click(screen.getByRole('button', { name: `retirer la date ${index}` }))
    const date = screen.getByLabelText('Date 1')
    act(() => date.focus())
    typeUnreadable(date)
    // Alone, it isn't missing: it's wrong, which shows once it's left.
    act(() => screen.getByLabelText('Questions ou détails').focus())
    expect(screen.getByText('Une des dates est invalide.')).toBeInTheDocument()
    expect(date).toHaveAttribute('aria-invalid', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(date).toHaveFocus())
    expect(requestsTo('PATCH', '/api/admin/applications/application-1')).toHaveLength(0)
  })

  it('counts a time slot whose start only has its hour as wrong, even with no end, rather than dropping it', async () => {
    mockFetch(PAGE)
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    fireEvent.click(screen.getByRole('button', { name: 'ajouter une plage horaire' }))
    const start = screen.getByRole('group', { name: 'Début de la plage 2' })
    typeTime(start, '21')
    expect(shownTime(start)).toBe('21 h ––')
    act(() => screen.getByLabelText('Questions ou détails').focus())
    expect(screen.getByText('Une des plages horaires est invalide.')).toBeInTheDocument()
    expect(timeParts(start)[0]).toHaveAttribute('aria-invalid', 'true')

    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(timeParts(start)[0]).toHaveFocus())
    expect(requestsTo('PATCH', '/api/admin/applications/application-1')).toHaveLength(0)
  })

  it('keeps what is typed in a time slot, even what can not be read, when one above it is taken out', async () => {
    mockFetch(PAGE)
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    fireEvent.click(screen.getByRole('button', { name: 'ajouter une plage horaire' }))
    typeTime(screen.getByRole('group', { name: 'Début de la plage 2' }), '21')
    fireEvent.click(screen.getByRole('button', { name: 'retirer la plage 1' }))

    const start = screen.getByRole('group', { name: 'Début de la plage 1' })
    expect(shownTime(start)).toBe('21 h ––')
    act(() => screen.getByLabelText('Questions ou détails').focus())
    expect(screen.getByText('Une des plages horaires est invalide.')).toBeInTheDocument()
    expect(timeParts(start)[0]).toHaveAttribute('aria-invalid', 'true')
  })

  it('only adds a date once the last one has something in it, even partly typed, and focuses it', async () => {
    mockFetch(PAGE)
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    const add = screen.getByRole('button', { name: 'ajouter une date' })
    expect(add).not.toHaveAttribute('aria-disabled')
    expect(add).not.toHaveAccessibleDescription()
    act(() => add.focus())
    fireEvent.click(add)
    const date = screen.getByLabelText('Date 5')
    expect(date).toHaveFocus()
    // Moving from the button to the new date isn't leaving the dates, which would say the new one is wrong.
    expect(screen.queryByText('Une des dates est invalide.')).not.toBeInTheDocument()
    expect(add).toHaveAttribute('aria-disabled', 'true')
    expect(add).toHaveAccessibleDescription("Remplissez d'abord la dernière date.")
    fireEvent.click(add)
    expect(screen.queryByLabelText('Date 6')).not.toBeInTheDocument()

    typeUnreadable(date)
    expect(add).not.toHaveAttribute('aria-disabled')
    clearUnreadable(date)
    expect(add).toHaveAttribute('aria-disabled', 'true')
    // Taken out, the last date is the one before it, which is filled in.
    fireEvent.click(screen.getByRole('button', { name: 'retirer la date 5' }))
    expect(add).not.toHaveAttribute('aria-disabled')
  })

  it('does not take clicking « ajouter une date » from a date for leaving the dates, even where a clicked button is not focused', async () => {
    mockFetch(PAGE)
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    // As in Safari: pressing the button moves the focus from the date to the page, then the click adds a date.
    act(() => screen.getByLabelText('Date 4').focus())
    act(() => screen.getByLabelText('Date 4').blur())
    fireEvent.click(screen.getByRole('button', { name: 'ajouter une date' }))
    expect(screen.getByLabelText('Date 5')).toHaveFocus()
    expect(screen.queryByText('Une des dates est invalide.')).not.toBeInTheDocument()

    // The focus going to the page, then a click elsewhere, is leaving them, once the click is done.
    act(() => screen.getByLabelText('Date 5').blur())
    expect(screen.queryByText('Une des dates est invalide.')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('heading', { level: 1 }))
    expect(await screen.findByText('Une des dates est invalide.')).toBeInTheDocument()
  })

  it('only adds a time slot once the last one has something in it, and focuses its start, but always when there is none', async () => {
    mockFetch({ ...PAGE, '/api/admin/applications/application-1': { ok: true, application: { ...APPLICATION, timeSlots: [] } } })
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    const add = screen.getByRole('button', { name: 'ajouter une plage horaire' })
    expect(add).not.toHaveAttribute('aria-disabled')
    fireEvent.click(add)
    const start = screen.getByRole('group', { name: 'Début de la plage 1' })
    expect(timeParts(start)[0]).toHaveFocus()
    expect(add).toHaveAttribute('aria-disabled', 'true')
    expect(add).toHaveAccessibleDescription("Remplissez d'abord la dernière plage horaire.")
    fireEvent.click(add)
    expect(screen.queryByRole('group', { name: 'Début de la plage 2' })).not.toBeInTheDocument()

    // Only its start's hour.
    typeTime(start, '21')
    expect(add).not.toHaveAttribute('aria-disabled')
  })

  it('shows why the server refused the application, and keeps the form', async () => {
    mockFetch({ ...PAGE, 'PATCH /api/admin/applications/application-1': { ok: false, error: 'No such application' } })
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    fireEvent.change(screen.getByLabelText('Questions ou détails'), { target: { value: 'Corrigé.' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("La candidature n'a pas pu être enregistrée : No such application"))
    expectUsable(screen.getByRole('button', { name: 'enregistrer' }))
  })

  it('deletes the application once confirmed, and goes back to the list', async () => {
    mockFetch({
      ...PAGE,
      ...ARTISTS,
      'DELETE /api/admin/applications/application-1': { ok: true },
      '/api/admin/applications': { ok: true, applications: [] },
    })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    renderAt('/admin/candidatures/application-1')

    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Candidature de Aurore' })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'supprimer la candidature' }))
    expect(confirm).toHaveBeenLastCalledWith('Supprimer définitivement cette candidature de Aurore ?')
    expect(requestsTo('DELETE', '/api/admin/applications/application-1')).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: 'supprimer la candidature' }))
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/candidatures$/))
  })

  it("doesn't let residents change the application, but lets them decide on it and note it", async () => {
    mockFetch({ ...PAGE, ...ARTISTS, '/api/admin/me': loggedInAs('resident') })
    renderAt('/admin/candidatures/application-1')

    const change = await screen.findByRole('button', { name: 'modifier' })
    expectUnavailable(change, "Les résidents ne peuvent modifier que le statut et les notes d'une candidature.")
    fireEvent.click(change)
    expect(screen.queryByRole('button', { name: 'enregistrer' })).not.toBeInTheDocument()
    expectUsable(screen.getByRole('button', { name: 'retenue' }))
    expectUsable(screen.getByRole('button', { name: 'ajouter une note' }))
  })

  it("doesn't let residents delete the application, but still says what deleting it does", async () => {
    mockFetch({ ...PAGE, ...ARTISTS, '/api/admin/me': loggedInAs('resident') })
    const confirm = vi.spyOn(window, 'confirm')
    renderAt('/admin/candidatures/application-1')

    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Candidature de Aurore' })).toBeInTheDocument())
    expect(screen.getByRole('heading', { level: 2, name: 'Supprimer' })).toBeInTheDocument()
    expect(screen.getByText(/La candidature sera supprimée pour de bon\./)).toBeInTheDocument()
    const remove = screen.getByRole('button', { name: 'supprimer la candidature' })
    expectUnavailable(remove, 'Les résidents ne peuvent pas supprimer une candidature.')
    fireEvent.click(remove)
    expect(confirm).not.toHaveBeenCalled()
    expect(requestsTo('DELETE', '/api/admin/applications/application-1')).toHaveLength(0)
  })

  it('lists the sets that come from it, each linking to its page and to its session’s, which stay once it is deleted', async () => {
    const session = (id: string, title: string, start: string | null) => ({ id, title, start })
    const sets = [
      // In a session without a date, one whose duration is known, and one whose isn't.
      { id: 'set-1', durationMinutes: 90, status: 'planned', session: session('session-1', 'ONDES TAKEOVER', null) },
      { id: 'set-2', durationMinutes: null, status: 'planned', session: session('session-1', 'ONDES TAKEOVER', null) },
      { id: 'set-3', durationMinutes: 60, status: 'cancelled', session: session('session-2', 'GUEST MIXES', '2026-11-15T02:00:00.000Z') },
    ] as const
    mockFetch({ ...PAGE, '/api/admin/applications/application-1': { ok: true, application: { ...APPLICATION, sets } } })
    renderAt('/admin/candidatures/application-1')

    const table = await screen.findByRole('table', { name: 'Sets' })
    const rows = within(table)
      .getAllByRole('row')
      .map((row) => within(row).queryAllByRole('cell').map((cell) => spaced(cell.textContent)))
      .slice(1)
    expect(rows).toEqual([
      ['date à déterminer', '1 h 30', 'ONDES TAKEOVER', 'planifié'],
      ['date à déterminer', 'à déterminer', 'ONDES TAKEOVER', 'planifié'],
      ['sam. 14 nov. 2026', '1 h', 'GUEST MIXES', 'annulé'],
    ])
    expect(within(table).getAllByRole('link', { name: 'ONDES TAKEOVER' })[0]).toHaveAttribute('href', '/admin/sessions/session-1')
    // Each one's day links to its page.
    expect(within(table).getAllByRole('link', { name: 'date à déterminer' }).map((link) => link.getAttribute('href'))).toEqual(['/admin/sets/set-1', '/admin/sets/set-2'])
    expect(within(table).getAllByRole('row')[3]).toHaveClass('admin-status-cancelled')
    expect(screen.getByText(/^La candidature sera supprimée/)).toHaveTextContent(
      "La candidature sera supprimée pour de bon. L'artiste reste. Les sets associés restent.",
    )
  })

  describe('of a collective', () => {
    const OF_ONDES = { ...APPLICATION, artistId: null, collectiveId: 'collective-1' }
    const COLLECTIVE_PAGE = {
      ...LOGGED_IN,
      '/api/admin/applications/application-1': { ok: true, application: OF_ONDES },
      '/api/admin/collectives/collective-1': { ok: true, collective: ONDES },
      '/api/admin/artists?collective=collective-1': { ok: true, artists: [BRUME, AURORE] },
    }

    it('shows who the collective is, with its artists and their genres', async () => {
      mockFetch(COLLECTIVE_PAGE)
      renderAt('/admin/candidatures/application-1')

      await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Candidature de Ondes' })).toBeInTheDocument())
      expect(screen.getByRole('heading', { level: 2, name: 'Collectif' })).toBeInTheDocument()
      expect(described('Nom')).toHaveTextContent('Ondes (collectif)')
      expect(screen.getByRole('link', { name: 'Ondes' })).toHaveAttribute('href', '/admin/artistes/collectifs/collective-1')
      expect(described('Ville')).toHaveTextContent('Québec, Canada')
      expect(described('Genres de ses artistes')).toHaveTextContent('techno, ambient')
      expect(within(described('Artistes du collectif') as HTMLElement).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
        '/admin/artistes/artist-2',
        '/admin/artistes/artist-1',
      ])
      expect(screen.getByRole('link', { name: 'ondes@example.com' })).toHaveAttribute('href', 'mailto:ondes@example.com')
      expect(described('Téléphone du contact')).toHaveTextContent(/^-$/)
      // Like on its page, with what it left out.
      expect(screen.getByText('Pas de photo')).toBeInTheDocument()
      expect(described('Liens')).toHaveTextContent(/^-$/)
      expect(described('Description')).toHaveTextContent(/^-$/)
      expect(screen.queryByText(/ajouté par/)).not.toBeInTheDocument()
      expect(screen.getByText(/^La candidature sera supprimée/)).toHaveTextContent(/^La candidature sera supprimée pour de bon\. Le collectif reste\.$/)
      expect(screen.getByText('Aucune session.')).toBeInTheDocument()
      expect(requestsTo('GET', '/api/admin/artists')).toHaveLength(0)
    })

    it('lists the sessions that come from it, linking to them, which stay once it is deleted', async () => {
      const sessions = [
        { id: 'session-1', title: 'ONDES TAKEOVER', start: null, end: null, durationMinutes: 240, status: 'planned' },
        { id: 'session-2', title: 'ONDES TAKEOVER', start: '2026-11-15T02:00:00.000Z', end: '2026-11-15T06:00:00.000Z', durationMinutes: 240, status: 'done' },
      ] as const
      mockFetch({ ...COLLECTIVE_PAGE, '/api/admin/applications/application-1': { ok: true, application: { ...OF_ONDES, sessions } } })
      renderAt('/admin/candidatures/application-1')

      const table = await screen.findByRole('table', { name: 'Sessions' })
      const rows = within(table)
        .getAllByRole('row')
        .map((row) => within(row).queryAllByRole('cell').map((cell) => spaced(cell.textContent)))
        .slice(1)
      expect(rows).toEqual([
        ['date à déterminer', '4 h 00 min', 'ONDES TAKEOVER', 'planifiée'],
        ['sam. 14 nov. 2026', '21 h – 1 h', 'ONDES TAKEOVER', 'jouée'],
      ])
      expect(within(table).getByRole('link', { name: 'date à déterminer' })).toHaveAttribute('href', '/admin/sessions/session-1')
      expect(screen.getByText(/^La candidature sera supprimée/)).toHaveTextContent(
        'La candidature sera supprimée pour de bon. Le collectif reste. Les sessions associées restent.',
      )
    })

    it("shows the collective's photo, links and description, but not who changed it", async () => {
      const changed: Collective = {
        ...ONDES,
        hasPhoto: true,
        links: { instagram: 'ondes.qc' },
        description: 'Première ligne.\nDeuxième ligne.',
        updatedBy: 'admin@example.com',
        updatedAt: '2026-10-06T16:00:00.000Z',
      }
      mockFetch({ ...COLLECTIVE_PAGE, '/api/admin/collectives/collective-1': { ok: true, collective: changed } })
      renderAt('/admin/candidatures/application-1')

      await waitFor(() => expect(screen.getByRole('img', { name: 'Photo de Ondes' })).toBeInTheDocument())
      expect(screen.getByRole('img', { name: 'Photo de Ondes' }).getAttribute('src')).toMatch(/^\/api\/admin\/collectives\/collective-1\/photo\?v=/)
      expect(screen.getByRole('link', { name: 'ondes.qc' })).toHaveAttribute('href', 'https://instagram.com/ondes.qc')
      expect(described('Description')).toHaveTextContent('Première ligne. Deuxième ligne.')
      expect(screen.queryByText(/^Modifié par/)).not.toBeInTheDocument()
    })

    it('shows "-" in place of the email of a collective without one', async () => {
      mockFetch({ ...COLLECTIVE_PAGE, '/api/admin/collectives/collective-1': { ok: true, collective: { ...ONDES, email: null } } })
      renderAt('/admin/candidatures/application-1')

      await waitFor(() => expect(described('Adresse e-mail du contact')).toHaveTextContent(/^-$/))
      expect(screen.queryByRole('link', { name: /@/ })).not.toBeInTheDocument()
    })

    it('shows the collective without its genres when its artists could not be loaded', async () => {
      mockFetch({ ...COLLECTIVE_PAGE, '/api/admin/artists?collective=collective-1': { ok: false, error: 'Boom' } })
      renderAt('/admin/candidatures/application-1')

      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Les artistes n'ont pas pu être chargés : Boom"))
      expect(described('Genres de ses artistes')).toHaveTextContent(/^$/)
      expect(described('Ville')).toHaveTextContent('Québec, Canada')
    })

    it('says when the collective could not be loaded', async () => {
      mockFetch({ ...COLLECTIVE_PAGE, '/api/admin/collectives/collective-1': { ok: false, error: 'No such collective' } })
      renderAt('/admin/candidatures/application-1')

      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Le collectif n'a pas pu être chargé : No such collective"))
      expect(screen.getByRole('heading', { level: 1, name: 'Candidature' })).toBeInTheDocument()
    })
  })

  it('says when the application could not be loaded', async () => {
    mockFetch({ ...LOGGED_IN, '/api/admin/applications/nope': { ok: false, error: 'No such application' } })
    renderAt('/admin/candidatures/nope')

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("La candidature n'a pas pu être chargée : No such application"))
  })
})

describe('Going through the list from an application’s page', () => {
  // Two more new ones, received after the others: Aurore's, who would like to play in February, and Brume's. The new
  // ones, oldest first, are then Aurore's from March (application-1), these two.
  const LATER: Application = { ...APPLICATION, id: 'application-5', receivedAt: '2026-10-09T16:00:00.000Z', createdAt: '2026-10-09T16:00:00.000Z', dates: ['2027-02-04'] }
  const LATEST: Application = { ...APPLICATION, id: 'application-6', artistId: 'artist-2', receivedAt: '2026-10-10T16:00:00.000Z', createdAt: '2026-10-10T16:00:00.000Z' }
  const ALL = [LATEST, LATER, ...APPLICATIONS]

  // The list, as `listed`, and each of its applications' pages.
  function pages(listed = ALL) {
    return {
      ...LOGGED_IN,
      ...ARTISTS,
      '/api/admin/applications': { ok: true, applications: listed },
      ...Object.fromEntries(listed.map((each) => [`/api/admin/applications/${each.id}`, { ok: true, application: each }])),
      '/api/admin/artists/artist-1': { ok: true, artist: AURORE },
      '/api/admin/artists/artist-2': { ok: true, artist: BRUME },
    }
  }
  // Where the application is in the list, as it's shown, e.g. "2 / 3".
  const POSITION = /^\d+ \/ \d+$/
  const position = () => screen.findByText(POSITION)
  const arrow = (name: string) => screen.getByRole('link', { name })
  const href = (name: string) => arrow(name).getAttribute('href')

  it('is where the links of the list lead, which keep its status, even for the default view, its search and its order', async () => {
    mockFetch(pages())
    renderAt('/admin/candidatures')

    expect(await screen.findByRole('link', { name: '28 mars 2026' })).toHaveAttribute('href', '/admin/candidatures/application-1?status=new')
    fireEvent.change(screen.getByRole('searchbox', { name: 'Rechercher' }), { target: { value: 'aurore' } })
    fireEvent.click(screen.getByRole('button', { name: 'Artiste' }))
    await waitFor(() =>
      expect(screen.getByRole('link', { name: '28 mars 2026' })).toHaveAttribute('href', '/admin/candidatures/application-1?status=new&search=aurore&sort=artist&order=asc'),
    )
  })

  it('goes from one application to the next and back, keeping the list’s parameters, and the focus on the arrow used', async () => {
    mockFetch(pages())
    renderAt('/admin/candidatures/application-5?status=new')

    expect(await position()).toHaveTextContent('2 / 3')
    // Read as "2 sur 3", which also describes the arrows.
    expect(screen.getByText('2 sur 3')).toBeInTheDocument()
    expect(arrow('← précédente')).toHaveAccessibleDescription('2 sur 3')
    expect(arrow('suivante →')).toHaveAccessibleDescription('2 sur 3')
    expect(href('← précédente')).toBe('/admin/candidatures/application-1?status=new')
    expect(href('suivante →')).toBe('/admin/candidatures/application-6?status=new')
    expect(href('← candidatures')).toBe('/admin/candidatures?status=new')

    // The last one has no next one, so the focus goes to its précédente.
    const following = arrow('suivante →')
    following.focus()
    fireEvent.click(following)
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Candidature de Brume' })).toBeInTheDocument())
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/candidatures\/application-6\?status=new$/)
    expect(await position()).toHaveTextContent('3 / 3')
    expect(href('← précédente')).toBe('/admin/candidatures/application-5?status=new')
    expect(href('← candidatures')).toBe('/admin/candidatures?status=new')
    await waitFor(() => expect(arrow('← précédente')).toHaveFocus())
    // Its suivante is only greyed out, without a tooltip, since its place says why, and clicking it does nothing.
    const next = screen.getByRole('button', { name: 'suivante →' })
    expect(next).toBeDisabled()
    expect(next).not.toHaveAccessibleDescription()
    const path = screen.getByTestId('path').textContent
    fireEvent.click(next)
    expect(screen.getByTestId('path').textContent).toBe(path)

    // Back to the first one, where the focus goes to suivante, then on with it, which keeps the focus.
    fireEvent.click(arrow('← précédente'))
    expect(await screen.findByText('2 / 3')).toBeInTheDocument()
    await waitFor(() => expect(arrow('← précédente')).toHaveFocus())
    fireEvent.click(arrow('← précédente'))
    expect(await screen.findByText('1 / 3')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '← précédente' })).toBeDisabled()
    await waitFor(() => expect(arrow('suivante →')).toHaveFocus())
    fireEvent.click(arrow('suivante →'))
    expect(await screen.findByText('2 / 3')).toBeInTheDocument()
    await waitFor(() => expect(arrow('suivante →')).toHaveFocus())
  })

  it('leaves the focus where it was put while the next one loaded, and where it is when the page is shown again', async () => {
    mockFetch(pages())
    const entry = '/admin/candidatures/application-5?status=new'
    const { rerender } = renderAt(entry)
    expect(await position()).toHaveTextContent('2 / 3')

    const list = held()
    mockFetch({ ...pages(), '/api/admin/applications': list.body })
    fireEvent.click(arrow('suivante →'))
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Candidature de Brume' })).toBeInTheDocument())
    const back = screen.getByRole('link', { name: '← candidatures' })
    back.focus()
    await list.answer({ ok: true, applications: ALL })
    expect(screen.getByText('3 / 3')).toBeInTheDocument()
    expect(back).toHaveFocus()

    // Once the list is there, the arrow that was used is forgotten, whatever has the focus when the page is shown again.
    back.blur()
    // The router stays where it is, on the next one: only the page renders again.
    rerender(appAt(entry))
    expect(screen.getByText('3 / 3')).toBeInTheDocument()
    expect(document.body).toHaveFocus()
  })

  it('leaves the focus as it is when going back or forward with the browser, or when the page is loaded again', async () => {
    mockFetch(pages())
    // As when the browser goes back to a page that précédente or suivante led to: it gets there without following a link.
    renderAt({ pathname: '/admin/candidatures/application-5', search: '?status=new', state: { pager: 'next' } })

    expect(await position()).toHaveTextContent('2 / 3')
    expect(document.body).toHaveFocus()
  })

  it('has no previous one at the start of the list', async () => {
    mockFetch(pages())
    renderAt('/admin/candidatures/application-1?status=new')

    expect(await position()).toHaveTextContent('1 / 3')
    const previous = screen.getByRole('button', { name: '← précédente' })
    expect(previous).toBeDisabled()
    expect(previous).not.toHaveAccessibleDescription()
    expect(href('suivante →')).toBe('/admin/candidatures/application-5?status=new')
  })

  it('goes through what the search finds, in the order of the list, and leads back to it as it was', async () => {
    mockFetch(pages())
    const query = '?status=all&search=aurore&sort=dates&order=desc'
    renderAt(`/admin/candidatures/application-1${query}`)

    // Aurore's, the last day she'd like to play first: in February, then December, November and October.
    expect(await position()).toHaveTextContent('2 / 4')
    expect(href('← précédente')).toBe(`/admin/candidatures/application-5${query}`)
    expect(href('suivante →')).toBe(`/admin/candidatures/application-2${query}`)
    expect(href('← candidatures')).toBe(`/admin/candidatures${query}`)
  })

  // A new one and one that isn't, without the list's parameters, e.g. from an artist's page, with a status that the list
  // doesn't know, or with only a search.
  it.each([
    ['application-5', ''],
    ['application-2', ''],
    ['application-5', '?status=bogus'],
    ['application-2', '?status=bogus'],
    ['application-5', '?search=aurore'],
  ])('has no list to go through without a status the list knows: %s%s', async (id, query) => {
    mockFetch(pages())
    renderAt(`/admin/candidatures/${id}${query}`)

    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Candidature de Aurore' })).toBeInTheDocument())
    expect(screen.queryByRole('link', { name: /précédente|suivante/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /précédente|suivante/ })).not.toBeInTheDocument()
    expect(screen.queryByText(POSITION)).not.toBeInTheDocument()
    // Back to the list's default view.
    expect(href('← candidatures')).toBe('/admin/candidatures')
    for (const list of ['/api/admin/applications', '/api/admin/artists', '/api/admin/collectives']) expect(requestsTo('GET', list)).toHaveLength(0)
  })

  it('keeps its place in the list once it has left it, e.g. when coming back to it once it was accepted', async () => {
    mockFetch(pages([LATEST, { ...LATER, status: 'accepted' }, ...APPLICATIONS]))
    renderAt('/admin/candidatures/application-5?status=new')

    expect(await position()).toHaveTextContent('2 / 3')
    expect(href('← précédente')).toBe('/admin/candidatures/application-1?status=new')
    expect(href('suivante →')).toBe('/admin/candidatures/application-6?status=new')
  })

  it('keeps its place among the applications it ties with in the list’s order', async () => {
    // Four new ones, as the server lists them, three of which would like to play on December 20th first.
    const tie = (id: string, day: string, first: string): Application => ({ ...APPLICATION, id, receivedAt: `2026-10-${day}T16:00:00.000Z`, dates: [first] })
    const [b, c, d] = [tie('tie-b', '24', '2026-12-20'), tie('tie-c', '23', '2026-12-20'), tie('tie-d', '22', '2026-12-20')]
    const listed = [b, c, d, tie('tie-a', '21', '2026-12-01')]
    const query = '?status=new&sort=dates'
    mockFetch(pages(listed))
    const { unmount } = renderAt(`/admin/candidatures/tie-c${query}`)

    expect(await position()).toHaveTextContent('3 / 4')
    expect(href('← précédente')).toBe(`/admin/candidatures/tie-b${query}`)
    expect(href('suivante →')).toBe(`/admin/candidatures/tie-d${query}`)
    unmount()

    // Once it's been accepted, it's still between the same ones.
    mockFetch(pages(listed.map((each) => (each === c ? { ...c, status: 'accepted' as const } : each))))
    renderAt(`/admin/candidatures/tie-c${query}`)
    expect(await position()).toHaveTextContent('3 / 4')
    expect(href('← précédente')).toBe(`/admin/candidatures/tie-b${query}`)
    expect(href('suivante →')).toBe(`/admin/candidatures/tie-d${query}`)
  })

  it('keeps its place once its status is changed, which the next one’s précédente then skips', async () => {
    const accepted = { ...LATER, status: 'accepted' as const }
    mockFetch({ ...pages(), 'PUT /api/admin/applications/application-5/decision': { ok: true, application: accepted } })
    renderAt('/admin/candidatures/application-5?status=new')

    expect(await position()).toHaveTextContent('2 / 3')
    fireEvent.click(screen.getByRole('button', { name: 'retenue' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'retenue' })).toHaveAttribute('aria-pressed', 'true'))
    expect(screen.getByText('2 / 3')).toBeInTheDocument()
    expect(href('suivante →')).toBe('/admin/candidatures/application-6?status=new')
    expect(requestsTo('GET', '/api/admin/applications')).toHaveLength(1)

    // The next one's page loads the list again, which it has left.
    mockFetch(pages([LATEST, accepted, ...APPLICATIONS]))
    fireEvent.click(screen.getByRole('link', { name: 'suivante →' }))
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Candidature de Brume' })).toBeInTheDocument())
    expect(await position()).toHaveTextContent('2 / 2')
    expect(href('← précédente')).toBe('/admin/candidatures/application-1?status=new')
  })

  it('keeps précédente and suivante while the application is changed in its form, and once it is saved', async () => {
    mockFetch({ ...pages(), 'PATCH /api/admin/applications/application-5': { ok: true, application: { ...LATER, details: 'Autre chose.' } } })
    renderAt('/admin/candidatures/application-5?status=new')

    await position()
    fireEvent.click(screen.getByRole('button', { name: 'modifier' }))
    expect(screen.getByRole('button', { name: 'enregistrer' })).toBeInTheDocument()
    expect(href('← précédente')).toBe('/admin/candidatures/application-1?status=new')
    expect(href('suivante →')).toBe('/admin/candidatures/application-6?status=new')

    const details = screen.getByLabelText('Questions ou détails')
    fireEvent.change(details, { target: { value: 'Autre chose.' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitForElementToBeRemoved(details)
    expect(screen.getByText('Autre chose.')).toBeInTheDocument()
    expect(screen.getByText('2 / 3')).toBeInTheDocument()
    expect(requestsTo('GET', '/api/admin/applications')).toHaveLength(1)
  })

  it('goes back to the list as it was once the application is deleted', async () => {
    mockFetch({ ...pages(), 'DELETE /api/admin/applications/application-5': { ok: true } })
    vi.spyOn(window, 'confirm').mockReturnValueOnce(true)
    renderAt('/admin/candidatures/application-5?status=new&search=aurore')

    await position()
    fireEvent.click(screen.getByRole('button', { name: 'supprimer la candidature' }))
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/candidatures\?status=new&search=aurore$/))
  })

  it('can’t go to the previous or next one for a moment, while the list loads', async () => {
    mockFetch(pages())
    const answer = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation((input, options) =>
      String(input instanceof Request ? input.url : input).endsWith('/api/admin/applications') ? new Promise(() => {}) : answer(input, options),
    )
    renderAt('/admin/candidatures/application-5?status=new')

    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Candidature de Aurore' })).toBeInTheDocument())
    expect(screen.getByRole('button', { name: '← précédente' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'suivante →' })).toBeDisabled()
    expect(screen.queryByText(POSITION)).not.toBeInTheDocument()
  })

  it('can’t go to the previous or next one for a moment while the application loads, and loads the list meanwhile, with a status', async () => {
    mockFetch(pages())
    const answer = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation((input, options) =>
      String(input instanceof Request ? input.url : input).endsWith('/api/admin/applications/application-5') ? new Promise(() => {}) : answer(input, options),
    )
    renderAt('/admin/candidatures/application-5?status=new')

    await waitFor(() => expect(requestsTo('GET', '/api/admin/applications')).toHaveLength(1))
    expect(screen.getByRole('button', { name: '← précédente' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'suivante →' })).toBeDisabled()
    expect(screen.queryByText(POSITION)).not.toBeInTheDocument()
  })

  it.each(['/api/admin/applications', '/api/admin/artists', '/api/admin/collectives'])('says when the list could not be loaded, without %s', async (failed) => {
    mockFetch({ ...pages(), [failed]: { ok: false, error: 'Boom' } })
    renderAt('/admin/candidatures/application-5?status=new')

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("La liste des candidatures n'a pas pu être chargée : Boom"))
    expect(screen.queryByRole('link', { name: /précédente|suivante/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /précédente|suivante/ })).not.toBeInTheDocument()
  })
})

describe('Creating an application', () => {
  it('creates an application for the artist it was started from, then shows it', async () => {
    const created = { ...APPLICATION, id: 'application-4', artistId: 'artist-2', timeSlots: [], performanceTypes: ['dj'], otherPerformanceType: 'B2B', details: '' }
    // A collective without an email, told apart like an artist.
    const brise: Collective = { ...ONDES, id: 'collective-2', name: 'Brise', email: null, city: 'Gaspé' }
    mockFetch({
      ...LOGGED_IN,
      ...ARTISTS,
      '/api/admin/collectives': { ok: true, collectives: [ONDES, brise] },
      'POST /api/admin/applications': { ok: true, application: created },
      '/api/admin/applications/application-4': { ok: true, application: created },
      '/api/admin/artists/artist-2': { ok: true, artist: BRUME },
    })
    renderAt('/admin/candidatures/nouvelle?artist=artist-2')

    const picked = await screen.findByRole('combobox', { name: 'Artiste ou collectif' })
    expect(picked).toHaveValue('Brume')
    // By name, with their email, or else where they're from, and collectives say so.
    fireEvent.click(picked)
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Auroreaurore@example.com',
      'Brisecollectif, Gaspé, Canada',
      'BrumeCanada',
      'Ondescollectif, ondes@example.com',
    ])
    fireEvent.keyDown(picked, { key: 'Escape' })
    // Received now, unless said otherwise.
    expect(screen.getByLabelText('Reçue le')).toHaveValue('')
    // Its first date is empty, until it's filled in.
    const addDate = screen.getByRole('button', { name: 'ajouter une date' })
    expect(addDate).toHaveAttribute('aria-disabled', 'true')
    fireEvent.change(screen.getByLabelText('Date 1'), { target: { value: '2026-12-10' } })
    expect(addDate).not.toHaveAttribute('aria-disabled')
    fireEvent.click(screen.getByLabelText('DJ'))
    fireEvent.change(screen.getByLabelText('Autre'), { target: { value: 'B2B' } })
    fireEvent.click(screen.getByRole('button', { name: 'créer la candidature' }))

    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent('/admin/candidatures/application-4'))
    // Her email was left out.
    await waitFor(() => expect(screen.getByText('Adresse e-mail', { selector: 'dt' }).nextElementSibling).toHaveTextContent(/^-$/))
    expect(jsonBody(requestsTo('POST', '/api/admin/applications')[0])).toEqual({
      artistId: 'artist-2',
      dates: ['2026-12-10'],
      timeSlots: [],
      performanceTypes: ['dj'],
      otherPerformanceType: 'B2B',
      details: '',
    })
  })

  it('creates an application for the collective it was started from, or one picked, without an artist', async () => {
    const created = { ...APPLICATION, id: 'application-4', artistId: null, collectiveId: 'collective-1' }
    mockFetch({
      ...LOGGED_IN,
      ...ARTISTS,
      'POST /api/admin/applications': { ok: true, application: created },
      '/api/admin/applications/application-4': { ok: true, application: created },
      '/api/admin/collectives/collective-1': { ok: true, collective: ONDES },
      '/api/admin/artists?collective=collective-1': { ok: true, artists: [BRUME, AURORE] },
    })
    renderAt('/admin/candidatures/nouvelle?collective=collective-1')

    expect(await screen.findByRole('combobox', { name: 'Artiste ou collectif' })).toHaveValue('Ondes')
    fireEvent.change(screen.getByLabelText('Date 1'), { target: { value: '2026-12-10' } })
    fireEvent.click(screen.getByRole('button', { name: 'créer la candidature' }))

    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Candidature de Ondes' })).toBeInTheDocument())
    expect(jsonBody(requestsTo('POST', '/api/admin/applications')[0])).toEqual({
      collectiveId: 'collective-1',
      dates: ['2026-12-10'],
      timeSlots: [],
      performanceTypes: [],
      otherPerformanceType: '',
      details: '',
    })
  })

  it('creates an application for a collective picked by its name', async () => {
    mockFetch({ ...LOGGED_IN, ...ARTISTS, 'POST /api/admin/applications': { ok: false, error: 'Boom' } })
    renderAt('/admin/candidatures/nouvelle?artist=artist-1')

    const picker = await screen.findByRole('combobox', { name: 'Artiste ou collectif' })
    fireEvent.change(picker, { target: { value: 'ond' } })
    fireEvent.mouseDown(screen.getByRole('option', { name: /^Ondes/ }))
    expect(picker).toHaveValue('Ondes')
    fireEvent.change(screen.getByLabelText('Date 1'), { target: { value: '2026-12-10' } })
    fireEvent.click(screen.getByRole('button', { name: 'créer la candidature' }))

    await waitFor(() => expect(requestsTo('POST', '/api/admin/applications')).toHaveLength(1))
    const sent = jsonBody(requestsTo('POST', '/api/admin/applications')[0])
    expect(sent).toMatchObject({ collectiveId: 'collective-1' })
    expect(sent).not.toHaveProperty('artistId')
  })

  it('sends when the application was received, if a day was picked', async () => {
    mockFetch({ ...LOGGED_IN, ...ARTISTS, 'POST /api/admin/applications': { ok: true, application: APPLICATION } })
    renderAt('/admin/candidatures/nouvelle?artist=artist-1')

    fireEvent.change(await screen.findByLabelText('Reçue le'), { target: { value: '2026-03-28' } })
    fireEvent.change(screen.getByLabelText('Date 1'), { target: { value: '2026-12-10' } })
    fireEvent.click(screen.getByRole('button', { name: 'créer la candidature' }))

    await waitFor(() => expect(requestsTo('POST', '/api/admin/applications')).toHaveLength(1))
    expect(jsonBody(requestsTo('POST', '/api/admin/applications')[0])).toMatchObject({
      artistId: 'artist-1',
      receivedAt: '2026-03-28T00:00-04:00',
    })
  })

  it('counts a day received that can not be read, e.g. only partly typed, as wrong, rather than as received now', async () => {
    mockFetch({ ...LOGGED_IN, ...ARTISTS, 'POST /api/admin/applications': { ok: true, application: APPLICATION } })
    renderAt('/admin/candidatures/nouvelle?artist=artist-1')

    const received = await screen.findByLabelText('Reçue le')
    fireEvent.change(screen.getByLabelText('Date 1'), { target: { value: '2026-12-10' } })
    typeUnreadable(received)
    fireEvent.blur(received)
    expect(screen.getByText('La date de réception est invalide.')).toBeInTheDocument()
    expect(received).toHaveAttribute('aria-invalid', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'créer la candidature' }))
    await waitFor(() => expect(received).toHaveFocus())
    expect(requestsTo('POST', '/api/admin/applications')).toHaveLength(0)

    // Emptied, it's received now.
    clearUnreadable(received)
    expect(screen.queryByText('La date de réception est invalide.')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'créer la candidature' }))
    await waitFor(() => expect(requestsTo('POST', '/api/admin/applications')).toHaveLength(1))
    expect(jsonBody(requestsTo('POST', '/api/admin/applications')[0])).not.toHaveProperty('receivedAt')
  })

  it('picks nobody when started from an unknown artist or collective, and needs one to be picked', async () => {
    for (const path of ['/admin/candidatures/nouvelle?artist=gone', '/admin/candidatures/nouvelle?collective=artist-1']) {
      mockFetch({ ...LOGGED_IN, ...ARTISTS })
      const { unmount } = renderAt(path)

      const owner = await screen.findByRole('combobox', { name: 'Artiste ou collectif' })
      expect(owner).toHaveValue('')
      // Left without one, it's missing, which only shows once the form is sent.
      act(() => owner.focus())
      act(() => screen.getByLabelText('Date 1').focus())
      expect(screen.queryByText("Choisissez l'artiste ou le collectif.")).not.toBeInTheDocument()
      fireEvent.change(screen.getByLabelText('Date 1'), { target: { value: '2026-12-10' } })
      fireEvent.click(screen.getByRole('button', { name: 'créer la candidature' }))
      expect(screen.getByText("Choisissez l'artiste ou le collectif.")).toBeInTheDocument()
      expect(requestsTo('POST', '/api/admin/applications')).toHaveLength(0)
      unmount()
    }
  })

  it('keeps a name typed but not picked, which is wrong as soon as the field is left, even with nobody picked, and sends nothing', async () => {
    mockFetch({ ...LOGGED_IN, ...ARTISTS })
    renderAt('/admin/candidatures/nouvelle?artist=gone')

    const owner = await screen.findByRole('combobox', { name: 'Artiste ou collectif' })
    fireEvent.change(screen.getByLabelText('Date 1'), { target: { value: '2026-12-10' } })
    act(() => owner.focus())
    fireEvent.change(owner, { target: { value: 'zz' } })
    act(() => screen.getByLabelText('Date 1').focus())
    expect(owner).toHaveValue('zz')
    expect(screen.getByText('Choisissez un artiste ou un collectif dans la liste.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'créer la candidature' }))
    expect(requestsTo('POST', '/api/admin/applications')).toHaveLength(0)
    await waitFor(() => expect(owner).toHaveFocus())
  })

  it('asks to add the artist or the collective first when there is none', async () => {
    mockFetch({ ...LOGGED_IN, '/api/admin/artists': { ok: true, artists: [] }, '/api/admin/collectives': { ok: true, collectives: [] } })
    renderAt('/admin/candidatures/nouvelle')

    await waitFor(() => expect(screen.getByRole('link', { name: "l'artiste" })).toHaveAttribute('href', '/admin/artistes/nouveau'))
    expect(screen.getByRole('link', { name: 'le collectif' })).toHaveAttribute('href', '/admin/artistes/collectifs/nouveau')
  })

  it('says when the collectives could not be loaded, rather than offering only the artists', async () => {
    mockFetch({ ...LOGGED_IN, ...ARTISTS, '/api/admin/collectives': { ok: false, error: 'Boom' } })
    renderAt('/admin/candidatures/nouvelle')

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Les collectifs n'ont pas pu être chargés : Boom"))
    expect(screen.queryByRole('button', { name: 'créer la candidature' })).not.toBeInTheDocument()
  })
})

describe('Adding or linking a set or a session from an application’s page', () => {
  const PAGE = {
    ...LOGGED_IN,
    '/api/admin/applications/application-1': { ok: true, application: APPLICATION },
    '/api/admin/artists/artist-1': { ok: true, artist: AURORE },
  }

  function session(id: string, title: string, start: string | null, status: Session['status'] = 'planned'): Session {
    const end = start && new Date(Date.parse(start) + 60 * 60 * 1000).toISOString()
    return {
      id,
      start,
      end,
      durationMinutes: 60,
      type: 'other',
      takeover: null,
      application: null,
      name: title,
      title,
      raEvent: null,
      description: '',
      effectiveDescription: '',
      hasFlyer: false,
      assignees: [],
      sets: [],
      createdAt: '2026-10-01T16:00:00.000Z',
      createdBy: 'admin@example.com',
      updatedBy: null,
      updatedAt: null,
      status,
      statusUpdatedBy: null,
      statusUpdatedAt: null,
      announced: false,
      announcedUpdatedBy: null,
      announcedUpdatedAt: null,
      notes: '',
      notesUpdatedBy: null,
      notesUpdatedAt: null,
    }
  }

  // As the server lists them. The artist would like to play on December 10th and 17th, among other days.
  const SESSIONS = [
    session('session-undated', 'SANS DATE', null),
    // On December 17th and 10th, in Québec, which are wished.
    session('session-17', 'LE 17', '2026-12-18T01:00:00.000Z'),
    session('session-10', 'LE 10', '2026-12-11T01:30:00.000Z'),
    // On December 10th in UTC, but still the 9th in Québec.
    session('session-9', 'LE 9', '2026-12-10T03:00:00.000Z'),
    session('session-past', 'PASSÉE', '2026-09-01T00:00:00.000Z'),
    // Neither offered, though on a wished day.
    session('session-done', 'JOUÉE', '2026-12-17T01:00:00.000Z', 'done'),
    session('session-cancelled', 'ANNULÉE', '2026-12-10T23:00:00.000Z', 'cancelled'),
  ]
  const WITH_SESSIONS = { ...PAGE, '/api/admin/sessions': { ok: true, total: SESSIONS.length, sessions: SESSIONS } }

  const picker = () => screen.getByRole('combobox', { name: 'Session' })
  const go = () => screen.getByRole('button', { name: 'créer le set' })
  const options = () => screen.queryAllByRole('option').map((option) => spaced(option.textContent))

  it('picks the session among the planned ones, those on the days the artist would like to play first, then leads to it with the application', async () => {
    mockFetch(WITH_SESSIONS)
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'créer un set' }))
    await waitFor(() => expect(picker()).toHaveAttribute('placeholder', 'choisir une session…'))
    expect(picker()).toHaveFocus()
    // Nothing is picked until a session is.
    expect(go()).toHaveAttribute('aria-disabled', 'true')
    expect(go()).toHaveAccessibleDescription("Choisissez d'abord une session.")
    fireEvent.click(go())
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/candidatures\/application-1$/)

    fireEvent.click(picker())
    expect(options()).toEqual([
      'nouvelle session',
      'LE 10, jeu. 10 déc. 202620 h 30 – 21 h 30 · date souhaitée',
      'LE 17, jeu. 17 déc. 202620 h – 21 h · date souhaitée',
      'PASSÉE, lun. 31 août 202620 h – 21 h',
      'LE 9, mer. 9 déc. 202622 h – 23 h',
      'SANS DATE, date à déterminer1 h 00 min',
    ])
    // Searched as the list of sessions is.
    fireEvent.change(picker(), { target: { value: 'mercredi' } })
    expect(options()).toEqual(['LE 9, mer. 9 déc. 202622 h – 23 h'])
    fireEvent.mouseDown(screen.getByRole('option', { name: /^LE 9/ }))
    expect(go()).not.toHaveAttribute('aria-disabled')
    fireEvent.click(go())
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/sessions\/session-9\?application=application-1$/)
  })

  it("can't lead anywhere while what's typed isn't picked, even once a session was", async () => {
    mockFetch(WITH_SESSIONS)
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'créer un set' }))
    await waitFor(() => expect(picker()).toHaveAttribute('placeholder', 'choisir une session…'))
    fireEvent.change(picker(), { target: { value: 'mercredi' } })
    fireEvent.keyDown(picker(), { key: 'Enter' })
    fireEvent.change(picker(), { target: { value: 'zz' } })
    fireEvent.blur(picker())
    expect(screen.getByText('Choisissez une session dans la liste.', { selector: '.admin-field-error' })).toBeInTheDocument()
    expectUnavailable(go(), 'Choisissez une session dans la liste.')
    fireEvent.click(go())
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/candidatures\/application-1$/)

    fireEvent.keyDown(picker(), { key: 'Escape' })
    expect(spaced((picker() as HTMLInputElement).value)).toBe('LE 9, mer. 9 déc. 2026')
    expectUsable(go())
  })

  it('leads to a new session, or closes', async () => {
    mockFetch(WITH_SESSIONS)
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'créer un set' }))
    fireEvent.click(screen.getByRole('button', { name: 'annuler' }))
    expect(screen.queryByRole('combobox', { name: 'Session' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'créer un set' })).toHaveFocus()

    fireEvent.click(screen.getByRole('button', { name: 'créer un set' }))
    fireEvent.click(picker())
    fireEvent.mouseDown(await screen.findByRole('option', { name: 'nouvelle session' }))
    fireEvent.click(go())
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/sessions\/nouvelle\?application=application-1$/)
  })

  it('offers only a new session when the sessions could not be loaded, which it says', async () => {
    mockFetch({ ...PAGE, '/api/admin/sessions': { ok: false, error: 'Boom' } })
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'créer un set' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Les sessions n'ont pas pu être chargées : Boom"))
    fireEvent.click(picker())
    expect(options()).toEqual(['nouvelle session'])
  })

  it('can not add or link a set or a session once rejected, and says why', async () => {
    const REJECTED = 'Une candidature refusée ne peut pas avoir de set ou de session planifié ou joué.'
    for (const owner of [{}, { artistId: null, collectiveId: 'collective-1' }]) {
      const rejected = { ...APPLICATION, ...owner, status: 'rejected', decision: 'rejected' }
      mockFetch({ ...PAGE, '/api/admin/applications/application-1': { ok: true, application: rejected }, '/api/admin/collectives/collective-1': { ok: true, collective: ONDES } })
      const { unmount } = renderAt('/admin/candidatures/application-1')

      const [create, link] = 'collectiveId' in owner ? ['créer une session', 'lier une session existante'] : ['créer un set', 'lier un set existant']
      for (const name of [create, link]) {
        const button = await screen.findByRole('button', { name })
        expect(button).toHaveAttribute('aria-disabled', 'true')
        expect(button).toHaveAccessibleDescription(REJECTED)
        fireEvent.click(button)
        expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
      }
      unmount()
    }
  })

  it("leads to a new session as a collective's takeover, from its application", async () => {
    mockFetch({
      ...LOGGED_IN,
      '/api/admin/applications/application-1': { ok: true, application: { ...APPLICATION, artistId: null, collectiveId: 'collective-1' } },
      '/api/admin/collectives/collective-1': { ok: true, collective: ONDES },
      '/api/admin/artists?collective=collective-1': { ok: true, artists: [AURORE] },
    })
    renderAt('/admin/candidatures/application-1')

    expect(await screen.findByRole('link', { name: 'créer une session' })).toHaveAttribute('href', '/admin/sessions/nouvelle?application=application-1')
    expect(screen.queryByRole('button', { name: 'créer un set' })).not.toBeInTheDocument()
  })

  // A set of `session`, by `performers`, with `fields`.
  const setOf = (id: string, performers: Artist[], fields: Partial<StudioSet> = {}): StudioSet => ({
    id,
    performers: performers.map(({ id, name }) => ({ id, name })),
    durationMinutes: 60,
    performanceTypes: [],
    otherPerformanceType: '',
    genres: [],
    soundcloudTrack: null,
    youtubeVideo: null,
    youtubeVideoOffsetMs: 0,
    youtubeBroadcast: null,
    cover: null,
    applications: [],
    tracklist: [],
    createdAt: '2026-10-01T16:00:00.000Z',
    createdBy: 'admin@example.com',
    updatedBy: null,
    updatedAt: null,
    status: 'planned',
    statusUpdatedBy: null,
    statusUpdatedAt: null,
    staffPick: false,
    staffPickUpdatedBy: null,
    staffPickUpdatedAt: null,
    unlisted: false,
    unlistedUpdatedBy: null,
    unlistedUpdatedAt: null,
    ...fields,
  })
  const OTHER_APPLICATION = { id: 'application-2', receivedAt: '2026-09-01T16:00:00.000Z' }
  // Another of Aurore's, and one of Brume's.
  const AURORES_OTHER = { ...OTHER_APPLICATION, artistId: 'artist-1' }
  const BRUMES = { id: 'application-brume', receivedAt: '2026-08-01T16:00:00.000Z', artistId: 'artist-2' }
  const withSets = (session: Session, ...sets: StudioSet[]): Session => ({ ...session, sets })

  // The sessions where Aurore has a set, with all of their sets, as the server lists them.
  const LE_10 = withSets(session('session-10', 'LE 10', '2026-12-11T01:30:00.000Z'), setOf('set-aurore', [AURORE]), setOf('set-brume', [BRUME]))
  const ARTIST_SESSIONS = [
    withSets(session('session-undated', 'SANS DATE', null), setOf('set-undated', [AURORE])),
    // Already the application's.
    withSets(session('session-linked', 'DÉJÀ', '2026-12-20T01:00:00.000Z'), setOf('set-linked', [AURORE], { applications: [{ id: 'application-1', receivedAt: APPLICATION.receivedAt, artistId: 'artist-1' }] })),
    withSets(session('session-17', 'LE 17', '2026-12-18T01:00:00.000Z'), setOf('set-both', [AURORE, BRUME], { applications: [AURORES_OTHER, BRUMES] })),
    LE_10,
    // Cancelled, in a planned session.
    withSets(session('session-9', 'LE 9', '2026-12-10T03:00:00.000Z'), setOf('set-cancelled', [AURORE], { status: 'cancelled' })),
    withSets(session('session-done', 'JOUÉE', '2026-11-02T01:00:00.000Z', 'done'), setOf('set-done', [AURORE], { status: 'done' })),
  ]
  const LINKING = { ...PAGE, '/api/admin/sessions?artist=artist-1': { ok: true, total: ARTIST_SESSIONS.length, sessions: ARTIST_SESSIONS } }
  // The application once Aurore's set of LE 10 is linked to it.
  const LINKED = { ...APPLICATION, status: 'planned', sets: [linkedSet('planned', { id: 'session-10', title: 'LE 10', start: LE_10.start }, 'set-aurore')] }

  const setPicker = () => screen.getByRole('combobox', { name: 'Set' })
  const linkSet = () => screen.getByRole('button', { name: 'lier le set' })

  it('links one of the sets the artist plays in, but not those of the application, the planned ones first, as the list searches their sessions', async () => {
    mockFetch(LINKING)
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'lier un set existant' }))
    // In place of the buttons, one at a time.
    expect(screen.queryByRole('button', { name: 'créer un set' })).not.toBeInTheDocument()
    await waitFor(() => expect(setPicker()).toHaveAttribute('placeholder', 'choisir un set…'))
    expect(setPicker()).toHaveFocus()
    expect(linkSet()).toHaveAttribute('aria-disabled', 'true')
    expect(linkSet()).toHaveAccessibleDescription("Choisissez d'abord un set.")

    fireEvent.click(setPicker())
    expect(options()).toEqual([
      'Set de Aurore, LE 10, jeu. 10 déc. 202620 h 30 – 21 h 30',
      'Set de Aurore et Brume, LE 17, jeu. 17 déc. 202620 h – 21 h',
      'Set de Aurore, SANS DATE, date à déterminer1 h 00 min',
      'Set de Aurore, LE 9, mer. 9 déc. 202622 h – 23 h · annulé',
      'Set de Aurore, JOUÉE, dim. 1 nov. 202620 h – 21 h · joué',
    ])
    // By its own performers, not those of the other sets of its session, and by its session.
    fireEvent.change(setPicker(), { target: { value: 'brume' } })
    expect(options()).toEqual(['Set de Aurore et Brume, LE 17, jeu. 17 déc. 202620 h – 21 h'])
    fireEvent.change(setPicker(), { target: { value: 'jeudi 10' } })
    expect(options()).toEqual(['Set de Aurore, LE 10, jeu. 10 déc. 202620 h 30 – 21 h 30'])
    fireEvent.mouseDown(screen.getByRole('option', { name: /^Set de Aurore, LE 10/ }))

    // Without confirming, since it has no application. The application is then loaded again.
    const confirm = vi.spyOn(window, 'confirm')
    mockFetch({ ...LINKING, 'PATCH /api/admin/sets/set-aurore': { ok: true, session: LE_10 }, '/api/admin/applications/application-1': { ok: true, application: LINKED } })
    fireEvent.click(linkSet())
    await waitFor(() => expect(screen.queryByRole('combobox', { name: 'Set' })).not.toBeInTheDocument())
    expect(confirm).not.toHaveBeenCalled()
    expect(requestsTo('PATCH', '/api/admin/sets/set-aurore').map(jsonBody)).toEqual([{ applications: ['application-1'] }])
    expect(rows()).toEqual([['jeu. 10 déc. 2026', '1 h', 'LE 10', 'planifié']])
    expect(screen.getByRole('button', { name: 'planifiée' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'lier un set existant' })).toHaveFocus()
  })

  it("takes a set from another of the artist's applications, once that's confirmed, and keeps the other performers'", async () => {
    mockFetch({ ...LINKING, 'PATCH /api/admin/sets/set-both': { ok: true, session: ARTIST_SESSIONS[2] } })
    renderAt('/admin/candidatures/application-1')
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)

    fireEvent.click(await screen.findByRole('button', { name: 'lier un set existant' }))
    fireEvent.click(setPicker())
    fireEvent.mouseDown(await screen.findByRole('option', { name: /^Set de Aurore et Brume/ }))
    fireEvent.click(linkSet())
    expect(spaced(confirm.mock.lastCall![0]!)).toBe(
      "Le set de Aurore et Brume, LE 17, jeu. 17 déc. 2026, est déjà lié à une autre candidature de Aurore, reçue le 1 septembre 2026. Le lier plutôt à celle-ci ?",
    )
    expect(requestsTo('PATCH', '/api/admin/sets/set-both')).toHaveLength(0)
    expect(setPicker()).toBeInTheDocument()

    fireEvent.click(linkSet())
    await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sets/set-both').map(jsonBody)).toEqual([{ applications: ['application-brume', 'application-1'] }]))
  })

  it("adds the application to a set that only comes from another performer's, without confirming", async () => {
    const sessions = [withSets(session('session-17', 'LE 17', '2026-12-18T01:00:00.000Z'), setOf('set-both', [AURORE, BRUME], { applications: [BRUMES] }))]
    mockFetch({
      ...LINKING,
      '/api/admin/sessions?artist=artist-1': { ok: true, total: 1, sessions },
      'PATCH /api/admin/sets/set-both': { ok: true, session: sessions[0] },
    })
    renderAt('/admin/candidatures/application-1')
    const confirm = vi.spyOn(window, 'confirm')

    fireEvent.click(await screen.findByRole('button', { name: 'lier un set existant' }))
    fireEvent.click(setPicker())
    fireEvent.mouseDown(await screen.findByRole('option', { name: /^Set de Aurore et Brume/ }))
    fireEvent.click(linkSet())
    await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sets/set-both').map(jsonBody)).toEqual([{ applications: ['application-brume', 'application-1'] }]))
    expect(confirm).not.toHaveBeenCalled()
  })

  it('says why a set could not be linked, or why the application could not be shown once it was', async () => {
    mockFetch({ ...LINKING, 'PATCH /api/admin/sets/set-aurore': { ok: false, error: "Each of a set's applications is one of its performers'" } })
    renderAt('/admin/candidatures/application-1')

    fireEvent.click(await screen.findByRole('button', { name: 'lier un set existant' }))
    fireEvent.click(setPicker())
    fireEvent.mouseDown(await screen.findByRole('option', { name: /^Set de Aurore, LE 10/ }))
    fireEvent.click(linkSet())
    // The field stays open.
    expect(await screen.findByRole('alert')).toHaveTextContent("Le set n'a pas pu être lié : Each of a set's applications is one of its performers'")
    expect(setPicker()).toBeInTheDocument()

    mockFetch({ ...LINKING, 'PATCH /api/admin/sets/set-aurore': { ok: true, session: LE_10 }, '/api/admin/applications/application-1': { ok: false, error: 'Boom' } })
    fireEvent.click(linkSet())
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Le set a été lié, mais la candidature n'a pas pu être rechargée : Boom"))
    expect(screen.queryByRole('combobox', { name: 'Set' })).not.toBeInTheDocument()
    expect(rows()).toEqual([])

    // Until the application is replaced, e.g. once its status is changed.
    mockFetch({ ...LINKING, 'PUT /api/admin/applications/application-1/decision': { ok: true, application: { ...LINKED, decision: 'accepted' } } })
    fireEvent.click(screen.getByRole('button', { name: 'retenue' }))
    await waitFor(() => expect(rows()).toEqual([['jeu. 10 déc. 2026', '1 h', 'LE 10', 'planifié']]))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('closes either field, giving the focus back to its button, or once the application is rejected, for good', async () => {
    for (const [open, field] of [
      ['créer un set', 'Session'],
      ['lier un set existant', 'Set'],
    ]) {
      mockFetch({ ...LINKING, ...WITH_SESSIONS })
      const { unmount } = renderAt('/admin/candidatures/application-1')

      fireEvent.click(await screen.findByRole('button', { name: open }))
      fireEvent.click(screen.getByRole('button', { name: 'annuler' }))
      expect(screen.queryByRole('combobox', { name: field })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: open })).toHaveFocus()

      fireEvent.click(screen.getByRole('button', { name: open }))
      const decided = (decision: string) => ({
        ...LINKING,
        ...WITH_SESSIONS,
        'PUT /api/admin/applications/application-1/decision': { ok: true, application: { ...APPLICATION, status: decision, decision } },
      })
      mockFetch(decided('rejected'))
      fireEvent.click(screen.getByRole('button', { name: 'refusée' }))
      await waitFor(() => expect(screen.getByRole('button', { name: open })).toHaveAttribute('aria-disabled', 'true'))
      expect(screen.queryByRole('combobox', { name: field })).not.toBeInTheDocument()
      // Made new again, the application shows the buttons, not the field.
      mockFetch(decided('new'))
      fireEvent.click(screen.getByRole('button', { name: 'nouvelle' }))
      await waitFor(() => expect(screen.getByRole('button', { name: open })).not.toHaveAttribute('aria-disabled'))
      expect(screen.queryByRole('combobox', { name: field })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: open })).not.toHaveFocus()
      unmount()
    }
  })

  it("links one of a collective's takeovers, but not those of the application, after confirming when it's another application's", async () => {
    const takeover = (id: string, start: string, fields: Partial<Session> = {}): Session => ({
      ...session(id, 'ONDES TAKEOVER', start),
      type: 'takeover',
      takeover: { id: 'collective-1', name: 'Ondes' },
      ...fields,
    })
    const TAKEOVER = takeover('session-takeover', '2026-11-15T02:00:00.000Z', { application: OTHER_APPLICATION })
    const TAKEOVERS = [
      takeover('session-linked', '2026-12-15T02:00:00.000Z', { application: { id: 'application-1', receivedAt: APPLICATION.receivedAt } }),
      takeover('session-cancelled', '2026-12-01T02:00:00.000Z', { status: 'cancelled' }),
      TAKEOVER,
    ]
    const application = { ...APPLICATION, artistId: null, collectiveId: 'collective-1' }
    const linked = { ...application, status: 'planned', sessions: [{ ...linkedSession('planned', { id: 'session-takeover', title: 'ONDES TAKEOVER', start: TAKEOVER.start }), end: TAKEOVER.end, durationMinutes: 60 }] }
    const COLLECTIVE_PAGE = {
      ...LOGGED_IN,
      '/api/admin/applications/application-1': { ok: true, application },
      '/api/admin/collectives/collective-1': { ok: true, collective: ONDES },
      '/api/admin/artists?collective=collective-1': { ok: true, artists: [AURORE] },
      '/api/admin/sessions?takeover=collective-1': { ok: true, total: TAKEOVERS.length, sessions: TAKEOVERS },
    }
    mockFetch(COLLECTIVE_PAGE)
    renderAt('/admin/candidatures/application-1')
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(true)

    fireEvent.click(await screen.findByRole('button', { name: 'lier une session existante' }))
    expect(screen.queryByRole('link', { name: 'créer une session' })).not.toBeInTheDocument()
    await waitFor(() => expect(picker()).toHaveAttribute('placeholder', 'choisir une session…'))
    expect(screen.getByRole('button', { name: 'lier la session' })).toHaveAccessibleDescription("Choisissez d'abord une session.")
    fireEvent.click(picker())
    expect(options()).toEqual(['ONDES TAKEOVER, sam. 14 nov. 202621 h – 22 h', 'ONDES TAKEOVER, lun. 30 nov. 202621 h – 22 h · annulée'])
    fireEvent.mouseDown(screen.getByRole('option', { name: named(/sam\. 14 nov\./) }))

    mockFetch({ ...COLLECTIVE_PAGE, 'PATCH /api/admin/sessions/session-takeover': { ok: true, session: TAKEOVER }, '/api/admin/applications/application-1': { ok: true, application: linked } })
    fireEvent.click(screen.getByRole('button', { name: 'lier la session' }))
    expect(spaced(confirm.mock.lastCall![0]!)).toBe(
      "La session ONDES TAKEOVER, sam. 14 nov. 2026, est déjà liée à une autre candidature, reçue le 1 septembre 2026. La lier plutôt à celle-ci ?",
    )
    await waitFor(() => expect(screen.queryByRole('combobox', { name: 'Session' })).not.toBeInTheDocument())
    expect(requestsTo('PATCH', '/api/admin/sessions/session-takeover').map(jsonBody)).toEqual([{ application: 'application-1' }])
    expect(rows()).toEqual([['sam. 14 nov. 2026', '21 h – 22 h', 'ONDES TAKEOVER', 'planifiée']])
    expect(screen.getByRole('button', { name: 'lier une session existante' })).toHaveFocus()
  })

  describe('for a resident', () => {
    const RESIDENT = { '/api/admin/me': loggedInAs('resident') }
    const yours = (session: Session): Session => ({ ...session, assignees: [{ id: 'resident-id', email: 'resident@example.com' }] })

    it('offers to add a set only to their own planned sessions, not a new one, and says when they have none, or when they could not be loaded', async () => {
      const sessions = SESSIONS.map((session) => (['session-10', 'session-undated', 'session-done'].includes(session.id) ? yours(session) : session))
      for (const [answer, placeholder, offered] of [
        [{ ok: true, total: sessions.length, sessions }, 'choisir une session…', ['LE 10, jeu. 10 déc. 202620 h 30 – 21 h 30 · date souhaitée', 'SANS DATE, date à déterminer1 h 00 min']],
        [{ ok: true, total: SESSIONS.length, sessions: SESSIONS }, 'Aucune session planifiée ne vous est attribuée.', []],
        [{ ok: false, error: 'Boom' }, 'choisir une session…', []],
      ] as const) {
        mockFetch({ ...PAGE, ...RESIDENT, '/api/admin/sessions': answer })
        const { unmount } = renderAt('/admin/candidatures/application-1')

        fireEvent.click(await screen.findByRole('button', { name: 'créer un set' }))
        await waitFor(() => expect(picker()).toHaveAttribute('placeholder', placeholder))
        if (!answer.ok) expect(await screen.findByRole('alert')).toHaveTextContent("Les sessions n'ont pas pu être chargées : Boom")
        fireEvent.click(picker())
        expect(options()).toEqual(offered)
        unmount()
      }
    })

    it('greys out « créer une session », and links only their own takeovers', async () => {
      const takeovers = [yours({ ...session('session-mine', 'ONDES TAKEOVER', '2026-11-15T02:00:00.000Z'), type: 'takeover' }), session('session-theirs', 'AUTRE', '2026-11-22T02:00:00.000Z')]
      for (const [listed, placeholder, offered] of [
        [takeovers, 'choisir une session…', ['ONDES TAKEOVER, sam. 14 nov. 202621 h – 22 h']],
        [takeovers.slice(1), 'Aucune session de ce collectif à lier parmi vos sessions.', []],
      ] as const) {
        mockFetch({
          ...LOGGED_IN,
          ...RESIDENT,
          '/api/admin/applications/application-1': { ok: true, application: { ...APPLICATION, artistId: null, collectiveId: 'collective-1' } },
          '/api/admin/collectives/collective-1': { ok: true, collective: ONDES },
          '/api/admin/artists?collective=collective-1': { ok: true, artists: [AURORE] },
          '/api/admin/sessions?takeover=collective-1': { ok: true, total: listed.length, sessions: listed },
        })
        const { unmount } = renderAt('/admin/candidatures/application-1')

        const create = await screen.findByRole('button', { name: 'créer une session' })
        expectUnavailable(create, 'Les résidents ne peuvent pas créer de session.')
        fireEvent.click(create)
        expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/candidatures\/application-1$/)
        fireEvent.click(screen.getByRole('button', { name: 'lier une session existante' }))
        await waitFor(() => expect(picker()).toHaveAttribute('placeholder', placeholder))
        fireEvent.click(picker())
        expect(options()).toEqual(offered)
        unmount()
      }
    })

    it("says that residents can't add a session before saying that the application is rejected", async () => {
      const rejected = { ...APPLICATION, artistId: null, collectiveId: 'collective-1', status: 'rejected', decision: 'rejected' }
      mockFetch({
        ...LOGGED_IN,
        ...RESIDENT,
        '/api/admin/applications/application-1': { ok: true, application: rejected },
        '/api/admin/collectives/collective-1': { ok: true, collective: ONDES },
      })
      renderAt('/admin/candidatures/application-1')
      expectUnavailable(await screen.findByRole('button', { name: 'créer une session' }), 'Les résidents ne peuvent pas créer de session.')
      expectUnavailable(
        screen.getByRole('button', { name: 'lier une session existante' }),
        'Une candidature refusée ne peut pas avoir de set ou de session planifié ou joué.',
      )
    })

    it('links only the sets of their own sessions', async () => {
      for (const [sessions, placeholder, offered] of [
        [ARTIST_SESSIONS.map((session) => (session.id === 'session-10' ? yours(session) : session)), 'choisir un set…', ['Set de Aurore, LE 10, jeu. 10 déc. 202620 h 30 – 21 h 30']],
        [ARTIST_SESSIONS, 'Aucun set de cet artiste à lier parmi vos sessions.', []],
      ] as const) {
        mockFetch({ ...LINKING, ...RESIDENT, '/api/admin/sessions?artist=artist-1': { ok: true, total: sessions.length, sessions } })
        const { unmount } = renderAt('/admin/candidatures/application-1')

        fireEvent.click(await screen.findByRole('button', { name: 'lier un set existant' }))
        await waitFor(() => expect(setPicker()).toHaveAttribute('placeholder', placeholder))
        fireEvent.click(setPicker())
        expect(options()).toEqual(offered)
        unmount()
      }
    })
  })

  it('says when there is nothing to link, or when the sessions could not be loaded', async () => {
    const owners = [
      { owner: {}, sessions: '/api/admin/sessions?artist=artist-1', open: 'lier un set existant', field: 'Set', none: 'Aucun set de cet artiste à lier.' },
      {
        owner: { artistId: null, collectiveId: 'collective-1' },
        sessions: '/api/admin/sessions?takeover=collective-1',
        open: 'lier une session existante',
        field: 'Session',
        none: 'Aucune session de ce collectif à lier.',
      },
    ]
    for (const { owner, sessions, open, field, none } of owners) {
      for (const answer of [{ ok: true, total: 0, sessions: [] }, { ok: false, error: 'Boom' }]) {
        mockFetch({
          ...PAGE,
          '/api/admin/applications/application-1': { ok: true, application: { ...APPLICATION, ...owner } },
          '/api/admin/collectives/collective-1': { ok: true, collective: ONDES },
          '/api/admin/artists?collective=collective-1': { ok: true, artists: [AURORE] },
          [sessions]: answer,
        })
        const { unmount } = renderAt('/admin/candidatures/application-1')

        fireEvent.click(await screen.findByRole('button', { name: open }))
        if (answer.ok) await waitFor(() => expect(screen.getByRole('combobox', { name: field })).toHaveAttribute('placeholder', none))
        else expect(await screen.findByRole('alert')).toHaveTextContent("Les sessions n'ont pas pu être chargées : Boom")
        fireEvent.click(screen.getByRole('combobox', { name: field }))
        expect(options()).toEqual([])
        unmount()
      }
    }
  })
})
