import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router'
import { ConfigContext } from '../../config-context'
import type { ConfigState } from '../../config-context'
import { CONFIG, NEXT_TURNSTILE_TOKEN, TURNSTILE_TOKEN, configWith, jsonBody, mockFetch, requestsTo, turnstile } from '../../test-utils'
import { Login } from './login'

// Once the configuration has been fetched, unless told otherwise.
function renderLogin({ onLogin = vi.fn(), config = configWith({}) }: { onLogin?: (admin: { id: string; email: string }) => void; config?: ConfigState } = {}) {
  render(
    <ConfigContext value={config}>
      <MemoryRouter>
        <Login onLogin={onLogin} />
      </MemoryRouter>
    </ConfigContext>,
  )
  return onLogin
}

function logIn(email: string, password: string) {
  fireEvent.change(screen.getByLabelText('Courriel'), { target: { value: email } })
  fireEvent.change(screen.getByLabelText('Mot de passe'), { target: { value: password } })
  fireEvent.click(screen.getByRole('button', { name: 'se connecter' }))
}

const logins = () => requestsTo('POST', '/api/auth/login').map(jsonBody)

const NOT_VOUCHED = "La vérification anti-robot n'est pas terminée. Attendez quelques secondes, ou rechargez la page si elle n'apparaît pas."

describe('Login', () => {
  it("reports the logged-in team member after a successful login, sent with Turnstile's token", async () => {
    mockFetch({ 'POST /api/auth/login': { ok: true, id: 'admin-1', email: 'Admin@example.com', role: 'staff' } })
    const onLogin = renderLogin()

    logIn('admin@example.com', 'correct-password')

    await waitFor(() => expect(onLogin).toHaveBeenCalledWith({ id: 'admin-1', email: 'Admin@example.com', role: 'staff' }))
    expect(logins()).toEqual([{ email: 'admin@example.com', password: 'correct-password', turnstileToken: TURNSTILE_TOKEN }])
  })

  it("renders Turnstile with the site key from the server's configuration, in French, only shown when it's needed", () => {
    renderLogin()
    expect(turnstile.render).toHaveBeenCalledOnce()
    expect(turnstile.render.mock.calls[0][1]).toMatchObject({ sitekey: CONFIG.turnstileSiteKey, language: 'fr', appearance: 'interaction-only' })
  })

  it('keeps no room for the widget until Cloudflare needs the team member to click it', () => {
    renderLogin()
    const widget = document.querySelector('.turnstile')!
    expect(widget).not.toHaveClass('shown')

    act(() => turnstile.callbacks!['before-interactive-callback']())

    expect(widget).toHaveClass('shown')
  })

  it('shows an error after a failed login, and gets a new token from Turnstile, since a token can only be checked once', async () => {
    mockFetch({ 'POST /api/auth/login': { ok: false, error: 'Invalid email or password' } })
    const onLogin = renderLogin()
    // The next widget only vouches when the test says so, so that the token sent next is shown to come from it.
    turnstile.vouches = false

    logIn('admin@example.com', 'wrong-password')

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Invalid email or password')
      expect(turnstile.remove).toHaveBeenCalledWith('widget')
      expect(turnstile.render).toHaveBeenCalledTimes(2)
    })
    expect(onLogin).not.toHaveBeenCalled()

    mockFetch({ 'POST /api/auth/login': { ok: true, id: 'admin-id', email: 'admin@example.com', role: 'admin' } })
    act(() => turnstile.callbacks!.callback(NEXT_TURNSTILE_TOKEN))
    fireEvent.click(screen.getByRole('button', { name: 'se connecter' }))
    await waitFor(() => expect(onLogin).toHaveBeenCalledWith({ id: 'admin-id', email: 'admin@example.com', role: 'admin' }))
    expect(logins().map((body) => body.turnstileToken)).toEqual([NEXT_TURNSTILE_TOKEN])
  })

  it('gets a new token from Turnstile when the server cannot be reached too', async () => {
    // Without the login among its answers, `fetch` fails, as when the network does.
    mockFetch()
    renderLogin()

    logIn('admin@example.com', 'correct-password')

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument()
      expect(turnstile.render).toHaveBeenCalledTimes(2)
    })
  })

  it("doesn't log in until Turnstile vouches for the team member, and says so", async () => {
    turnstile.vouches = false
    mockFetch({ 'POST /api/auth/login': { ok: true, id: 'admin-id', email: 'admin@example.com', role: 'admin' } })
    const onLogin = renderLogin()

    logIn('admin@example.com', 'correct-password')
    expect(await screen.findByRole('alert')).toHaveTextContent(NOT_VOUCHED)
    expect(logins()).toEqual([])

    act(() => turnstile.callbacks!.callback(TURNSTILE_TOKEN))
    fireEvent.click(screen.getByRole('button', { name: 'se connecter' }))
    await waitFor(() => expect(onLogin).toHaveBeenCalledWith({ id: 'admin-id', email: 'admin@example.com', role: 'admin' }))
  })

  it("doesn't send a token that expired", async () => {
    renderLogin()
    act(() => turnstile.callbacks!['expired-callback']())

    logIn('admin@example.com', 'correct-password')

    expect(await screen.findByRole('alert')).toHaveTextContent(NOT_VOUCHED)
    expect(logins()).toEqual([])
  })

  it("can't log in when the configuration can't be fetched, since Turnstile needs it", async () => {
    renderLogin({ config: { kind: 'failed' } })
    expect(turnstile.render).not.toHaveBeenCalled()

    logIn('admin@example.com', 'correct-password')

    expect(await screen.findByRole('alert')).toHaveTextContent("La connexion n'est pas possible pour le moment. Rechargez la page.")
    expect(logins()).toEqual([])
  })

  it('says under each field that it is missing, in French, without sending anything, with the focus on the first', () => {
    renderLogin()
    const email = screen.getByLabelText('Courriel')
    const password = screen.getByLabelText('Mot de passe')
    expect(email.closest('form')).toHaveAttribute('novalidate')
    // Left empty, they say nothing until the form is sent.
    act(() => email.focus())
    act(() => password.focus())
    expect(screen.queryByText('Indiquez votre adresse e-mail.')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'se connecter' }))

    expect(screen.getByText('Indiquez votre adresse e-mail.')).toBeInTheDocument()
    expect(screen.getByText('Indiquez votre mot de passe.')).toBeInTheDocument()
    expect(email).toHaveAttribute('aria-invalid', 'true')
    expect(email).toHaveFocus()
    expect(logins()).toEqual([])

    fireEvent.change(email, { target: { value: 'admin@example.com' } })
    expect(screen.queryByText('Indiquez votre adresse e-mail.')).not.toBeInTheDocument()
    expect(email).not.toHaveAttribute('aria-invalid')
    expect(screen.getByText('Indiquez votre mot de passe.')).toBeInTheDocument()
  })

  it('has the address it was opened with in « Courriel », from the navigation, e.g. once an invite is accepted', () => {
    render(
      <MemoryRouter initialEntries={[{ pathname: '/admin', state: { message: 'Mot de passe enregistré.', email: 'invited@example.com' } }]}>
        <Login onLogin={vi.fn()} />
      </MemoryRouter>,
    )
    expect(screen.getByLabelText('Courriel')).toHaveValue('invited@example.com')
  })

  it('leaves « Courriel » empty when what it was opened with has no address, or something else', () => {
    for (const state of [{ message: 'Mot de passe enregistré.' }, { email: 42 }, null]) {
      const { unmount } = render(
        <MemoryRouter initialEntries={[{ pathname: '/admin', state }]}>
          <Login onLogin={vi.fn()} />
        </MemoryRouter>,
      )
      expect(screen.getByLabelText('Courriel')).toHaveValue('')
      unmount()
    }
  })

  it('shows its notice rather than the message the page was opened with', () => {
    render(
      <MemoryRouter initialEntries={[{ pathname: '/admin', state: { message: 'Mot de passe enregistré.' } }]}>
        <Login onLogin={vi.fn()} notice="La session a pris fin." />
      </MemoryRouter>,
    )
    expect(screen.getByText('La session a pris fin.')).toBeInTheDocument()
    expect(screen.queryByText('Mot de passe enregistré.')).not.toBeInTheDocument()
  })
})
