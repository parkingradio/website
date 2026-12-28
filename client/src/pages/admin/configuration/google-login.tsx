import { useState } from 'react'
import { api } from '../../../api/client'
import type { Schema } from '../../../api/client'
import { useApi } from '../../../api/use-api'
import { browser } from '../../../browser'
import { Button } from '../button'
import { CopyableAddress } from '../copyable'
import { byWhom } from '../describe'
import { ErrorMessage } from '../error-message'
import { CredentialsForm } from './credentials-form'

// The Google login with which the server reads the YouTube channel, and the OAuth client it's made with, in the
// configuration section (see "Connexion YouTube" in docs/design/client/admin/configuration.md).

type Login = Schema<'GoogleLogin'>

// `onChanged` is called once the client or the login is changed here.
export function GoogleLogin({ onChanged }: { onChanged: () => void }) {
  const loaded = useApi('/api/admin/video/google-login')
  if (loaded.kind === 'loading') return null
  if (loaded.kind === 'error') return <ErrorMessage error={<>La connexion YouTube n'a pas pu être chargée&nbsp;: {loaded.message}</>} />
  return <LoadedLogin loaded={loaded.value} onChanged={onChanged} />
}

function LoadedLogin({ loaded, onChanged }: { loaded: Login; onChanged: () => void }) {
  const [{ client, login, redirectAddress }, setShown] = useState(loaded)
  const change = (login: Login) => {
    setShown(login)
    onChanged()
  }
  const [busy, setBusy] = useState(false)
  // Why the channel couldn't be connected or disconnected, if it couldn't.
  const [error, setError] = useState<string | null>(null)

  const connect = async () => {
    setBusy(true)
    setError(null)
    const result = await api.POST('/api/admin/video/google-login/start')
    // Even though the browser leaves the page, since it can show it again as it was, e.g. when going back from Google's.
    setBusy(false)
    if (result.ok) browser.go(result.address)
    else setError(`La connexion n'a pas pu être lancée\u00a0: ${result.error}`)
  }

  const disconnect = async () => {
    if (!window.confirm("Déconnecter la chaîne\u00a0? L'accès du site sera aussi retiré chez Google. Pour la reconnecter, il faudra se connecter à nouveau avec son compte Google.")) return
    setBusy(true)
    setError(null)
    const result = await api.DELETE('/api/admin/video/google-login')
    setBusy(false)
    if (result.ok) change(result)
    else setError(`La chaîne n'a pas pu être déconnectée\u00a0: ${result.error}`)
  }

  return (
    <>
      <CredentialsForm
        saved={client}
        savedId={client?.clientId ?? ''}
        labels={{ id: 'ID du client OAuth', secret: 'Secret du client OAuth' }}
        nouns={{ id: "l'ID du client", secret: 'le secret du client' }}
        service="Google"
        check={({ id, secret }) => api.POST('/api/admin/video/google-client/check', { body: { clientId: id, clientSecret: secret } })}
        save={async ({ id, secret }) => {
          const result = await api.PUT('/api/admin/video/google-client', { body: { clientId: id, clientSecret: secret } })
          if (!result.ok) return result
          change(result)
          return { ok: true, credentials: result.client }
        }}
        status={(saved) =>
          saved ? (
            <p className="admin-meta">{byWhom('Client changé', saved.updatedBy, saved.updatedAt)}</p>
          ) : (
            <p className="admin-placeholder">Aucun client OAuth pour le moment.</p>
          )
        }
      >
        <p>
          Le site lit la chaîne YouTube de Parking Radio avec une connexion Google, qui passe par un client OAuth de type
          «&nbsp;Application Web&nbsp;», créé dans les{' '}
          <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer">
            identifiants
          </a>{' '}
          d'un projet Google Cloud.
        </p>
        <CopyableAddress label="URI de redirection à y autoriser" address={redirectAddress} />
      </CredentialsForm>

      {login ? (
        <>
          <p className="google-login-channel">
            Chaîne connectée&nbsp;:{' '}
            <a href={`https://www.youtube.com/${login.handle ?? `channel/${login.channelId}`}`} target="_blank" rel="noreferrer">
              {login.handle ?? login.channelId}
            </a>
          </p>
          <p className="admin-meta">{byWhom('Connectée', login.connectedBy, login.connectedAt)}</p>
          {login.error && <p className="admin-error">La dernière lecture de YouTube a échoué&nbsp;: {login.error}</p>}
        </>
      ) : (
        <p className="admin-placeholder">Aucune chaîne connectée&nbsp;: aucun direct n'est détecté, et aucune vidéo n'est listée.</p>
      )}
      <div className="admin-toolbar">
        <Button busy={busy} unavailable={client ? null : "Entrez d'abord le client OAuth."} onClick={connect}>
          {login ? 'reconnecter' : 'connecter'}
        </Button>
        {login && (
          <Button busy={busy} onClick={disconnect}>
            déconnecter
          </Button>
        )}
      </div>
      <ErrorMessage error={error} />
    </>
  )
}
