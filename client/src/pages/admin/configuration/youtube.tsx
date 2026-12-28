import { useState } from 'react'
import { api } from '../../../api/client'
import type { Data } from '../../../api/client'
import { useApi } from '../../../api/use-api'
import type { Loaded } from '../../../api/use-api'
import { byWhom } from '../describe'
import { CredentialsForm } from './credentials-form'
import { GoogleLogin } from './google-login'

// How the server reaches the YouTube channel, in the configuration section: the API key it reads it with, and the Google
// login with which it can act as it. `onChanged` is called once either one is changed here.
export function YouTube({ onChanged }: { onChanged: () => void }) {
  const credentials = useApi('/api/admin/video/credentials')
  // How many times the credentials were saved since.
  const [saves, setSaves] = useState(0)
  // Unless it's known that they aren't, e.g. not when they couldn't be loaded: the server then says so.
  const entered = saves > 0 || credentials.kind !== 'loaded' || credentials.value.credentials !== null

  return (
    <>
      <p>
        Le site a deux accès à la chaîne YouTube de Parking Radio&nbsp;: une clé d'API, avec laquelle il la lit, et une
        connexion Google, avec laquelle il peut agir en son nom.
      </p>
      <h3 className="admin-subheading">Clé d'API</h3>
      <YouTubeCredentials
        loaded={credentials}
        onSaved={() => {
          setSaves((saves) => saves + 1)
          onChanged()
        }}
      />
      <h3 className="admin-subheading">Connexion Google</h3>
      <GoogleLogin channelEntered={entered} version={saves} onChanged={onChanged} />
    </>
  )
}

// The YouTube channel, and the API key the server reads it with.
function YouTubeCredentials({ loaded, onSaved }: { loaded: Loaded<Data<'get', '/api/admin/video/credentials'>>; onSaved: () => void }) {
  if (loaded.kind === 'loading') return null
  if (loaded.kind === 'error') {
    return (
      <p className="admin-error" role="alert">
        Les identifiants YouTube n'ont pas pu être chargés&nbsp;: {loaded.message}
      </p>
    )
  }
  return (
    <CredentialsForm
      saved={loaded.value.credentials}
      savedId={loaded.value.credentials?.channelId ?? ''}
      labels={{ id: 'ID de la chaîne', secret: "Clé d'API" }}
      nouns={{ id: "l'ID de la chaîne", secret: "la clé d'API" }}
      idNote={(saved) =>
        saved?.handle && (
          <a href={`https://www.youtube.com/${saved.handle}`} target="_blank" rel="noreferrer">
            {saved.handle}
          </a>
        )
      }
      service="YouTube"
      check={({ id, secret }) => api.POST('/api/admin/video/credentials/check', { body: { channelId: id, apiKey: secret } })}
      save={async ({ id, secret }) => {
        const result = await api.PUT('/api/admin/video/credentials', { body: { channelId: id, apiKey: secret } })
        if (result.ok) onSaved()
        return result
      }}
      status={(saved) =>
        saved ? (
          <>
            <p className="admin-meta">{byWhom('Changés', saved.updatedBy, saved.updatedAt)}</p>
            {saved.error && <p className="admin-error">La dernière lecture de YouTube a échoué&nbsp;: {saved.error}</p>}
          </>
        ) : (
          <p className="admin-placeholder">Aucun identifiant&nbsp;: aucun direct n'est détecté, et aucune vidéo n'est listée.</p>
        )
      }
    >
      <p>
        Avec une clé de l'API YouTube Data v3, le site lit ce qui est public sur la chaîne&nbsp;: ses directs, en cours et à
        venir, ses vidéos, parmi lesquelles on choisit celles des sets, et son pseudo, pour les liens des événements RA. L'ID
        de la chaîne se trouve dans les{' '}
        <a href="https://www.youtube.com/account_advanced" target="_blank" rel="noreferrer">
          paramètres avancés
        </a>{' '}
        du compte YouTube, et la clé dans les{' '}
        <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer">
          identifiants
        </a>{' '}
        d'un projet Google Cloud, restreinte à l'API YouTube Data v3.
      </p>
    </CredentialsForm>
  )
}
