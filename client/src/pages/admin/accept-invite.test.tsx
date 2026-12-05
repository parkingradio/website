import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router'
import { AcceptInvite } from './accept-invite'
import { AdminLayout } from './layout'
import { UNAUTHORIZED, focusedOnceSeen, jsonBody, mockFetch, requestsTo } from '../../test-utils'

function submit(password: string, confirmPassword = password) {
  fireEvent.change(screen.getByLabelText('Mot de passe'), { target: { value: password } })
  fireEvent.change(screen.getByLabelText('Confirmer le mot de passe'), { target: { value: confirmPassword } })
  fireEvent.click(screen.getByRole('button', { name: 'enregistrer le mot de passe' }))
}

function renderAcceptInvite(path = '/accept-invite?token=abc') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/accept-invite" element={<AcceptInvite />} />
        <Route path="/admin" element={<AdminLayout />} />
      </Routes>
    </MemoryRouter>,
  )
}

const TOO_SHORT = 'Le mot de passe doit contenir au moins 8 caractères.'
const UNUSABLE = "Ce lien d'invitation n'est pas valide, ou ne l'est plus. Demandez une nouvelle invitation à un admin."

// Waits until the answer of /api/admin/me has been handled, so that a note it would show is there.
async function settle() {
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
  expect(requestsTo('GET', '/api/admin/me')).toHaveLength(1)
}

// The page says that the link can't be used, and what to do, in place of the form.
function expectUnusableLink() {
  expect(screen.getByRole('alert')).toHaveTextContent(UNUSABLE)
  expect(screen.getByRole('link', { name: 'connectez-vous' })).toHaveAttribute('href', '/admin')
  expect(screen.queryByLabelText('Mot de passe')).not.toBeInTheDocument()
}

describe('AcceptInvite', () => {
  // No one is logged in, unless a test says otherwise.
  beforeEach(() => mockFetch({ '/api/admin/me': UNAUTHORIZED }))

  it('renders without crashing', () => {
    const { container } = renderAcceptInvite()
    expect(container).not.toBeEmptyDOMElement()
  })

  it('shows the minimum password length hint', () => {
    renderAcceptInvite()
    expect(screen.getByText('Au moins 8 caractères.')).toBeInTheDocument()
  })

  it('says who is logged in, whom saving the password logs out, and then leads to the login form', async () => {
    mockFetch({ '/api/admin/me': { ok: true, id: 'admin-id', email: 'inviter@example.com', role: 'admin' } })
    renderAcceptInvite()

    expect(
      await screen.findByText('Ce navigateur est connecté en tant que inviter@example.com. Enregistrer ce mot de passe le déconnectera.'),
    ).toBeInTheDocument()

    // Accepting the invite clears the session cookie.
    mockFetch({ '/api/auth/accept-invite': { ok: true }, '/api/admin/me': UNAUTHORIZED })
    submit('new-password-123')

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Connexion' })).toBeInTheDocument())
    expect(screen.getByText('Mot de passe enregistré, vous pouvez maintenant vous connecter.')).toBeInTheDocument()
  })

  it("says nothing about who's logged in when no one is", async () => {
    renderAcceptInvite()
    await settle()
    expect(screen.queryByText(/Ce navigateur est connecté/)).not.toBeInTheDocument()
  })

  it("says nothing about who's logged in when that can't be known", async () => {
    // Without an answer for /api/admin/me, asking it fails as when the network does.
    mockFetch({})
    renderAcceptInvite()
    await settle()
    expect(screen.queryByText(/Ce navigateur est connecté/)).not.toBeInTheDocument()
  })

  it('leads to the login form after successfully setting a password', async () => {
    mockFetch({ '/api/auth/accept-invite': { ok: true }, '/api/admin/me': UNAUTHORIZED })
    renderAcceptInvite()

    submit('new-password-123')

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Connexion' })).toBeInTheDocument())
    expect(screen.getByText('Mot de passe enregistré, vous pouvez maintenant vous connecter.')).toBeInTheDocument()
    expect(requestsTo('POST', '/api/auth/accept-invite').map(jsonBody)).toEqual([{ token: 'abc', password: 'new-password-123' }])
  })

  it('says under the first field that the password is too short, once it is left, and sends nothing', async () => {
    renderAcceptInvite()
    const password = screen.getByLabelText('Mot de passe')
    expect(password.closest('form')).toHaveAttribute('novalidate')

    fireEvent.change(password, { target: { value: 'short' } })
    expect(screen.queryByText(TOO_SHORT)).not.toBeInTheDocument()
    fireEvent.blur(password)
    expect(screen.getByText(TOO_SHORT).closest('.admin-field')).toContainElement(password)
    expect(password).toHaveAttribute('aria-invalid', 'true')

    submit('short')

    expect(screen.getByText(TOO_SHORT).closest('.admin-field')).toContainElement(password)
    expect(screen.getByLabelText('Confirmer le mot de passe')).not.toHaveAttribute('aria-invalid')
    expect(password).toHaveFocus()
    await settle()
    expect(requestsTo('POST', '/api/auth/accept-invite')).toEqual([])
  })

  it('says under the second field that the passwords differ, and sends nothing', async () => {
    renderAcceptInvite()

    submit('new-password-123', 'different-password')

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

    fireEvent.click(screen.getByRole('button', { name: 'enregistrer le mot de passe' }))

    expect(screen.getByText('Choisissez un mot de passe.')).toBeInTheDocument()
    expect(screen.getByText('Confirmez le mot de passe.')).toBeInTheDocument()
    expect(screen.getByLabelText('Mot de passe')).toHaveFocus()
    await settle()
    expect(requestsTo('POST', '/api/auth/accept-invite')).toEqual([])
  })

  it("says in French that the link can't be used once the server refuses the invite, in place of the form", async () => {
    mockFetch({
      '/api/auth/accept-invite': { ok: false, error: 'Some message', invalidInvite: true },
      '/api/admin/me': { ok: true, id: 'admin-id', email: 'inviter@example.com', role: 'admin' },
    })
    renderAcceptInvite()
    expect(await screen.findByText(/Ce navigateur est connecté/)).toBeInTheDocument()

    submit('new-password-123')

    // The message gets the focus in the commit that removes the form.
    expect(await focusedOnceSeen(() => expect(screen.queryByLabelText('Mot de passe')).not.toBeInTheDocument())).toBe(screen.getByRole('alert'))
    expectUnusableLink()
    expect(screen.queryByText(/Ce navigateur est connecté/)).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Choisir un mot de passe' })).toBeInTheDocument()
  })

  it("shows the server's other errors as it gives them, under the form", async () => {
    mockFetch({
      '/api/auth/accept-invite': { ok: false, error: "`token`: Text can't contain the NUL character" },
      '/api/admin/me': UNAUTHORIZED,
    })
    renderAcceptInvite()

    submit('new-password-123')

    expect(await screen.findByRole('alert')).toHaveTextContent("`token`: Text can't contain the NUL character")
    expect(screen.getByLabelText('Mot de passe')).toBeInTheDocument()
  })

  it("says that the link can't be used as soon as it has no token, and shows no form", async () => {
    renderAcceptInvite('/accept-invite')

    expectUnusableLink()
    await settle()
    expect(requestsTo('POST', '/api/auth/accept-invite')).toEqual([])
  })
})
