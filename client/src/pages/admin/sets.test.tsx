import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, useLocation } from 'react-router'
import App from '../../app'
import type { Artist } from '../../artist-profile'
import { setsWithSession } from '../../session-fields'
import type { Session, SetWithSession } from '../../session-fields'
import { withStatus as answeredWith, dayInput, expectBetween, expectBusy, expectUnavailable, expectUsable, held, jsonBody, lineUnder, loggedInAs, mockFetch, named, requestsTo, shownTime, spaced, timeField, trackScrolling, typeTime, visibleText } from '../../test-utils'
import { APPLICATIONS, APPLICATIONS_LIST, ARTISTS, AURORE, BROADCAST, BRUME, CYAN, CYAN_SET, SESSION, SET, SET_PAGE, TRACKED, applicationPicker, applicationValue, duration, durationValues, foldedGenres, greyedOutOptions, options, pasteLink, performance, pick, recordingField, recordingShown, studioSet, unavailableOptions, withStatus } from './sessions-test-data'

// The admin pages load on demand (see AdminPage in shell.tsx): load them up front, so that no test waits for them.
beforeAll(() => import('./admin-pages'))

const LOGGED_IN = { '/api/admin/me': loggedInAs('admin') }

// The tracks that a set's page lists.
const tracks = () => Array.from(document.querySelectorAll('.admin-tracklist > li'), (item) => item.textContent)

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
      tracklist: ['Aurore - Aube', 'ID - ID', 'ID - ID'],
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
const list = (sets: SetWithSession[]) => ({ ...LOGGED_IN, '/api/admin/sets': { ok: true, total: sets.length, sets } })
// The list of `sets`, and each one's page.
const pages = (sets: SetWithSession[]) => ({ ...list(sets), ...Object.fromEntries(sets.map((set) => [`/api/admin/sets/${set.id}`, { ok: true, set }])) })
const LIST = list(SETS)
const PAGES = pages(SETS)
// The same, with the staff picks, the ℗picks, among them: a planned set, a played one, and a cancelled one.
const PICKED = ['set-1', 'set-2', 'set-7']
const PICKED_SETS = SETS.map((set) =>
  PICKED.includes(set.id) ? { ...set, staffPick: true, staffPickUpdatedBy: 'staff@example.com', staffPickUpdatedAt: '2026-11-16T16:00:00.000Z' } : set,
)
const PICKED_PAGES = pages(PICKED_SETS)
// The same, with unlisted sets among them: a played ℗pick, and another played set.
const UNLISTED_PAGES = pages(PICKED_SETS.map((set) => (['set-2', 'set-6'].includes(set.id) ? { ...set, unlisted: true } : set)))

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
// The list's toggle of ℗picks, named with its count.
const picksToggle = () => screen.getByRole('button', { name: /^℗picks \(\d+\)$/ })
// Its toggle of the unlisted sets.
const unlistedToggle = () => screen.getByRole('button', { name: /^unlistés \(\d+\)$/ })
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
    // The ℗picks' toggle counts what the search finds with the status.
    expect(picksToggle()).toHaveTextContent('℗picks (0)')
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

describe('The ℗picks, in the list of sets', () => {
  it('marks each one on its cover, which screen readers skip, and so reads it with its day', async () => {
    mockFetch(PICKED_PAGES)
    renderAt('/admin/sets?status=all')

    await waitFor(() => expect(screen.getByRole('table')).toBeInTheDocument())
    const [picked, other] = screen.getAllByRole('row').filter((row) => within(row).queryByRole('link', { name: named(/^sam\. 14 nov\. 2026/) }))
    // A drawing over the cover, rather than text, which screen readers skip.
    const badge = picked.querySelector('.admin-cover-frame > svg.admin-staff-pick-badge')
    expect(badge).toBeInTheDocument()
    expect(badge?.previousElementSibling).toBe(picked.querySelector('img.admin-cover'))
    expect(badge).toHaveAttribute('aria-hidden', 'true')
    expect(badge).toHaveTextContent('')
    expect(picked.querySelector('img.admin-cover')).toHaveAttribute('alt', '')
    expect(within(picked).getByRole('link', { name: named('sam. 14 nov. 2026, ℗pick') })).toHaveAttribute('href', '/admin/sets/set-1?status=all')
    expect(within(picked).getByText(', ℗pick')).toHaveClass('visually-hidden')
    // Even without a cover.
    expect(other.querySelector('.admin-cover-frame > svg.admin-staff-pick-badge')?.previousElementSibling).toHaveClass('admin-cover')
    // The others have none.
    const undated = screen.getAllByRole('row').find((row) => within(row).queryByRole('link', { name: 'date à déterminer' }))!
    expect(undated.querySelector('.admin-staff-pick-badge')).not.toBeInTheDocument()
  })

  it('shows only them while their toggle is on, whatever their status, which their links keep, the toggle and the status buttons each counting what the search and the other find', async () => {
    mockFetch(PICKED_PAGES)
    renderAt('/admin/sets?status=all')
    await waitFor(() => expect(screen.getByRole('table')).toBeInTheDocument())
    // A single button, off, on the status buttons' row, but not among them.
    expect(picksToggle()).toHaveTextContent('℗picks (3)')
    expect(picksToggle()).toHaveAttribute('aria-pressed', 'false')
    expect(picksToggle().closest('.admin-filter-row')).toBe(screen.getByRole('group', { name: 'Statut' }).parentElement)
    expect(screen.getByRole('group', { name: 'Statut' })).not.toContainElement(picksToggle())

    fireEvent.click(picksToggle())
    expect(path()).toBe('/admin/sets?status=all&staffPick=true')
    expect(picksToggle()).toHaveAttribute('aria-pressed', 'true')
    expect(listed()).toEqual(['sam. 14 nov. 2026, ℗pick Aurore, Brume', 'sam. 14 nov. 2026, ℗pick Cyan', 'lun. 31 août 2026, ℗pick Cyan'])
    expect(counts('Statut')).toEqual(['tous (3)', 'planifiés (1)', 'joués (1)', 'annulés (1)'])
    expect(screen.getByRole('link', { name: named('lun. 31 août 2026, ℗pick') })).toHaveAttribute('href', '/admin/sets/set-7?status=all&staffPick=true')

    fireEvent.click(within(screen.getByRole('group', { name: 'Statut' })).getByRole('button', { name: /^planifiés/ }))
    expect(path()).toBe('/admin/sets?status=planned&staffPick=true')
    expect(listed()).toEqual(['sam. 14 nov. 2026, ℗pick Aurore, Brume'])
    expect(picksToggle()).toHaveTextContent('℗picks (1)')
    await expectSearch('cyan', [])
    expect(picksToggle()).toHaveTextContent('℗picks (0)')
    expect(counts('Statut')).toEqual(['tous (2)', 'planifiés (0)', 'joués (1)', 'annulés (1)'])

    // Turned off, it leaves the address.
    fireEvent.click(picksToggle())
    expect(path()).toBe('/admin/sets?status=planned&search=cyan')
    expect(picksToggle()).toHaveAttribute('aria-pressed', 'false')
    expect(listed()).toEqual(['date à déterminer Cyan'])
  })

  it('says when no set is both a ℗pick and of the status picked', async () => {
    // Only a planned one.
    mockFetch(list(SETS.map((set) => (set.id === 'set-1' ? { ...set, staffPick: true } : set))))
    renderAt('/admin/sets?status=done&staffPick=true')

    expect(await screen.findByText('Aucun set ne correspond à ces filtres.')).toBeInTheDocument()
  })
})

describe('The unlisted sets, in the list of sets', () => {
  it('have a label under their day, which is not part of its link', async () => {
    mockFetch(UNLISTED_PAGES)
    renderAt('/admin/sets?status=all')

    await waitFor(() => expect(screen.getByRole('table')).toBeInTheDocument())
    const labels = screen.getAllByText('unlisté')
    expect(labels.map((label) => label.previousElementSibling)).toEqual([
      screen.getAllByRole('link', { name: named('sam. 14 nov. 2026, ℗pick') })[1],
      screen.getByRole('link', { name: named('ven. 2 oct. 2026') }),
    ])
  })

  it('are the only ones shown while their toggle is on, which their links keep, each filter counting what the search and the others find', async () => {
    mockFetch(UNLISTED_PAGES)
    renderAt('/admin/sets?status=all')
    await waitFor(() => expect(screen.getByRole('table')).toBeInTheDocument())
    expect(unlistedToggle()).toHaveTextContent('unlistés (2)')
    expect(unlistedToggle()).toHaveAttribute('aria-pressed', 'false')
    // Right after the ℗picks'.
    expect(unlistedToggle().closest('.admin-filter-row')).toBe(picksToggle().closest('.admin-filter-row'))
    expect(picksToggle().compareDocumentPosition(unlistedToggle())).toBe(Node.DOCUMENT_POSITION_FOLLOWING)

    fireEvent.click(unlistedToggle())
    expect(path()).toBe('/admin/sets?status=all&unlisted=true')
    expect(unlistedToggle()).toHaveAttribute('aria-pressed', 'true')
    expect(rows()).toHaveLength(2)
    expect(counts('Statut')).toEqual(['tous (2)', 'planifiés (0)', 'joués (2)', 'annulés (0)'])
    expect(picksToggle()).toHaveTextContent('℗picks (1)')
    expect(screen.getByRole('link', { name: named('ven. 2 oct. 2026') })).toHaveAttribute('href', '/admin/sets/set-6?status=all&unlisted=true')

    // Along with the ℗picks', only the sets that are both.
    fireEvent.click(picksToggle())
    expect(path()).toBe('/admin/sets?status=all&unlisted=true&staffPick=true')
    expect(rows()).toHaveLength(1)
    expect(unlistedToggle()).toHaveTextContent('unlistés (1)')
    expect(counts('Statut')).toEqual(['tous (1)', 'planifiés (0)', 'joués (1)', 'annulés (0)'])

    fireEvent.click(unlistedToggle())
    expect(path()).toBe('/admin/sets?status=all&staffPick=true')
    expect(rows()).toHaveLength(3)
  })

  it('say when none has the status picked', async () => {
    mockFetch(UNLISTED_PAGES)
    renderAt('/admin/sets?unlisted=true')

    expect(await screen.findByText('Aucun set ne correspond à ces filtres.')).toBeInTheDocument()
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

  it('says why a status could not be changed, under its row, or above the list while the set is not listed, naming the set, which keeps its status', async () => {
    const scrolledTo = trackScrolling()
    mockFetch({ ...LIST, 'PUT /api/admin/sets/set-6/status': { ok: false, error: 'A rejected application has no set or session that is planned or done' } })
    renderAt('/admin/sets?status=all')

    const changed = await select('Set de Brume, SOIRÉE, ven. 2 oct. 2026')
    fireEvent.change(changed, { target: { value: 'planned' } })
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /^Le statut de « Set de Brume, SOIRÉE, ven\. 2 oct\. 2026 » n'a pas pu être changé : A rejected application/,
    )
    await waitFor(() => expect(changed).toBeEnabled())
    expect(changed).toHaveValue('done')
    expect(lineUnder(changed)).toContainElement(screen.getByRole('alert'))
    expect(lineUnder(changed)).toHaveClass('admin-status-done')
    expect(scrolledTo).toEqual([lineUnder(changed)!.querySelector('td > div')])

    fireEvent.click(within(screen.getByRole('group', { name: 'Statut' })).getByRole('button', { name: /^planifiés/ }))
    expect(changed).not.toBeInTheDocument()
    expectBetween(screen.getByRole('alert'), screen.getByRole('group', { name: 'Statut' }), screen.getByRole('table'))
  })

  it("greys out « annulé », and only that, in the dropdown of a set with a live planned on YouTube", async () => {
    const sets = setsWithSession({ ...UNDATED, sets: UNDATED.sets.map((set, i) => (i === 0 ? { ...set, youtubeBroadcast: BROADCAST } : set)) })
    mockFetch({ ...LIST, '/api/admin/sets': { ok: true, total: sets.length, sets } })
    renderAt('/admin/sets')
    expect(greyedOutOptions(await select('Set de Brume, GUEST MIXES, date à déterminer'))).toEqual(['annulé'])
    expect(greyedOutOptions(await select('Set de Cyan, GUEST MIXES, date à déterminer'))).toEqual([])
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
  const staffPick = () => screen.getByRole('button', { name: '℗pick' })
  const unlisted = () => screen.getByRole('button', { name: 'unlisté' })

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
      Tracklist: 'Aurore - AubeID - IDID - ID',
    })
    const record = within(screen.getByLabelText('Set', { selector: 'dl' }))
    expect(tracks()).toEqual(['Aurore - Aube', 'ID - ID', 'ID - ID'])
    expect(record.getByRole('img', { name: named('Pochette de Set de Aurore et Brume, ONDES TAKEOVER, sam. 14 nov. 2026') })).toHaveAttribute('src', COVER)
    expect(record.getByRole('link', { name: 'Brume, reçue le 1 septembre 2026' })).toHaveAttribute('href', '/admin/candidatures/application-1')
    expect(screen.getByText(/^Le set sera supprimé/)).toHaveTextContent('Le set sera supprimé pour de bon. Ses artistes et sa candidature restent.')
  })

  it('shows "-" for what a set without performers, links or applications leaves out', async () => {
    mockFetch(PAGES)
    renderAt('/admin/sets/set-3')

    await title('ONDES TAKEOVER')
    expect(details()).toMatchObject({ Artistes: '-', Prestation: '-', SoundCloud: '-', YouTube: '- créer le direct', 'Décalage de la vidéo': '-', Pochette: '-', Candidatures: '-', Tracklist: '-' })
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

  it('makes it a ℗pick, or not, under its status, whatever its status, saying who changed that last, and why when it can’t', async () => {
    const answer = held()
    const picked = { ...ONDES.sets[0], staffPick: true, staffPickUpdatedBy: 'admin@example.com', staffPickUpdatedAt: '2026-11-16T16:00:00.000Z' }
    mockFetch({
      ...PAGES,
      '/api/admin/sets/set-2': { ok: true, set: PICKED_SETS.find((set) => set.id === 'set-2') },
      'PUT /api/admin/sets/set-1/staff-pick': answer.body,
      'PUT /api/admin/sets/set-2/staff-pick': { ok: false, error: 'Boom' },
    })
    const { unmount } = renderAt('/admin/sets/set-1')

    await title('ONDES TAKEOVER : Aurore et Brume')
    // A single toggle button, off.
    expect(staffPick()).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByText(/^℗pick changé/)).not.toBeInTheDocument()
    // Right under the status.
    expect(screen.getByRole('group', { name: 'Statut' }).nextElementSibling).toContainElement(staffPick())

    const confirm = vi.spyOn(window, 'confirm')
    fireEvent.click(staffPick())
    // It and the status's buttons are locked while it's saved.
    expectBusy(staffPick())
    expectBusy(statuses().getByRole('button', { name: 'joué' }))
    await answer.answer({ ok: true, session: { ...ONDES, sets: [picked, ...ONDES.sets.slice(1)] } })
    expect(staffPick()).toHaveAttribute('aria-pressed', 'true')
    expect(confirm).not.toHaveBeenCalled()
    expect(jsonBody(requestsTo('PUT', '/api/admin/sets/set-1/staff-pick')[0])).toEqual({ staffPick: true })
    expect(screen.getByText(/^℗pick changé par/)).toHaveTextContent(/^℗pick changé par admin@example\.com le 16 novembre 2026/)
    // Not a change to the set.
    expect(screen.getByText(/^Modifié par/)).toHaveTextContent(/^Modifié par other@example\.com/)
    unmount()

    // A played ℗pick, which the toggle turns off, and which says why it couldn't be under it.
    renderAt('/admin/sets/set-2')
    await title('ONDES TAKEOVER : Cyan')
    expect(staffPick()).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(staffPick())
    expect(await screen.findByRole('alert')).toHaveTextContent("Le ℗pick n'a pas pu être changé : Boom")
    expect(jsonBody(requestsTo('PUT', '/api/admin/sets/set-2/staff-pick')[0])).toEqual({ staffPick: false })
    expect(staffPick()).toHaveAttribute('aria-pressed', 'true')
  })

  it("can't be made a ℗pick without both its links, whatever its status, but can still be un-picked", async () => {
    const LINKS = { soundcloudTrack: ONDES.sets[0].soundcloudTrack, youtubeVideo: ONDES.sets[0].youtubeVideo }
    const why = 'Il faut une piste SoundCloud et une vidéo YouTube pour faire du set un ℗pick.'
    const cancelled = SETS.find((set) => set.id === 'set-7')!
    for (const [set, reason] of [
      [{ ...cancelled, ...LINKS }, null],
      [{ ...cancelled, ...LINKS, soundcloudTrack: null }, why],
      [{ ...cancelled, ...LINKS, youtubeVideo: null }, why],
      [{ ...cancelled, staffPick: true }, null],
    ] as const) {
      mockFetch({ ...PAGES, '/api/admin/sets/set-7': { ok: true, set } })
      const { unmount } = renderAt('/admin/sets/set-7')
      await title('LIVE PERFORMANCE : Cyan')
      if (reason) expectUnavailable(staffPick(), reason)
      else expectUsable(staffPick())
      unmount()
    }
  })

  it('unlists it, once confirmed, or lists it again, without confirming, whatever its links, saying who changed that last, and why when it can’t', async () => {
    const answer = held()
    const changed = (unlisted: boolean): SetWithSession => ({ ...PICKED_SETS.find((set) => set.id === 'set-6')!, unlisted, unlistedUpdatedBy: 'admin@example.com', unlistedUpdatedAt: '2026-11-16T16:00:00.000Z' })
    mockFetch({ ...PAGES, 'PUT /api/admin/sets/set-6/unlisted': answer.body })
    const { unmount } = renderAt('/admin/sets/set-6')

    await title('SOIRÉE : Brume')
    expect(unlisted()).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByText(/^Visibilité sur le site/)).not.toBeInTheDocument()
    expectBetween(unlisted(), staffPick(), screen.getByRole('heading', { name: 'Session' }))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    fireEvent.click(unlisted())
    expect(confirm).toHaveBeenLastCalledWith("Unlister ce set\u00a0? Il n'apparaîtra plus publiquement sur le site, mais restera sur SoundCloud et YouTube.")
    expect(requestsTo('PUT', '/api/admin/sets/set-6/unlisted')).toHaveLength(0)
    fireEvent.click(unlisted())
    for (const button of [unlisted(), statuses().getByRole('button', { name: 'planifié' })]) expectBusy(button)
    await answer.answer({ ok: true, session: { ...SOIREE, sets: [changed(true)] } })
    expect(unlisted()).toHaveAttribute('aria-pressed', 'true')
    expect(jsonBody(requestsTo('PUT', '/api/admin/sets/set-6/unlisted')[0])).toEqual({ unlisted: true })
    expect(screen.getByText(/^Visibilité sur le site/)).toHaveTextContent(/^Visibilité sur le site changée par admin@example\.com le 16 novembre 2026/)
    // Not a change to the set.
    expect(screen.queryByText(/^Modifié par/)).not.toBeInTheDocument()
    unmount()

    mockFetch({ ...PAGES, '/api/admin/sets/set-6': { ok: true, set: changed(true) }, 'PUT /api/admin/sets/set-6/unlisted': { ok: false, error: 'Boom' } })
    renderAt('/admin/sets/set-6')
    await title('SOIRÉE : Brume')
    fireEvent.click(unlisted())
    expect(await screen.findByRole('alert')).toHaveTextContent("La visibilité sur le site n'a pas pu être changée : Boom")
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(jsonBody(requestsTo('PUT', '/api/admin/sets/set-6/unlisted')[0])).toEqual({ unlisted: false })
    expect(unlisted()).toHaveAttribute('aria-pressed', 'true')
  })

  it("can't un-cancel the set of a cancelled session", async () => {
    mockFetch(PAGES)
    renderAt('/admin/sets/set-7')

    await title('LIVE PERFORMANCE : Cyan')
    for (const name of ['planifié', 'joué']) expectUnavailable(statuses().getByRole('button', { name }), 'La session est annulée : on ne peut pas rétablir le set.')
    expectUsable(screen.getByRole('button', { name: 'modifier' }))
  })

  it('changes the set in a form in place of its details, starting from the set, sending only what changed, then warns when its session’s sets add up to more than it', async () => {
    const longer = { ...ONDES.sets[1], durationMinutes: 210, updatedBy: 'admin@example.com', updatedAt: '2026-11-15T04:00:00.000Z' }
    mockFetch({
      ...PAGES,
      ...FORM,
      'PATCH /api/admin/sets/set-2': { ok: true, session: { ...ONDES, sets: [ONDES.sets[0], longer, ONDES.sets[2]] } },
    })
    renderAt('/admin/sets/set-2')

    await title('ONDES TAKEOVER : Cyan')
    // Saved without changes, it sends nothing, and only closes, the focus back on « modifier ».
    fireEvent.click(screen.getByRole('button', { name: 'modifier' }))
    fireEvent.click(await screen.findByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'modifier' })).toHaveFocus())
    expect(requestsTo('PATCH', '/api/admin/sets/set-2')).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: 'modifier' }))
    expect(await screen.findByRole('heading', { level: 3, name: 'Set de Cyan' })).toBeInTheDocument()
    expect(screen.queryByRole('term')).not.toBeInTheDocument()
    expect(durationValues()).toEqual(['1', '30'])
    expect(screen.getByLabelText('Performance Live')).toBeChecked()
    expect(screen.getByLabelText('Autre')).toHaveValue('Synthé')
    expect(foldedGenres()).toBe('ambient')
    fireEvent.change(duration().getByLabelText('heures'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    // Even though the sets then add up to more than the session.
    await waitFor(() => expect(screen.getByRole('button', { name: 'modifier' })).toHaveFocus())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(jsonBody(requestsTo('PATCH', '/api/admin/sets/set-2')[0])).toEqual({ durationMinutes: 210 })
    expect(details().Durée).toBe('3 h 30')
    const warning = screen.getByText(/^⚠/)
    expect(spaced(warning.textContent)).toBe('⚠︎ Les sets de ONDES TAKEOVER, sam. 14 nov. 2026 durent 5 h 30, plus que la session (4 h).')
    expect(within(warning).getByRole('link')).toHaveAttribute('href', '/admin/sessions/session-1')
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
    for (const button of [...statuses().getAllByRole('button'), unlisted(), ...['déplacer', 'modifier', 'supprimer le set'].map((name) => screen.getByRole('button', { name }))]) {
      expectUnavailable(button, why)
    }
    // Nor can they choose the ℗picks.
    expectUnavailable(staffPick(), 'Les résidents ne peuvent pas choisir les ℗picks.')
    unmount()

    renderAt('/admin/sets/set-6')
    await title('SOIRÉE : Brume')
    for (const name of ['unlisté', 'déplacer', 'modifier', 'supprimer le set']) expectUsable(screen.getByRole('button', { name }))
    // Not even among the sets of their own sessions.
    expectUnavailable(staffPick(), 'Les résidents ne peuvent pas choisir les ℗picks.')
  })

  it('says when it could not be loaded', async () => {
    mockFetch({ ...LOGGED_IN, '/api/admin/sets/set-9': { ok: false, error: 'No such set' } })
    renderAt('/admin/sets/set-9')

    expect(await screen.findByRole('alert')).toHaveTextContent("Le set n'a pas pu être chargé : No such set")
    expect(screen.getByRole('link', { name: '← sets' })).toHaveAttribute('href', '/admin/sets')
  })
})

describe("Creating a set's live on YouTube, from its page", () => {
  const DRAFT = { ok: true, title: 'BRUME | parking.radio | 2026.11.21', description: 'BRUME\n\nPARKING', start: '2026-11-21T22:00:00-05:00', latency: 'normal', dvr: true, withoutLinks: [] }
  const DRAFT_URL = '/api/admin/sets/set-8/youtube-broadcast/draft'
  const CREATE = 'POST /api/admin/sets/set-8/youtube-broadcast'
  const DELETE_URL = `/api/admin/sets/set-8/youtube-broadcast/${BROADCAST.id}`
  const DELETE = `DELETE ${DELETE_URL}`
  // Another video, which someone gave the set meanwhile.
  const VIDEO = { id: 'dQw4w9WgXcQ', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }
  // NEXT, whose set, set-8, has these fields, and that set's page.
  const next = (fields: Partial<Session['sets'][number]> = {}): Session => ({ ...NEXT, sets: [{ ...NEXT.sets[0], ...fields }] })
  const page = (session = next()) => ({ ...LOGGED_IN, [DRAFT_URL]: DRAFT, '/api/admin/sets/set-8': { ok: true, set: setsWithSession(session)[0] } })
  const createButton = () => screen.getByRole('button', { name: 'créer le direct' })
  const panel = () => screen.queryByRole('form', { name: 'Créer le direct sur YouTube' })
  const liveLink = () => screen.findByRole('link', { name: BROADCAST.url })

  // Opens set-8's page, then the panel, once its text is there.
  async function openPanel(answers: Parameters<typeof mockFetch>[0] = {}) {
    mockFetch({ ...page(), ...answers })
    renderAt('/admin/sets/set-8')
    await title('SOIRÉE SUIVANTE : Brume')
    fireEvent.click(createButton())
    await screen.findByLabelText('Titre')
  }

  it('creates it with the text the server suggests, once changed, then links to it, with the focus', async () => {
    await openPanel({ [CREATE]: { ok: true, session: next({ youtubeBroadcast: BROADCAST }) } })
    expect(screen.getByLabelText('Titre')).toHaveFocus()
    expect(screen.getByLabelText('Titre')).toHaveValue(DRAFT.title)
    expect(screen.getByLabelText('Description')).toHaveValue(DRAFT.description)

    fireEvent.change(screen.getByLabelText('Titre'), { target: { value: ' BRUME  LIVE ' } })
    fireEvent.click(createButton())

    expect(await liveLink()).toHaveFocus()
    expect(panel()).not.toBeInTheDocument()
    expect(jsonBody(requestsTo('POST', '/api/admin/sets/set-8/youtube-broadcast')[0])).toEqual({ title: 'BRUME LIVE', description: DRAFT.description, start: DRAFT.start, latency: 'normal', dvr: true })
    expect(screen.getByText(/^Pas encore commencé\. Dans OBS/)).toBeInTheDocument()
  })

  const sentStart = () => jsonBody(requestsTo('POST', '/api/admin/sets/set-8/youtube-broadcast')[0]).start

  it('is announced for when the server suggests, or for another time, in Québec time', async () => {
    await openPanel({ [CREATE]: { ok: true, session: next({ youtubeBroadcast: BROADCAST }) } })
    expect(dayInput('Début prévu')).toHaveValue('2026-11-21')
    expect(shownTime(timeField('Début prévu'))).toBe('22 h 00')
    expect(screen.getByRole('group', { name: 'Début prévu' })).toHaveAccessibleDescription(/^C'est l'heure annoncée sur YouTube\./)

    fireEvent.input(dayInput('Début prévu'), { target: { value: '2026-07-01' } })
    typeTime(timeField('Début prévu'), '21:30')
    fireEvent.click(createButton())
    expect(await liveLink()).toBeInTheDocument()
    expect(sentStart()).toBe('2026-07-01T21:30-04:00')
  })

  it('keeps the start that the server suggests when the clocks show that time twice, unless another one is typed', async () => {
    const answers = { [DRAFT_URL]: { ...DRAFT, start: '2026-11-01T01:30:00-05:00' }, [CREATE]: answeredWith(400, { ok: false, error: 'Boom' }) }
    await openPanel(answers)
    fireEvent.click(createButton())
    await screen.findByRole('alert')
    expect(sentStart()).toBe('2026-11-01T01:30:00-05:00')
    cleanup()

    await openPanel(answers)
    typeTime(timeField('Début prévu'), '01:15')
    fireEvent.click(createButton())
    await screen.findByRole('alert')
    expect(sentStart()).toBe('2026-11-01T01:15-04:00')
  })

  it("says what's wrong with its start, sending nothing, but only that it's missing once it's sent", async () => {
    await openPanel()
    const day = dayInput('Début prévu')
    act(() => day.focus())
    fireEvent.input(day, { target: { value: '' } })
    act(() => screen.getByLabelText('Description').focus())
    expect(screen.queryByText('Choisissez la date de début.')).not.toBeInTheDocument()
    fireEvent.click(createButton())
    expect(screen.getByText('Choisissez la date de début.')).toBeInTheDocument()
    expect(day).toHaveFocus()

    fireEvent.input(day, { target: { value: '2026-03-08' } })
    typeTime(timeField('Début prévu'), '02:30')
    expect(screen.getByText("Cette heure n'existe pas cette nuit-là, au passage à l'heure d'été.")).toBeInTheDocument()
    fireEvent.click(createButton())
    expect(requestsTo('POST', '/api/admin/sets/set-8/youtube-broadcast')).toEqual([])
  })

  it("shows its settings folded, then lets them be chosen once they're unfolded, with the focus, and creates it with them", async () => {
    await openPanel({ [CREATE]: { ok: true, session: next({ youtubeBroadcast: BROADCAST }) } })
    const settings = screen.getByRole('group', { name: 'Réglages' })
    expect(settings).toHaveTextContent('Latence normale, DVR activé')
    expect(within(settings).queryByRole('radio')).not.toBeInTheDocument()

    fireEvent.click(within(settings).getByRole('button', { name: 'modifier les réglages' }))
    const latencies = within(within(settings).getByRole('radiogroup', { name: 'Latence' })).getAllByRole('radio')
    expect(latencies.map((radio) => radio.closest('label')!.textContent)).toEqual(['normale', 'faible', 'ultra-faible'])
    expect(latencies[0]).toBeChecked()
    expect(latencies[0]).toHaveFocus()
    fireEvent.click(latencies[2])
    fireEvent.click(within(settings).getByRole('checkbox', { name: 'Retour en arrière pendant le direct (DVR)', checked: true }))
    fireEvent.click(createButton())

    expect(await liveLink()).toBeInTheDocument()
    expect(jsonBody(requestsTo('POST', '/api/admin/sets/set-8/youtube-broadcast')[0])).toMatchObject({ latency: 'ultraLow', dvr: false })
  })

  it("says what's wrong with its text, sending nothing, and gives the focus back once it's cancelled", async () => {
    await openPanel({ [DRAFT_URL]: { ...DRAFT, title: 'B'.repeat(101), description: '<3' } })
    fireEvent.click(createButton())
    expect(screen.getByText('Le titre dépasse 100 caractères.')).toBeInTheDocument()
    expect(spaced(screen.getByText(/^YouTube n'accepte/).textContent)).toBe("YouTube n'accepte ni « < » ni « > ».")
    fireEvent.change(screen.getByLabelText('Titre'), { target: { value: ' ' } })
    expect(screen.getByText('Indiquez un titre.')).toBeInTheDocument()
    expect(requestsTo('POST', '/api/admin/sets/set-8/youtube-broadcast')).toEqual([])

    fireEvent.click(screen.getByRole('button', { name: 'annuler' }))
    expect(createButton()).toHaveFocus()
  })

  it("names who has no links, whom residents ask the team about, since they can't change profiles", async () => {
    const withoutLinks = ['Brume', 'Ondes']
    await openPanel({ [DRAFT_URL]: { ...DRAFT, withoutLinks } })
    const warning = () => spaced(screen.getByText(/Aucun lien/).textContent)
    expect(warning()).toMatch(/Aucun lien sur le site pour Brume et Ondes\. Ajoutez-les à leur profil, puis rouvrez ce formulaire\.$/)
    cleanup()

    const theirs = page({ ...next(), assignees: [{ id: 'resident-id', email: 'resident@example.com' }] })
    await openPanel({ ...theirs, '/api/admin/me': loggedInAs('resident'), [DRAFT_URL]: { ...DRAFT, withoutLinks: withoutLinks.slice(0, 1) } })
    expect(warning()).toMatch(/pour Brume\. Demandez à l'équipe de les ajouter à son profil, puis rouvrez ce formulaire\.$/)
  })

  // What the server answers when it created the live, but couldn't save it.
  const NOT_SAVED = answeredWith(503, { ok: false, error: "The broadcast was created on YouTube, but couldn't be saved on the set", youtubeBroadcast: BROADCAST })

  it.each([
    ['the answer was lost', undefined],
    ["the server couldn't tell that it was saved", NOT_SAVED],
    ['a first request had created it', answeredWith(409, { ok: false, error: 'This set already has a broadcast', session: null, set: null })],
  ])('shows the live that the set has all the same when creating it fails, rather than saying to delete it: %s', async (_, answer) => {
    await openPanel()
    mockFetch({ ...page(next({ youtubeBroadcast: BROADCAST })), ...(answer && { [CREATE]: answer }) })
    fireEvent.click(createButton())

    expect(await liveLink()).toHaveFocus()
    expect(panel()).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    // The panel is closed for good: it doesn't come back once the live is deleted.
    mockFetch({ ...page(), [DELETE]: { ok: true, session: next() } })
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    fireEvent.click(screen.getByRole('button', { name: 'supprimer le direct' }))
    await waitFor(() => expect(createButton()).toHaveFocus())
    expect(panel()).not.toBeInTheDocument()
  })

  it.each([
    ['was created, but not saved', NOT_SAVED, `Le direct a été créé sur YouTube, mais n'a pas pu être enregistré dans le set : ${BROADCAST.url}S'il n'est pas dans le set`],
    ['may have been created', answeredWith(503, { ok: false, error: 'Boom' }), "Le direct n'a pas pu être créé : BoomIl a peut-être été créé quand même"],
    ['may have been created, without an answer', undefined, 'Il a peut-être été créé quand même'],
  ])("still tells of a live that %s once the panel is closed, since the set was given a video meanwhile", async (_, answer, told) => {
    await openPanel()
    mockFetch({ ...page(next({ youtubeVideo: VIDEO })), ...(answer && { [CREATE]: answer }) })
    fireEvent.click(createButton())

    expect(await screen.findByRole('link', { name: VIDEO.url })).toHaveFocus()
    expect(panel()).not.toBeInTheDocument()
    expect(spaced(screen.getByRole('alert').textContent)).toContain(told)
  })

  it('keeps the rest of the page from changing the set, or closing the panel, until the live is created', async () => {
    const created = held()
    await openPanel({ [CREATE]: created.body })
    fireEvent.click(createButton())
    const buttons = () => ['déplacer', 'modifier', 'annulé', 'supprimer le set'].map((name) => screen.getByRole('button', { name }))
    await waitFor(() => buttons().forEach(expectBusy))
    fireEvent.click(screen.getByRole('button', { name: 'modifier' }))
    expect(panel()).toBeInTheDocument()

    await created.answer({ ok: true, session: next({ youtubeBroadcast: BROADCAST }) })
    expect(await liveLink()).toBeInTheDocument()
    // The others can't be used until the live is deleted.
    buttons().slice(0, 2).forEach(expectUsable)
  })

  it.each([
    ['no answer', undefined, true],
    ['a 503', answeredWith(503, { ok: false, error: 'Google cannot be reached' }), true],
    ['a 400', answeredWith(400, { ok: false, error: 'Google cannot be reached' }), false],
  ])('says why it failed when the set has none, and to look in YouTube Studio only when it could have been created: %s', async (_, answer, maybe) => {
    await openPanel(answer && { [CREATE]: answer })
    fireEvent.change(screen.getByLabelText('Titre'), { target: { value: 'BRUME LIVE' } })
    fireEvent.click(createButton())

    const alert = await screen.findByRole('alert')
    expect(spaced(alert.textContent)).toMatch(/^Le direct n'a pas pu être créé : /)
    expect(/attendez une minute, puis rechargez la page/.test(alert.textContent!)).toBe(maybe)
    expect(screen.getByLabelText('Titre')).toHaveValue('BRUME LIVE')
  })

  it("says why it can't be created", async () => {
    mockFetch(PAGES)
    renderAt('/admin/sets/set-6')
    await title('SOIRÉE : Brume')
    expectUnavailable(createButton(), 'Seul un set planifié peut avoir un direct.')
    cleanup()

    renderAt('/admin/sets/set-4')
    await title('GUEST MIXES : Brume')
    expectUnavailable(createButton(), "La session n'a pas de date.")
    cleanup()

    mockFetch({ ...PAGES, '/api/admin/me': loggedInAs('resident') })
    renderAt('/admin/sets/set-4')
    await title('GUEST MIXES : Brume')
    expectUnavailable(createButton(), 'Les résidents ne peuvent modifier que les sessions qui leur sont attribuées.')
  })

  it("says why its text can't be loaded", async () => {
    mockFetch({ ...page(), [DRAFT_URL]: { ok: false, error: 'The YouTube channel is not connected' } })
    renderAt('/admin/sets/set-8')
    await title('SOIRÉE SUIVANTE : Brume')
    fireEvent.click(createButton())
    expect(spaced((await screen.findByRole('alert')).textContent)).toBe("Le direct n'a pas pu être préparé : The YouTube channel is not connected")
  })

  it.each([
    // In the seconds its live was being created.
    ['cancelled', 'Le set est annulé, mais son direct est encore prévu sur YouTube : supprimez-le.'],
    // The site may only have been unable to read YouTube.
    ['done', "Le site n'a pas vu ce direct commencer. Vérifiez dans YouTube Studio s'il a eu lieu : si oui, choisissez sa vidéo avec « modifier », sinon, supprimez-le."],
  ] as const)("warns of the live of a set that's %s, which can be deleted", async (status, warning) => {
    mockFetch(page(next({ youtubeBroadcast: BROADCAST, status })))
    renderAt('/admin/sets/set-8')
    await liveLink()
    expect(spaced(screen.getByText(/YouTube.*supprimez-le\.$/).textContent)).toContain(warning)
    expect(screen.getByText(/YouTube.*supprimez-le\.$/)).toHaveClass('admin-warning')
    expectUsable(screen.getByRole('button', { name: 'supprimer le direct' }))
    expect(screen.queryByText(/Pas encore commencé/)).not.toBeInTheDocument()
  })

  it("deletes it, once confirmed, or says why it can't be", async () => {
    mockFetch({ ...page(next({ youtubeBroadcast: BROADCAST })), [DELETE]: { ok: false, error: 'Boom' } })
    renderAt('/admin/sets/set-8')
    await liveLink()
    const remove = () => fireEvent.click(screen.getByRole('button', { name: 'supprimer le direct' }))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    remove()
    expect(spaced(confirm.mock.lastCall![0]!)).toBe('Supprimer définitivement ce direct de YouTube ?')
    expect(requestsTo('DELETE', DELETE_URL)).toEqual([])

    confirm.mockReturnValue(true)
    remove()
    expect(spaced((await screen.findByRole('alert')).textContent)).toBe("Le direct n'a pas pu être supprimé : Boom")
    mockFetch({ ...page(), [DELETE]: { ok: true, session: next() } })
    remove()
    await waitFor(() => expect(createButton()).toHaveFocus())
  })

  const SET_HAD_CHANGED = "Le direct n'a pas été supprimé : le set avait changé. La page est maintenant à jour."
  const ANOTHER = { id: 'broadcast02', url: 'https://www.youtube.com/watch?v=broadcast02' }

  // Opens set-8's page, when it has a live, and `fields`, then deletes that live, confirming, once `answers` are the server's.
  async function deleteLive(answers: Parameters<typeof mockFetch>[0], fields: Parameters<typeof next>[0] = {}) {
    mockFetch(page(next({ youtubeBroadcast: BROADCAST, ...fields })))
    renderAt('/admin/sets/set-8')
    await liveLink()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    mockFetch(answers)
    const button = screen.getByRole('button', { name: 'supprimer le direct' })
    button.focus()
    fireEvent.click(button)
  }

  it.each([
    ['another live', { youtubeBroadcast: ANOTHER }, ANOTHER.url],
    // Whose id is the same, and which has no button to delete it.
    ['a video, which the live has become', { youtubeVideo: BROADCAST }, BROADCAST.url],
  ])("shows %s that the set has by the time its live is deleted, saying so, with the focus on its link", async (_, fields, url) => {
    await deleteLive({ ...page(next(fields)), [DELETE]: answeredWith(409, { ok: false, error: 'The set has another live by now', session: null, set: null }) })

    expect(spaced((await screen.findByRole('alert')).textContent)).toBe(SET_HAD_CHANGED)
    expect(screen.getByRole('link', { name: url })).toHaveFocus()
    expect(screen.queryAllByRole('button', { name: 'supprimer le direct' })).toHaveLength('youtubeBroadcast' in fields ? 1 : 0)
  })

  it("shows that the live is deleted when it is, though the answer was lost", async () => {
    await deleteLive(page())
    await waitFor(() => expect(createButton()).toHaveFocus())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('can be deleted beside a video too, which an older version of the server gave the set, saying nothing else of it', async () => {
    mockFetch({ ...page(next({ youtubeVideo: VIDEO, youtubeBroadcast: BROADCAST })), [DELETE]: { ok: true, session: next({ youtubeVideo: VIDEO }) } })
    renderAt('/admin/sets/set-8')
    await liveLink()
    expect(screen.queryByText(/Pas encore commencé/)).not.toBeInTheDocument()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    fireEvent.click(screen.getByRole('button', { name: 'supprimer le direct' }))
    await waitFor(() => expect(screen.getByRole('link', { name: VIDEO.url })).toHaveFocus())
    expect(screen.queryByRole('button', { name: 'supprimer le direct' })).not.toBeInTheDocument()
  })

  it("keeps the set from being cancelled or deleted, saying why, until it's deleted", async () => {
    mockFetch({ ...page(next({ youtubeBroadcast: BROADCAST })), [DELETE]: { ok: true, session: next() } })
    renderAt('/admin/sets/set-8')
    await liveLink()
    const blocked = () => ['annulé', 'supprimer le set'].map((name) => screen.getByRole('button', { name }))
    blocked().forEach((button) => expectUnavailable(button, "Supprimez d'abord le direct prévu sur YouTube."))
    for (const name of ['planifié', 'joué', 'déplacer', 'modifier']) expectUsable(screen.getByRole('button', { name }))

    vi.spyOn(window, 'confirm').mockReturnValue(true)
    fireEvent.click(screen.getByRole('button', { name: 'supprimer le direct' }))
    await waitFor(() => blocked().forEach(expectUsable))
  })

  it.each([
    ['planned', 'une vidéo'],
    ['done', 'une autre vidéo que la sienne'],
  ] as const)("says in the form of a set that's %s that %s can't be chosen", async (status, what) => {
    mockFetch(page(next({ youtubeBroadcast: BROADCAST, status })))
    renderAt('/admin/sets/set-8')
    await liveLink()
    fireEvent.click(screen.getByRole('button', { name: 'modifier' }))
    expect(spaced((await screen.findByText(/^Un direct est prévu/)).textContent)).toBe(`Un direct est prévu sur YouTube : pour choisir ${what}, supprimez-le d'abord.`)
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

// A set's form as it changes a set, on its page, with what it picks from as on a session's page, where new sets are added
// in it (see "A set's form" in sessions.test.tsx).
describe("A set's form, on its page", () => {
  // Opens the page of `session`'s set whose id is `id`, with `mocks` along with SET_PAGE's, then its form, and waits until
  // its artists can be picked, unless `usable` is false.
  async function openSet(id: string, { session = SESSION, mocks = {}, usable = true }: { session?: Session; mocks?: Parameters<typeof mockFetch>[0]; usable?: boolean } = {}) {
    const set = setsWithSession(session).find((each) => each.id === id)!
    mockFetch({ ...SET_PAGE, ...mocks, [`/api/admin/sets/${id}`]: { ok: true, set } })
    renderAt(`/admin/sets/${id}`)
    fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
    await screen.findByRole('button', { name: 'enregistrer' })
    if (usable) await waitFor(() => expect(screen.getByRole('combobox', { name: 'Ajouter un artiste' })).toBeEnabled())
  }

  it("opens a set with its genres as they are, which become its performers' once they change, even none, and even when it's done", async () => {
    const artists = { '/api/admin/artists': { ok: true, artists: [AURORE, BRUME, { ...CYAN, genres: [] }] } }
    await openSet('set-2', { mocks: { ...artists, 'PATCH /api/admin/sets/set-2': { ok: true, session: SESSION } } })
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

  it('opens a set with its video, and its offset beside it, its track folded, and sends the offset as 0 once its video is removed', async () => {
    const filmed: Session = { ...SESSION, sets: [{ ...SET, soundcloudTrack: null, youtubeVideoOffsetMs: -4500 }, ...SESSION.sets.slice(1)] }
    await openSet('set-1', { session: filmed, mocks: { 'PATCH /api/admin/sets/set-1': { ok: true, session: SESSION } } })
    expect(screen.getByRole('button', { name: 'ajouter une piste SoundCloud' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'ajouter une vidéo YouTube' })).not.toBeInTheDocument()
    // Not opened, since it was already there.
    expect(recordingField('YouTube')).not.toHaveFocus()
    const offset = screen.getByRole('textbox', { name: 'Décalage de la vidéo, en secondes' })
    expectUsable(offset)
    expect(offset).toHaveValue('-4,5')

    fireEvent.click(recordingField('YouTube'))
    fireEvent.mouseDown(screen.getByRole('option', { name: 'Aucune vidéo YouTube' }))
    expect(offset).toHaveValue('')
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sets/set-1')).toHaveLength(1))
    expect(jsonBody(requestsTo('PATCH', '/api/admin/sets/set-1')[0])).toEqual({ youtubeVideo: null, youtubeVideoOffsetMs: 0 })
  })

  it("opens without waiting for its lists, its artists and its application greyed out until they're loaded, while the rest can be filled in", async () => {
    const artists = held()
    const applications = held()
    await openSet('set-2', {
      mocks: { '/api/admin/artists': artists.body, '/api/admin/applications': applications.body, 'PATCH /api/admin/sets/set-2': { ok: true, session: SESSION } },
      usable: false,
    })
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

  describe('its tracklist', () => {
    // SESSION, whose second set has `tracklist`.
    const withTracks = (tracklist: string[]): Session => ({ ...SESSION, sets: [SET, { ...CYAN_SET, tracklist }, SESSION.sets[2]] })
    const field = () => screen.getByRole('textbox', { name: 'Tracklist' })
    const type = (value: string) => fireEvent.change(field(), { target: { value } })
    const open = (tracklist: string[]) => openSet('set-2', { session: withTracks(tracklist), mocks: { 'PATCH /api/admin/sets/set-2': { ok: true, session: withTracks(['Answered']) } } })
    // Saves the form, and returns what's sent, once the form is closed.
    async function save() {
      fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
      await waitFor(() => expect(screen.queryByRole('button', { name: 'enregistrer' })).not.toBeInTheDocument())
      return requestsTo('PATCH', '/api/admin/sets/set-2').map(jsonBody)
    }

    it('shows one track per line, and is sent as a whole once it is changed, then shown', async () => {
      await open(['Cyan - Bleu', 'ID - ID'])
      expect(field()).toHaveValue('Cyan - Bleu\nID - ID')
      type('Cyan - Bleu\nID - ID\nAurore - Aube')
      expect(await save()).toEqual([{ tracklist: ['Cyan - Bleu', 'ID - ID', 'Aurore - Aube'] }])
      expect(tracks()).toEqual(['Answered'])
    })

    it('is emptied', async () => {
      await open(['Cyan - Bleu'])
      type(' \n')
      expect(await save()).toEqual([{ tracklist: [] }])
    })

    it('is not sent when only its blank lines or its spaces change', async () => {
      await open(['Cyan - Bleu', 'ID - ID'])
      type('Cyan -  Bleu\n\nID - ID ')
      expect(await save()).toEqual([])
    })

    it('says which track is too long once it is left, and is not sent', async () => {
      await open([])
      type(`Cyan - Bleu\n${'x'.repeat(301)}`)
      expect(field()).not.toBeInvalid()
      fireEvent.blur(field())
      expect(field()).toBeInvalid()
      expect(screen.getByText('La piste 2 dépasse 300 caractères.')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
      await waitFor(() => expect(field()).toHaveFocus())
      expect(requestsTo('PATCH', '/api/admin/sets/set-2')).toHaveLength(0)
    })
  })

  it.each([
    ['as it opened', () => {}, []],
    ['with another field changed', () => fireEvent.click(screen.getByLabelText('DJ')), [{ performanceTypes: ['dj', 'live-performance'] }]],
  ])("doesn't undo another team member's change that its status shows since its form opened, when it's saved %s", async (_, change, sent) => {
    // Another team member changed its duration and its other performance type meanwhile, which its status's answer shows.
    const changed: Session = { ...SESSION, sets: [SET, { ...CYAN_SET, status: 'planned', durationMinutes: 120, otherPerformanceType: 'Modulaire' }, SESSION.sets[2]] }
    await openSet('set-2', { mocks: { 'PUT /api/admin/sets/set-2/status': { ok: true, session: changed }, 'PATCH /api/admin/sets/set-2': { ok: true, session: changed } } })
    // Its status's buttons can still be used while its form is open.
    const planned = within(screen.getByRole('group', { name: 'Statut' })).getByRole('button', { name: 'planifié' })
    fireEvent.click(planned)
    await waitFor(() => expect(planned).toHaveAttribute('aria-pressed', 'true'))
    change()
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Set de Cyan' })).not.toBeInTheDocument())
    expect(requestsTo('PATCH', '/api/admin/sets/set-2').map(jsonBody)).toEqual(sent)
  })

  describe('its track and its video', () => {
    it("lists Parking Radio's tracks and videos, the most recent first, other sets' greyed out with their names, but not the set's own link when it isn't among them", async () => {
      await openSet('set-1', { mocks: { 'PATCH /api/admin/sets/set-1': { ok: true, session: SESSION } } })
      // Once the tracks are read: its own link isn't listed, since its track was renamed, and only the field shows it;
      // its track is listed by its title and the day it was uploaded, and can be picked.
      fireEvent.click(recordingField('SoundCloud'))
      await waitFor(() =>
        expect(options()).toEqual([
          'Aucune piste SoundCloud',
          'CYAN | parking.radio | 2026.11.14, lun. 16 nov. 2026',
          'AURORE & BRUME | ONDES TAKEOVER, lun. 16 nov. 2026',
          // Another set of this session, named with it, since the set's page isn't the session's.
          'CYAN | ONDES TAKEOVER, lun. 16 nov. 2026Set de Cyan, ONDES TAKEOVER, sam. 14 nov. 2026',
          'BRUME | parking.radio | 2026.10.02, dim. 4 oct. 2026Set de Brume, SOIRÉE, ven. 2 oct. 2026',
          'ANNULÉ | parking.radio, mer. 2 sept. 2026Set de Cyan, SOIRÉE, ven. 2 oct. 2026 (annulé)',
        ]),
      )
      expect(unavailableOptions()).toEqual(options().slice(3))
      // Which picks nothing: the field still shows its own, while the list is open, and with none highlighted, Enter
      // doesn't pick another one in its place.
      fireEvent.mouseDown(screen.getByRole('option', { name: /^BRUME \| parking\.radio/ }))
      expect(recordingField('SoundCloud').placeholder).toBe('https://soundcloud.com/parkingdotradio/ondes')
      expect(recordingField('SoundCloud')).not.toHaveAttribute('aria-activedescendant')
      fireEvent.keyDown(recordingField('SoundCloud'), { key: 'Enter' })
      fireEvent.keyDown(recordingField('SoundCloud'), { key: 'Escape' })
      expect(recordingShown('SoundCloud')).toBe('https://soundcloud.com/parkingdotradio/ondes')
      expect(screen.getByRole('link', { name: 'https://soundcloud.com/parkingdotradio/ondes' })).toBeInTheDocument()
      // None, then its own pasted again, which is no change.
      fireEvent.click(recordingField('SoundCloud'))
      fireEvent.mouseDown(screen.getByRole('option', { name: 'Aucune piste SoundCloud' }))
      expect(recordingShown('SoundCloud')).toBe('Aucune piste SoundCloud')
      expect(screen.queryByRole('link', { name: /^https:\/\/soundcloud\.com/ })).not.toBeInTheDocument()
      pasteLink('SoundCloud', 'https://soundcloud.com/parkingdotradio/ondes')
      expect(recordingShown('SoundCloud')).toBe('https://soundcloud.com/parkingdotradio/ondes')

      // A live is dated by when it started, and another video by when it was published.
      expect(recordingShown('YouTube')).toBe('AURORE & BRUME | ONDES TAKEOVER, sam. 14 nov. 2026')
      fireEvent.click(recordingField('YouTube'))
      expect(options()).toEqual([
        'Aucune vidéo YouTube',
        'CYAN | parking.radio | 2026.11.14, sam. 14 nov. 2026',
        'AURORE & BRUME | ONDES TAKEOVER, sam. 14 nov. 2026',
        'ENTREVUE AVEC BRUME, dim. 1 nov. 2026',
        'BRUME | parking.radio | 2026.10.02, ven. 2 oct. 2026Set de Brume, SOIRÉE, ven. 2 oct. 2026',
      ])
      expect(unavailableOptions()).toEqual(options().slice(4))
      fireEvent.mouseDown(screen.getByRole('option', { name: /^ENTREVUE AVEC BRUME/ }))
      expect(screen.getByRole('link', { name: 'https://www.youtube.com/watch?v=BBBBBBBBBBB' })).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
      await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sets/set-1')).toHaveLength(1))
      expect(jsonBody(requestsTo('PATCH', '/api/admin/sets/set-1')[0])).toEqual({ youtubeVideo: 'https://www.youtube.com/watch?v=BBBBBBBBBBB' })
    })

    it.each([
      [
        'picked',
        () => {
          fireEvent.click(recordingField('SoundCloud'))
          fireEvent.mouseDown(screen.getByRole('option', { name: /^AURORE & BRUME/ }))
        },
      ],
      ['pasted', () => pasteLink('SoundCloud', 'soundcloud.com/parkingdotradio/ondes-takeover?si=abc')],
    ])("gives a set its track's new link once it's renamed, its track %s", async (_, give) => {
      await openSet('set-1', { mocks: { 'PATCH /api/admin/sets/set-1': { ok: true, session: SESSION } } })
      // Once the tracks are read, which the list shows.
      fireEvent.click(recordingField('SoundCloud'))
      await screen.findByRole('option', { name: /^AURORE & BRUME/ })
      fireEvent.keyDown(recordingField('SoundCloud'), { key: 'Escape' })
      give()
      expect(recordingShown('SoundCloud')).toBe('AURORE & BRUME | ONDES TAKEOVER, lun. 16 nov. 2026')
      expect(screen.getByRole('link', { name: 'https://soundcloud.com/parkingdotradio/ondes-takeover' })).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
      await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sets/set-1')).toHaveLength(1))
      expect(jsonBody(requestsTo('PATCH', '/api/admin/sets/set-1')[0])).toEqual({ soundcloudTrack: 'https://soundcloud.com/parkingdotradio/ondes-takeover' })
    })

    it("picks the set's own video again, listed with the set's link, as no change", async () => {
      await openSet('set-1', { mocks: { 'PATCH /api/admin/sets/set-1': { ok: true, session: SESSION } } })
      await waitFor(() => expect(recordingShown('YouTube')).toBe('AURORE & BRUME | ONDES TAKEOVER, sam. 14 nov. 2026'))
      fireEvent.click(recordingField('YouTube'))
      fireEvent.mouseDown(screen.getByRole('option', { name: 'Aucune vidéo YouTube' }))
      fireEvent.click(recordingField('YouTube'))
      fireEvent.mouseDown(screen.getByRole('option', { name: /^AURORE & BRUME/ }))
      expect(recordingShown('YouTube')).toBe('AURORE & BRUME | ONDES TAKEOVER, sam. 14 nov. 2026')
      fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
      await waitFor(() => expect(screen.queryByRole('heading', { name: 'Set de Aurore et Brume' })).not.toBeInTheDocument())
      expect(requestsTo('PATCH', '/api/admin/sets/set-1')).toHaveLength(0)
    })

    it("keeps the set's own links, and takes others, until the lists are read, or when they can't be, which they say", async () => {
      const videos = held()
      await openSet('set-1', {
        mocks: {
          '/api/admin/radio/soundcloud-tracks': { ok: false, error: 'The credentials of the SoundCloud app have not been entered yet' },
          '/api/admin/video/youtube-videos': videos.body,
          'PATCH /api/admin/sets/set-1': { ok: true, session: SESSION },
        },
      })
      // Without saying to paste a link, which the server would read from SoundCloud, which it can't either.
      const failed = await screen.findByText(/^Les pistes n'ont pas pu être lues sur SoundCloud/)
      expect(spaced(failed.textContent)).toBe("Les pistes n'ont pas pu être lues sur SoundCloud : The credentials of the SoundCloud app have not been entered yet.")
      expect(recordingField('SoundCloud')).toHaveValue('https://soundcloud.com/parkingdotradio/ondes')
      fireEvent.click(recordingField('SoundCloud'))
      // Only none is listed: its own link is only in the field.
      expect(options()).toEqual(['Aucune piste SoundCloud'])
      fireEvent.keyDown(recordingField('SoundCloud'), { key: 'Escape' })

      expect(recordingField('YouTube')).toHaveValue('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
      pasteLink('YouTube', 'https://youtu.be/EEEEEEEEEEE')
      expect(recordingField('YouTube')).toHaveValue('https://www.youtube.com/watch?v=EEEEEEEEEEE')
      fireEvent.click(recordingField('YouTube'))
      expect(options()).toEqual(['Aucune vidéo YouTube'])
      fireEvent.keyDown(recordingField('YouTube'), { key: 'Escape' })
      await videos.answer({ ok: false, error: "YouTube's videos cannot be read right now" })
      const notRead = screen.getByText(/^Les vidéos n'ont pas pu être lues sur YouTube/)
      expect(spaced(notRead.textContent)).toBe("Les vidéos n'ont pas pu être lues sur YouTube : YouTube's videos cannot be read right now. Collez le lien de la vidéo.")

      fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
      await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sets/set-1')).toHaveLength(1))
      expect(jsonBody(requestsTo('PATCH', '/api/admin/sets/set-1')[0])).toEqual({ youtubeVideo: 'https://www.youtube.com/watch?v=EEEEEEEEEEE' })
    })
  })

  it('takes a performer again to change a set whose performers were all deleted', async () => {
    await openSet('set-3')
    expect(durationValues()).toEqual(['1', '0'])
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    expect(await screen.findByText('Choisissez au moins un artiste.')).toBeInTheDocument()
    expect(requestsTo('PATCH', '/api/admin/sets/set-3')).toHaveLength(0)
  })

  it("picks each performer's application among their own, which goes with them once they're taken out", async () => {
    // Brume's is planned already, so that it isn't picked as she's added back.
    const applications = APPLICATIONS_LIST.map((each) => (each.id === 'application-4' ? { ...each, status: 'planned' as const } : each))
    await openSet('set-1', { mocks: { '/api/admin/applications': { ok: true, total: 4, applications }, 'PATCH /api/admin/sets/set-1': { ok: true, session: SESSION } } })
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
    await openSet('set-1', { session, mocks: { 'PATCH /api/admin/sets/set-1': { ok: true, session } } })
    await waitFor(() => expect(applicationPicker('Aurore')).toBeEnabled())
    expect(applicationValue('Aurore')).toBe('reçue le 15 août 2026')
    expect(applicationValue('Brume')).toBe('reçue le 20 août 2026')
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Set de Aurore et Brume' })).not.toBeInTheDocument())
    expect(requestsTo('PATCH', '/api/admin/sets/set-1')).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: 'modifier' }))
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
    await openSet('set-1', { session: withStatus(SESSION, status), mocks: WITH_REJECTED })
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

  it.each(['done', 'cancelled'] as const)("takes a %s set's application away with its artist, and picks none for an artist who's added", async (status) => {
    await openSet('set-2', { session: withStatus(SESSION, status) })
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
    await openSet('set-4', { session: withStatus(UNDATED, status) })
    // Not Brume's only one, since the set can be meant to have none.
    await waitFor(() => expect(applicationPicker('Brume')).toBeEnabled())
    expect(applicationValue('Brume')).toBe('aucune candidature')
    pick('Aurore')
    expect(applicationValue('Aurore')).toBe(picked)
    expect(applicationValue('Brume')).toBe('aucune candidature')
  })

  it('picks no application for a cancelled set in a planned session', async () => {
    await openSet('set-3')
    pick('Aurore')
    expect(applicationValue('Aurore')).toBe('aucune candidature')
  })

  it("keeps each performer's own application when the applications could not be loaded, which it says, and lets it be removed", async () => {
    await openSet('set-2', { mocks: { '/api/admin/applications': { ok: false, error: 'Boom' }, 'PATCH /api/admin/sets/set-2': { ok: true, session: SESSION } } })
    expect(screen.getByRole('alert')).toHaveTextContent("Les candidatures n'ont pas pu être chargées : Boom")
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

  it("opens with its « Prestation » as it is, and takes its applications' once one is picked by hand, even in a done set, sending it as changed", async () => {
    // Brume's, with what else she'd do.
    const applications = APPLICATIONS_LIST.map((each) => (each.id === 'application-4' ? { ...each, performanceTypes: ['rap' as const], otherPerformanceType: 'Chant' } : each))
    // Aurore's, a DJ's, though the set says otherwise.
    const aurores = [{ id: 'application-3', receivedAt: '2026-08-15T16:00:00.000Z', artistId: 'artist-1' }]
    const session = withStatus({ ...SESSION, sets: [{ ...SET, performanceTypes: ['full-band'], otherPerformanceType: 'B2B', applications: aurores }, ...SESSION.sets.slice(1)] }, 'done')
    await openSet('set-1', { session, mocks: { '/api/admin/applications': { ok: true, total: applications.length, applications }, 'PATCH /api/admin/sets/set-1': { ok: true, session } } })
    await waitFor(() => expect(applicationPicker('Brume')).toBeEnabled())
    expect(performance()).toEqual(['Full Band', 'B2B'])
    fireEvent.click(applicationPicker('Brume'))
    fireEvent.mouseDown(screen.getByRole('option', { name: /^reçue le 20\saoût\s2026/ }))
    expect(performance()).toEqual(['DJ', 'Rap', 'Chant'])
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sets/set-1')).toHaveLength(1))
    expect(jsonBody(requestsTo('PATCH', '/api/admin/sets/set-1')[0])).toEqual({
      performanceTypes: ['dj', 'rap'],
      otherPerformanceType: 'Chant',
      applications: ['application-3', 'application-4'],
    })
  })

  it("leaves its « Prestation » as it is when the applications could not be loaded, as its applications change", async () => {
    const both = [
      { id: 'application-3', receivedAt: '2026-08-15T16:00:00.000Z', artistId: 'artist-1' },
      { id: 'application-4', receivedAt: '2026-08-20T16:00:00.000Z', artistId: 'artist-2' },
    ]
    const session = { ...SESSION, sets: [{ ...SET, performanceTypes: ['rap' as const], otherPerformanceType: 'Chant', applications: both }, ...SESSION.sets.slice(1)] }
    await openSet('set-1', { session, mocks: { '/api/admin/applications': { ok: false, error: 'Boom' }, 'PATCH /api/admin/sets/set-1': { ok: true, session } } })
    // Taking Brume's away with her, which leaves Aurore's.
    fireEvent.click(screen.getByRole('button', { name: 'retirer Brume' }))
    expect(performance()).toEqual(['Rap', 'Chant'])
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(requestsTo('PATCH', '/api/admin/sets/set-1')).toHaveLength(1))
    expect(jsonBody(requestsTo('PATCH', '/api/admin/sets/set-1')[0])).toEqual({ performers: [{ id: 'artist-1' }], genres: ['techno', 'acid'], applications: ['application-3'] })
  })

  it("keeps a set's performers when the artists could not be loaded, and its genres as they are once one is taken out", async () => {
    // Its performers' genres aren't known.
    await openSet('set-1', { mocks: { '/api/admin/artists': { ok: false, error: 'Boom' } }, usable: false })
    // Once the artists couldn't be loaded.
    await waitFor(() => expectUsable(screen.getByRole('button', { name: 'retirer Brume' })))
    fireEvent.click(screen.getByRole('button', { name: 'retirer Brume' }))
    expect(foldedGenres()).toBe('techno')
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

  it('goes through the ℗picks only, when the list shows only them, keeping that in the addresses', async () => {
    mockFetch(PICKED_PAGES)
    renderAt('/admin/sets/set-2?status=all&staffPick=true')

    await title('ONDES TAKEOVER : Cyan')
    expect(await position()).toHaveTextContent('2 / 3')
    expect(href('← précédente')).toBe('/admin/sets/set-1?status=all&staffPick=true')
    expect(href('suivante →')).toBe('/admin/sets/set-7?status=all&staffPick=true')
    expect(href('← sets')).toBe('/admin/sets?status=all&staffPick=true')
  })

  it('goes through the unlisted sets only, likewise', async () => {
    mockFetch(UNLISTED_PAGES)
    renderAt('/admin/sets/set-2?status=done&unlisted=true')

    await title('ONDES TAKEOVER : Cyan')
    // The latest first.
    expect(await position()).toHaveTextContent('1 / 2')
    expect(href('suivante →')).toBe('/admin/sets/set-6?status=done&unlisted=true')
    expect(href('← sets')).toBe('/admin/sets?status=done&unlisted=true')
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
