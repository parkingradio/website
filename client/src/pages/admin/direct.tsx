import type { Schema } from '../../api/client'
import { usePolledApi } from '../../api/use-api'
import { youtubeVideoUrl } from '../../session-links'
import { ChatRelay } from './chat-relay'
import { formatDateTime } from './describe'
import { SectionLink } from './section-link'

// Whether the YouTube channel is live, as the server detects it, its chat and #chat, with the relay between them, and its
// scheduled lives (see docs/design/client/admin/direct.md). It asks again 30 seconds after each answer, rather than every 30
// seconds, so that a late answer never replaces a newer one.

// How long after an answer the page asks again, for the lives and the relay.
const POLL_MS = 30_000

type VideoLive = Schema<'VideoLive'>

export function Direct() {
  const { value, error } = usePolledApi('/api/admin/video/live', POLL_MS)
  return (
    <>
      <h1>En direct</h1>
      {value && !value.connected && (
        <p className="admin-placeholder">
          Les directs ne peuvent pas être détectés tant que la chaîne YouTube n'est pas connectée dans la{' '}
          <SectionLink page="Configuration">configuration</SectionLink>.
        </p>
      )}
      {value && <Live value={value} />}
      {error !== undefined && (
        <p className="admin-error" role="alert">
          Le direct n'a pas pu être chargé&nbsp;: {error}
        </p>
      )}
      <ChatRelay live={value?.live} pollMs={POLL_MS} />
      {value && <Scheduled lives={value.scheduled} />}
    </>
  )
}

function Live({ value: { live, error } }: { value: VideoLive }) {
  return (
    <>
      {live ? (
        <>
          <p>La chaîne est en direct depuis le {formatDateTime(live.startedAt)}.</p>
          <p>
            <a href={youtubeVideoUrl(live.id)} target="_blank" rel="noreferrer">
              {live.title}
            </a>
          </p>
          {/* Keyed by the live, so that it's only loaded again for another one. Muted, and only playing once clicked. */}
          <iframe
            key={live.id}
            className="live-video"
            title={live.title}
            src={`https://www.youtube.com/embed/${live.id}?mute=1&rel=0&modestbranding=1`}
            allow="encrypted-media; picture-in-picture"
            allowFullScreen
          />
        </>
      ) : (
        <p className="admin-placeholder">Aucun direct détecté.</p>
      )}
      {error !== null && (
        <p className="admin-error">La dernière lecture de YouTube a échoué, la page montre ce qui a été lu avant, sauf un direct, au-delà d'environ 5 minutes&nbsp;: {error}</p>
      )}
    </>
  )
}

function Scheduled({ lives }: { lives: VideoLive['scheduled'] }) {
  if (lives.length === 0) return null
  return (
    <>
      <h2>Prochains directs</h2>
      <ul className="live-scheduled">
        {lives.map(({ id, title, scheduledStart }) => (
          <li key={id}>
            {formatDateTime(scheduledStart)}&nbsp;:{' '}
            <a href={youtubeVideoUrl(id)} target="_blank" rel="noreferrer">
              {title}
            </a>
          </li>
        ))}
      </ul>
    </>
  )
}
