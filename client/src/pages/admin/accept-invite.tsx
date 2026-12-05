import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { api } from '../../api/client'
import { useCheckedForm } from './checked-form'
import { FormActions, Labeled } from './fields'

const MIN_PASSWORD_LENGTH = 8
// The server's error for an invite it refuses as invalid or expired (see POST /api/auth/accept-invite in
// docs/design/server/team.md), which the page says in French. It shows its other errors as they are.
const INVALID_INVITE = 'Invalid or expired invite link'

export function AcceptInvite() {
  const [searchParams] = useSearchParams()
  const token = searchParams.get('token') ?? ''

  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  // Who's logged in in this browser, if anyone, whom saving the password logs out (see POST /api/auth/accept-invite).
  const [loggedInAs, setLoggedInAs] = useState<string>()
  // Whether the server refused the invite, which can't be used anymore.
  const [refused, setRefused] = useState(false)
  const unusable = useRef<HTMLParagraphElement>(null)
  const navigate = useNavigate()

  useEffect(() => {
    let cancelled = false
    api.GET('/api/admin/me').then((result) => {
      if (!cancelled && result.ok) setLoggedInAs(result.email)
    })
    return () => {
      cancelled = true
    }
  }, [])

  // The message takes the place of the form that was sent, and of the focus it had.
  useEffect(() => {
    if (refused) unusable.current?.focus()
  }, [refused])

  // The password is checked as the server does (see POST /api/auth/accept-invite), and the second field has to match it.
  const empty = { password: password === '', confirmPassword: confirmPassword === '' }
  const errors: Partial<Record<'password' | 'confirmPassword', string>> = {}
  if (empty.password) errors.password = 'Choisissez un mot de passe.'
  else if (password.length < MIN_PASSWORD_LENGTH) errors.password = `Le mot de passe doit contenir au moins ${MIN_PASSWORD_LENGTH} caractères.`
  if (empty.confirmPassword) errors.confirmPassword = 'Confirmez le mot de passe.'
  else if (confirmPassword !== password) errors.confirmPassword = 'Les mots de passe ne correspondent pas.'
  const { form, submit, busy, error, shown, leave } = useCheckedForm(errors, empty, async () => {
    const result = await api.POST('/api/auth/accept-invite', { body: { token, password } })
    if (result.ok) navigate('/admin', { state: { message: 'Mot de passe enregistré, vous pouvez maintenant vous connecter.' } })
    // The form goes away, as on success, so nothing is returned.
    else if (result.error === INVALID_INVITE) setRefused(true)
    else return result.error
    return null
  })

  return (
    <div className="admin-auth">
      <h1>Choisir un mot de passe</h1>
      {token === '' || refused ? (
        <>
          <p ref={unusable} className="admin-error" role="alert" tabIndex={-1}>
            Ce lien d'invitation n'est pas valide, ou ne l'est plus. Demandez une nouvelle invitation à un admin.
          </p>
          <p>
            Si vous avez déjà choisi votre mot de passe, <Link to="/admin">connectez-vous</Link>.
          </p>
        </>
      ) : (
        <>
          {loggedInAs !== undefined && (
            <p className="admin-notice" role="status">
              Ce navigateur est connecté en tant que {loggedInAs}. Enregistrer ce mot de passe le déconnectera.
            </p>
          )}
          <form ref={form} className="admin-form" onSubmit={submit} noValidate>
            <Labeled label="Mot de passe" error={shown('password')}>
              <input
                type="password"
                autoComplete="new-password"
                value={password}
                aria-invalid={shown('password') ? true : undefined}
                onChange={(event) => setPassword(event.target.value)}
                onBlur={leave('password')}
              />
            </Labeled>
            <p className="admin-hint">Au moins {MIN_PASSWORD_LENGTH} caractères.</p>
            <Labeled label="Confirmer le mot de passe" error={shown('confirmPassword')}>
              <input
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                aria-invalid={shown('confirmPassword') ? true : undefined}
                onChange={(event) => setConfirmPassword(event.target.value)}
                onBlur={leave('confirmPassword')}
              />
            </Labeled>
            <FormActions error={error} busy={busy} submitLabel="enregistrer le mot de passe" />
          </form>
        </>
      )}
    </div>
  )
}
