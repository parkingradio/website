import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { api } from '../../api/client'
import { useCheckedForm } from './checked-form'
import { FormActions, Labeled } from './fields'
import type { LoginState } from './login'

const MIN_PASSWORD_LENGTH = 8

// What the server says of the invite (see GET /api/auth/invite): the address it's for while it can be used, that it
// can't be used, as it said when the page opened or once the form was `sent`, or why it couldn't be looked up.
type Lookup = { kind: 'usable'; email: string } | { kind: 'unusable'; sent?: true } | { kind: 'failed'; error: string }

export function AcceptInvite() {
  const [searchParams] = useSearchParams()
  const token = searchParams.get('token') ?? ''
  // Anew for each token, so that nothing of another invite's, e.g. its address, shows while this one is looked up.
  return <AcceptInviteFor key={token} token={token} />
}

function AcceptInviteFor({ token }: { token: string }) {
  // Undefined while it's looked up. A link without a token is told without asking the server.
  const [lookup, setLookup] = useState<Lookup | undefined>(token === '' ? { kind: 'unusable' } : undefined)
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  // Who's logged in in this browser, if anyone, whom saving the password logs out (see POST /api/auth/accept-invite).
  const [loggedInAs, setLoggedInAs] = useState<string>()
  const unusable = useRef<HTMLParagraphElement>(null)
  const navigate = useNavigate()

  useEffect(() => {
    if (token === '') return
    let cancelled = false
    api.GET('/api/auth/invite', { params: { query: { token } } }).then((result) => {
      if (cancelled) return
      if (result.ok) setLookup({ kind: 'usable', email: result.email })
      else if ('invalidInvite' in result && result.invalidInvite) setLookup({ kind: 'unusable' })
      else setLookup({ kind: 'failed', error: result.error })
    })
    return () => {
      cancelled = true
    }
  }, [token])

  useEffect(() => {
    let cancelled = false
    api.GET('/api/admin/me').then((result) => {
      if (!cancelled && result.ok) setLoggedInAs(result.email)
    })
    return () => {
      cancelled = true
    }
  }, [])

  // The message takes the place of the form that was sent, and of the focus it had, in a layout effect (see `useFocusBack`).
  const refused = lookup?.kind === 'unusable' && lookup.sent
  useLayoutEffect(() => {
    if (refused) unusable.current?.focus()
  }, [refused])

  // The address the invite is for, once the server has said it can be used.
  const email = lookup?.kind === 'usable' ? lookup.email : undefined

  // The password is checked as the server does (see POST /api/auth/accept-invite), and the second field has to match it.
  const empty = { password: password === '', confirmPassword: confirmPassword === '' }
  const errors: Partial<Record<'password' | 'confirmPassword', string>> = {}
  if (empty.password) errors.password = 'Choisissez un mot de passe.'
  else if (password.length < MIN_PASSWORD_LENGTH) errors.password = `Le mot de passe doit contenir au moins ${MIN_PASSWORD_LENGTH} caractères.`
  if (empty.confirmPassword) errors.confirmPassword = 'Confirmez le mot de passe.'
  else if (confirmPassword !== password) errors.confirmPassword = 'Les mots de passe ne correspondent pas.'
  const { form, submit, busy, error, shown, leave } = useCheckedForm(errors, empty, async () => {
    const result = await api.POST('/api/auth/accept-invite', { body: { token, password } })
    // The address goes to the login form in the navigation's state, rather than in the URL.
    const state: LoginState = { message: 'Mot de passe enregistré, vous pouvez maintenant vous connecter.', email }
    if (result.ok) navigate('/admin', { state })
    // The form goes away, as on success, so nothing is returned.
    else if ('invalidInvite' in result && result.invalidInvite) setLookup({ kind: 'unusable', sent: true })
    else return result.error
    return null
  })

  return (
    <div className="admin-auth">
      <h1>Choisir un mot de passe</h1>
      {lookup?.kind === 'unusable' ? (
        <>
          <p ref={unusable} className="admin-error" role="alert" tabIndex={-1}>
            Ce lien d'invitation n'est pas valide, ou ne l'est plus. Demandez une nouvelle invitation à un admin.
          </p>
          <p>
            Si vous avez déjà choisi votre mot de passe, <Link to="/admin">connectez-vous</Link>.
          </p>
        </>
      ) : lookup?.kind === 'failed' ? (
        <p className="admin-error" role="alert">
          L'invitation n'a pas pu être vérifiée&nbsp;: {lookup.error.replace(/\.$/, '')}. Rechargez la page pour réessayer.
        </p>
      ) : email !== undefined ? (
        <>
          <p>Ce mot de passe vous connectera en tant que {email}.</p>
          {loggedInAs !== undefined && (
            <p className="admin-notice" role="status">
              Ce navigateur est connecté en tant que {loggedInAs}. Enregistrer ce mot de passe le déconnectera.
            </p>
          )}
          <form ref={form} className="admin-form" onSubmit={submit} noValidate>
            {/* So that password managers save the password for this address. */}
            <input type="email" autoComplete="username" value={email} readOnly hidden />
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
      ) : null}
    </div>
  )
}
