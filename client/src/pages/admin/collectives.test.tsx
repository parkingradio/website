import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, useLocation } from 'react-router'
import App from '../../app'
import type { Application } from '../../application-fields'
import type { Artist } from '../../artist-profile'
import type { Collective, CollectiveProfile } from '../../collective-profile'
import type { Session, StudioSet } from '../../session-fields'
import { expectBusy, expectUnavailable, expectUsable, held, jsonBody, loggedInAs, mockFetch, mockListLayout, moveWithKeyboard, named, requestsTo } from '../../test-utils'

// The admin pages load on demand (see AdminPage in shell.tsx): load them up front, so that no test waits for them.
beforeAll(() => import('./admin-pages'))

const LOGGED_IN = { '/api/admin/me': loggedInAs('admin') }

beforeEach(() => {
  // jsdom has neither, and the form uses both to show the photo picked.
  URL.createObjectURL = vi.fn(() => 'blob:preview')
  URL.revokeObjectURL = vi.fn()
})

function artist(id: string, name: string, changes: Partial<Artist> = {}): Artist {
  return {
    id,
    hasPhoto: false,
    createdAt: '2026-10-01T16:00:00.000Z',
    createdBy: 'admin@example.com',
    name,
    country: 'CA',
    city: 'Montréal',
    genres: [],
    bio: '',
    links: {},
    email: `${name.toLowerCase()}@example.com`,
    phone: '',
    updatedBy: null,
    updatedAt: null,
    collectives: [],
    ...changes,
  }
}

const AURORE = artist('artist-1', 'Aurore', { genres: ['techno', 'ambient'] })
// Without an email, they're told apart by where they're from, or else by their collectives.
const CYAN = artist('artist-3', 'Cyan', { email: null, city: 'Bruxelles', country: 'BE', genres: ['electro', 'house', 'techno'] })
const DORA = artist('artist-4', 'Dora', { email: null, city: '', country: '', collectives: [{ id: 'collective-2', name: 'Brise' }] })
const ARTISTS = [AURORE, CYAN, DORA]

const ONDES: Collective = {
  id: 'collective-1',
  hasPhoto: true,
  createdAt: '2026-10-02T16:00:00.000Z',
  createdBy: 'admin@example.com',
  name: 'Ondes',
  members: [
    { id: 'artist-1', name: 'Aurore' },
    { id: 'artist-3', name: 'Cyan' },
  ],
  country: 'CA',
  city: 'Québec',
  description: 'Première ligne.\nDeuxième ligne.',
  links: { instagram: 'ondes.qc' },
  email: 'ondes@example.com',
  phone: '418 555 0101',
  updatedBy: null,
  updatedAt: null,
}

// Its page: the collective, its artists, for its genres, its applications, and every artist, for its form.
const ONDES_PAGE = {
  ...LOGGED_IN,
  '/api/admin/collectives/collective-1': { ok: true, collective: ONDES },
  '/api/admin/artists?collective=collective-1': { ok: true, artists: [AURORE, CYAN] },
  '/api/admin/applications?collective=collective-1': { ok: true, applications: [] },
  '/api/admin/sessions?takeover=collective-1': { ok: true, sessions: [] },
  '/api/admin/artists': { ok: true, artists: ARTISTS },
}

// Its takeover, which isn't announced, and the list of its takeovers that has it.
const TAKEOVER: Session = {
  id: 'session-1',
  start: '2026-11-15T02:00:00.000Z',
  end: '2026-11-15T05:00:00.000Z',
  durationMinutes: 180,
  type: 'takeover',
  takeover: { id: 'collective-1', name: 'Ondes' },
  application: null,
  name: '',
  title: 'ONDES TAKEOVER',
  raEvent: null,
  description: '',
  effectiveDescription: 'LIVE STREAMING FROM QUÉBEC CITY. SPACE OPEN TO PUBLIC',
  hasFlyer: false,
  assignees: [],
  sets: [],
  createdAt: '2026-10-01T16:00:00.000Z',
  createdBy: 'admin@example.com',
  updatedBy: null,
  updatedAt: null,
  status: 'done',
  statusUpdatedBy: null,
  statusUpdatedAt: null,
  announced: false,
  announcedUpdatedBy: null,
  announcedUpdatedAt: null,
  notes: '',
  notesUpdatedBy: null,
  notesUpdatedAt: null,
}
const TAKEOVERS = { '/api/admin/sessions?takeover=collective-1': { ok: true, sessions: [TAKEOVER] } }

const APPLICATION: Application = {
  id: 'application-1',
  artistId: null,
  collectiveId: 'collective-1',
  receivedAt: '2026-10-05T16:00:00.000Z',
  createdAt: '2026-10-05T16:00:00.000Z',
  createdBy: 'admin@example.com',
  dates: ['2026-12-10'],
  timeSlots: [],
  performanceTypes: ['dj', 'full-band'],
  otherPerformanceType: '',
  details: '',
  updatedBy: null,
  updatedAt: null,
  status: 'accepted',
  decision: 'accepted',
  decisionUpdatedBy: null,
  decisionUpdatedAt: null,
  notes: '',
  notesUpdatedBy: null,
  notesUpdatedAt: null,
  sets: [],
  sessions: [],
}

function CurrentPath() {
  const location = useLocation()
  return <div data-testid="path">{location.pathname + location.search}</div>
}

function renderAt(path: string) {
  render(
    // Without transitions, like the app (see main.tsx).
    <MemoryRouter initialEntries={[path]} useTransitions={false}>
      <App />
      <CurrentPath />
    </MemoryRouter>,
  )
}

// What was sent as the collective's profile and photo in a request to add one.
function sent(request: RequestInit) {
  const form = request.body as FormData
  return { profile: JSON.parse(form.get('collective') as string) as CollectiveProfile, photo: form.get('photo') }
}

// What was sent to change the collective.
const changes = () => requestsTo('PATCH', '/api/admin/collectives/collective-1').map((request) => jsonBody(request) as CollectiveProfile)

// Opens the collective's form, once its page is shown, and waits until its artists can be picked, once they're loaded,
// unless `usable` is false, e.g. when they can't be loaded.
async function edit({ usable = true } = {}) {
  fireEvent.click(await screen.findByRole('button', { name: 'modifier' }))
  await screen.findByLabelText('Nom du collectif')
  if (usable) await waitFor(() => expect(picker()).toBeEnabled())
}

// What a term of the collective's page says.
const described = (term: string) => screen.getByText(term, { selector: 'dt' }).nextElementSibling
// The error shown under a field, found from its input.
const errorOf = (input: HTMLElement) => input.closest('.admin-field, fieldset')?.querySelector('.admin-field-error')?.textContent ?? null
// The collective's artists in the form, as they read, e.g. "1Aurore×".
const chosen = () =>
  within(membersField())
    .queryAllByRole('listitem')
    .map((item) => item.textContent)
const membersField = () => screen.getByRole('group', { name: 'Artistes du collectif' })
const picker = () => screen.getByRole('combobox', { name: 'Ajouter un artiste connu' })
const newArtist = () => screen.getByLabelText('Ajouter un nouvel artiste')

// Picks one of the known artists, by the start of what their option says.
function pick(name: string) {
  fireEvent.click(picker())
  fireEvent.mouseDown(screen.getByRole('option', { name: new RegExp(`^${name}`) }))
}

// Adds a new artist by name, with + or else with Enter.
function addNew(name: string, { enter = false } = {}) {
  fireEvent.change(newArtist(), { target: { value: name } })
  if (enter) fireEvent.keyDown(newArtist(), { key: 'Enter' })
  else fireEvent.click(screen.getByRole('button', { name: 'ajouter ce nouvel artiste au collectif' }))
}

describe('A collective’s page', () => {
  it('shows everything about the collective, with its artists in order, linking to them, and their genres', async () => {
    mockFetch(ONDES_PAGE)
    renderAt('/admin/artistes/collectifs/collective-1')

    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Ondes' })).toBeInTheDocument())
    expect(screen.getByText(/^collectif, ajouté par/)).toHaveTextContent(/^collectif, ajouté par admin@example.com le 2 octobre 2026/)
    expect(screen.queryByText(/^Modifié par/)).not.toBeInTheDocument()
    // At the server's larger size, linking to the photo as it was sent.
    expect(screen.getByRole('img', { name: 'Photo de Ondes' }).getAttribute('src')).toMatch(/^\/api\/admin\/collectives\/collective-1\/photo\?v=[^&]+&width=1280$/)
    expect(screen.getByRole('link', { name: 'Photo de Ondes' }).getAttribute('href')).toMatch(/^\/api\/admin\/collectives\/collective-1\/photo\?v=[^&]+$/)
    const members = within(described('Artistes du collectif') as HTMLElement).getAllByRole('link')
    expect(members.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Aurore', '/admin/artistes/artist-1'],
      ['Cyan', '/admin/artistes/artist-3'],
    ])
    expect(described('Ville')).toHaveTextContent('Québec, Canada')
    // Each artist's first genre, then each one's second, and so on.
    expect(described('Genres de ses artistes')).toHaveTextContent('techno, électro, ambient, house')
    expect(screen.getByRole('link', { name: 'ondes.qc' })).toHaveAttribute('href', 'https://instagram.com/ondes.qc')
    expect(screen.getByRole('link', { name: 'ondes@example.com' })).toHaveAttribute('href', 'mailto:ondes@example.com')
    expect(screen.getByRole('link', { name: '418 555 0101' })).toHaveAttribute('href', 'tel:418 555 0101')
    expect(described('Description')).toHaveTextContent('Première ligne. Deuxième ligne.')
    // It's in the artists section.
    expect(screen.getByRole('link', { name: 'artistes' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: '← tous les artistes' })).toHaveAttribute('href', '/admin/artistes')
    expect(screen.getByRole('link', { name: 'nouvelle candidature' })).toHaveAttribute('href', '/admin/candidatures/nouvelle?collective=collective-1')
    expect(screen.getByText('Aucune candidature.')).toBeInTheDocument()
  })

  it('lists its applications, without the collective', async () => {
    mockFetch({ ...ONDES_PAGE, '/api/admin/applications?collective=collective-1': { ok: true, applications: [APPLICATION] } })
    renderAt('/admin/artistes/collectifs/collective-1')

    const table = await screen.findByRole('table')
    expect(within(table).getAllByRole('columnheader').map((header) => header.textContent)).toEqual(['Reçue le', 'Dates', 'Prestations', 'Statut'])
    // Without the parameters of the list of applications, which only its own links have.
    expect(within(table).getByRole('link', { name: '5 octobre 2026' })).toHaveAttribute('href', '/admin/candidatures/application-1')
    expect(within(table).getByText('DJ, Full Band')).toBeInTheDocument()
    // Only shown.
    expect(within(table).queryByRole('combobox')).not.toBeInTheDocument()
  })

  it('links the status its sessions give an application to the first session with it, rather than to one before it', async () => {
    // A planned session whose day has passed, after a newer one that's done, as the server lists them.
    const session = (id: string, start: string, status: string) => ({ id, title: 'ONDES TAKEOVER', start, end: null, durationMinutes: 240, status })
    const sessions = [session('session-2', '2026-10-03T00:00:00.000Z', 'done'), session('session-1', '2026-09-13T00:00:00.000Z', 'planned')]
    mockFetch({ ...ONDES_PAGE, '/api/admin/applications?collective=collective-1': { ok: true, applications: [{ ...APPLICATION, status: 'planned', sessions }] } })
    renderAt('/admin/artistes/collectifs/collective-1')

    const table = await screen.findByRole('table', { name: 'Candidatures' })
    expect(within(table).getByRole('link', { name: named('planifiée : ONDES TAKEOVER, sam. 12 sept. 2026') })).toHaveAttribute('href', '/admin/sessions/session-1')
  })

  it('says when its applications could not be loaded', async () => {
    mockFetch({ ...ONDES_PAGE, '/api/admin/applications?collective=collective-1': { ok: false, error: 'Boom' } })
    renderAt('/admin/artistes/collectifs/collective-1')

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Les candidatures n'ont pas pu être chargées : Boom"))
    expect(described('Genres de ses artistes')).toHaveTextContent('techno, électro, ambient, house')
  })

  it('says when it has no artists, e.g. once they were deleted, and that it applied by itself', async () => {
    const left: Collective = { ...ONDES, hasPhoto: false, members: [], createdBy: null, links: {}, phone: '', description: '' }
    mockFetch({ ...ONDES_PAGE, '/api/admin/collectives/collective-1': { ok: true, collective: left } })
    renderAt('/admin/artistes/collectifs/collective-1')

    await waitFor(() => expect(described('Artistes du collectif')).toHaveTextContent('Aucun artiste.'))
    expect(screen.getByText(/^collectif, inscrit/)).toHaveTextContent('collectif, inscrit par le formulaire « appliquer » le 2 octobre 2026.')
    expect(screen.getByText('Pas de photo')).toBeInTheDocument()
    for (const term of ['Genres de ses artistes', 'Liens', 'Téléphone du contact', 'Description']) {
      expect(described(term)).toHaveTextContent(/^-$/)
    }
  })

  it('cuts a long description like a bio, and shows it whole', async () => {
    const description = `${'mot '.repeat(187)}dernier mot`
    mockFetch({ ...ONDES_PAGE, '/api/admin/collectives/collective-1': { ok: true, collective: { ...ONDES, description } } })
    renderAt('/admin/artistes/collectifs/collective-1')

    await waitFor(() => expect(described('Description')).toHaveTextContent(/^mot mot .* mot… lire la suite$/))
    fireEvent.click(screen.getByRole('button', { name: 'lire la suite' }))
    expect(described('Description')?.textContent).toBe(`${description} réduire`)
  })

  it('says when the collective could not be loaded', async () => {
    mockFetch({ ...ONDES_PAGE, '/api/admin/collectives/collective-1': { ok: false, error: 'No such collective' } })
    renderAt('/admin/artistes/collectifs/collective-1')

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Le collectif n'a pas pu être chargé : No such collective"))
  })

  it('shows the collective when its artists could not be loaded, without its genres', async () => {
    mockFetch({ ...ONDES_PAGE, '/api/admin/artists?collective=collective-1': { ok: false, error: 'Boom' } })
    renderAt('/admin/artistes/collectifs/collective-1')

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Les artistes n'ont pas pu être chargés : Boom"))
    expect(screen.getByRole('heading', { level: 1, name: 'Ondes' })).toBeInTheDocument()
    expect(described('Genres de ses artistes')).toHaveTextContent(/^$/)
    expect(within(described('Artistes du collectif') as HTMLElement).getAllByRole('link')).toHaveLength(2)
  })

  it('only adds new artists when every artist could not be loaded for its form', async () => {
    const changed: Collective = { ...ONDES, members: [...ONDES.members, { id: 'artist-5', name: 'Élise' }] }
    mockFetch({
      ...ONDES_PAGE,
      '/api/admin/artists': { ok: false, error: 'Boom' },
      'PATCH /api/admin/collectives/collective-1': { ok: true, collective: changed },
    })
    renderAt('/admin/artistes/collectifs/collective-1')

    await edit({ usable: false })
    expect(await screen.findByRole('alert')).toHaveTextContent("Les artistes n'ont pas pu être chargés : Boom")
    expect(picker()).toBeDisabled()
    expect(picker()).toHaveAttribute('placeholder', "les artistes n'ont pas pu être chargés")
    addNew('Élise')
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(screen.getByRole('link', { name: 'Élise' })).toBeInTheDocument())
    expect(changes()[0].members).toEqual([
      { id: 'artist-1' },
      { id: 'artist-3' },
      { name: 'Élise' },
    ])
  })

  it('still shows the collective just saved when the artists can no longer be loaded', async () => {
    const changed: Collective = { ...ONDES, members: [...ONDES.members, { id: 'artist-5', name: 'Élise' }] }
    mockFetch(ONDES_PAGE)
    renderAt('/admin/artistes/collectifs/collective-1')

    await edit()
    mockFetch({
      ...ONDES_PAGE,
      '/api/admin/artists?collective=collective-1': { ok: false, error: 'Boom' },
      'PATCH /api/admin/collectives/collective-1': { ok: true, collective: changed },
    })
    addNew('Élise')
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Les artistes n'ont pas pu être chargés : Boom"))
    expect(screen.getByRole('link', { name: 'Élise' })).toBeInTheDocument()
    expect(described('Genres de ses artistes')).toHaveTextContent(/^$/)
  })

  it('loads its artists again whenever it is saved, and every artist whenever its form opens', async () => {
    const changed: Collective = { ...ONDES, name: 'Ondes 2', members: [...ONDES.members, { id: 'artist-4', name: 'Dora' }] }
    mockFetch({ ...ONDES_PAGE, 'PATCH /api/admin/collectives/collective-1': { ok: true, collective: changed } })
    renderAt('/admin/artistes/collectifs/collective-1')

    await screen.findByRole('button', { name: 'modifier' })
    expect(requestsTo('GET', '/api/admin/artists')).toHaveLength(0)
    await edit()
    pick('Dora')
    mockFetch({
      ...ONDES_PAGE,
      '/api/admin/artists?collective=collective-1': { ok: true, artists: [AURORE, CYAN, { ...DORA, genres: ['jazz'] }] },
      'PATCH /api/admin/collectives/collective-1': { ok: true, collective: changed },
    })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    // An artist picked brings their genres.
    await waitFor(() => expect(described('Genres de ses artistes')).toHaveTextContent('techno, électro, jazz, ambient, house'))
    expect(requestsTo('GET', '/api/admin/artists?collective=collective-1')).toHaveLength(1)
    expect(requestsTo('GET', '/api/admin/artists')).toHaveLength(0)
    await edit()
    expect(requestsTo('GET', '/api/admin/artists')).toHaveLength(1)
  })

  it('leads from the address of every collective to the list, where they are', async () => {
    mockFetch({ ...LOGGED_IN, '/api/admin/artists': { ok: true, artists: [] }, '/api/admin/collectives': { ok: true, collectives: [] } })
    renderAt('/admin/artistes/collectifs')

    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/artistes$/))
    expect(await screen.findByRole('heading', { level: 1, name: 'Artistes' })).toBeInTheDocument()
  })

  it('changes the collective, its artists picked or added by name, in order', async () => {
    const changed: Collective = { ...ONDES, name: 'Ondes 2', updatedBy: 'other@example.com', updatedAt: '2026-10-06T16:00:00.000Z' }
    mockFetch({ ...ONDES_PAGE, 'PATCH /api/admin/collectives/collective-1': { ok: true, collective: changed } })
    renderAt('/admin/artistes/collectifs/collective-1')

    await edit()
    expect(screen.getByLabelText('Nom du collectif')).toHaveValue('Ondes')
    expect(screen.getByLabelText('Adresse e-mail du contact')).toHaveValue('ondes@example.com')
    expect(screen.getByRole('img', { name: 'Photo actuelle' }).getAttribute('src')).toMatch(/^\/api\/admin\/collectives\/collective-1\/photo\?v=/)
    expect(chosen()).toEqual(['1Aurore×', '2Cyan×'])

    pick('Dora')
    addNew('Élise')
    addNew('Fé', { enter: true })
    await moveWithKeyboard(screen.getByRole('button', { name: 'réordonner Fé' }), -1)
    await moveWithKeyboard(screen.getByRole('button', { name: 'réordonner Aurore' }), 1)
    fireEvent.click(screen.getByRole('button', { name: 'retirer Élise' }))
    expect(chosen()).toEqual(['1Cyan×', '2Aurore×', '3Dora×', '4Fé (nouveau)×'])
    expect(picker()).toHaveValue('')
    expect(newArtist()).toHaveValue('')
    fireEvent.change(screen.getByLabelText('Nom du collectif'), { target: { value: 'Ondes 2' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Ondes 2' })).toBeInTheDocument())
    // Only what changed.
    expect(changes()).toEqual([{ name: 'Ondes 2', members: [{ id: 'artist-3' }, { id: 'artist-1' }, { id: 'artist-4' }, { name: 'Fé' }] }])
    expect(requestsTo('PUT', '/api/admin/collectives/collective-1/photo')).toHaveLength(0)
    expect(requestsTo('DELETE', '/api/admin/collectives/collective-1/photo')).toHaveLength(0)
    expect(screen.getByText(/^Modifié par/)).toHaveTextContent(/^Modifié par other@example.com le 6 octobre 2026/)
  })

  it('sends nothing, and only closes the form, when the collective is saved without changes', async () => {
    mockFetch(ONDES_PAGE)
    renderAt('/admin/artistes/collectifs/collective-1')

    await edit()
    // Moved, then put back.
    await moveWithKeyboard(screen.getByRole('button', { name: 'réordonner Aurore' }), 1)
    await moveWithKeyboard(screen.getByRole('button', { name: 'réordonner Aurore' }), -1)
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'modifier' })).toBeInTheDocument())
    expect(changes()).toHaveLength(0)
    expect(screen.queryByText(/^Modifié par/)).not.toBeInTheDocument()
  })

  it('sends only its artists when they are reordered', async () => {
    mockFetch({ ...ONDES_PAGE, 'PATCH /api/admin/collectives/collective-1': { ok: true, collective: ONDES } })
    renderAt('/admin/artistes/collectifs/collective-1')

    await edit()
    await moveWithKeyboard(screen.getByRole('button', { name: 'réordonner Aurore' }), 1)
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'modifier' })).toBeInTheDocument())
    expect(changes()).toEqual([{ members: [{ id: 'artist-3' }, { id: 'artist-1' }] }])
  })

  it('picks among the artists who can be members, telling apart those without an email', async () => {
    mockFetch(ONDES_PAGE)
    renderAt('/admin/artistes/collectifs/collective-1')

    await edit()
    fireEvent.click(picker())
    // Not its artists.
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['DoraBrise'])
    // Who are offered again once taken out.
    fireEvent.click(screen.getByRole('button', { name: 'retirer Cyan' }))
    fireEvent.change(picker(), { target: { value: 'cy' } })
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['CyanBruxelles, Belgique'])
    fireEvent.keyDown(picker(), { key: 'Enter' })
    expect(chosen()).toEqual(['1Aurore×', '2Cyan×'])
  })

  it("doesn't find the collective's artists by their name, so doesn't add them again, whether entered or typed", async () => {
    mockFetch(ONDES_PAGE)
    renderAt('/admin/artistes/collectifs/collective-1')

    await edit()
    fireEvent.click(picker())
    fireEvent.change(picker(), { target: { value: 'aurore' } })
    expect(screen.queryAllByRole('option')).toEqual([])
    expect(screen.getByRole('listbox')).toHaveTextContent(/^aucun résultat$/)
    expect(picker()).not.toHaveAttribute('aria-activedescendant')
    fireEvent.keyDown(picker(), { key: 'ArrowDown' })
    fireEvent.keyDown(picker(), { key: 'Enter' })
    expect(picker()).toHaveValue('aurore')
    fireEvent.keyDown(picker(), { key: 'Escape' })
    expect(chosen()).toEqual(['1Aurore×', '2Cyan×'])

    // Nor by leaving the field with their whole name typed, which stays, and is wrong, rather than the name typed in the
    // other field.
    fireEvent.change(picker(), { target: { value: 'Aurore' } })
    fireEvent.blur(picker())
    expect(chosen()).toEqual(['1Aurore×', '2Cyan×'])
    expect(picker()).toHaveValue('Aurore')
    expect(picker()).toHaveAttribute('aria-invalid', 'true')
    // Once the artists are left, with a click elsewhere.
    fireEvent.click(document.body)
    expect(await screen.findByText('Choisissez un artiste dans la liste.')).toBeInTheDocument()
    // It's what's wrong with the artists rather than a name typed in the other field, until it's dropped.
    fireEvent.change(screen.getByLabelText('Ajouter un nouvel artiste'), { target: { value: 'Élise' } })
    expect(screen.getByText('Choisissez un artiste dans la liste.')).toBeInTheDocument()
    expect(screen.getByLabelText('Ajouter un nouvel artiste')).not.toHaveAttribute('aria-invalid')
    fireEvent.keyDown(picker(), { key: 'Escape' })
    expect(screen.getByText("« Élise » n'est pas ajouté : appuyer sur + pour l'ajouter.")).toBeInTheDocument()
    expect(screen.getByLabelText('Ajouter un nouvel artiste')).toHaveAttribute('aria-invalid', 'true')
    expect(picker()).not.toHaveAttribute('aria-invalid')
  })

  it('picks the artists left with the keyboard, from the first one each time, until there are none', async () => {
    mockFetch({ ...ONDES_PAGE, '/api/admin/artists': { ok: true, artists: [...ARTISTS, artist('artist-5', 'Eden'), artist('artist-6', 'Fanny')] } })
    renderAt('/admin/artistes/collectifs/collective-1')
    // What the highlighted option says, if one is.
    const active = () => document.getElementById(picker().getAttribute('aria-activedescendant') ?? '')?.textContent ?? null

    await edit()
    picker().focus()
    fireEvent.keyDown(picker(), { key: 'ArrowDown' })
    expect(active()).toBe('DoraBrise')
    fireEvent.keyDown(picker(), { key: 'ArrowDown' })
    fireEvent.keyDown(picker(), { key: 'Enter' })
    expect(chosen()).toEqual(['1Aurore×', '2Cyan×', '3Eden×'])
    expect(picker()).toHaveFocus()

    // Dora rather than Fanny, who's now where Eden was.
    fireEvent.keyDown(picker(), { key: 'ArrowDown' })
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['DoraBrise', 'Fannyfanny@example.com'])
    expect(active()).toBe('DoraBrise')
    fireEvent.keyDown(picker(), { key: 'Enter' })
    fireEvent.keyDown(picker(), { key: 'ArrowDown' })
    fireEvent.keyDown(picker(), { key: 'Enter' })
    expect(chosen()).toEqual(['1Aurore×', '2Cyan×', '3Eden×', '4Dora×', '5Fanny×'])

    fireEvent.keyDown(picker(), { key: 'ArrowDown' })
    expect(screen.queryAllByRole('option')).toEqual([])
    expect(screen.getByRole('listbox')).toHaveTextContent(/^aucun résultat$/)
    expect(active()).toBeNull()
  })

  it('says when a new artist has the name of a known one', async () => {
    mockFetch({ ...ONDES_PAGE, '/api/admin/artists': { ok: true, artists: [...ARTISTS, artist('artist-5', 'Lætitia')] } })
    renderAt('/admin/artistes/collectifs/collective-1')

    await edit()
    fireEvent.change(newArtist(), { target: { value: 'dora' } })
    expect(screen.getByText(/^Un artiste s'appelle déjà/)).toHaveTextContent(
      "Un artiste s'appelle déjà « Dora » : le choisir parmi les artistes connus évite de créer un doublon.",
    )
    // Whatever its ligatures.
    fireEvent.change(newArtist(), { target: { value: 'Laetitia' } })
    expect(screen.getByText(/^Un artiste s'appelle déjà/)).toHaveTextContent("Un artiste s'appelle déjà « Lætitia »")
    // Not for a name nobody has.
    fireEvent.change(newArtist(), { target: { value: 'Élise' } })
    expect(screen.queryByText(/^Un artiste s'appelle déjà/)).not.toBeInTheDocument()
    addNew('Élise')
    addNew('  ')
    expect(chosen()).toEqual(['1Aurore×', '2Cyan×', '3Élise (nouveau)×'])
  })

  it('does not add the name of one of its artists, and says so, keeping it typed', async () => {
    mockFetch(ONDES_PAGE)
    renderAt('/admin/artistes/collectifs/collective-1')

    await edit()
    // An artist it has, rather than one to pick.
    addNew('aurore')
    expect(screen.getByText(/est déjà parmi/)).toHaveTextContent('« Aurore » est déjà parmi les artistes du collectif.')
    expect(screen.queryByText(/^Un artiste s'appelle déjà/)).not.toBeInTheDocument()
    expect(newArtist()).toHaveValue('aurore')

    // A new artist it has, whatever the case and accents.
    addNew('Élise')
    addNew('ELISE', { enter: true })
    expect(screen.getByText(/est déjà parmi/)).toHaveTextContent('« Élise » est déjà parmi les artistes du collectif.')
    expect(newArtist()).toHaveValue('ELISE')
    // Or its ligatures, with hyphens the same as spaces.
    addNew('Sœur Jean-Marie')
    addNew('SOEUR JEAN MARIE')
    expect(screen.getByText(/est déjà parmi/)).toHaveTextContent('« Sœur Jean-Marie » est déjà parmi les artistes du collectif.')
    // But not without them.
    fireEvent.change(newArtist(), { target: { value: 'Soeur JeanMarie' } })
    expect(screen.queryByText(/est déjà parmi/)).not.toBeInTheDocument()
    fireEvent.change(newArtist(), { target: { value: 'ELISE' } })
    expect(chosen()).toEqual(['1Aurore×', '2Cyan×', '3Élise (nouveau)×', '4Sœur Jean-Marie (nouveau)×'])

    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    expect(errorOf(membersField())).toBe('« ELISE » est déjà parmi les artistes du collectif : effacez ce nom.')
    expect(screen.getAllByText(/est déjà parmi/)).toHaveLength(1)
    expect(requestsTo('PATCH', '/api/admin/collectives/collective-1')).toHaveLength(0)
  })

  it('reorders the members by their handles with the keyboard, keeping the focus, and says so to screen readers', async () => {
    mockListLayout()
    mockFetch(ONDES_PAGE)
    renderAt('/admin/artistes/collectifs/collective-1')

    await edit()
    pick('Dora')
    const button = (name: string) => screen.getByRole('button', { name })
    const announced = () => within(membersField()).getByRole('status').textContent
    const later = () => act(() => new Promise((resolve) => setTimeout(resolve)))
    const handle = button('réordonner Aurore')
    expect(handle).toHaveAccessibleDescription(
      'Espace ou Entrée pour saisir, flèches haut et bas pour déplacer, Espace ou Entrée pour déposer, Échap pour annuler.',
    )

    // Picked up, then moved down twice, the list only changing once it's dropped.
    handle.focus()
    fireEvent.keyDown(handle, { key: ' ', code: 'Space' })
    await later()
    expect(announced()).toBe('Vous déplacez Aurore en position 1 sur 3.')
    fireEvent.keyDown(handle, { key: 'ArrowDown', code: 'ArrowDown' })
    await later()
    expect(announced()).toBe('Aurore\u00a0: position 2 sur 3.')
    fireEvent.keyDown(handle, { key: 'ArrowDown', code: 'ArrowDown' })
    await later()
    expect(announced()).toBe('Aurore\u00a0: position 3 sur 3.')
    expect(chosen()).toEqual(['1Aurore×', '2Cyan×', '3Dora×'])
    fireEvent.keyDown(handle, { key: ' ', code: 'Space' })
    await later()
    expect(chosen()).toEqual(['1Cyan×', '2Dora×', '3Aurore×'])
    expect(announced()).toBe('Aurore est maintenant en position 3 sur 3.')
    expect(button('réordonner Aurore')).toHaveFocus()

    // Put back with Escape, or dropped where it was, it stays there.
    await moveWithKeyboard(button('réordonner Dora'), -1, { cancel: true })
    expect(chosen()).toEqual(['1Cyan×', '2Dora×', '3Aurore×'])
    expect(announced()).toBe('Déplacement annulé\u00a0: Dora reste en position 2 sur 3.')
    expect(button('réordonner Dora')).toHaveFocus()
    await moveWithKeyboard(button('réordonner Cyan'), 0)
    expect(chosen()).toEqual(['1Cyan×', '2Dora×', '3Aurore×'])
    expect(announced()).toBe('Cyan reste en position 1 sur 3.')

    // Up.
    await moveWithKeyboard(button('réordonner Aurore'), -2)
    expect(chosen()).toEqual(['1Aurore×', '2Cyan×', '3Dora×'])
    expect(button('réordonner Aurore')).toHaveFocus()
  })

  it('keeps the focus after the member removed, so that the keyboard can go on', async () => {
    mockFetch(ONDES_PAGE)
    renderAt('/admin/artistes/collectifs/collective-1')

    await edit()
    pick('Dora')
    const button = (name: string) => screen.getByRole('button', { name })

    // The next member's ×, or else the field that picks an artist.
    fireEvent.click(button('retirer Cyan'))
    expect(button('retirer Dora')).toHaveFocus()
    fireEvent.click(button('retirer Dora'))
    expect(picker()).toHaveFocus()
    fireEvent.click(button('retirer Aurore'))
    expect(picker()).toHaveFocus()
  })

  it('needs at least one artist, and none left typed without being added', async () => {
    mockFetch(ONDES_PAGE)
    renderAt('/admin/artistes/collectifs/collective-1')

    await edit()
    fireEvent.click(screen.getByRole('button', { name: 'retirer Aurore' }))
    fireEvent.click(screen.getByRole('button', { name: 'retirer Cyan' }))
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    expect(errorOf(membersField())).toBe('Indiquez au moins un artiste du collectif.')
    await waitFor(() => expect(picker()).toHaveFocus())

    // A name left typed would be lost.
    fireEvent.change(newArtist(), { target: { value: 'Élise' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    expect(errorOf(membersField())).toBe("« Élise » n'est pas ajouté : appuyer sur + pour l'ajouter.")
    await waitFor(() => expect(newArtist()).toHaveFocus())
    expect(requestsTo('PATCH', '/api/admin/collectives/collective-1')).toHaveLength(0)
  })

  it('changes a collective left without artists without needing one, and without sending its artists', async () => {
    const left: Collective = { ...ONDES, members: [] }
    mockFetch({
      ...ONDES_PAGE,
      '/api/admin/collectives/collective-1': { ok: true, collective: left },
      '/api/admin/artists?collective=collective-1': { ok: true, artists: [] },
      'PATCH /api/admin/collectives/collective-1': { ok: true, collective: { ...left, description: 'Depuis 2019.' } },
    })
    renderAt('/admin/artistes/collectifs/collective-1')

    await edit()
    expect(chosen()).toEqual([])
    // Added, then taken out again, which leaves them as they were.
    pick('Dora')
    fireEvent.click(screen.getByRole('button', { name: 'retirer Dora' }))
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Depuis 2019.' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'modifier' })).toBeInTheDocument())
    expect(changes()).toEqual([{ description: 'Depuis 2019.' }])
  })

  it('sends only what changed since of a collective without artists, when only its photo was refused', async () => {
    const left: Collective = { ...ONDES, members: [] }
    const page = {
      ...ONDES_PAGE,
      '/api/admin/collectives/collective-1': { ok: true, collective: left },
      '/api/admin/artists?collective=collective-1': { ok: true, artists: [] },
    }
    mockFetch({
      ...page,
      'PATCH /api/admin/collectives/collective-1': { ok: true, collective: { ...left, description: 'Depuis 2019.' } },
      'PUT /api/admin/collectives/collective-1/photo': { ok: false, error: 'La photo dépasse 10 Mo.' },
    })
    renderAt('/admin/artistes/collectifs/collective-1')

    await edit()
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Depuis 2019.' } })
    fireEvent.change(screen.getByLabelText('Photo'), { target: { files: [new File(['photo'], 'ondes.png', { type: 'image/png' })] } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Le profil a été enregistré, mais pas la photo : La photo dépasse 10 Mo.'))
    expect(changes()).toEqual([{ description: 'Depuis 2019.' }])

    const saved: Collective = { ...left, name: 'Ondes 2', description: 'Depuis 2019.' }
    mockFetch({
      ...page,
      'PATCH /api/admin/collectives/collective-1': { ok: true, collective: saved },
      'PUT /api/admin/collectives/collective-1/photo': { ok: true, collective: saved },
    })
    fireEvent.change(screen.getByLabelText('Nom du collectif'), { target: { value: 'Ondes 2' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'modifier' })).toBeInTheDocument())
    expect(changes()).toEqual([{ name: 'Ondes 2' }])
  })

  it("takes out the contact's email, which is then sent null", async () => {
    const changed: Collective = { ...ONDES, email: null, updatedBy: 'other@example.com', updatedAt: '2026-10-06T16:00:00.000Z' }
    mockFetch({ ...ONDES_PAGE, 'PATCH /api/admin/collectives/collective-1': { ok: true, collective: changed } })
    renderAt('/admin/artistes/collectifs/collective-1')

    await edit()
    fireEvent.change(screen.getByLabelText('Adresse e-mail du contact'), { target: { value: ' ' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(screen.getByText(/^Modifié par/)).toBeInTheDocument())
    expect(changes()[0].email).toBeNull()
    expect(described('Adresse e-mail du contact')).toHaveTextContent(/^-$/)
    // A collective without an email is changed with the field empty.
    await edit()
    expect(screen.getByLabelText('Adresse e-mail du contact')).toHaveValue('')
  })

  it("checks the contact's email, when there's one, and shows why the server refused the collective", async () => {
    mockFetch({
      ...ONDES_PAGE,
      'PATCH /api/admin/collectives/collective-1': { ok: false, error: 'Another collective has this email address' },
    })
    renderAt('/admin/artistes/collectifs/collective-1')

    await edit()
    const email = screen.getByLabelText('Adresse e-mail du contact')
    fireEvent.change(email, { target: { value: 'brise@' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    expect(errorOf(email)).toBe('Indiquez une adresse e-mail valide.')
    expect(requestsTo('PATCH', '/api/admin/collectives/collective-1')).toHaveLength(0)

    fireEvent.change(email, { target: { value: 'brise@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent("Le collectif n'a pas pu être enregistré : Another collective has this email address"),
    )
    fireEvent.click(screen.getByRole('button', { name: 'annuler' }))
    expect(screen.getByRole('button', { name: 'modifier' })).toBeInTheDocument()
  })

  it('removes the photo with its ×, once the collective is saved', async () => {
    mockFetch({
      ...ONDES_PAGE,
      'PATCH /api/admin/collectives/collective-1': { ok: true, collective: ONDES },
      'DELETE /api/admin/collectives/collective-1/photo': { ok: true, collective: { ...ONDES, hasPhoto: false } },
    })
    renderAt('/admin/artistes/collectifs/collective-1')

    await edit()
    fireEvent.click(screen.getByRole('button', { name: 'retirer la photo' }))
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(screen.getByText('Pas de photo')).toBeInTheDocument())
    // The profile didn't change.
    expect(changes()).toHaveLength(0)
    expect(requestsTo('DELETE', '/api/admin/collectives/collective-1/photo')).toHaveLength(1)
  })

  it('replaces the photo after the profile, and sends the photo again when only it is refused, its new artists then by id', async () => {
    // The artist added by name exists once the profile is saved.
    const changed: Collective = { ...ONDES, members: [...ONDES.members, { id: 'artist-5', name: 'Élise' }] }
    mockFetch({
      ...ONDES_PAGE,
      // With another team member's change since the form opened, of a field it doesn't change, which it then doesn't undo.
      'PATCH /api/admin/collectives/collective-1': { ok: true, collective: { ...changed, city: 'Lévis' } },
      'PUT /api/admin/collectives/collective-1/photo': { ok: false, error: 'La photo dépasse 10 Mo.' },
    })
    renderAt('/admin/artistes/collectifs/collective-1')

    await edit()
    addNew('Élise')
    fireEvent.change(screen.getByLabelText('Photo'), { target: { files: [new File(['photo'], 'ondes.png', { type: 'image/png' })] } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Le profil a été enregistré, mais pas la photo : La photo dépasse 10 Mo.'))
    expect(changes()[0].members).toEqual([{ id: 'artist-1' }, { id: 'artist-3' }, { name: 'Élise' }])
    expect(chosen()).toEqual(['1Aurore×', '2Cyan×', '3Élise×'])

    mockFetch({
      ...ONDES_PAGE,
      'PATCH /api/admin/collectives/collective-1': { ok: true, collective: { ...changed, name: 'Ondes 2' } },
      'PUT /api/admin/collectives/collective-1/photo': { ok: true, collective: { ...changed, name: 'Ondes 2' } },
    })
    // Its artists are as it was saved, so only what changed since is sent, rather than creating Élise again, or the city
    // the form still has.
    fireEvent.change(screen.getByLabelText('Nom du collectif'), { target: { value: 'Ondes 2' } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'modifier' })).toBeInTheDocument())
    expect(changes()).toEqual([{ name: 'Ondes 2' }])
    expect(((requestsTo('PUT', '/api/admin/collectives/collective-1/photo')[0].body as FormData).get('photo') as File).name).toBe('ondes.png')
    expect(screen.getByRole('link', { name: 'Élise' })).toBeInTheDocument()
  })

  it('shows the collective as it was saved once its form is cancelled, when only its photo was refused', async () => {
    const changed: Collective = { ...ONDES, name: 'Ondes 2', members: [...ONDES.members, { id: 'artist-5', name: 'Élise' }] }
    mockFetch({
      ...ONDES_PAGE,
      'PATCH /api/admin/collectives/collective-1': { ok: true, collective: changed },
      'PUT /api/admin/collectives/collective-1/photo': { ok: false, error: 'Internal server error' },
    })
    renderAt('/admin/artistes/collectifs/collective-1')

    await edit()
    fireEvent.change(screen.getByLabelText('Nom du collectif'), { target: { value: 'Ondes 2' } })
    addNew('Élise')
    fireEvent.change(screen.getByLabelText('Photo'), { target: { files: [new File(['photo'], 'ondes.png', { type: 'image/png' })] } })
    fireEvent.click(screen.getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Le profil a été enregistré, mais pas la photo : Internal server error'))
    // Every artist is loaded again, which now has the one added by name.
    await waitFor(() => expect(requestsTo('GET', '/api/admin/artists')).toHaveLength(2))
    fireEvent.click(screen.getByRole('button', { name: 'annuler' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Ondes 2' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Élise' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Photo de Ondes 2' })).toBeInTheDocument()
  })

  it('says when it has no sessions, with a link to add one as its takeover', async () => {
    mockFetch(ONDES_PAGE)
    renderAt('/admin/artistes/collectifs/collective-1')
    expect(await screen.findByText('Aucune session.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'nouvelle session' })).toHaveAttribute('href', '/admin/sessions/nouvelle?takeover=collective-1')
    expect(screen.getByRole('button', { name: 'supprimer le collectif' })).not.toHaveAttribute('aria-disabled')
  })

  it("lists the sessions of its takeovers, without their type, and can't be deleted while it has some", async () => {
    mockFetch({ ...ONDES_PAGE, ...TAKEOVERS })
    renderAt('/admin/artistes/collectifs/collective-1')
    expect(await screen.findByRole('link', { name: named('sam. 14 nov. 2026') })).toHaveAttribute('href', '/admin/sessions/session-1')
    const table = screen.getByRole('table', { name: 'Sessions' })
    expect(within(table).getAllByRole('columnheader').map((header) => header.textContent)).toEqual(['Date', 'Heure', 'Nom', 'Artistes', 'Statut', 'Annonce'])
    expect(within(table).getAllByRole('row')[1]).toHaveClass('admin-status-done')
    expect(within(table).getAllByRole('cell')[2]).toHaveTextContent('ONDES TAKEOVER')

    const confirm = vi.spyOn(window, 'confirm')
    const remove = screen.getByRole('button', { name: 'supprimer le collectif' })
    expect(remove).toHaveAttribute('aria-disabled', 'true')
    expect(remove).toHaveAccessibleDescription('Un collectif avec des takeovers ne peut pas être supprimé.')
    fireEvent.click(remove)
    expect(confirm).not.toHaveBeenCalled()
    expect(requestsTo('DELETE', '/api/admin/collectives/collective-1')).toHaveLength(0)
  })

  it("doesn't let residents change or delete the collective, or create an application for it", async () => {
    mockFetch({ ...ONDES_PAGE, '/api/admin/me': loggedInAs('resident') })
    const confirm = vi.spyOn(window, 'confirm')
    renderAt('/admin/artistes/collectifs/collective-1')
    expect(await screen.findByText('Aucune session.')).toBeInTheDocument()
    const change = screen.getByRole('button', { name: 'modifier' })
    expectUnavailable(change, 'Les résidents ne peuvent pas modifier un collectif.')
    fireEvent.click(change)
    expect(screen.queryByRole('button', { name: 'enregistrer' })).not.toBeInTheDocument()
    expectUnavailable(screen.getByRole('button', { name: 'nouvelle candidature' }), 'Les résidents ne peuvent pas créer de candidature.')

    const remove = screen.getByRole('button', { name: 'supprimer le collectif' })
    expectUnavailable(remove, 'Les résidents ne peuvent pas supprimer un collectif.')
    fireEvent.click(remove)
    expect(confirm).not.toHaveBeenCalled()
  })

  it('tells residents that their role keeps them from deleting a collective, rather than its takeovers', async () => {
    mockFetch({ ...ONDES_PAGE, ...TAKEOVERS, '/api/admin/me': loggedInAs('resident') })
    renderAt('/admin/artistes/collectifs/collective-1')
    expect(await screen.findByRole('link', { name: named('sam. 14 nov. 2026') })).toBeInTheDocument()
    expectUnavailable(screen.getByRole('button', { name: 'supprimer le collectif' }), 'Les résidents ne peuvent pas supprimer un collectif.')
  })

  it("doesn't let residents add a takeover, nor change those that aren't theirs", async () => {
    const mine = { ...TAKEOVER, id: 'session-2', start: '2026-11-22T02:00:00.000Z', end: '2026-11-22T05:00:00.000Z', assignees: [{ id: 'resident-id', email: 'resident@example.com' }] }
    mockFetch({ ...ONDES_PAGE, '/api/admin/sessions?takeover=collective-1': { ok: true, sessions: [mine, TAKEOVER] }, '/api/admin/me': loggedInAs('resident') })
    renderAt('/admin/artistes/collectifs/collective-1')
    const why = 'Les résidents ne peuvent modifier que les sessions qui leur sont attribuées.'
    for (const name of ['Statut', 'Annonce']) {
      expect(await screen.findByRole('combobox', { name: named(`${name} : ONDES TAKEOVER, sam. 21 nov. 2026`) })).not.toHaveAttribute('aria-disabled')
      expectUnavailable(screen.getByRole('combobox', { name: named(`${name} : ONDES TAKEOVER, sam. 14 nov. 2026`) }), why)
    }
    expectUnavailable(screen.getByRole('button', { name: 'nouvelle session' }), 'Les résidents ne peuvent pas créer de session.')
  })

  it('announces a session of its takeovers from its row, which keeps it with its new value', async () => {
    mockFetch({ ...ONDES_PAGE, ...TAKEOVERS, 'PUT /api/admin/sessions/session-1/announced': { ok: true, session: { ...TAKEOVER, announced: true } } })
    renderAt('/admin/artistes/collectifs/collective-1')

    const announced = await screen.findByRole('combobox', { name: named('Annonce : ONDES TAKEOVER, sam. 14 nov. 2026') })
    expect(announced).toHaveValue('false')
    fireEvent.change(announced, { target: { value: 'true' } })

    await waitFor(() => expect(announced).toBeEnabled())
    expect(announced).toHaveValue('true')
    expect(jsonBody(requestsTo('PUT', '/api/admin/sessions/session-1/announced')[0])).toEqual({ announced: true })
    expect(within(screen.getByRole('table', { name: 'Sessions' })).getAllByRole('row')).toHaveLength(2)
  })

  it('keeps a session of its takeovers announced once its form is opened, then cancelled', async () => {
    mockFetch({ ...ONDES_PAGE, ...TAKEOVERS, 'PUT /api/admin/sessions/session-1/announced': { ok: true, session: { ...TAKEOVER, announced: true } } })
    renderAt('/admin/artistes/collectifs/collective-1')

    const name = named('Annonce : ONDES TAKEOVER, sam. 14 nov. 2026')
    const announced = await screen.findByRole('combobox', { name })
    fireEvent.change(announced, { target: { value: 'true' } })
    await waitFor(() => expect(announced).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'modifier' }))
    fireEvent.click(await screen.findByRole('button', { name: 'annuler' }))

    expect(await screen.findByRole('combobox', { name })).toHaveValue('true')
    expect(requestsTo('GET', '/api/admin/sessions?takeover=collective-1')).toHaveLength(1)
  })

  it('says why a session of its takeovers could not be announced, above them, naming it, which keeps its value', async () => {
    mockFetch({ ...ONDES_PAGE, ...TAKEOVERS, 'PUT /api/admin/sessions/session-1/announced': { ok: false, error: 'No such session' } })
    renderAt('/admin/artistes/collectifs/collective-1')

    const announced = await screen.findByRole('combobox', { name: named('Annonce : ONDES TAKEOVER, sam. 14 nov. 2026') })
    fireEvent.change(announced, { target: { value: 'true' } })

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent("L'annonce de « ONDES TAKEOVER, sam. 14 nov. 2026 » n'a pas pu être changée : No such session")
    expect(Boolean(alert.compareDocumentPosition(screen.getByRole('table', { name: 'Sessions' })) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true)
    await waitFor(() => expect(announced).toBeEnabled())
    expect(announced).toHaveValue('false')
  })

  it("changes the status of a session of its takeovers from its row, then loads its applications again, whose statuses that changes", async () => {
    const planned: Session = { ...TAKEOVER, status: 'planned', application: { id: 'application-1', receivedAt: APPLICATION.receivedAt } }
    const applications = (status: Application['status']) => ({ ok: true, applications: [{ ...APPLICATION, status }] })
    mockFetch({ ...ONDES_PAGE, '/api/admin/sessions?takeover=collective-1': { ok: true, sessions: [planned] }, '/api/admin/applications?collective=collective-1': applications('planned') })
    renderAt('/admin/artistes/collectifs/collective-1')
    const application = async () => within(await screen.findByRole('table', { name: 'Candidatures' })).getAllByRole('row')[1]
    await waitFor(async () => expect(await application()).toHaveTextContent(/planifiée/))

    // The applications as cancelling the takeover leaves them.
    mockFetch({
      ...ONDES_PAGE,
      '/api/admin/applications?collective=collective-1': applications('accepted'),
      'PUT /api/admin/sessions/session-1/status': { ok: true, session: { ...planned, status: 'cancelled' } },
    })
    const status = screen.getByRole('combobox', { name: named('Statut : ONDES TAKEOVER, sam. 14 nov. 2026') })
    fireEvent.change(status, { target: { value: 'cancelled' } })

    await waitFor(async () => expect(await application()).toHaveTextContent(/retenue/))
    expect(jsonBody(requestsTo('PUT', '/api/admin/sessions/session-1/status')[0])).toEqual({ status: 'cancelled' })
    expect(status).toHaveValue('cancelled')
    expect(status.closest('tr')).toHaveClass('admin-status-cancelled')
    expect(requestsTo('GET', '/api/admin/applications?collective=collective-1')).toHaveLength(1)
    expect(requestsTo('GET', '/api/admin/sessions?takeover=collective-1')).toHaveLength(0)
  })

  it('asks first when un-cancelling a session of its takeovers from its row, naming its sets, which stay cancelled', async () => {
    const cancelledSet = (id: string, performers: StudioSet['performers']): StudioSet => ({
      id,
      performers,
      durationMinutes: 60,
      performanceTypes: [],
      otherPerformanceType: '',
      genres: [],
      soundcloudTrack: null,
      youtubeVideo: null,
      youtubeVideoOffsetMs: 0,
      cover: null,
      applications: [],
      createdAt: TAKEOVER.createdAt,
      createdBy: TAKEOVER.createdBy,
      updatedBy: null,
      updatedAt: null,
      status: 'cancelled',
      statusUpdatedBy: null,
      statusUpdatedAt: null,
      staffPick: false,
      staffPickUpdatedBy: null,
      staffPickUpdatedAt: null,
    })
    const sets = [cancelledSet('set-1', [{ id: 'artist-1', name: 'Aurore' }]), cancelledSet('set-2', [{ id: 'artist-3', name: 'Cyan' }])]
    const cancelled: Session = { ...TAKEOVER, status: 'cancelled', sets }
    mockFetch({
      ...ONDES_PAGE,
      '/api/admin/sessions?takeover=collective-1': { ok: true, sessions: [cancelled] },
      'PUT /api/admin/sessions/session-1/status': { ok: true, session: { ...cancelled, status: 'done' } },
    })
    renderAt('/admin/artistes/collectifs/collective-1')
    const status = await screen.findByRole('combobox', { name: named('Statut : ONDES TAKEOVER, sam. 14 nov. 2026') })

    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    fireEvent.change(status, { target: { value: 'done' } })
    expect(confirm).toHaveBeenLastCalledWith('Ces sets resteront annulés\u00a0:\n• Set de Aurore\n• Set de Cyan\nMarquer la session comme jouée ?')
    await waitFor(() => expect(status).toBeEnabled())
    expect(status).toHaveValue('cancelled')
    expect(requestsTo('PUT', '/api/admin/sessions/session-1/status')).toHaveLength(0)

    fireEvent.change(status, { target: { value: 'done' } })
    await waitFor(() => expect(status.closest('tr')).toHaveClass('admin-status-done'))
    expect(jsonBody(requestsTo('PUT', '/api/admin/sessions/session-1/status')[0])).toEqual({ status: 'done' })
  })

  it("doesn't load its applications again when a takeover's status isn't changed, saying why above its takeovers when it couldn't be", async () => {
    const withEvent: Session = { ...TAKEOVER, raEvent: { id: '6683745', url: 'https://ra.co/events/6683745' } }
    mockFetch({
      ...ONDES_PAGE,
      '/api/admin/sessions?takeover=collective-1': { ok: true, sessions: [withEvent] },
      'PUT /api/admin/sessions/session-1/status': { ok: false, error: 'No such session' },
    })
    renderAt('/admin/artistes/collectifs/collective-1')
    const status = await screen.findByRole('combobox', { name: named('Statut : ONDES TAKEOVER, sam. 14 nov. 2026') })

    // Not confirmed.
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false)
    fireEvent.change(status, { target: { value: 'cancelled' } })
    expect(confirm).toHaveBeenLastCalledWith("L'événement sur RA ne sera pas modifié.\nAnnuler la session ?")
    await waitFor(() => expect(status).toBeEnabled())
    expect(status).toHaveValue('done')
    expect(requestsTo('PUT', '/api/admin/sessions/session-1/status')).toHaveLength(0)

    // Refused.
    fireEvent.change(status, { target: { value: 'planned' } })
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent("Le statut de « ONDES TAKEOVER, sam. 14 nov. 2026 » n'a pas pu être changé : No such session")
    expect(Boolean(alert.compareDocumentPosition(screen.getByRole('table', { name: 'Sessions' })) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true)
    await waitFor(() => expect(status).toBeEnabled())
    expect(status).toHaveValue('done')
    expect(requestsTo('GET', '/api/admin/applications?collective=collective-1')).toHaveLength(1)
  })

  it("shows the server's refusal when its sessions could not be loaded and it has takeovers, linking to the one in the way", async () => {
    const takeover: Session = { ...TAKEOVER, status: 'planned' }
    const error = 'This collective has takeovers: give them another collective, or another type, first'
    mockFetch({
      ...ONDES_PAGE,
      '/api/admin/sessions?takeover=collective-1': { ok: false, error: 'Boom' },
      'DELETE /api/admin/collectives/collective-1': { ok: false, error, session: takeover, set: null },
    })
    vi.spyOn(window, 'confirm').mockReturnValueOnce(true)
    renderAt('/admin/artistes/collectifs/collective-1')

    const remove = await screen.findByRole('button', { name: 'supprimer le collectif' })
    expect(remove).not.toHaveAttribute('aria-disabled')
    fireEvent.click(remove)
    const alert = await screen.findByText(/^Le collectif n'a pas pu être supprimé/)
    expect(alert).toHaveTextContent(`Le collectif n'a pas pu être supprimé : ${error} (ONDES TAKEOVER, sam. 14 nov. 2026)`)
    expect(within(alert).getByRole('link', { name: named('ONDES TAKEOVER, sam. 14 nov. 2026') })).toHaveAttribute('href', '/admin/sessions/session-1')
  })

  it('deletes the collective and its applications once confirmed, but not its artists, and goes back to the list', async () => {
    mockFetch({
      ...ONDES_PAGE,
      '/api/admin/applications?collective=collective-1': { ok: true, applications: [APPLICATION, { ...APPLICATION, id: 'application-2' }] },
      '/api/admin/sessions?takeover=collective-1': { ok: true, sessions: [] },
      'DELETE /api/admin/collectives/collective-1': { ok: true },
      '/api/admin/collectives': { ok: true, collectives: [] },
    })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    renderAt('/admin/artistes/collectifs/collective-1')

    expect(await screen.findByText(/^Le collectif, sa photo et ses candidatures seront supprimés/)).toHaveTextContent(
      'Le collectif, sa photo et ses candidatures seront supprimés pour de bon. Ses artistes restent, avec leurs propres candidatures.',
    )
    await screen.findByRole('table')
    fireEvent.click(screen.getByRole('button', { name: 'supprimer le collectif' }))
    expect(confirm).toHaveBeenLastCalledWith('Supprimer définitivement Ondes, sa photo et ses candidatures (2) ? Ses artistes restent.')
    expect(requestsTo('DELETE', '/api/admin/collectives/collective-1')).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: 'supprimer le collectif' }))
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/artistes$/))
    expect(requestsTo('DELETE', '/api/admin/collectives/collective-1')).toHaveLength(1)
  })

  it('says what deleting a collective without a photo or applications does', async () => {
    mockFetch({ ...ONDES_PAGE, '/api/admin/collectives/collective-1': { ok: true, collective: { ...ONDES, hasPhoto: false } } })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false)
    renderAt('/admin/artistes/collectifs/collective-1')

    expect(await screen.findByText(/^Le collectif et ses candidatures/)).toHaveTextContent(
      'Le collectif et ses candidatures seront supprimés pour de bon. Ses artistes restent, avec leurs propres candidatures.',
    )
    await screen.findByText('Aucune candidature.')
    fireEvent.click(screen.getByRole('button', { name: 'supprimer le collectif' }))
    expect(confirm).toHaveBeenLastCalledWith('Supprimer définitivement Ondes ? Ses artistes restent.')
  })
})

describe('Adding a collective', () => {
  it('sends the profile, its artists and the photo, then shows the new collective', async () => {
    const added: Collective = { ...ONDES, id: 'collective-3', name: 'Brise' }
    mockFetch({
      ...LOGGED_IN,
      '/api/admin/artists': { ok: true, artists: ARTISTS },
      'POST /api/admin/collectives': { ok: true, collective: added },
      '/api/admin/collectives/collective-3': { ok: true, collective: added },
    })
    renderAt('/admin/artistes/collectifs/nouveau')

    // Once the artists are loaded.
    await waitFor(() => expect(picker()).toBeEnabled())
    expect(screen.getByRole('heading', { level: 1, name: 'Nouveau collectif' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'artistes' })).toHaveAttribute('aria-current', 'page')
    expect(screen.queryByRole('group', { name: 'Tous les genres' })).not.toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Pays' })).toHaveValue('Canada')
    fireEvent.change(screen.getByLabelText('Nom du collectif'), { target: { value: 'Brise' } })
    pick('Aurore')
    addNew('Élise')
    fireEvent.change(screen.getByLabelText('Ville'), { target: { value: 'Gaspé' } })
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Une description.' } })
    fireEvent.change(screen.getByLabelText('Instagram'), { target: { value: 'https://instagram.com/brise' } })
    fireEvent.change(screen.getByLabelText('Adresse e-mail du contact'), { target: { value: 'brise@example.com' } })
    fireEvent.change(screen.getByLabelText('Téléphone du contact'), { target: { value: '418 555 0102' } })
    fireEvent.change(screen.getByLabelText('Photo'), { target: { files: [new File(['photo'], 'brise.jpg', { type: 'image/jpeg' })] } })
    fireEvent.click(screen.getByRole('button', { name: 'ajouter le collectif' }))

    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent('/admin/artistes/collectifs/collective-3'))
    const { profile, photo } = sent(requestsTo('POST', '/api/admin/collectives')[0])
    expect(profile).toEqual({
      name: 'Brise',
      members: [{ id: 'artist-1' }, { name: 'Élise' }],
      country: 'CA',
      city: 'Gaspé',
      description: 'Une description.',
      links: { instagram: 'brise' },
      email: 'brise@example.com',
      phone: '418 555 0102',
    })
    expect((photo as File).name).toBe('brise.jpg')
  })

  it('adds a collective with only its name and its artists, e.g. one known only by its past takeovers', async () => {
    const leftOut = { country: '', city: '', description: '', links: {}, email: null, phone: '' } as const
    const added: Collective = { ...ONDES, id: 'collective-3', name: 'Brise', ...leftOut }
    mockFetch({
      ...LOGGED_IN,
      '/api/admin/artists': { ok: true, artists: ARTISTS },
      'POST /api/admin/collectives': { ok: true, collective: added },
      '/api/admin/collectives/collective-3': { ok: true, collective: added },
    })
    renderAt('/admin/artistes/collectifs/nouveau')

    // Once the artists are loaded.
    await waitFor(() => expect(picker()).toBeEnabled())
    fireEvent.change(screen.getByLabelText('Nom du collectif'), { target: { value: 'Brise' } })
    addNew('Élise')
    const country = screen.getByRole('combobox', { name: 'Pays' })
    fireEvent.change(country, { target: { value: 'inconnu' } })
    fireEvent.mouseDown(screen.getByRole('option', { name: 'Pays inconnu' }))
    fireEvent.click(screen.getByRole('button', { name: 'ajouter le collectif' }))

    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent('/admin/artistes/collectifs/collective-3'))
    expect(sent(requestsTo('POST', '/api/admin/collectives')[0]).profile).toEqual({ name: 'Brise', members: [{ name: 'Élise' }], ...leftOut })
  })

  it('says that the name or the artists are missing only once the form is sent, but a name left typed once they are left', async () => {
    mockFetch({ ...LOGGED_IN, '/api/admin/artists': { ok: true, artists: ARTISTS } })
    renderAt('/admin/artistes/collectifs/nouveau')

    // Once the artists are loaded.
    await waitFor(() => expect(picker()).toBeEnabled())
    const name = screen.getByLabelText('Nom du collectif')
    act(() => name.focus())
    act(() => picker().focus())
    act(() => newArtist().focus())
    act(() => screen.getByLabelText('Ville').focus())
    expect(errorOf(name)).toBeNull()
    expect(errorOf(membersField())).toBeNull()

    fireEvent.change(newArtist(), { target: { value: 'Élise' } })
    act(() => newArtist().focus())
    act(() => screen.getByLabelText('Ville').focus())
    expect(errorOf(membersField())).toBe("« Élise » n'est pas ajouté : appuyer sur + pour l'ajouter.")
    // Cleared, the artists are missing again.
    fireEvent.change(newArtist(), { target: { value: '' } })
    expect(errorOf(membersField())).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'ajouter le collectif' }))
    expect(errorOf(name)).toBe('Indiquez le nom du collectif.')
    expect(errorOf(membersField())).toBe('Indiquez au moins un artiste du collectif.')
    expect(requestsTo('POST', '/api/admin/collectives')).toHaveLength(0)
  })

  it('says what is wrong with every field when the form is sent, and sends nothing', async () => {
    mockFetch({ ...LOGGED_IN, '/api/admin/artists': { ok: true, artists: ARTISTS } })
    renderAt('/admin/artistes/collectifs/nouveau')

    fireEvent.click(await screen.findByRole('button', { name: 'ajouter le collectif' }))
    expect(errorOf(screen.getByLabelText('Nom du collectif'))).toBe('Indiquez le nom du collectif.')
    expect(errorOf(membersField())).toBe('Indiquez au moins un artiste du collectif.')
    // Team members can leave these out, and the photo is optional.
    for (const label of ['Ville', 'Description', 'SoundCloud', 'Adresse e-mail du contact', 'Téléphone du contact', 'Photo']) {
      expect(errorOf(screen.getByLabelText(label))).toBeNull()
    }
    await waitFor(() => expect(screen.getByLabelText('Nom du collectif')).toHaveFocus())
    expect(requestsTo('POST', '/api/admin/collectives')).toHaveLength(0)
  })

  it("opens without waiting for the artists, which can't be picked, nor a new one added, until they're loaded, while the rest can be filled in", async () => {
    const artists = held()
    mockFetch({ ...LOGGED_IN, '/api/admin/artists': artists.body })
    renderAt('/admin/artistes/collectifs/nouveau')

    fireEvent.change(await screen.findByLabelText('Nom du collectif'), { target: { value: 'Brise' } })
    expect(picker()).toBeDisabled()
    // Rather than saying that the artists couldn't be loaded.
    expect(picker()).toHaveAttribute('placeholder', 'choisir un artiste…')
    // Since it can't be told yet that it's a known artist's name, neither with + nor with Enter.
    const plus = screen.getByRole('button', { name: 'ajouter ce nouvel artiste au collectif' })
    expectBusy(plus)
    addNew('Aurore')
    addNew('Aurore', { enter: true })
    expect(chosen()).toEqual([])
    expect(newArtist()).toHaveValue('Aurore')

    await artists.answer({ ok: true, artists: ARTISTS })
    expect(picker()).toBeEnabled()
    expectUsable(plus)
    expect(screen.getByText(/^Un artiste s'appelle déjà/)).toBeInTheDocument()
    fireEvent.change(newArtist(), { target: { value: '' } })
    pick('Aurore')
    addNew('Élise')
    expect(chosen()).toEqual(['1Aurore×', '2Élise (nouveau)×'])
    expect(screen.getByLabelText('Nom du collectif')).toHaveValue('Brise')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says when the artists could not be loaded, and only adds new ones', async () => {
    mockFetch({ ...LOGGED_IN, '/api/admin/artists': { ok: false, error: 'Boom' } })
    renderAt('/admin/artistes/collectifs/nouveau')

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Les artistes n'ont pas pu être chargés : Boom"))
    expect(picker()).toBeDisabled()
    expect(newArtist()).toBeEnabled()
  })
})
