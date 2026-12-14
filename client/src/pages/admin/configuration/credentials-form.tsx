import { useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Button } from '../button'
import { SAVED_SECRET, enumerate } from '../describe'

// A form that replaces the credentials the server reads a service with, e.g. the SoundCloud app's, in the configuration
// section: one that's shown, e.g. a client ID, filled in with the one that's saved, a secret, which is never sent back,
// so it has to be typed to replace them, and maybe another that's shown, e.g. Parking Radio's SoundCloud account.
// They're verified with the service first, and can only be saved once they've been (see
// docs/design/client/admin/configuration.md).

// How long each credential can be. The server's schema says so too (see `Credential` in server/src/api/schemas.ts), and
// decides.
const CREDENTIAL_MAX_LENGTH = 200

// The credentials as typed: the one that's shown, the secret, and the other one that's shown, if any, or else "".
export type TypedCredentials = { id: string; secret: string; other: string }

type Outcome<Value> = ({ ok: true } & Value) | { ok: false; error: string }

type Props<Saved> = {
  // The credentials that are saved, as the server describes them, or null until they're entered.
  saved: Saved | null
  // The one that's shown, of those that are saved, which the form starts with.
  savedId: string
  // The fields' labels, e.g. "Client ID" and "Client secret".
  labels: { id: string; secret: string }
  // How the fields are named in a sentence, with their article, e.g. "le Client ID" and "le Client secret".
  nouns: { id: string; secret: string }
  // Another field that's shown, after the secret, e.g. Parking Radio's SoundCloud account: its label, how it's named in
  // a sentence, and its value in the credentials that are saved, which the form starts with, as it does once they're saved.
  other?: { label: string; noun: string; of: (saved: Saved | null) => string }
  // What's shown under the field of the one that's shown, of the credentials that are saved, e.g. the YouTube channel's
  // handle.
  idNote?: (saved: Saved | null) => ReactNode
  // The service, e.g. "SoundCloud", which the check mark of verified credentials names.
  service: string
  // Asks the server whether the service accepts the credentials, without saving them.
  check: (typed: TypedCredentials) => Promise<Outcome<unknown>>
  // Saves them, giving what's saved.
  save: (typed: TypedCredentials) => Promise<Outcome<{ credentials: Saved | null }>>
  // What's said of the credentials that are saved, e.g. who changed them, or of there being none.
  status: (saved: Saved | null) => ReactNode
  // What the credentials are and where they're found.
  children: ReactNode
}

export function CredentialsForm<Saved>(props: Props<Saved>) {
  const { saved: loaded, savedId, labels, nouns, other: otherField, idNote, service, check, save, status, children } = props
  const [saved, setSaved] = useState(loaded)
  const [id, setId] = useState(savedId)
  const [secret, setSecret] = useState('')
  const [other, setOther] = useState(otherField?.of(loaded) ?? '')
  const note = idNote?.(saved)
  // The credentials the service accepted the last time they were verified.
  const [verified, setVerified] = useState<TypedCredentials | null>(null)
  const [busy, setBusy] = useState(false)
  // Whether the credentials were just saved, or why they couldn't be verified or saved, until they're changed again.
  const [outcome, setOutcome] = useState<Outcome<object> | null>(null)

  const typed = { id, secret, other }
  const isVerified = verified?.id === id && verified.secret === secret && verified.other === other
  // Why they can't be verified yet: what's left to type (see docs/design/client/admin/configuration.md).
  const missing = [id.trim() === '' && nouns.id, secret.trim() === '' && nouns.secret, otherField && other.trim() === '' && otherField.noun].filter(
    (noun) => typeof noun === 'string',
  )
  const incomplete = missing.length > 0 ? `Entrez ${enumerate(missing)} pour vérifier les identifiants.` : null

  const change = (update: () => void) => {
    update()
    setOutcome(null)
  }

  const verify = async () => {
    setBusy(true)
    const result = await check(typed)
    setBusy(false)
    // Once they're verified, why they couldn't be before, e.g. until they were fixed on the service, no longer shows.
    if (result.ok) {
      setVerified(typed)
      setOutcome(null)
    } else setOutcome({ ok: false, error: `Les identifiants n'ont pas pu être vérifiés : ${result.error}` })
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!isVerified) return
    setBusy(true)
    const result = await save(typed)
    setBusy(false)
    if (result.ok) {
      setSaved(result.credentials)
      setSecret('')
      if (otherField) setOther(otherField.of(result.credentials))
      setOutcome({ ok: true })
    } else {
      setOutcome({ ok: false, error: `Les identifiants n'ont pas pu être enregistrés : ${result.error}` })
    }
  }

  return (
    <>
      {children}
      {status(saved)}
      <form className="admin-form" onSubmit={submit}>
        <label>
          {labels.id}
          <input
            value={id}
            maxLength={CREDENTIAL_MAX_LENGTH}
            autoComplete="off"
            onChange={(event) => change(() => setId(event.target.value))}
            required
          />
        </label>
        {/* Outside the label, so that it isn't part of the field's name. */}
        {note && <p className="admin-hint">{note}</p>}
        <label>
          {labels.secret}
          <input
            type="password"
            className="admin-secret"
            value={secret}
            placeholder={saved ? SAVED_SECRET : undefined}
            maxLength={CREDENTIAL_MAX_LENGTH}
            autoComplete="off"
            onChange={(event) => change(() => setSecret(event.target.value))}
            required
          />
        </label>
        {otherField && (
          <label>
            {otherField.label}
            <input
              value={other}
              maxLength={CREDENTIAL_MAX_LENGTH}
              autoComplete="off"
              onChange={(event) => change(() => setOther(event.target.value))}
              required
            />
          </label>
        )}
        <div className="admin-row">
          {/* Once they're verified, its check mark says why it can't be used, so it's only greyed out, as `busy` does, which
              keeps the focus. */}
          <Button onClick={verify} busy={busy || isVerified} unavailable={incomplete}>
            vérifier
          </Button>
          {isVerified && (
            <span className="admin-saved" role="status" aria-label={`Identifiants acceptés par ${service}`}>
              ✓
            </span>
          )}
          <Button type="submit" busy={busy} unavailable={isVerified ? null : "Vérifiez d'abord les identifiants."}>
            enregistrer
          </Button>
          {outcome?.ok === true && (
            <span className="admin-saved" role="status" aria-label="Identifiants enregistrés">
              ✓
            </span>
          )}
        </div>
      </form>
      {outcome?.ok === false && (
        <p className="admin-error" role="alert">
          {outcome.error}
        </p>
      )}
    </>
  )
}
