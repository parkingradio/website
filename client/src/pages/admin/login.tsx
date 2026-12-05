import { useState } from 'react'
import { useLocation } from 'react-router'
import { api } from '../../api/client'
import { TURNSTILE_PENDING, useTurnstile } from '../../use-turnstile'
import { Button } from './button'
import { useCheckedForm } from './checked-form'
import { Labeled } from './fields'
import type { LoggedInUser } from './logged-in'

// Shown by the admin pages in their place while logged out. `onLogin` gets the logged-in team member. `notice`
// explains why the form is shown, e.g. that the session ended, and replaces the message the page was opened with, e.g.
// from accepting an invite.
export function Login({ onLogin, notice }: { onLogin: (user: LoggedInUser) => void; notice?: string }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const location = useLocation()
  const message = notice ?? (location.state as { message?: string } | null)?.message
  const turnstile = useTurnstile()

  // Both are needed, as the server checks (see POST /api/auth/login), and say so once the form is sent.
  const empty = { email: email === '', password: password === '' }
  const errors: Partial<Record<'email' | 'password', string>> = {}
  if (empty.email) errors.email = 'Indiquez votre adresse e-mail.'
  if (empty.password) errors.password = 'Indiquez votre mot de passe.'
  const { form, submit, busy, error, shown } = useCheckedForm(errors, empty, async () => {
    if (!turnstile.configured) return "La connexion n'est pas possible pour le moment. Rechargez la page."
    const turnstileToken = turnstile.token
    if (!turnstileToken) return TURNSTILE_PENDING
    const result = await api.POST('/api/auth/login', { body: { email, password, turnstileToken } })
    if (result.ok) {
      onLogin({ id: result.id, email: result.email, role: result.role })
      return null
    }
    // The server may have checked the token.
    turnstile.renew()
    return result.error
  })

  return (
    <div className="admin-auth">
      <h1>Connexion</h1>
      {message && (
        <p className="admin-notice" role="status">
          {message}
        </p>
      )}
      <form ref={form} className="admin-form" onSubmit={submit} noValidate>
        <Labeled label="Courriel" error={shown('email')}>
          <input
            type="email"
            autoComplete="email"
            value={email}
            aria-invalid={shown('email') ? true : undefined}
            onChange={(event) => setEmail(event.target.value)}
          />
        </Labeled>
        <Labeled label="Mot de passe" error={shown('password')}>
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            aria-invalid={shown('password') ? true : undefined}
            onChange={(event) => setPassword(event.target.value)}
          />
        </Labeled>
        <div className="admin-login-send">
          {turnstile.widget}
          <Button type="submit" busy={busy}>
            se connecter
          </Button>
        </div>
      </form>
      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
