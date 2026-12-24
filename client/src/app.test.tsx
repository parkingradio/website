import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, useNavigate } from 'react-router'
import App from './app'
import { UNAUTHORIZED, mockFetch } from './test-utils'

// The admin pages load on demand (see AdminPage in pages/admin/shell.tsx): load them up front, so that no test waits
// for them.
beforeAll(() => import('./pages/admin/admin-pages'))

describe('App', () => {
  it('renders the home page at /, once it knows which version to show', async () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <App />
      </MemoryRouter>,
    )
    expect(await screen.findByTitle('Parking Radio Discord')).toBeInTheDocument()
  })

  it('renders the navbar with links to every page, once it knows which one to show', async () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <App />
      </MemoryRouter>,
    )
    expect(await screen.findByRole('link', { name: 'archives' })).toHaveAttribute('href', '/archives')
    expect(screen.getByRole('link', { name: 'programmation' })).toHaveAttribute(
      'href',
      '/programmation',
    )
    expect(screen.getByRole('link', { name: 'synth meetups' })).toHaveAttribute(
      'href',
      '/synth-meetups',
    )
    expect(screen.getByRole('link', { name: 'appliquer' })).toHaveAttribute('href', '/appliquer')
    expect(screen.getByRole('link', { name: 'contribuer' })).toHaveAttribute('href', '/contribuer')
    expect(screen.getByRole('link', { name: 'merch' })).toHaveAttribute(
      'href',
      'https://parkingdotradio.bigcartel.com/products',
    )
  })

  it('renders the rotating logo, linking back to the home page', async () => {
    render(
      <MemoryRouter initialEntries={['/archives']}>
        <App />
      </MemoryRouter>,
    )
    // Once /api/config resolves, which has the assets' domain and which navigation bar to show.
    const logo = await screen.findByAltText('parking.radio')
    expect(logo.closest('a')).toHaveAttribute('href', '/')
    expect(logo).toHaveAttribute('src', 'https://assets.example.test/p_3d_spin.gif')
  })

  it('renders /accept-invite', async () => {
    mockFetch({ '/api/admin/me': UNAUTHORIZED, '/api/auth/invite?token=abc': { ok: true, email: 'invited@example.com' } })
    render(
      <MemoryRouter initialEntries={['/accept-invite?token=abc']}>
        <App />
      </MemoryRouter>,
    )
    expect(await screen.findByRole('heading', { name: 'Choisir un mot de passe' })).toBeInTheDocument()
    expect(await screen.findByLabelText('Mot de passe')).toBeInTheDocument()
  })

  it.each(['/foo', '/autoriser/termine/x'])('renders a not found page, with the navbar, at %s', async (path) => {
    render(
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'Page introuvable' })).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'archives' })).toBeInTheDocument()
  })
})

describe("when the admin pages can't be loaded", () => {
  afterEach(() => {
    vi.doUnmock('./pages/admin/admin-pages')
    vi.resetModules()
  })

  it('says so in their place, under the navbar, until the page is reloaded', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    // An App module loads them once, hence a new one.
    vi.resetModules()
    vi.doMock('./pages/admin/admin-pages', () => {
      throw new Error('Failed to fetch dynamically imported module')
    })
    const { default: App } = await import('./app')
    function GoTo({ path }: { path: string }) {
      const navigate = useNavigate()
      return <button onClick={() => navigate(path)}>{path}</button>
    }
    render(
      <MemoryRouter initialEntries={['/admin/calendrier']}>
        <App />
        <GoTo path="/admin/sessions" />
        <GoTo path="/autoriser/termine" />
      </MemoryRouter>,
    )
    const failed = "La page n'a pas pu être chargée. Rechargez la page pour réessayer."
    expect(await screen.findByRole('alert')).toHaveTextContent(failed)
    expect(await screen.findByRole('link', { name: 'archives' })).toBeInTheDocument()
    expect(error).toHaveBeenCalledExactlyOnceWith(expect.any(Error))

    fireEvent.click(screen.getByRole('button', { name: '/admin/sessions' }))
    expect(screen.getByRole('alert')).toHaveTextContent(failed)

    // The public pages still work.
    fireEvent.click(screen.getByRole('link', { name: 'archives' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    // Archives (legacy), once the page knows that the `nouvelles-archives` flag is off.
    expect(await screen.findByTitle('Parking Radio Archives')).toBeInTheDocument()
    // And so does the page that ends connecting an app, which loads with them.
    fireEvent.click(screen.getByRole('button', { name: '/autoriser/termine' }))
    expect(screen.getByRole('heading', { name: 'Application connectée' })).toBeInTheDocument()
  })
})
