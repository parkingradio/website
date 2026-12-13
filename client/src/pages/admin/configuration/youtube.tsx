import { api } from '../../../api/client'
import { useApi } from '../../../api/use-api'
import { byWhom } from '../describe'
import { CredentialsForm } from './credentials-form'

// The YouTube channel the server reads the lives from, and the API key it reads it with, in the configuration
// section.
export function YouTubeCredentials() {
  const loaded = useApi('/api/admin/video/credentials')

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
      service="YouTube"
      check={({ id, secret }) => api.POST('/api/admin/video/credentials/check', { body: { channelId: id, apiKey: secret } })}
      save={({ id, secret }) => api.PUT('/api/admin/video/credentials', { body: { channelId: id, apiKey: secret } })}
      status={(saved) =>
        saved ? (
          <>
            <p className="admin-meta">{byWhom('Changés', saved.updatedBy, saved.updatedAt)}</p>
            {saved.handle ? (
              <p>
                Chaîne{' '}
                <a href={`https://www.youtube.com/${saved.handle}`} target="_blank" rel="noreferrer">
                  {saved.handle}
                </a>
                , à laquelle les événements créés sur RA lient.
              </p>
            ) : (
              <p className="admin-placeholder">
                La chaîne n'a pas de handle connu&nbsp;: les événements créés sur RA ne lient pas à YouTube tant que les
                identifiants ne sont pas enregistrés à nouveau avec une chaîne qui en a un.
              </p>
            )}
            {saved.error && <p className="admin-error">La dernière lecture de YouTube a échoué&nbsp;: {saved.error}</p>}
          </>
        ) : (
          <p className="admin-placeholder">Aucun identifiant&nbsp;: aucun direct n'est détecté.</p>
        )
      }
    >
      <p>
        Le site lit la chaîne YouTube de Parking Radio avec une clé de l'API YouTube Data v3, pour savoir si elle est en direct.
        L'ID de la chaîne se trouve dans les{' '}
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
