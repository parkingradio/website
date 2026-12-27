import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { StrictMode } from 'react'
import { MemoryRouter, useLocation } from 'react-router'
import App from '../../app'
import { api } from '../../api/client'
import { DRAWER_SCREENS } from '../../drawer-context'
import { configBody, FORBIDDEN, UNAUTHORIZED, held, loggedInAs, mockFetch, requestsTo, stubMatchMedia } from '../../test-utils'

// The admin pages load on demand (see AdminPage in shell.tsx): load them up front, so that no test waits for them.
beforeAll(() => import('./admin-pages'))

const LOGGED_IN = { '/api/admin/me': loggedInAs('admin') }
const LOGGED_OUT = { '/api/admin/me': UNAUTHORIZED }
const SESSION_ENDED = 'La session a pris fin. Connectez-vous à nouveau pour continuer.'

function CurrentPath() {
  return <div data-testid="path">{useLocation().pathname}</div>
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
      <CurrentPath />
    </MemoryRouter>,
  )
}

const adminMenu = () => screen.getByRole('navigation', { name: 'admin' })

function logIn() {
  fireEvent.change(screen.getByLabelText('Courriel'), { target: { value: 'admin@example.com' } })
  fireEvent.change(screen.getByLabelText('Mot de passe'), { target: { value: 'correct-password' } })
  fireEvent.click(screen.getByRole('button', { name: 'se connecter' }))
}

describe('Admin pages', () => {
  it('shows the first section at /admin', async () => {
    mockFetch(LOGGED_IN)
    renderAt('/admin')

    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Calendrier' })).toBeInTheDocument())
    expect(screen.getByTestId('path')).toHaveTextContent('/admin/calendrier')
    expect(within(adminMenu()).getByText('admin@example.com')).toBeInTheDocument()
  })

  it('links to every section from the menu, in order', async () => {
    mockFetch(LOGGED_IN)
    renderAt('/admin')

    await waitFor(() => expect(adminMenu()).toBeInTheDocument())
    expect(within(adminMenu()).getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['calendrier', '/admin/calendrier'],
      ['candidatures', '/admin/candidatures'],
      ['sessions', '/admin/sessions'],
      ['sets', '/admin/sets'],
      ['artistes', '/admin/artistes'],
      ['rotation radio', '/admin/rotation'],
      ['en direct', '/admin/direct'],
      ['intégrations', '/admin/integrations'],
      ['équipe', '/admin/equipe'],
      ['configuration', '/admin/configuration'],
    ])
  })

  it('shows the login form in place of the page while logged out, then the page once logged in', async () => {
    mockFetch({ ...LOGGED_OUT, '/api/auth/login': { ok: true, id: 'admin-id', email: 'admin@example.com', role: 'admin' }, '/api/admin/invite': { ok: true } })
    renderAt('/admin/equipe')

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Connexion' })).toBeInTheDocument())
    expect(screen.queryByRole('navigation', { name: 'admin' })).not.toBeInTheDocument()
    expect(screen.queryByText(SESSION_ENDED)).not.toBeInTheDocument()

    logIn()

    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Équipe' })).toBeInTheDocument())
    expect(screen.getByTestId('path')).toHaveTextContent('/admin/equipe')
  })

  it('shows the login form again after logging out', async () => {
    mockFetch({ ...LOGGED_IN, '/api/auth/logout': { ok: true } })
    renderAt('/admin/equipe')

    await waitFor(() => expect(adminMenu()).toBeInTheDocument())
    fireEvent.click(within(adminMenu()).getByRole('button', { name: 'se déconnecter' }))

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Connexion' })).toBeInTheDocument())
    expect(screen.queryByText(SESSION_ENDED)).not.toBeInTheDocument()
    // Without a body, which it doesn't take, nor a Content-Type, which the server would refuse without one.
    const [logout] = requestsTo('POST', '/api/auth/logout')
    expect(logout.body).toBe('')
    expect(new Headers(logout.headers).has('content-type')).toBe(false)
  })

  it('stays logged in when logging out fails, and says so until trying again', async () => {
    mockFetch({ ...LOGGED_IN, '/api/admin/team-members': { ok: true, teamMembers: [] }, '/api/auth/logout': { ok: false, error: 'Internal server error' } })
    renderAt('/admin/equipe')

    await waitFor(() => expect(adminMenu()).toBeInTheDocument())
    const logout = within(adminMenu()).getByRole('button', { name: 'se déconnecter' })
    fireEvent.click(logout)

    await waitFor(() => expect(within(adminMenu()).getByRole('alert')).toHaveTextContent('La déconnexion a échoué : Internal server error'))
    expect(requestsTo('POST', '/api/auth/logout')).toHaveLength(1)

    fireEvent.click(logout)
    expect(within(adminMenu()).queryByRole('alert')).not.toBeInTheDocument()
    await waitFor(() => expect(requestsTo('POST', '/api/auth/logout')).toHaveLength(2))
    await waitFor(() => expect(within(adminMenu()).getByRole('alert')).toBeInTheDocument())
  })

  it('shows the login form when the session ends while a page is open, then the page, loaded anew, once logged in', async () => {
    // Every request of the section fails, as they would once the session ended.
    mockFetch({ ...LOGGED_IN, '/api/admin/applications': UNAUTHORIZED, '/api/admin/artists': UNAUTHORIZED, '/api/admin/collectives': UNAUTHORIZED })
    renderAt('/admin/candidatures')

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Connexion' })).toBeInTheDocument())
    expect(screen.getByText(SESSION_ENDED)).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'admin' })).not.toBeInTheDocument()
    expect(screen.getByTestId('path')).toHaveTextContent('/admin/candidatures')

    mockFetch({
      ...LOGGED_IN,
      '/api/admin/applications': { ok: true, applications: [] },
      '/api/admin/artists': { ok: true, artists: [] },
      '/api/admin/collectives': { ok: true, collectives: [] },
      '/api/auth/login': { ok: true, id: 'admin-id', email: 'admin@example.com', role: 'admin' },
    })
    logIn()

    await waitFor(() => expect(screen.getByText('Aucune candidature.')).toBeInTheDocument())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByText(SESSION_ENDED)).not.toBeInTheDocument()
    expect(screen.getByTestId('path')).toHaveTextContent('/admin/candidatures')
  })

  it('shows the login form when the session ends, in StrictMode too', async () => {
    mockFetch({ ...LOGGED_IN, '/api/admin/team-members': UNAUTHORIZED })
    render(
      <StrictMode>
        <MemoryRouter initialEntries={['/admin/equipe']}>
          <App />
        </MemoryRouter>
      </StrictMode>,
    )

    await waitFor(() => expect(screen.getByText(SESSION_ENDED)).toBeInTheDocument())
    expect(screen.getAllByRole('heading', { name: 'Connexion' })).toHaveLength(1)
  })

  it("doesn't say that the session ended after logging out, even when a request fails with 401 meanwhile", async () => {
    mockFetch({ ...LOGGED_IN, '/api/admin/team-members': { ok: true, teamMembers: [] }, '/api/admin/features': UNAUTHORIZED, '/api/auth/logout': { ok: true } })
    // A request of the section's, which fails with 401 while the logout is under way.
    const answer = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (input instanceof Request && input.url.endsWith('/api/auth/logout')) await api.GET('/api/admin/features')
      return answer(input, init)
    })
    renderAt('/admin/equipe')

    await waitFor(() => expect(adminMenu()).toBeInTheDocument())
    fireEvent.click(within(adminMenu()).getByRole('button', { name: 'se déconnecter' }))

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Connexion' })).toBeInTheDocument())
    await waitFor(() => expect(requestsTo('POST', '/api/auth/logout')).toHaveLength(1))
    expect(screen.queryByText(SESSION_ENDED)).not.toBeInTheDocument()
  })

  it('stops listening for the session ending once the admin pages are gone', async () => {
    mockFetch({ ...LOGGED_IN, '/api/admin/team-members': { ok: true, teamMembers: [] }, '/api/admin/features': UNAUTHORIZED })
    const { unmount } = renderAt('/admin/equipe')
    await waitFor(() => expect(adminMenu()).toBeInTheDocument())
    const error = vi.spyOn(console, 'error')

    unmount()
    expect(await api.GET('/api/admin/features')).toEqual({ ok: false, error: 'Unauthorized', status: 401 })
    expect(error).not.toHaveBeenCalled()
  })

  it("says so, rather than showing the login form, when it can't tell whether there's a session", async () => {
    // Firefox's message, which already ends with a period.
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('NetworkError when attempting to fetch resource.'))))
    renderAt('/admin/equipe')

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        "La session n'a pas pu être vérifiée : NetworkError when attempting to fetch resource. Rechargez la page pour réessayer.",
      ),
    )
    expect(screen.queryByRole('heading', { name: 'Connexion' })).not.toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'admin' })).not.toBeInTheDocument()
  })
})

// The drawer is the full-screen menu with the `nouveau-menu` flag on, and the legacy bar's drawer with it off.
describe.each([
  { bar: 'the legacy bar', nouveauMenu: false },
  { bar: 'the new bar', nouveauMenu: true },
])('The menu in the drawer, on narrow screens, with $bar', ({ nouveauMenu }) => {
  const TEAM = { '/api/admin/team-members': { ok: true, teamMembers: [] } }
  const TWO_CONFLICTS = { '/api/admin/calendar/conflicts?approved=false': { ok: true, total: 2, conflicts: [] } }
  const CONFIG_OF_BAR = { '/api/config': configBody({ 'nouveau-menu': nouveauMenu }) }
  const narrow = (query: string) => query === DRAWER_SCREENS
  const wide = () => false
  // The navigation bar's, rather than the admin menu's, which can be in it.
  const button = () => within(screen.getAllByRole('navigation')[0]).getByRole('button', { name: /^(menu|fermer)(,|$)/ })
  const drawer = () => document.getElementById(button().getAttribute('aria-controls')!)!
  const open = () => fireEvent.click(button())
  // The new bar's button says what it does while the drawer is open, and the legacy bar's is an icon.
  const OPEN_BUTTON = nouveauMenu ? 'fermer' : 'menu'
  const SITE = ['parking.radio', 'programmation', 'archives', 'synth meetups', 'appliquer', 'contribuer', ...(nouveauMenu ? ['à propos'] : []), 'merch']
  // Expects the drawer's links to be named `names`, in this order, as screen readers read them, e.g. without the new
  // bar's numbers.
  const expectLinks = (names: string[]) => {
    const links = within(drawer()).getAllByRole('link')
    expect(links).toHaveLength(names.length)
    links.forEach((link, index) => expect(link).toHaveAccessibleName(names[index]))
  }

  it('is above the links of the public pages, only once logged in', async () => {
    stubMatchMedia(narrow)
    mockFetch({ ...CONFIG_OF_BAR, ...LOGGED_OUT, ...TEAM, '/api/auth/login': loggedInAs('admin') })
    renderAt('/admin/equipe')
    await screen.findByRole('heading', { name: 'Connexion' })
    await waitFor(() => expectLinks(SITE))

    logIn()
    await waitFor(() => expect(drawer()).toContainElement(adminMenu()))
    const sections = within(adminMenu()).getAllByRole('link').map((link) => link.textContent!)
    expect(sections[0]).toBe('calendrier')
    expectLinks([...sections, ...SITE])
    expect(within(adminMenu()).getByText('admin@example.com')).toBeInTheDocument()
  })

  it("gives the button how many conflicts there are while it's closed, but not on the public pages", async () => {
    stubMatchMedia(narrow)
    mockFetch({ ...CONFIG_OF_BAR, ...LOGGED_IN, ...TEAM, ...TWO_CONFLICTS })
    renderAt('/admin/equipe')

    await waitFor(() => expect(button()).toHaveAccessibleName('menu, 2 conflits'))
    expect(within(button()).getByText('2')).toHaveClass('count-badge')
    open()
    expect(button()).toHaveAccessibleName(OPEN_BUTTON)
    expect(button().querySelector('.count-badge')).toBeNull()
    expect(within(adminMenu()).getByRole('link', { name: 'calendrier, 2 conflits' })).toBeInTheDocument()

    fireEvent.click(within(drawer()).getByRole('link', { name: 'contribuer' }))
    expect(button()).toHaveAttribute('aria-expanded', 'false')
    expect(button()).toHaveAccessibleName('menu')
    expect(screen.queryByRole('navigation', { name: 'admin' })).not.toBeInTheDocument()
  })

  it('closes the drawer when logging out, but not when that fails, which it says', async () => {
    stubMatchMedia(narrow)
    mockFetch({ ...CONFIG_OF_BAR, ...LOGGED_IN, ...TEAM, ...TWO_CONFLICTS, '/api/auth/logout': { ok: false, error: 'Internal server error' } })
    renderAt('/admin/equipe')
    await waitFor(() => expect(button()).toHaveAccessibleName('menu, 2 conflits'))
    open()
    const logout = within(adminMenu()).getByRole('button', { name: 'se déconnecter' })
    fireEvent.click(logout)
    await waitFor(() => expect(within(drawer()).getByRole('alert')).toHaveTextContent('La déconnexion a échoué : Internal server error'))
    expect(button()).toHaveAttribute('aria-expanded', 'true')

    mockFetch({ '/api/auth/logout': { ok: true } })
    fireEvent.click(logout)
    await screen.findByRole('heading', { name: 'Connexion' })
    expect(button()).toHaveAttribute('aria-expanded', 'false')
    expect(button()).toHaveAccessibleName('menu')
  })

  it('closes the drawer when the session ends, e.g. as the tab is shown again', async () => {
    stubMatchMedia(narrow)
    mockFetch({ ...CONFIG_OF_BAR, ...LOGGED_IN, ...TEAM, '/api/admin/features': UNAUTHORIZED })
    renderAt('/admin/equipe')
    await waitFor(() => expect(adminMenu()).toBeInTheDocument())
    open()
    expect(button()).toHaveAttribute('aria-expanded', 'true')

    await act(() => api.GET('/api/admin/features'))
    expect(screen.getByText(SESSION_ENDED)).toBeInTheDocument()
    expect(button()).toHaveAttribute('aria-expanded', 'false')
  })

  it("moves on its own when the window's width changes: the section keeps what's typed in its form", async () => {
    const screens = stubMatchMedia(wide)
    mockFetch({ ...CONFIG_OF_BAR, ...LOGGED_IN, ...TEAM })
    renderAt('/admin/equipe')
    const email = await screen.findByRole('textbox', { name: 'Courriel' })
    await screen.findByRole('button', { name: 'menu' })
    fireEvent.change(email, { target: { value: 'new@exam' } })
    expect(drawer()).not.toContainElement(adminMenu())

    screens.change(narrow)
    expect(drawer()).toContainElement(adminMenu())
    open()
    screens.change(wide)
    expect(drawer()).not.toContainElement(adminMenu())
    expect(button()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByRole('textbox', { name: 'Courriel' })).toBe(email)
    expect(email).toHaveValue('new@exam')
  })
})

describe('What each role sees', () => {
  const TEAM = '/api/admin/team-members'
  const TEAM_LISTED = { [TEAM]: { ok: true, total: 0, teamMembers: [] } }
  const NO_CONNECTIONS = { '/api/admin/connections': { ok: true, connections: [] } }
  const menuLinks = () => within(adminMenu()).getAllByRole('link').map((link) => link.textContent)
  // Every request `fetch` was asked to make, by its URL.
  const requested = () => vi.mocked(fetch).mock.calls.map(([input]) => (input instanceof Request ? input.url.slice(location.origin.length) : String(input)))

  it("doesn't list in the menu the sections a role isn't for", async () => {
    mockFetch({ '/api/admin/me': loggedInAs('resident') })
    const resident = renderAt('/admin/integrations')
    await waitFor(() => expect(adminMenu()).toBeInTheDocument())
    expect(menuLinks()).toEqual(['calendrier', 'candidatures', 'sessions', 'sets', 'artistes', 'intégrations'])
    resident.unmount()

    mockFetch({ '/api/admin/me': loggedInAs('staff') })
    renderAt('/admin/integrations')
    await waitFor(() => expect(adminMenu()).toBeInTheDocument())
    expect(menuLinks()).toEqual(['calendrier', 'candidatures', 'sessions', 'sets', 'artistes', 'rotation radio', 'en direct', 'intégrations'])
  })

  // « Page introuvable », as for an unknown address under /admin, with the menu.
  const expectNotFound = async () => {
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Page introuvable' })).toBeInTheDocument())
    expect(adminMenu()).toBeInTheDocument()
    expect(document.querySelector('.admin .not-found')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'retour au calendrier\u00a0→' })).toHaveAttribute('href', '/admin')
  }

  it.each([
    ['/admin/rotation', 'resident'],
    ['/admin/direct', 'resident'],
    ['/admin/configuration', 'resident'],
    ['/admin/configuration', 'staff'],
    ['/admin/equipe', 'resident'],
    ['/admin/equipe/', 'staff'],
    // The pages that add a session, an artist, a collective or an application, in sections that residents see.
    ['/admin/sessions/nouvelle', 'resident'],
    ['/admin/artistes/nouveau', 'resident'],
    ['/admin/artistes/collectifs/nouveau', 'resident'],
    ['/admin/candidatures/nouvelle', 'resident'],
    // The router finds pages whatever the case of their address.
    ['/admin/Equipe', 'resident'],
    ['/admin/CONFIGURATION', 'staff'],
  ] as const)("shows « Page introuvable » at %s, for the role %s, without showing the page", async (path, role) => {
    mockFetch({ '/api/admin/me': loggedInAs(role) })
    renderAt(path)

    await expectNotFound()
    expect(screen.getByTestId('path')).toHaveTextContent(path)
    // Nothing but the session, the badge, the configuration and the player.
    expect(requested().filter((url) => url.startsWith('/api/admin/') && !url.startsWith('/api/admin/calendar/conflicts'))).toEqual(['/api/admin/me'])
  })

  it('shows « Page introuvable » once logged in through the form, with the role logging in gives', async () => {
    // The session can't be read again, so the role can only be the one logging in gives.
    mockFetch({ ...LOGGED_OUT, '/api/auth/login': loggedInAs('staff') })
    renderAt('/admin/configuration')
    await screen.findByRole('heading', { name: 'Connexion' })

    logIn()
    await expectNotFound()
    expect(within(adminMenu()).getByText('staff@example.com')).toBeInTheDocument()
    expect(requested().filter((url) => url.startsWith('/api/admin/') && !url.startsWith('/api/admin/calendar/conflicts'))).toEqual(['/api/admin/me'])
  })

  it('shows « Page introuvable » at an unknown address, with the menu, once logged in', async () => {
    mockFetch(LOGGED_OUT)
    const loggedOut = renderAt('/admin/foo')
    await screen.findByRole('button', { name: 'se connecter' })
    expect(screen.queryByRole('heading', { name: 'Page introuvable' })).not.toBeInTheDocument()
    loggedOut.unmount()

    mockFetch(LOGGED_IN)
    renderAt('/admin/foo')
    await expectNotFound()
  })

  it('reads the role again when another page opens, and follows it', async () => {
    mockFetch({ ...LOGGED_IN, ...TEAM_LISTED, ...NO_CONNECTIONS })
    renderAt('/admin/equipe')
    await screen.findByRole('heading', { level: 1, name: 'Équipe' })
    expect(requestsTo('GET', '/api/admin/me')).toHaveLength(1)

    mockFetch({ '/api/admin/me': loggedInAs('resident'), ...NO_CONNECTIONS })
    fireEvent.click(within(adminMenu()).getByRole('link', { name: 'intégrations' }))
    await waitFor(() => expect(menuLinks()).toEqual(['calendrier', 'candidatures', 'sessions', 'sets', 'artistes', 'intégrations']))
    expect(within(adminMenu()).getByText('resident@example.com')).toBeInTheDocument()
  })

  it('reads the role again as soon as the server refuses a request for it, and stops showing what it is no longer for', async () => {
    const team = held()
    mockFetch({ ...LOGGED_IN, [TEAM]: team.body })
    renderAt('/admin/equipe')
    await screen.findByRole('heading', { level: 1, name: 'Équipe' })

    // Meanwhile, another admin made them staff.
    mockFetch({ '/api/admin/me': loggedInAs('staff') })
    await team.answer(FORBIDDEN)
    await expectNotFound()
    expect(within(adminMenu()).queryByRole('link', { name: 'équipe' })).not.toBeInTheDocument()
  })

  it('reads the role once at a time, and once more when it was asked for meanwhile', async () => {
    mockFetch({ ...LOGGED_IN, ...TEAM_LISTED, ...NO_CONNECTIONS })
    renderAt('/admin/equipe')
    await screen.findByRole('heading', { level: 1, name: 'Équipe' })

    const me = held()
    mockFetch({ ...TEAM_LISTED, ...NO_CONNECTIONS, '/api/admin/me': me.body })
    fireEvent.click(within(adminMenu()).getByRole('link', { name: 'intégrations' }))
    fireEvent.click(within(adminMenu()).getByRole('link', { name: 'équipe' }))
    fireEvent.click(within(adminMenu()).getByRole('link', { name: 'intégrations' }))
    await screen.findByRole('heading', { level: 1, name: 'Intégrations' })
    expect(requestsTo('GET', '/api/admin/me')).toHaveLength(1)

    await me.answer(LOGGED_IN['/api/admin/me'])
    await waitFor(() => expect(requestsTo('GET', '/api/admin/me')).toHaveLength(2))
    await act(async () => {})
    expect(requestsTo('GET', '/api/admin/me')).toHaveLength(2)
  })

  it('reads the role once more when a request is refused while it was read, since the role may have changed after', async () => {
    mockFetch({ ...LOGGED_IN, ...NO_CONNECTIONS })
    renderAt('/admin/integrations')
    await screen.findByRole('heading', { level: 1, name: 'Intégrations' })

    // Opening Équipe reads the role, and the team, which is refused, since another admin has just made them staff.
    const me = held()
    mockFetch({ '/api/admin/me': me.body, [TEAM]: FORBIDDEN })
    fireEvent.click(within(adminMenu()).getByRole('link', { name: 'équipe' }))
    await waitFor(() => expect(requestsTo('GET', TEAM)).toHaveLength(1))

    mockFetch({ '/api/admin/me': loggedInAs('staff'), [TEAM]: FORBIDDEN })
    // The role read when Équipe opened, before the change.
    await me.answer(LOGGED_IN['/api/admin/me'])
    await expectNotFound()
    expect(within(adminMenu()).queryByRole('link', { name: 'équipe' })).not.toBeInTheDocument()
  })

  it("doesn't read the role again when reading it is what's refused", async () => {
    mockFetch({ ...LOGGED_IN, ...TEAM_LISTED })
    renderAt('/admin/equipe')
    await screen.findByRole('heading', { level: 1, name: 'Équipe' })

    mockFetch({ '/api/admin/me': FORBIDDEN, ...NO_CONNECTIONS })
    fireEvent.click(within(adminMenu()).getByRole('link', { name: 'intégrations' }))
    await screen.findByText('Aucune application connectée.')
    await waitFor(() => expect(requestsTo('GET', '/api/admin/me')).toHaveLength(1))
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(requestsTo('GET', '/api/admin/me')).toHaveLength(1)
  })

  it('shows the login form when the session ends while the role is read again', async () => {
    mockFetch({ ...LOGGED_IN, ...NO_CONNECTIONS })
    renderAt('/admin/integrations')
    await screen.findByRole('heading', { level: 1, name: 'Intégrations' })

    const me = held()
    mockFetch({ '/api/admin/me': me.body, [TEAM]: FORBIDDEN })
    fireEvent.click(within(adminMenu()).getByRole('link', { name: 'équipe' }))
    await waitFor(() => expect(requestsTo('GET', TEAM)).toHaveLength(1))

    mockFetch({ '/api/admin/me': UNAUTHORIZED })
    await me.answer(LOGGED_IN['/api/admin/me'])
    await waitFor(() => expect(screen.getByText(SESSION_ENDED)).toBeInTheDocument())
    expect(screen.queryByRole('navigation', { name: 'admin' })).not.toBeInTheDocument()
    expect(requestsTo('GET', '/api/admin/me')).toHaveLength(1)
  })

  it("reads the role again when the tab is shown, without showing the page anew while it's the same", async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      mockFetch({ ...LOGGED_IN, ...TEAM_LISTED })
      renderAt('/admin/equipe')
      await screen.findByRole('heading', { level: 1, name: 'Équipe' })
      await waitFor(() => expect(requestsTo('GET', TEAM)).toHaveLength(1))

      vi.setSystemTime(Date.now() + 61 * 1000)
      document.dispatchEvent(new Event('visibilitychange'))
      await waitFor(() => expect(requestsTo('GET', '/api/admin/me')).toHaveLength(2))
      await act(async () => {})
      expect(requestsTo('GET', TEAM)).toHaveLength(1)

      mockFetch({ '/api/admin/me': loggedInAs('staff'), ...TEAM_LISTED })
      vi.setSystemTime(Date.now() + 61 * 1000)
      document.dispatchEvent(new Event('visibilitychange'))
      await expectNotFound()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("The menu's badge on calendrier", () => {
  const FEED = {
    name: "Calendrier de l'équipe",
    kind: 'unavailabilities',
    createdBy: 'admin@example.com',
    createdAt: '2026-11-01T12:00:00Z',
    updatedBy: null,
    updatedAt: null,
    readAt: '2026-11-19T11:50:00-05:00',
    error: null,
  }
  // Today is November 19, 2026, in Québec.
  const NOW = new Date('2026-11-19T12:00:00-05:00')
  // What the badge reads: the conflicts that aren't approved.
  const TODAY = '/api/admin/calendar/conflicts?approved=false'
  // What Calendrier reads: the calendar of November's grid, and every conflict of the year ahead.
  const NOVEMBER = '/api/admin/calendar?from=2026-11-01&to=2026-12-05'
  const CONFLICTS = '/api/admin/calendar/conflicts'
  const ADMINS = { '/api/admin/team-members': { ok: true, teamMembers: [] } }
  const calendar = {
    ok: true,
    today: '2026-11-19',
    feeds: [{ ...FEED, id: 'team' }],
    sessions: [],
    unavailabilities: [],
    availability: [],
    unprotectedSessions: [],
    unassignedSessions: [],
    undatedSessions: [],
  }
  // Unavailabilities, each in conflict with a session, in June, then as many that are approved, which don't count.
  const conflicts = (count: number, approved = 0) => {
    const listed = Array.from({ length: count + approved }, (_, i) => ({
      id: `conflict-${i}`,
      start: '2027-06-05T21:00:00-04:00',
      end: '2027-06-05T23:00:00-04:00',
      session: { id: 'session-1', title: 'SOIRÉE', start: '2027-06-05T21:00:00-04:00', end: '2027-06-05T23:00:00-04:00', status: 'planned' },
      unavailability: { feedId: 'team', start: '2027-06-05T20:00:00-04:00', end: '2027-06-06T00:00:00-04:00', wholeDay: false, title: `RÉPARATION ${i + 1}` },
      approval: i < count ? null : { reason: 'Prévu', approvedBy: 'admin@example.com', approvedAt: '2026-11-18T12:00:00-05:00' },
    }))
    return { ok: true, from: '2026-11-19', to: '2027-11-18', feeds: [{ ...FEED, id: 'team' }], total: listed.length, conflicts: listed }
  }
  const link = () => within(adminMenu()).getByRole('link', { name: /^calendrier/ })

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
  })
  afterEach(() => vi.useRealTimers())

  it('gives how many conflicts there are', async () => {
    mockFetch({ ...LOGGED_IN, ...ADMINS, [TODAY]: conflicts(2) })
    const first = renderAt('/admin/equipe')

    await waitFor(() => expect(link()).toHaveAccessibleName('calendrier, 2 conflits'))
    expect(link()).toHaveAttribute('href', '/admin/calendrier')
    expect(link().querySelector('.count-badge')).toHaveTextContent('2')
    first.unmount()

    mockFetch({ ...LOGGED_IN, ...ADMINS, [TODAY]: conflicts(1) })
    const second = renderAt('/admin/equipe')
    await waitFor(() => expect(link()).toHaveAccessibleName('calendrier, 1 conflit'))
    second.unmount()

    mockFetch({ ...LOGGED_IN, ...ADMINS, [TODAY]: conflicts(0) })
    renderAt('/admin/equipe')
    await waitFor(() => expect(requestsTo('GET', TODAY)).toHaveLength(1))
    await screen.findByRole('heading', { level: 1, name: 'Équipe' })
    expect(link()).toHaveAccessibleName('calendrier')
  })

  it("is read again each time another page opens, and stays as it was when it can't be", async () => {
    mockFetch({ ...LOGGED_IN, ...ADMINS, [TODAY]: { ok: false, error: 'Internal server error' } })
    renderAt('/admin/equipe')
    await waitFor(() => expect(requestsTo('GET', TODAY)).toHaveLength(1))
    expect(link()).toHaveAccessibleName('calendrier')

    mockFetch({ ...LOGGED_IN, ...ADMINS, [TODAY]: conflicts(3) })
    fireEvent.click(within(adminMenu()).getByRole('link', { name: 'rotation radio' }))
    await waitFor(() => expect(link()).toHaveAccessibleName('calendrier, 3 conflits'))

    mockFetch({ ...LOGGED_IN, ...ADMINS, [TODAY]: { ok: false, error: 'Internal server error' } })
    fireEvent.click(within(adminMenu()).getByRole('link', { name: 'équipe' }))
    await waitFor(() => expect(requestsTo('GET', TODAY)).toHaveLength(1))
    await screen.findByRole('heading', { level: 1, name: 'Équipe' })
    expect(link()).toHaveAccessibleName('calendrier, 3 conflits')
  })

  it("isn't read on Calendrier, or on /admin, which leads to it, but follows what the page reads", async () => {
    // Only those that aren't approved count.
    mockFetch({ ...LOGGED_IN, [NOVEMBER]: calendar, [CONFLICTS]: conflicts(2, 1) })
    renderAt('/admin')

    await waitFor(() => expect(link()).toHaveAccessibleName('calendrier, 2 conflits'))
    expect(requestsTo('GET', TODAY)).toHaveLength(0)
    expect(requestsTo('GET', CONFLICTS)).toHaveLength(1)
  })

  it("doesn't take an answer that comes once Calendrier is open", async () => {
    const late = held()
    mockFetch({ ...LOGGED_IN, ...ADMINS, [TODAY]: late.body, [NOVEMBER]: calendar, [CONFLICTS]: conflicts(1, 1) })
    renderAt('/admin/equipe')
    await waitFor(() => expect(requestsTo('GET', TODAY)).toHaveLength(1))

    fireEvent.click(link())
    await waitFor(() => expect(link()).toHaveAccessibleName('calendrier, 1 conflit'))
    await late.answer(conflicts(5))
    expect(link()).toHaveAccessibleName('calendrier, 1 conflit')
  })

  it('is read again when the tab is shown, at most once a minute', async () => {
    mockFetch({ ...LOGGED_IN, ...ADMINS, [TODAY]: conflicts(1) })
    renderAt('/admin/equipe')
    await waitFor(() => expect(link()).toHaveAccessibleName('calendrier, 1 conflit'))

    mockFetch({ ...LOGGED_IN, ...ADMINS, [TODAY]: conflicts(2) })
    document.dispatchEvent(new Event('visibilitychange'))
    vi.setSystemTime(NOW.getTime() + 61 * 1000)
    document.dispatchEvent(new Event('visibilitychange'))
    document.dispatchEvent(new Event('visibilitychange'))
    await waitFor(() => expect(link()).toHaveAccessibleName('calendrier, 2 conflits'))
    expect(requestsTo('GET', TODAY)).toHaveLength(1)
  })
})
