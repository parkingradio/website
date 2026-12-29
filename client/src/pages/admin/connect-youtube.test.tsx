import { StrictMode } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeAll, describe, expect, it } from 'vitest'
import { MemoryRouter, useLocation, useNavigate } from 'react-router'
import App from '../../app'
import { UNAUTHORIZED, held, jsonBody, loggedInAs, mockFetch, requestsTo } from '../../test-utils'
import type { Body } from '../../test-utils'

// The admin pages load on demand (see AdminPage in shell.tsx): load them up front, so that no test waits for them.
beforeAll(() => import('./admin-pages'))

const PAGE = '/admin/configuration/youtube'
const URL = '/api/admin/video/google-login'
const LOGGED_IN = { '/api/admin/me': loggedInAs('admin') }
const BACK = `${PAGE}?code=the-code&state=the-state`

// Where the browser is, and a button that goes back.
function Address() {
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  return (
    <button data-testid="address" onClick={() => navigate(-1)}>
      {pathname + search}
    </button>
  )
}
const address = () => screen.getByTestId('address').textContent

// In StrictMode, as in development, where React runs effects twice.
function renderAt(path: string, bodies: Record<string, Body | Promise<Body>> = {}) {
  mockFetch({ ...LOGGED_IN, ...bodies })
  render(
    <StrictMode>
      <MemoryRouter initialEntries={['/admin/equipe', path]} initialIndex={1}>
        <App />
        <Address />
      </MemoryRouter>
    </StrictMode>,
  )
}

// That a failure says to start again from Configuration, rather than to load the page again.
function expectWayBack() {
  expect(screen.getByText(/^Pour recommencer, retournez à la page/)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Configuration' })).toHaveAttribute('href', '/admin/configuration')
  expect(screen.queryByText(/Rechargez la page/)).not.toBeInTheDocument()
}

describe('Connexion de la chaîne YouTube', () => {
  it('sends what Google gave once, then says that the channel is connected, and takes the code and the state out of its address', async () => {
    const connected = held()
    renderAt(BACK, { [`POST ${URL}`]: connected.body })

    expect(await screen.findByRole('heading', { level: 1, name: 'Connexion de la chaîne YouTube' })).toBeInTheDocument()
    expect(screen.getByText('Connexion de la chaîne en cours…')).toBeInTheDocument()
    await waitFor(() => expect(requestsTo('POST', URL)).toHaveLength(1))
    expect(address()).toBe(BACK)
    await connected.answer({ ok: true })

    expect(await screen.findByRole('status')).toHaveTextContent('La chaîne YouTube est connectée.')
    expect(address()).toBe(PAGE)
    expect(screen.getByRole('link', { name: 'Configuration' })).toHaveAttribute('href', '/admin/configuration')
    expect(requestsTo('POST', URL).map(jsonBody)).toEqual([{ code: 'the-code', state: 'the-state' }])
    fireEvent.click(screen.getByTestId('address'))
    await waitFor(() => expect(address()).toBe('/admin/equipe'))
  })

  it('says why the server refused, and to start again from Configuration', async () => {
    renderAt(BACK, { [`POST ${URL}`]: { ok: false, error: 'This Google account has no YouTube channel' } })

    expect(await screen.findByRole('alert')).toHaveTextContent("La chaîne n'a pas pu être connectée : This Google account has no YouTube channel")
    expectWayBack()
    expect(address()).toBe(BACK)
    expect(requestsTo('POST', URL)).toHaveLength(1)
  })

  it("says that the server can't be reached, and to start again from Configuration", async () => {
    // Without an answer to give, the request fails as when the network does.
    renderAt(BACK)

    expect(await screen.findByRole('alert')).toHaveTextContent("La chaîne n'a pas pu être connectée")
    expectWayBack()
    expect(address()).toBe(BACK)
  })

  it('connects the channel once logged in again when the session ended', async () => {
    renderAt(BACK, { [`POST ${URL}`]: UNAUTHORIZED, '/api/auth/login': loggedInAs('admin') })
    expect(await screen.findByRole('heading', { name: 'Connexion' })).toBeInTheDocument()
    expect(address()).toBe(BACK)

    mockFetch({ ...LOGGED_IN, '/api/auth/login': loggedInAs('admin'), [`POST ${URL}`]: { ok: true } })
    fireEvent.change(screen.getByLabelText('Courriel'), { target: { value: 'admin@example.com' } })
    fireEvent.change(screen.getByLabelText('Mot de passe'), { target: { value: 'password' } })
    fireEvent.click(screen.getByRole('button', { name: 'se connecter' }))

    expect(await screen.findByText('La chaîne YouTube est connectée.')).toBeInTheDocument()
    expect(requestsTo('POST', URL)).toHaveLength(1)
  })

  it('leaves the admin where they went meanwhile', async () => {
    const connected = held()
    renderAt(BACK, { [`POST ${URL}`]: connected.body })
    await waitFor(() => expect(requestsTo('POST', URL)).toHaveLength(1))

    fireEvent.click(screen.getByRole('link', { name: 'équipe' }))
    await connected.answer({ ok: true })

    expect(address()).toBe('/admin/equipe')
  })

  it.each([
    ['access was refused on the page of Google', '?error=access_denied&state=the-state', "L'accès à la chaîne n'a pas été accordé sur la page de Google."],
    ['the address has nothing to send', '', "Ce lien n'est pas valide, ou a déjà servi."],
    ['the address lacks the state', '?code=the-code', "Ce lien n'est pas valide, ou a déjà servi."],
  ])('says so when %s, without sending anything', async (_, search, message) => {
    renderAt(PAGE + search)

    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expectWayBack()
    expect(requestsTo('POST', URL)).toHaveLength(0)
  })

  it.each(['staff', 'resident'] as const)("isn't for %s", async (role) => {
    renderAt(BACK, { '/api/admin/me': loggedInAs(role) })

    expect(await screen.findByRole('heading', { name: 'Page introuvable' })).toBeInTheDocument()
    expect(requestsTo('POST', URL)).toHaveLength(0)
  })
})
