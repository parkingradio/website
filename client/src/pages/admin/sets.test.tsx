import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, useLocation } from 'react-router'
import App from '../../app'
import type { Artist } from '../../artist-profile'
import { setsWithSession } from '../../session-fields'
import type { Session, StudioSet } from '../../session-fields'
import { expectUnavailable, expectUsable, held, jsonBody, loggedInAs, mockFetch, named, requestsTo, spaced, visibleText } from '../../test-utils'

// The admin pages load on demand (see AdminPage in shell.tsx): load them up front, so that no test waits for them.
beforeAll(() => import('./admin-pages'))

const LOGGED_IN = { '/api/admin/me': loggedInAs('admin') }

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

const COVER = 'https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg'

// Saturday, November 14th, 2026, from 21:00 to 1:00 in Québec: a recorded set, a played one, from an application, then
// a cancelled one, whose performer was deleted.
const ONDES: Session = {
  id: 'session-1',
  start: '2026-11-15T02:00:00.000Z',
  end: '2026-11-15T06:00:00.000Z',
  durationMinutes: 240,
  type: 'takeover',
  takeover: { id: 'collective-1', name: 'Ondes' },
  application: null,
  name: '',
  title: 'ONDES TAKEOVER',
  raEvent: null,
  description: '',
  effectiveDescription: '',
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
      youtubeVideoOffsetMs: -4500,
      cover: COVER,
      applications: [{ id: 'application-1', receivedAt: '2026-09-01T16:00:00.000Z', artistId: 'artist-2' }],
      updatedBy: 'other@example.com',
      updatedAt: '2026-10-02T16:00:00.000Z',
    }),
    studioSet('set-2', {
      performers: [{ id: 'artist-3', name: 'Cyan' }],
      durationMinutes: 90,
      performanceTypes: ['live-performance'],
      otherPerformanceType: 'Synthé',
      genres: ['ambient'],
      soundcloudTrack: { id: '456', url: 'https://soundcloud.com/parkingdotradio/cyan-ondes' },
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

// A session whose date isn't known yet, with two planned sets.
const UNDATED: Session = {
  ...ONDES,
  id: 'session-2',
  start: null,
  end: null,
  durationMinutes: 180,
  type: 'guest-mixes',
  takeover: null,
  title: 'GUEST MIXES',
  sets: [
    studioSet('set-4', { performers: [{ id: 'artist-2', name: 'Brume' }], durationMinutes: 60 }),
    studioSet('set-5', { performers: [{ id: 'artist-3', name: 'Cyan' }], durationMinutes: 60 }),
  ],
}

// A played session, and a cancelled one, each with a set.
const SOIREE: Session = {
  ...UNDATED,
  id: 'session-3',
  start: '2026-10-03T00:00:00.000Z',
  end: '2026-10-03T01:00:00.000Z',
  durationMinutes: 60,
  type: 'other',
  name: 'SOIRÉE',
  title: 'SOIRÉE',
  status: 'done',
  sets: [studioSet('set-6', { performers: [{ id: 'artist-2', name: 'Brume' }], durationMinutes: 60, status: 'done' })],
}
const CANCELLED: Session = {
  ...UNDATED,
  id: 'session-4',
  start: '2026-09-01T00:00:00.000Z',
  end: '2026-09-01T01:00:00.000Z',
  durationMinutes: 60,
  type: 'live-performance',
  title: 'LIVE PERFORMANCE',
  status: 'cancelled',
  sets: [studioSet('set-7', { performers: [{ id: 'artist-3', name: 'Cyan' }], durationMinutes: 60, status: 'cancelled' })],
}

// The next Saturday, from 21:00 to 22:00 in Québec, with a set of an hour, which sets can be moved to.
const NEXT: Session = {
  ...SOIREE,
  id: 'session-5',
  start: '2026-11-22T02:00:00.000Z',
  end: '2026-11-22T03:00:00.000Z',
  name: 'SOIRÉE SUIVANTE',
  title: 'SOIRÉE SUIVANTE',
  status: 'planned',
  sets: [studioSet('set-8', { performers: [{ id: 'artist-2', name: 'Brume' }], durationMinutes: 60 })],
}

// Every session, as the server lists them, which the panel that moves a set offers, but for the set's own.
const MOVE_SESSIONS = { ok: true, total: 5, sessions: [UNDATED, NEXT, ONDES, SOIREE, CANCELLED] }
// The panel's « déplacer », rather than the button that opens it.
const moveButton = () => within(screen.getByRole('heading', { level: 3 }).closest('section')!).getByRole('button', { name: 'déplacer' })

// As the server lists them: the sets of the session without a date first, then those of the others, the latest first,
// each session's in their order.
const SESSIONS = [UNDATED, ONDES, SOIREE, CANCELLED]
const SETS = SESSIONS.flatMap(setsWithSession)
const LIST = { ...LOGGED_IN, '/api/admin/sets': { ok: true, total: SETS.length, sets: SETS } }
// The list, and each set's page.
const PAGES = { ...LIST, ...Object.fromEntries(SETS.map((set) => [`/api/admin/sets/${set.id}`, { ok: true, set }])) }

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

// What the rows of the list show, a dropdown by the option it shows, and the cover, by its address, or "" for none.
const rows = (table = screen.queryByRole('table')) =>
  (table ? within(table).getAllByRole('row') : [])
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.querySelector('img')?.getAttribute('src') ?? cell.querySelector('select')?.selectedOptions[0].textContent ?? spaced(visibleText(cell))),
    )
// What each row says of its day and its performers.
const listed = () => rows().map((row) => `${row[1]} ${row[4]}`)
// What the buttons of the group named `name` say, with how many sets each one shows.
const counts = (name: string) => within(screen.getByRole('group', { name })).getAllByRole('button').map((button) => button.textContent)
const path = () => screen.getByTestId('path').textContent
// Waits for a set's page, titled `name`.
const title = (name: string) => waitFor(() => expect(screen.getByRole('heading', { level: 1, name: named(name) })).toBeInTheDocument())

async function expectSearch(query: string, found: string[]) {
  fireEvent.change(await screen.findByRole('searchbox', { name: 'Rechercher' }), { target: { value: query } })
  await waitFor(() => expect(listed()).toEqual(found))
}

describe('The list of sets', () => {
  it('opens on the planned sets, the soonest first, those without a date last, each with its cover, session, and links', async () => {
    mockFetch(LIST)
    renderAt('/admin/sets')

    await waitFor(() => expect(screen.getByRole('table')).toBeInTheDocument())
    expect(screen.getByRole('heading', { level: 1, name: 'Sets' })).toBeInTheDocument()
    expect(rows()).toEqual([
      [COVER, 'sam. 14 nov. 2026', 'ONDES TAKEOVER', '1 h', 'Aurore, Brume', 'DJ', 'techno', 'SoundCloud · YouTube · Candidature', 'planifié'],
      ['', 'date à déterminer', 'GUEST MIXES', '1 h', 'Brume', '', '-', '', 'planifié'],
      ['', 'date à déterminer', 'GUEST MIXES', '1 h', 'Cyan', '', '-', '', 'planifié'],
    ])
    // The cover is small, and skipped by screen readers; a set without one has a box of the same size.
    const [first, second] = screen.getAllByRole('row').slice(1)
    expect(first.querySelector('img.admin-cover')).toHaveAttribute('alt', '')
    expect(second.querySelector('span.admin-cover')).toBeInTheDocument()
    expect(first).toHaveClass('admin-status-planned')
    // Its day leads to its page, as the list is, and its session's title to its session's.
    expect(within(first).getByRole('link', { name: named('sam. 14 nov. 2026') })).toHaveAttribute('href', '/admin/sets/set-1?status=planned')
    expect(within(first).getByRole('link', { name: 'ONDES TAKEOVER' })).toHaveAttribute('href', '/admin/sessions/session-1')
    expect(within(first).getByRole('link', { name: 'Brume' })).toHaveAttribute('href', '/admin/artistes/artist-2')
    expect(within(first).getByRole('link', { name: 'SoundCloud' })).toHaveAttribute('href', 'https://soundcloud.com/parkingdotradio/ondes')
    expect(within(first).getByRole('link', { name: 'Candidature reçue le 1 septembre 2026' })).toHaveAttribute('href', '/admin/candidatures/application-1')
    expect(counts('Statut')).toEqual(['tous (7)', 'planifiés (3)', 'joués (2)', 'annulés (2)'])
    expect(within(screen.getByRole('group', { name: 'Statut' })).getByRole('button', { name: 'planifiés (3)' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('lists every set, the latest session first, each session’s sets in their order, whichever way they are sorted by date', async () => {
    mockFetch(LIST)
    renderAt('/admin/sets?status=all')

    await waitFor(() => expect(screen.getByRole('table')).toBeInTheDocument())
    const latestFirst = [
      'date à déterminer Brume',
      'date à déterminer Cyan',
      'sam. 14 nov. 2026 Aurore, Brume',
      'sam. 14 nov. 2026 Cyan',
      'sam. 14 nov. 2026 -',
      'ven. 2 oct. 2026 Brume',
      'lun. 31 août 2026 Cyan',
    ]
    expect(listed()).toEqual(latestFirst)
    // Played sets are greyed out, and cancelled ones faded out in their own color.
    expect(screen.getAllByRole('row')[4]).toHaveClass('admin-status-done')
    expect(screen.getAllByRole('row')[5]).toHaveClass('admin-status-cancelled')

    fireEvent.click(screen.getByRole('button', { name: 'Date' }))
    expect(path()).toBe('/admin/sets?status=all&sort=date&order=asc')
    expect(listed()).toEqual([
      'lun. 31 août 2026 Cyan',
      'ven. 2 oct. 2026 Brume',
      'sam. 14 nov. 2026 Aurore, Brume',
      'sam. 14 nov. 2026 Cyan',
      'sam. 14 nov. 2026 -',
      'date à déterminer Brume',
      'date à déterminer Cyan',
    ])
  })

  it('sorts the sets by session, performers or status, either way', async () => {
    mockFetch(LIST)
    renderAt('/admin/sets?status=all')
    await waitFor(() => expect(screen.getByRole('table')).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: 'Session' }))
    expect(path()).toBe('/admin/sets?status=all&sort=session&order=asc')
    expect(rows().map((row) => row[2])).toEqual(['GUEST MIXES', 'GUEST MIXES', 'LIVE PERFORMANCE', 'ONDES TAKEOVER', 'ONDES TAKEOVER', 'ONDES TAKEOVER', 'SOIRÉE'])
    fireEvent.click(screen.getByRole('button', { name: 'Artistes' }))
    expect(rows().map((row) => row[4])).toEqual(['-', 'Aurore, Brume', 'Brume', 'Brume', 'Cyan', 'Cyan', 'Cyan'])
    fireEvent.click(screen.getByRole('button', { name: 'Artistes' }))
    expect(path()).toBe('/admin/sets?status=all&sort=artists&order=desc')
    expect(rows().map((row) => row[4])).toEqual(['Cyan', 'Cyan', 'Cyan', 'Brume', 'Brume', 'Aurore, Brume', '-'])
    fireEvent.click(screen.getByRole('button', { name: 'Statut' }))
    expect(rows().map((row) => row[8])).toEqual(['planifié', 'planifié', 'planifié', 'joué', 'joué', 'annulé', 'annulé'])
  })

  it('lists only the sets with the status picked, its buttons counting what the search finds', async () => {
    mockFetch(LIST)
    renderAt('/admin/sets?status=all')
    await waitFor(() => expect(screen.getByRole('table')).toBeInTheDocument())

    fireEvent.click(within(screen.getByRole('group', { name: 'Statut' })).getByRole('button', { name: /^joués/ }))
    expect(path()).toBe('/admin/sets?status=done')
    expect(listed()).toEqual(['sam. 14 nov. 2026 Cyan', 'ven. 2 oct. 2026 Brume'])

    await expectSearch('aurore', [])
    expect(screen.getByText('Aucun set ne correspond à la recherche.')).toBeInTheDocument()
    expect(counts('Statut')).toEqual(['tous (1)', 'planifiés (1)', 'joués (0)', 'annulés (0)'])
    // The status is the list's only filter.
    expect(screen.getAllByRole('group')).toHaveLength(1)
  })

  it('says when no set has the status picked', async () => {
    mockFetch({ ...LIST, '/api/admin/sets': { ok: true, total: 1, sets: SETS.filter((set) => set.status === 'planned') } })
    renderAt('/admin/sets?status=cancelled')

    expect(await screen.findByText('Aucun set avec ce statut.')).toBeInTheDocument()
  })

  it('searches the sets by performer, genre, performance type, session, takeover, and day, written out', async () => {
    mockFetch(LIST)
    renderAt('/admin/sets?status=all')

    await expectSearch('aurore', ['sam. 14 nov. 2026 Aurore, Brume'])
    await expectSearch('ambient', ['sam. 14 nov. 2026 Cyan'])
    await expectSearch('synthe', ['sam. 14 nov. 2026 Cyan'])
    await expectSearch('live performance', ['sam. 14 nov. 2026 Cyan', 'lun. 31 août 2026 Cyan'])
    await expectSearch('soiree', ['ven. 2 oct. 2026 Brume'])
    await expectSearch('ondes brume', ['sam. 14 nov. 2026 Aurore, Brume'])
    await expectSearch('samedi 14 nov', ['sam. 14 nov. 2026 Aurore, Brume', 'sam. 14 nov. 2026 Cyan', 'sam. 14 nov. 2026 -'])
    await expectSearch('determiner cyan', ['date à déterminer Cyan'])
  })

  it('says when there are no sets, or when they could not be loaded', async () => {
    mockFetch({ ...LOGGED_IN, '/api/admin/sets': { ok: true, total: 0, sets: [] } })
    const { unmount } = renderAt('/admin/sets')
    expect(await screen.findByText('Aucun set.')).toBeInTheDocument()
    unmount()

    mockFetch({ ...LOGGED_IN, '/api/admin/sets': { ok: false, error: 'Boom' } })
    renderAt('/admin/sets')
    expect(await screen.findByRole('alert')).toHaveTextContent("Les sets n'ont pas pu être chargés : Boom")
  })
})

describe("Changing a set's status from the list", () => {
  const select = (of: string) => screen.findByRole('combobox', { name: named(`Statut : ${of}`) })
  // ONDES TAKEOVER, its first set played, which makes it done.
  const PLAYED: Session = { ...ONDES, status: 'done', sets: ONDES.sets.map((set) => (set.id === 'set-1' ? { ...set, status: 'done' } : set)) }

  it('takes a set out of the planned ones once it is played, without asking, nor loading the list again, and only locks its own dropdown meanwhile', async () => {
    const answer = held()
    mockFetch({ ...LIST, 'PUT /api/admin/sets/set-1/status': answer.body })
    renderAt('/admin/sets')

    const changed = await select('Set de Aurore et Brume, ONDES TAKEOVER, sam. 14 nov. 2026')
    expect(within(changed).getAllByRole('option').map((option) => option.textContent)).toEqual(['planifié', 'joué', 'annulé'])
    const confirm = vi.spyOn(window, 'confirm')
    fireEvent.change(changed, { target: { value: 'done' } })
    expect(changed).toBeDisabled()
    expect(await select('Set de Brume, GUEST MIXES, date à déterminer')).toBeEnabled()
    await answer.answer({ ok: true, session: PLAYED })

    await waitFor(() => expect(listed()).toEqual(['date à déterminer Brume', 'date à déterminer Cyan']))
    expect(confirm).not.toHaveBeenCalled()
    expect(jsonBody(requestsTo('PUT', '/api/admin/sets/set-1/status')[0])).toEqual({ status: 'done' })
    expect(requestsTo('GET', '/api/admin/sets')).toHaveLength(1)
    expect(counts('Statut')).toEqual(['tous (7)', 'planifiés (2)', 'joués (3)', 'annulés (2)'])
  })

  it('says why a status could not be changed, naming the set, which keeps its status', async () => {
    mockFetch({ ...LIST, 'PUT /api/admin/sets/set-6/status': { ok: false, error: 'A rejected application has no set or session that is planned or done' } })
    renderAt('/admin/sets?status=all')

    const changed = await select('Set de Brume, SOIRÉE, ven. 2 oct. 2026')
    fireEvent.change(changed, { target: { value: 'planned' } })
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /^Le statut de « Set de Brume, SOIRÉE, ven\. 2 oct\. 2026 » n'a pas pu être changé : A rejected application/,
    )
    await waitFor(() => expect(changed).toBeEnabled())
    expect(changed).toHaveValue('done')
  })

  it("greys out the dropdowns of a cancelled session's sets, and for a resident, those of the sessions that aren't theirs", async () => {
    const mine = { ...SOIREE, assignees: [{ id: 'resident-id', email: 'resident@example.com' }] }
    const sets = [UNDATED, ONDES, mine, { ...CANCELLED, assignees: mine.assignees }].flatMap(setsWithSession)
    mockFetch({ ...LIST, '/api/admin/me': loggedInAs('resident'), '/api/admin/sets': { ok: true, total: sets.length, sets } })
    renderAt('/admin/sets?status=all')

    expect(await select('Set de Brume, SOIRÉE, ven. 2 oct. 2026')).toBeEnabled()
    expectUnavailable(await select('Set de Cyan, LIVE PERFORMANCE, lun. 31 août 2026'), 'La session est annulée : on ne peut pas rétablir le set.')
    expectUnavailable(await select('Set de Cyan, ONDES TAKEOVER, sam. 14 nov. 2026'), 'Les résidents ne peuvent modifier que les sessions qui leur sont attribuées.')
  })
})

describe("A set's page", () => {
  // What the set's form picks from: no artist, application or collective, and Parking Radio's tracks, one of which is
  // another set's of the same session.
  const FORM = {
    '/api/admin/artists': { ok: true, artists: [] as Artist[] },
    '/api/admin/applications': { ok: true, total: 0, applications: [] },
    '/api/admin/collectives/collective-1': { ok: false, error: 'Boom' },
    '/api/admin/radio/soundcloud-tracks': {
      ok: true,
      total: 1,
      tracks: [
        {
          id: '456',
          url: 'https://soundcloud.com/parkingdotradio/cyan-ondes',
          title: 'CYAN | ONDES TAKEOVER',
          createdAt: '2026-11-16T13:00:00.000Z',
          durationMs: 3_600_000,
          set: { id: 'set-2', status: 'done', performers: [{ id: 'artist-3', name: 'Cyan' }], session: { id: 'session-1', title: 'ONDES TAKEOVER', start: ONDES.start } },
        },
      ],
    },
    '/api/admin/video/youtube-videos': { ok: true, total: 0, videos: [] },
  }

  // What the set's details say, by their labels.
  const details = () => Object.fromEntries(screen.getAllByRole('term').map((term) => [term.textContent, spaced(visibleText(term.nextElementSibling!))]))
  const statuses = () => within(screen.getByRole('group', { name: 'Statut' }))

  it('says who added it and changed it, its status, its session, linking to it, and everything about it', async () => {
    mockFetch(PAGES)
    renderAt('/admin/sets/set-1')

    await title('ONDES TAKEOVER : Aurore et Brume')
    expect(screen.getByText(/^Ajouté par/)).toHaveTextContent(/^Ajouté par admin@example\.com le 1 octobre 2026/)
    expect(screen.getByText(/^Modifié par/)).toHaveTextContent(/^Modifié par other@example\.com le 2 octobre 2026/)
    expect(statuses().getByRole('button', { name: 'planifié' })).toHaveAttribute('aria-pressed', 'true')
    expect(statuses().getAllByRole('button').map((button) => button.textContent)).toEqual(['planifié', 'joué', 'annulé'])
    expect(screen.getByRole('link', { name: named('ONDES TAKEOVER, sam. 14 nov. 2026') })).toHaveAttribute('href', '/admin/sessions/session-1')
    expect(screen.getByRole('link', { name: '← sets' })).toHaveAttribute('href', '/admin/sets')

    expect(details()).toEqual({
      Durée: '1 h',
      Artistes: 'Aurore, Brume',
      Prestation: 'DJ',
      Genres: 'techno',
      SoundCloud: 'https://soundcloud.com/parkingdotradio/ondes',
      YouTube: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'Décalage de la vidéo': '-4,5 s',
      Pochette: '',
      Candidatures: 'Brume, reçue le 1 septembre 2026',
    })
    const record = within(screen.getByLabelText('Set', { selector: 'dl' }))
    expect(record.getByRole('img', { name: named('Pochette de Set de Aurore et Brume, ONDES TAKEOVER, sam. 14 nov. 2026') })).toHaveAttribute('src', COVER)
    expect(record.getByRole('link', { name: 'Brume, reçue le 1 septembre 2026' })).toHaveAttribute('href', '/admin/candidatures/application-1')
    expect(screen.getByText(/^Le set sera supprimé/)).toHaveTextContent('Le set sera supprimé pour de bon. Ses artistes et sa candidature restent.')
  })

  it('shows "-" for what a set without performers, links or applications leaves out', async () => {
    mockFetch(PAGES)
    renderAt('/admin/sets/set-3')

    await title('ONDES TAKEOVER')
    expect(details()).toMatchObject({ Artistes: '-', Prestation: '-', SoundCloud: '-', YouTube: '-', 'Décalage de la vidéo': '0 s', Pochette: '-', Candidatures: '-' })
    expect(screen.getByText(/^Le set sera supprimé/)).toHaveTextContent(/^Le set sera supprimé pour de bon\.$/)
  })

  it('changes its status, which can change its session’s, and says why when it can’t', async () => {
    const PLAYED: Session = { ...ONDES, sets: ONDES.sets.map((set) => (set.id === 'set-1' ? { ...set, status: 'done', statusUpdatedBy: 'admin@example.com', statusUpdatedAt: '2026-11-15T04:00:00.000Z' } : set)) }
    mockFetch({
      ...PAGES,
      'PUT /api/admin/sets/set-1/status': { ok: true, session: PLAYED },
      // As if its session were cancelled meanwhile.
      'PUT /api/admin/sets/set-2/status': { ok: false, error: 'The session is cancelled', session: CANCELLED, set: null },
    })
    const { unmount } = renderAt('/admin/sets/set-1')

    await title('ONDES TAKEOVER : Aurore et Brume')
    const confirm = vi.spyOn(window, 'confirm')
    fireEvent.click(statuses().getByRole('button', { name: 'joué' }))
    await waitFor(() => expect(statuses().getByRole('button', { name: 'joué' })).toHaveAttribute('aria-pressed', 'true'))
    expect(confirm).not.toHaveBeenCalled()
    expect(jsonBody(requestsTo('PUT', '/api/admin/sets/set-1/status')[0])).toEqual({ status: 'done' })
    expect(screen.getByText(/^Statut changé par/)).toHaveTextContent(/^Statut changé par admin@example\.com/)
    unmount()

    // What's in the way is named outside its session's page, and linked to.
    renderAt('/admin/sets/set-2')
    await title('ONDES TAKEOVER : Cyan')
    fireEvent.click(statuses().getByRole('button', { name: 'planifié' }))
    const alert = await screen.findByRole('alert')
    expect(spaced(alert.textContent)).toBe("Le statut n'a pas pu être changé : The session is cancelled (LIVE PERFORMANCE, lun. 31 août 2026)")
    expect(within(alert).getByRole('link')).toHaveAttribute('href', '/admin/sessions/session-4')
    expect(statuses().getByRole('button', { name: 'joué' })).toHaveAttribute('aria-pressed', 'true')
  })

  it("can't un-cancel the set of a cancelled session", async () => {
    mockFetch(PAGES)
    renderAt('/admin/sets/set-7')

    await title('LIVE PERFORMANCE : Cyan')
    for (const name of ['planifié', 'joué']) expectUnavailable(statuses().getByRole('button', { name }), 'La session est annulée : on ne peut pas rétablir le set.')
    expectUsable(screen.getByRole('button', { name: 'modifier' }))
  })

  it('changes the set in a form in place of its details, sending only what changed, then warns when its session’s sets add up to more than it', async () => {
    const longer = { ...ONDES.sets[0], durationMinutes: 180, updatedBy: 'admin@example.com', updatedAt: '2026-11-15T04:00:00.000Z' }
    mockFetch({
      ...PAGES,
      ...FORM,
      'PATCH /api/admin/sets/set-1': { ok: true, session: { ...ONDES, sets: [longer, ...ONDES.sets.slice(1)] } },
    })
    renderAt('/admin/sets/set-1')

    await title('ONDES TAKEOVER : Aurore et Brume')
    // Saved without changes, it sends nothing, and only closes, the focus back on « modifier ».
    fireEvent.click(screen.getByRole('button', { name: 'modifier' }))
    fireEvent.click(await screen.findByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'modifier' })).toHaveFocus())
    expect(requestsTo('PATCH', '/api/admin/sets/set-1')).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: 'modifier' }))
    expect(await screen.findByRole('heading', { level: 3, name: 'Set de Aurore et Brume' })).toBeInTheDocument()
    expect(screen.queryByRole('term')).not.toBeInTheDocument()
    fireEvent.change(within(screen.getByRole('group', { name: 'Durée' })).getByLabelText('heures'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'modifier' })).toHaveFocus())
    expect(jsonBody(requestsTo('PATCH', '/api/admin/sets/set-1')[0])).toEqual({ durationMinutes: 180 })
    expect(details().Durée).toBe('3 h')
    const warning = screen.getByText(/^⚠/)
    expect(spaced(warning.textContent)).toBe('⚠︎ Les sets de ONDES TAKEOVER, sam. 14 nov. 2026 durent 5 h 30, plus que la session (4 h).')
    expect(within(warning).getByRole('link')).toHaveAttribute('href', '/admin/sessions/session-1')
  })

  it("names another set of the same session in its form's tracks with its session, since the page isn't the session's", async () => {
    mockFetch({ ...PAGES, ...FORM })
    renderAt('/admin/sets/set-1')

    await title('ONDES TAKEOVER : Aurore et Brume')
    fireEvent.click(screen.getByRole('button', { name: 'modifier' }))
    const field = await screen.findByRole('combobox', { name: 'SoundCloud' })
    await waitFor(() => expect(field).toHaveAttribute('placeholder', expect.not.stringMatching(/chargement/)))
    fireEvent.click(field)
    const taken = await screen.findByRole('option', { name: /^CYAN \| ONDES TAKEOVER/ })
    expect(spaced(taken.textContent)).toBe('CYAN | ONDES TAKEOVER, lun. 16 nov. 2026Set de Cyan, ONDES TAKEOVER, sam. 14 nov. 2026')
    expect(taken).toHaveAttribute('aria-disabled', 'true')
  })

  it('moves the set to another session, then shows it there, says which session it left, and warns when that one is too long', async () => {
    const moved = { ...ONDES.sets[0], updatedBy: 'admin@example.com', updatedAt: '2026-11-15T04:00:00.000Z' }
    mockFetch({
      ...PAGES,
      ...FORM,
      '/api/admin/sessions': MOVE_SESSIONS,
      'PUT /api/admin/sets/set-1/session': {
        ok: true,
        session: { ...NEXT, sets: [...NEXT.sets, moved] },
        previousSession: { ...ONDES, sets: ONDES.sets.slice(1) },
      },
    })
    renderAt('/admin/sets/set-1')

    await title('ONDES TAKEOVER : Aurore et Brume')
    // Only one form at a time.
    fireEvent.click(screen.getByRole('button', { name: 'modifier' }))
    await screen.findByRole('button', { name: 'enregistrer' })
    const move = screen.getByRole('button', { name: 'déplacer' })
    fireEvent.click(move)
    expect(screen.queryByRole('button', { name: 'enregistrer' })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 3, name: 'Déplacer le set de Aurore et Brume' })).toBeInTheDocument()
    const picker = screen.getByRole('combobox', { name: 'Session' })
    await waitFor(() => expect(picker).toHaveAttribute('placeholder', 'choisir une session…'))
    expect(picker).toHaveFocus()
    // Not its own session.
    fireEvent.click(picker)
    expect(screen.queryByRole('option', { name: /^ONDES TAKEOVER/ })).not.toBeInTheDocument()

    // « annuler » gives the focus back to « déplacer ».
    fireEvent.click(screen.getByRole('button', { name: 'annuler' }))
    expect(screen.queryByRole('combobox', { name: 'Session' })).not.toBeInTheDocument()
    expect(move).toHaveFocus()

    fireEvent.click(move)
    fireEvent.click(await screen.findByRole('combobox', { name: 'Session' }))
    fireEvent.mouseDown(await screen.findByRole('option', { name: /^SOIRÉE SUIVANTE/ }))
    fireEvent.click(moveButton())

    await title('SOIRÉE SUIVANTE : Aurore et Brume')
    expect(jsonBody(requestsTo('PUT', '/api/admin/sets/set-1/session')[0])).toEqual({ session: 'session-5' })
    expect(screen.queryByRole('heading', { level: 3 })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'déplacer' })).toHaveFocus()
    // Its session, which the warning below names too.
    expect(screen.getAllByRole('link', { name: named('SOIRÉE SUIVANTE, sam. 21 nov. 2026') })[0]).toHaveAttribute('href', '/admin/sessions/session-5')
    expect(screen.getByText(/^Modifié par/)).toHaveTextContent(/^Modifié par admin@example\.com/)
    const notice = screen.getByText(/a été déplacé/)
    expect(spaced(notice.textContent)).toBe('Le set a été déplacé de la session ONDES TAKEOVER, sam. 14 nov. 2026.')
    expect(within(notice).getByRole('link')).toHaveAttribute('href', '/admin/sessions/session-1')
    expect(spaced(screen.getByText(/^⚠/).textContent)).toBe('\u26a0\ufe0e Les sets de SOIRÉE SUIVANTE, sam. 21 nov. 2026 durent 2 h, plus que la session (1 h).')

    // Until a form opens.
    fireEvent.click(screen.getByRole('button', { name: 'modifier' }))
    expect(screen.queryByText(/a été déplacé/)).not.toBeInTheDocument()
  })

  it('deletes the set, after confirming, then shows the list as « ← sets » does, or says why it could not', async () => {
    mockFetch({ ...PAGES, 'DELETE /api/admin/sets/set-1': { ok: true, session: { ...ONDES, sets: ONDES.sets.slice(1) } }, 'DELETE /api/admin/sets/set-2': { ok: false, error: 'Boom' } })
    const { unmount } = renderAt('/admin/sets/set-2?status=all')

    await title('ONDES TAKEOVER : Cyan')
    vi.spyOn(window, 'confirm').mockReturnValueOnce(true)
    fireEvent.click(screen.getByRole('button', { name: 'supprimer le set' }))
    expect(await screen.findByRole('alert')).toHaveTextContent("Le set n'a pas pu être supprimé : Boom")
    unmount()

    renderAt('/admin/sets/set-1?status=all&search=ondes')
    await title('ONDES TAKEOVER : Aurore et Brume')
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    fireEvent.click(screen.getByRole('button', { name: 'supprimer le set' }))
    expect(confirm).toHaveBeenLastCalledWith('Supprimer définitivement ce set (Set de Aurore et Brume) ?')
    expect(requestsTo('DELETE', '/api/admin/sets/set-1')).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'supprimer le set' }))
    await waitFor(() => expect(path()).toBe('/admin/sets?status=all&search=ondes'))
    expect(requestsTo('DELETE', '/api/admin/sets/set-1')).toHaveLength(1)
  })

  it("shows its session's page once it's deleted when it wasn't opened from the list, e.g. from that page", async () => {
    mockFetch({ ...PAGES, 'DELETE /api/admin/sets/set-1': { ok: true, session: { ...ONDES, sets: ONDES.sets.slice(1) } } })
    renderAt('/admin/sets/set-1')

    await title('ONDES TAKEOVER : Aurore et Brume')
    vi.spyOn(window, 'confirm').mockReturnValueOnce(true)
    fireEvent.click(screen.getByRole('button', { name: 'supprimer le set' }))
    await waitFor(() => expect(path()).toBe('/admin/sessions/session-1'))
  })

  it("can't be changed by a resident when its session isn't theirs, but can when it is", async () => {
    const theirs = setsWithSession({ ...SOIREE, assignees: [{ id: 'resident-id', email: 'resident@example.com' }] })[0]
    mockFetch({ ...PAGES, '/api/admin/me': loggedInAs('resident'), '/api/admin/sets/set-6': { ok: true, set: theirs } })
    const { unmount } = renderAt('/admin/sets/set-1')

    await title('ONDES TAKEOVER : Aurore et Brume')
    const why = 'Les résidents ne peuvent modifier que les sessions qui leur sont attribuées.'
    for (const button of [...statuses().getAllByRole('button'), ...['déplacer', 'modifier', 'supprimer le set'].map((name) => screen.getByRole('button', { name }))]) {
      expectUnavailable(button, why)
    }
    unmount()

    renderAt('/admin/sets/set-6')
    await title('SOIRÉE : Brume')
    for (const name of ['déplacer', 'modifier', 'supprimer le set']) expectUsable(screen.getByRole('button', { name }))
  })

  it('says when it could not be loaded', async () => {
    mockFetch({ ...LOGGED_IN, '/api/admin/sets/set-9': { ok: false, error: 'No such set' } })
    renderAt('/admin/sets/set-9')

    expect(await screen.findByRole('alert')).toHaveTextContent("Le set n'a pas pu être chargé : No such set")
    expect(screen.getByRole('link', { name: '← sets' })).toHaveAttribute('href', '/admin/sets')
  })
})

describe('Moving a set to another session, from its page', () => {
  const MOVE_PAGES = { ...PAGES, '/api/admin/sessions': MOVE_SESSIONS }
  const picker = () => screen.getByRole('combobox', { name: 'Session' })
  // What each option the open field shows says: a session's title and day, then its times.
  const options = () => screen.queryAllByRole('option').map((option) => spaced(option.textContent))

  // Opens the page of the set whose id is `id`, then the panel that moves it, once its sessions are loaded.
  async function openPanel(id: string) {
    renderAt(`/admin/sets/${id}`)
    fireEvent.click(await screen.findByRole('button', { name: 'déplacer' }))
    await waitFor(() => expect(picker()).toHaveAttribute('placeholder', 'choisir une session…'))
  }

  it('only offers a resident their own sessions', async () => {
    const mine = (session: Session): Session => ({ ...session, assignees: [{ id: 'resident-id', email: 'resident@example.com' }] })
    mockFetch({
      ...MOVE_PAGES,
      '/api/admin/me': loggedInAs('resident'),
      '/api/admin/sets/set-1': { ok: true, set: setsWithSession(mine(ONDES))[0] },
      '/api/admin/sessions': { ok: true, total: 5, sessions: [UNDATED, mine(NEXT), mine(ONDES), SOIREE, CANCELLED] },
    })
    await openPanel('set-1')

    fireEvent.click(picker())
    expect(options()).toEqual(['SOIRÉE SUIVANTE, sam. 21 nov. 202621 h – 22 h'])
  })

  it("offers the other sessions, the planned ones first, searched as the list is, and can't move the set until one is picked", async () => {
    mockFetch(MOVE_PAGES)
    await openPanel('set-1')

    expect(moveButton()).toHaveAttribute('aria-disabled', 'true')
    expect(moveButton()).toHaveAccessibleDescription("Choisissez d'abord une session.")
    // The planned ones in the order of the list of sessions' default view, then the others, in the order of its « toutes »
    // view, with their status.
    fireEvent.click(picker())
    expect(options()).toEqual([
      'SOIRÉE SUIVANTE, sam. 21 nov. 202621 h – 22 h',
      'GUEST MIXES, date à déterminer3 h 00 min',
      'SOIRÉE, ven. 2 oct. 202620 h – 21 h · jouée',
      'LIVE PERFORMANCE, lun. 31 août 202620 h – 21 h · annulée',
    ])
    fireEvent.change(picker(), { target: { value: 'samedi' } })
    expect(options()).toEqual(['SOIRÉE SUIVANTE, sam. 21 nov. 202621 h – 22 h'])
    fireEvent.mouseDown(screen.getByRole('option', { name: /^SOIRÉE SUIVANTE/ }))
    expect(moveButton()).not.toHaveAttribute('aria-disabled')
  })

  it("can't move the set while what's typed isn't picked, which the field says", async () => {
    mockFetch(MOVE_PAGES)
    await openPanel('set-1')

    fireEvent.change(picker(), { target: { value: 'samedi' } })
    fireEvent.keyDown(picker(), { key: 'Enter' })
    fireEvent.change(picker(), { target: { value: 'zz' } })
    fireEvent.blur(picker())
    expect(screen.getByText('Choisissez une session dans la liste.', { selector: '.admin-field-error' })).toBeInTheDocument()
    expectUnavailable(moveButton(), 'Choisissez une session dans la liste.')
    fireEvent.click(moveButton())
    expect(requestsTo('PUT', '/api/admin/sets/set-1/session')).toEqual([])
  })

  it("can't move a set that isn't cancelled to a cancelled session, which it says, but can to a played one", async () => {
    mockFetch(MOVE_PAGES)
    await openPanel('set-2')

    fireEvent.click(picker())
    fireEvent.mouseDown(screen.getByRole('option', { name: /^LIVE PERFORMANCE/ }))
    expect(moveButton()).toHaveAttribute('aria-disabled', 'true')
    expect(moveButton()).toHaveAccessibleDescription('La session est annulée\u00a0: on ne peut pas y déplacer le set.')
    fireEvent.click(moveButton())
    expect(requestsTo('PUT', '/api/admin/sets/set-2/session')).toHaveLength(0)
    // A session that's played can be picked.
    fireEvent.click(picker())
    fireEvent.mouseDown(screen.getByRole('option', { name: /^SOIRÉE,/ }))
    expect(moveButton()).not.toHaveAttribute('aria-disabled')
  })

  it('moves a cancelled set to a cancelled session, and says why the server refused, in the panel, which stays open', async () => {
    mockFetch({ ...MOVE_PAGES, 'PUT /api/admin/sets/set-3/session': { ok: false, error: 'This session is cancelled', session: CANCELLED, set: null } })
    await openPanel('set-3')

    fireEvent.click(picker())
    fireEvent.mouseDown(screen.getByRole('option', { name: /^LIVE PERFORMANCE/ }))
    expect(moveButton()).not.toHaveAttribute('aria-disabled')
    fireEvent.click(moveButton())
    // Naming the session in the way, linked.
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/^Le set « Set » n'a pas pu être déplacé dans une autre session : This session is cancelled \(LIVE PERFORMANCE, lun\. 31 août 2026\)$/)
    expect(within(alert).getByRole('link')).toHaveAttribute('href', '/admin/sessions/session-4')
    expect(screen.getByRole('heading', { level: 3, name: 'Déplacer le set' })).toBeInTheDocument()
  })

  it("says when the sessions can't be loaded", async () => {
    mockFetch({ ...MOVE_PAGES, '/api/admin/sessions': { ok: false, error: 'Boom' } })
    renderAt('/admin/sets/set-2')

    fireEvent.click(await screen.findByRole('button', { name: 'déplacer' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Les sessions n'ont pas pu être chargées : Boom"))
    fireEvent.click(picker())
    expect(options()).toEqual([])
  })
})

describe('Going through the list from a set’s page', () => {
  const position = () => screen.findByText(/^\d+ \/ \d+$/)
  const href = (name: string) => screen.getByRole('link', { name }).getAttribute('href')

  it('is where the links of the list lead, which keep its status, even for the default view, its search and its order', async () => {
    mockFetch(PAGES)
    renderAt('/admin/sets')

    expect(await screen.findByRole('link', { name: named('sam. 14 nov. 2026') })).toHaveAttribute('href', '/admin/sets/set-1?status=planned')
    fireEvent.change(screen.getByRole('searchbox', { name: 'Rechercher' }), { target: { value: 'brume' } })
    fireEvent.click(screen.getByRole('button', { name: 'Session' }))
    await waitFor(() =>
      expect(screen.getByRole('link', { name: 'date à déterminer' })).toHaveAttribute('href', '/admin/sets/set-4?status=planned&search=brume&sort=session&order=asc'),
    )
  })

  it('goes from one set to the next, through the sets of a session in their order, keeping the list’s parameters', async () => {
    mockFetch(PAGES)
    renderAt('/admin/sets/set-2?status=all')

    await title('ONDES TAKEOVER : Cyan')
    expect(await position()).toHaveTextContent('4 / 7')
    expect(href('← précédente')).toBe('/admin/sets/set-1?status=all')
    expect(href('suivante →')).toBe('/admin/sets/set-3?status=all')
    expect(href('← sets')).toBe('/admin/sets?status=all')

    fireEvent.click(screen.getByRole('link', { name: 'suivante →' }))
    await title('ONDES TAKEOVER')
    expect(path()).toBe('/admin/sets/set-3?status=all')
    expect(await position()).toHaveTextContent('5 / 7')
    await waitFor(() => expect(screen.getByRole('link', { name: 'suivante →' })).toHaveFocus())
  })

  it('has nothing to go through without the list’s status, e.g. from an artist’s page, and says when the list could not be loaded', async () => {
    mockFetch(PAGES)
    const { unmount } = renderAt('/admin/sets/set-2')

    await title('ONDES TAKEOVER : Cyan')
    expect(href('← sets')).toBe('/admin/sets')
    expect(screen.queryByRole('link', { name: /précédente|suivante/ })).not.toBeInTheDocument()
    unmount()

    mockFetch({ ...PAGES, '/api/admin/sets': { ok: false, error: 'Boom' } })
    renderAt('/admin/sets/set-2?status=all')
    expect(await screen.findByRole('alert')).toHaveTextContent("La liste des sets n'a pas pu être chargée : Boom")
  })
})
