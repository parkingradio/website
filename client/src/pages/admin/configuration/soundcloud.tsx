import { useState } from 'react'
import type { FormEvent } from 'react'
import { api } from '../../../api/client'
import type { Schema } from '../../../api/client'
import { useApi } from '../../../api/use-api'
import { Button } from '../button'
import { byWhom } from '../describe'
import { CREDENTIAL_MAX_LENGTH, CredentialsForm } from './credentials-form'
import type { Outcome } from './credentials-form'

// The credentials of the SoundCloud app the server reads SoundCloud through, for the tracks of sets, and Parking Radio's
// account, which is found through them, in the configuration section (see docs/design/client/admin/configuration.md).

export function SoundCloudCredentials() {
  const loaded = useApi('/api/admin/radio/credentials')

  if (loaded.kind === 'loading') return null
  if (loaded.kind === 'error') {
    return (
      <p className="admin-error" role="alert">
        Les identifiants SoundCloud n'ont pas pu être chargés&nbsp;: {loaded.message}
      </p>
    )
  }
  return <SoundCloudSettings credentials={loaded.value.credentials} />
}

function SoundCloudSettings({ credentials }: { credentials: Schema<'RadioCredentials'>['credentials'] }) {
  // Whether the credentials are entered, which the account can only be found through once they are.
  const [entered, setEntered] = useState(credentials !== null)
  return (
    <>
      <CredentialsForm
        saved={credentials}
        savedId={credentials?.clientId ?? ''}
        labels={{ id: 'Client ID', secret: 'Client secret' }}
        nouns={{ id: 'le Client ID', secret: 'le Client secret' }}
        service="SoundCloud"
        check={({ id, secret }) => api.POST('/api/admin/radio/credentials/check', { body: { clientId: id, clientSecret: secret } })}
        save={({ id, secret }) => api.PUT('/api/admin/radio/credentials', { body: { clientId: id, clientSecret: secret } })}
        onSaved={(saved) => setEntered(saved !== null)}
        status={(saved) =>
          saved ? (
            <p className="admin-meta">{byWhom('Changés', saved.updatedBy, saved.updatedAt)}</p>
          ) : (
            <p className="admin-placeholder">
              Aucun identifiant&nbsp;: la radio ne peut lire aucune piste, elle est hors ondes, et les liens SoundCloud des sets ne
              peuvent pas être vérifiés.
            </p>
          )
        }
      >
        <p>
          Le site lit SoundCloud à travers une application SoundCloud, avec ses identifiants&nbsp;: les pistes des sets, que
          la radio joue. Ils se trouvent dans les{' '}
          <a href="https://soundcloud.com/you/apps" target="_blank" rel="noreferrer">
            applications
          </a>{' '}
          du compte SoundCloud qui la possède.
        </p>
      </CredentialsForm>

      <h3 className="admin-subheading">Compte Parking Radio</h3>
      <ParkingRadioAccount credentialsEntered={entered} />
    </>
  )
}

function ParkingRadioAccount({ credentialsEntered }: { credentialsEntered: boolean }) {
  const loaded = useApi('/api/admin/radio/soundcloud-account')

  if (loaded.kind === 'loading') return null
  if (loaded.kind === 'error') {
    return (
      <p className="admin-error" role="alert">
        Le compte SoundCloud n'a pas pu être chargé&nbsp;: {loaded.message}
      </p>
    )
  }
  return <AccountForm loaded={loaded.value.account} credentialsEntered={credentialsEntered} />
}

type Account = Schema<'SoundCloudAccount'>['account']

// The account that's saved, and a form that replaces it, which the server saves once SoundCloud finds the account.
function AccountForm({ loaded, credentialsEntered }: { loaded: Account; credentialsEntered: boolean }) {
  const [saved, setSaved] = useState(loaded)
  const [typed, setTyped] = useState(loaded?.url ?? '')
  const [busy, setBusy] = useState(false)
  // Whether the account was just saved, or why it couldn't be, until it's changed again.
  const [outcome, setOutcome] = useState<Outcome<object> | null>(null)

  // Why it can't be saved yet, if it can't (see docs/design/client/admin/configuration.md).
  const unavailable = !credentialsEntered
    ? "Entrez d'abord les identifiants de l'application SoundCloud."
    : typed.trim() === ''
      ? 'Entrez le compte.'
      : null

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (unavailable) return
    setBusy(true)
    const result = await api.PUT('/api/admin/radio/soundcloud-account', { body: { account: typed } })
    setBusy(false)
    if (result.ok) {
      setSaved(result.account)
      setTyped(result.account?.url ?? '')
      setOutcome({ ok: true })
    } else {
      setOutcome({ ok: false, error: `Le compte n'a pas pu être enregistré : ${result.error}` })
    }
  }

  return (
    <>
      <p>
        Les pistes proposées aux sets sont celles du compte SoundCloud de Parking Radio, et les événements créés sur RA y
        lient. Entrez son nom ou le lien de sa page&nbsp;: SoundCloud le trouve avant qu'il soit enregistré.
      </p>
      {saved ? (
        <p className="admin-meta">
          <a href={saved.url} target="_blank" rel="noreferrer">
            {saved.url}
          </a>
          . {byWhom('Changé', saved.updatedBy, saved.updatedAt)}
        </p>
      ) : (
        <p className="admin-placeholder">
          Aucun compte&nbsp;: les pistes ne peuvent pas être proposées aux sets, et les événements créés sur RA ne lient pas à
          SoundCloud.
        </p>
      )}
      <form className="admin-form" onSubmit={submit}>
        <label>
          Compte
          <input
            value={typed}
            maxLength={CREDENTIAL_MAX_LENGTH}
            autoComplete="off"
            onChange={(event) => {
              setTyped(event.target.value)
              setOutcome(null)
            }}
          />
        </label>
        <div className="admin-row">
          <Button type="submit" busy={busy} unavailable={unavailable}>
            enregistrer
          </Button>
          {outcome?.ok === true && (
            <span className="admin-saved" role="status" aria-label="Compte enregistré">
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
