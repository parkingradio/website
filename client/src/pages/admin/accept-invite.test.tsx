import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { AcceptInvite } from './accept-invite'
import { AdminLayout } from './layout'
import { UNAUTHORIZED, focusedOnceSeen, jsonBody, mockFetch, requestsTo } from '../../test-utils'
import type { Body } from '../../test-utils'

// Fills the form in and sends it, once it shows.
async function submit(password: string, confirmPassword = password) {
  fireEvent.change(await screen.findByLabelText('Mot de passe'), { target: { value: password } })
  fireEvent.change(screen.getByLabelText('Confirmer le mot de passe'), { target: { value: confirmPassword } })
  fireEvent.click(screen.getByRole('button', { name: 'enregistrer le mot de passe' }))
}

// Where the router is, to check what the URL has.
function CurrentPath() {
  const location = useLocation()
  return <div data-testid="path">{location.pathname + location.search}</div>
}

function renderAcceptInvite(path = '/accept-invite?token=abc') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/accept-invite" element={<AcceptInvite />} />
        <Route path="/admin" element={<AdminLayout />} />
      </Routes>
      <CurrentPath />
    </MemoryRouter>,
  )
}

const LOOKUP = '/api/auth/invite?token=abc'
const INVITED = 'invited@example.com'
const USABLE: Body = { ok: true, email: INVITED }
const INVALID_INVITE: Body = { ok: false, error: 'Some message', invalidInvite: true }
const LOGGED_IN: Body = { ok: true, id: 'admin-id', email: 'inviter@example.com', role: 'admin' }
const TOO_SHORT = 'Le mot de passe doit contenir au moins 8 caractères.'
const UNUSABLE = "Ce lien d'invitation n'est pas valide, ou ne l'est plus. Demandez une nouvelle invitation à un admin."
const NAMED = `Ce mot de passe vous connectera en tant que ${INVITED}.`

// The server's answers: no one is logged in, and the invite can be used, unless `bodies` says otherwise.
function answers(bodies: Record<string, Body | Promise<Body>> = {}) {
  mockFetch({ '/api/admin/me': UNAUTHORIZED, [LOOKUP]: USABLE, ...bodies })
}

// Waits until the answers of /api/admin/me and of the lookup have been handled, so that what they would show is there.
async function settle() {
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
  expect(requestsTo('GET', '/api/admin/me')).toHaveLength(1)
}

// The page says that the link can't be used, and what to do, in place of the form.
function expectUnusableLink() {
  expect(screen.getByRole('alert')).toHaveTextContent(UNUSABLE)
  expect(screen.getByRole('link', { name: 'connectez-vous' })).toHaveAttribute('href', '/admin')
  expect(screen.queryByLabelText('Mot de passe')).not.toBeInTheDocument()
  expect(screen.queryByText(NAMED)).not.toBeInTheDocument()
}

describe('AcceptInvite', () => {
  beforeEach(() => answers())

  it('names the address the invite is for, which it looks up with the token in the query string, above the form', async () => {
    renderAcceptInvite()

    expect(await screen.findByText(NAMED)).toBeInTheDocument()
    expect(screen.getByLabelText('Mot de passe')).toBeInTheDocument()
    expect(requestsTo('GET', LOOKUP)).toHaveLength(1)
    // For password managers, as the account the password is for.
    expect(document.querySelector('input[autocomplete="username"]')).toHaveValue(INVITED)
  })

  it('shows only its title while the invite is looked up', async () => {
    answers({ [LOOKUP]: new Promise<Body>(() => {}) })
    renderAcceptInvite()
    await settle()

    expect(screen.getByRole('heading', { name: 'Choisir un mot de passe' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Mot de passe')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows the minimum password length hint', async () => {
    renderAcceptInvite()
    expect(await screen.findByText('Au moins 8 caractères.')).toBeInTheDocument()
  })

  it('says who is logged in, whom saving the password logs out, and then leads to the login form', async () => {
    answers({ '/api/admin/me': LOGGED_IN })
    renderAcceptInvite()

    expect(
      await screen.findByText('Ce navigateur est connecté en tant que inviter@example.com. Enregistrer ce mot de passe le déconnectera.'),
    ).toBeInTheDocument()

    // Accepting the invite clears the session cookie.
    answers({ '/api/auth/accept-invite': { ok: true } })
    await submit('new-password-123')

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Connexion' })).toBeInTheDocument())
    expect(screen.getByText('Mot de passe enregistré, vous pouvez maintenant vous connecter.')).toBeInTheDocument()
  })

  it("says nothing about who's logged in when no one is", async () => {
    renderAcceptInvite()
    await settle()
    expect(screen.getByText(NAMED)).toBeInTheDocument()
    expect(screen.queryByText(/Ce navigateur est connecté/)).not.toBeInTheDocument()
  })

  it("says nothing about who's logged in when that can't be known", async () => {
    // Without an answer for /api/admin/me, asking it fails as when the network does.
    mockFetch({ [LOOKUP]: USABLE })
    renderAcceptInvite()
    await settle()
    expect(screen.getByText(NAMED)).toBeInTheDocument()
    expect(screen.queryByText(/Ce navigateur est connecté/)).not.toBeInTheDocument()
  })

  it('leads to the login form after setting a password, with the address in « Courriel », but not in the URL', async () => {
    answers({ '/api/auth/accept-invite': { ok: true } })
    renderAcceptInvite()

    await submit('new-password-123')

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Connexion' })).toBeInTheDocument())
    expect(screen.getByText('Mot de passe enregistré, vous pouvez maintenant vous connecter.')).toBeInTheDocument()
    expect(screen.getByLabelText('Courriel')).toHaveValue(INVITED)
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin$/)
    expect(requestsTo('POST', '/api/auth/accept-invite').map(jsonBody)).toEqual([{ token: 'abc', password: 'new-password-123' }])
  })

  it('says under the first field that the password is too short, once it is left, and sends nothing', async () => {
    renderAcceptInvite()
    const password = await screen.findByLabelText('Mot de passe')
    expect(password.closest('form')).toHaveAttribute('novalidate')

    fireEvent.change(password, { target: { value: 'short' } })
    expect(screen.queryByText(TOO_SHORT)).not.toBeInTheDocument()
    fireEvent.blur(password)
    expect(screen.getByText(TOO_SHORT).closest('.admin-field')).toContainElement(password)
    expect(password).toHaveAttribute('aria-invalid', 'true')

    await submit('short')

    expect(screen.getByText(TOO_SHORT).closest('.admin-field')).toContainElement(password)
    expect(screen.getByLabelText('Confirmer le mot de passe')).not.toHaveAttribute('aria-invalid')
    expect(password).toHaveFocus()
    await settle()
    expect(requestsTo('POST', '/api/auth/accept-invite')).toEqual([])
  })

  it('says under the second field that the passwords differ, and sends nothing', async () => {
    renderAcceptInvite()

    await submit('new-password-123', 'different-password')

    const confirm = screen.getByLabelText('Confirmer le mot de passe')
    expect(screen.getByText('Les mots de passe ne correspondent pas.').closest('.admin-field')).toContainElement(confirm)
    expect(confirm).toHaveFocus()
    expect(screen.getByLabelText('Mot de passe')).not.toHaveAttribute('aria-invalid')
    await settle()
    expect(requestsTo('POST', '/api/auth/accept-invite')).toEqual([])

    fireEvent.change(confirm, { target: { value: 'new-password-123' } })
    expect(screen.queryByText('Les mots de passe ne correspondent pas.')).not.toBeInTheDocument()
  })

  it('says that both fields are missing once the form is sent empty', async () => {
    renderAcceptInvite()

    fireEvent.click(await screen.findByRole('button', { name: 'enregistrer le mot de passe' }))

    expect(screen.getByText('Choisissez un mot de passe.')).toBeInTheDocument()
    expect(screen.getByText('Confirmez le mot de passe.')).toBeInTheDocument()
    expect(screen.getByLabelText('Mot de passe')).toHaveFocus()
    await settle()
    expect(requestsTo('POST', '/api/auth/accept-invite')).toEqual([])
  })

  it("says in French that the link can't be used as soon as the lookup says so, with no form, and sends nothing", async () => {
    answers({ [LOOKUP]: INVALID_INVITE, '/api/admin/me': LOGGED_IN })
    renderAcceptInvite()

    expect(await screen.findByRole('alert')).toHaveTextContent(UNUSABLE)
    await settle()
    expectUnusableLink()
    expect(screen.queryByText(/Ce navigateur est connecté/)).not.toBeInTheDocument()
    // Nothing was sent that moved the focus.
    expect(screen.getByRole('alert')).not.toHaveFocus()
    expect(requestsTo('POST', '/api/auth/accept-invite')).toEqual([])
  })

  it("says in French that the link can't be used once the server refuses the invite it looked up, in place of the form", async () => {
    // E.g. the invite was used, or expired, meanwhile.
    answers({ '/api/auth/accept-invite': INVALID_INVITE, '/api/admin/me': LOGGED_IN })
    renderAcceptInvite()
    expect(await screen.findByText(/Ce navigateur est connecté/)).toBeInTheDocument()

    await submit('new-password-123')

    // The message gets the focus in the commit that removes the form.
    expect(await focusedOnceSeen(() => expect(screen.queryByLabelText('Mot de passe')).not.toBeInTheDocument())).toBe(screen.getByRole('alert'))
    expectUnusableLink()
    expect(screen.queryByText(/Ce navigateur est connecté/)).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Choisir un mot de passe' })).toBeInTheDocument()
  })

  it("says that the invite couldn't be looked up, with no form, when the lookup fails otherwise", async () => {
    answers({ [LOOKUP]: { ok: false, error: 'Something went wrong.' } })
    renderAcceptInvite()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      // The space before the colon is a non-breaking one, which the matcher takes as any space.
      "L'invitation n'a pas pu être vérifiée : Something went wrong. Rechargez la page pour réessayer.",
    )
    expect(screen.queryByLabelText('Mot de passe')).not.toBeInTheDocument()
    expect(screen.queryByText(UNUSABLE)).not.toBeInTheDocument()
  })

  it("shows the server's other errors as it gives them, under the form", async () => {
    answers({ '/api/auth/accept-invite': { ok: false, error: "`token`: Text can't contain the NUL character" } })
    renderAcceptInvite()

    await submit('new-password-123')

    expect(await screen.findByRole('alert')).toHaveTextContent("`token`: Text can't contain the NUL character")
    expect(screen.getByLabelText('Mot de passe')).toBeInTheDocument()
  })

  it("says that the link can't be used as soon as it has no token, shows no form, and asks nothing about it", async () => {
    renderAcceptInvite('/accept-invite')

    expectUnusableLink()
    await settle()
    expect(requestsTo('POST', '/api/auth/accept-invite')).toEqual([])
    expect(requestsTo('GET', '/api/auth/invite?token=')).toEqual([])
  })

  it("shows nothing of the invite it was opened with once it's opened with another, until that one is looked up", async () => {
    answers({ '/api/auth/invite?token=def': new Promise<Body>(() => {}) })
    render(
      <MemoryRouter initialEntries={['/accept-invite?token=abc']}>
        <Routes>
          <Route path="/accept-invite" element={<AcceptInvite />} />
        </Routes>
        <Link to="/accept-invite?token=def">another invite</Link>
      </MemoryRouter>,
    )
    expect(await screen.findByText(NAMED)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('link', { name: 'another invite' }))

    expect(screen.queryByText(NAMED)).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Mot de passe')).not.toBeInTheDocument()
    await waitFor(() => expect(requestsTo('GET', '/api/auth/invite?token=def')).toHaveLength(1))
  })
})
