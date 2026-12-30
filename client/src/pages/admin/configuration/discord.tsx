import { api } from '../../../api/client'
import { useApi } from '../../../api/use-api'
import { byWhom } from '../describe'
import { CredentialsForm } from './credentials-form'

// The Discord bot the server reaches the chat through, and the channel it reaches, in the configuration section.
export function DiscordCredentials() {
  const loaded = useApi('/api/admin/chat/discord')

  if (loaded.kind === 'loading') return null
  if (loaded.kind === 'error') {
    return (
      <p className="admin-error" role="alert">
        Les identifiants Discord n'ont pas pu être chargés&nbsp;: {loaded.message}
      </p>
    )
  }
  return (
    <CredentialsForm
      saved={loaded.value.credentials}
      savedId={loaded.value.credentials?.channelId ?? ''}
      labels={{ id: 'ID du salon Discord', secret: 'Token du bot Discord' }}
      nouns={{ id: "l'ID du salon", secret: 'le token du bot' }}
      service="Discord"
      check={({ id, secret }) => api.POST('/api/admin/chat/discord/check', { body: { botToken: secret, channelId: id } })}
      save={({ id, secret }) => api.PUT('/api/admin/chat/discord', { body: { botToken: secret, channelId: id } })}
      status={(saved) =>
        saved ? (
          <p className="admin-meta">
            Salon #{saved.channelName}
            {saved.serverName && <> du serveur «&nbsp;{saved.serverName}&nbsp;»</>}, avec le bot «&nbsp;{saved.botName}&nbsp;». {byWhom('Changés', saved.updatedBy, saved.updatedAt)}
          </p>
        ) : (
          <p className="admin-placeholder">Aucun identifiant pour le moment.</p>
        )
      }
    >
      <p>
        Le site joint le salon #chat du serveur Discord de Parking Radio avec un bot à lui, qui y copie le chat des directs
        YouTube, et y lit les messages à copier dans le leur, quand le relais est connecté, dans «&nbsp;En direct&nbsp;». Le
        token du bot se trouve dans la page «&nbsp;Bot&nbsp;» de son application, sur le{' '}
        <a href="https://discord.com/developers/applications" target="_blank" rel="noreferrer">
          portail des développeurs
        </a>{' '}
        de Discord, et l'ID du salon est le second nombre de l'adresse du salon, quand Discord est ouvert dans un
        navigateur&nbsp;: discord.com/channels/&lt;ID du serveur&gt;/&lt;ID du salon&gt;. La page d'accueil et
        «&nbsp;En direct&nbsp;» montrent aussi ce salon, via WidgetBot, dont le bot doit être sur le même serveur Discord.
      </p>
    </CredentialsForm>
  )
}
