import { useEffect, useState } from 'react'
import { api } from '../../../api/client'
import type { Schema } from '../../../api/client'
import type { Loaded } from '../../../api/use-api'
import { browser } from '../../../browser'
import { Button } from '../button'
import { CopyableAddress } from '../copyable'
import { byWhom, enumerate } from '../describe'
import { ErrorMessage } from '../error-message'
import { CredentialsForm } from './credentials-form'

// The Google login with which the server can act as the YouTube channel, and the OAuth client it's made with, in the
// configuration section (see "Connexion Google" in docs/design/client/admin/configuration.md).

type Login = Schema<'GoogleLogin'>

// `channelEntered` is whether the channel's id and its key are, which connecting needs, and `version` changes whenever
// they're saved, since the login only works for the channel entered. `onChanged` is called once the client or the login is
// changed here.
export function GoogleLogin({ channelEntered, version, onChanged }: { channelEntered: boolean; version: number; onChanged: () => void }) {
  // From the last answer to arrive, whether the login was loaded or changed, since the server does these one at a time.
  const [loaded, setLoaded] = useState<Loaded<Login>>({ kind: 'loading' })

  useEffect(() => {
    let cancelled = false
    api.GET('/api/admin/video/google-login').then((result) => {
      if (cancelled) return
      setLoaded(result.ok ? { kind: 'loaded', value: result } : { kind: 'error', message: result.error })
    })
    return () => {
      cancelled = true
    }
  }, [version])

  return (
    <>
      <p>
        Une connexion Google permet au site d'agir au nom de la chaîne, ce que la clé d'API ne permet pas. Rien sur le site ne
        s'en sert pour le moment. Elle se fait sur la page de Google, avec le compte Google de la chaîne.
      </p>
      {/* The server checks the login with Google first, which can take a while. */}
      {loaded.kind === 'loading' && <p className="admin-placeholder">Vérification auprès de Google…</p>}
      {loaded.kind === 'error' && <ErrorMessage error={<>La connexion Google n'a pas pu être chargée&nbsp;: {loaded.message}</>} />}
      {loaded.kind === 'loaded' && (
        <LoadedLogin
          shown={loaded.value}
          channelEntered={channelEntered}
          onChanged={(login) => {
            setLoaded({ kind: 'loaded', value: login })
            onChanged()
          }}
        />
      )}
    </>
  )
}

function LoadedLogin({ shown, channelEntered, onChanged }: { shown: Login; channelEntered: boolean; onChanged: (login: Login) => void }) {
  const { client, login, redirectAddress } = shown
  const [busy, setBusy] = useState(false)
  // Why the channel couldn't be connected or disconnected, if it couldn't.
  const [error, setError] = useState<string | null>(null)
  const missing = [...(client ? [] : ['le client OAuth']), ...(channelEntered ? [] : ["l'ID de la chaîne", "la clé d'API"])]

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
    if (result.ok) onChanged(result)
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
          onChanged(result)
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
          La connexion passe par un client OAuth d'un projet Google Cloud, de type «&nbsp;Application Web&nbsp;», qui se crée dans les{' '}
          <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer">
            identifiants
          </a>{' '}
          du projet. Google ne montre son secret qu'à sa création.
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
          {login.error && <p className="admin-error">La connexion ne fonctionne plus&nbsp;: {login.error}</p>}
        </>
      ) : (
        <p className="admin-placeholder">Aucune chaîne connectée.</p>
      )}
      <div className="admin-toolbar">
        <Button busy={busy} unavailable={missing.length > 0 ? `Entrez d'abord ${enumerate(missing)}.` : null} onClick={connect}>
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
