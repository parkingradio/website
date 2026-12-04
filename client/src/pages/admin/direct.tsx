import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api } from '../../api/client'
import type { Schema } from '../../api/client'
import { youtubeVideoUrl } from '../../session-links'
import { formatDateTime } from './describe'
import { useSees } from './logged-in'

// Whether the YouTube channel is live, as the server detects it, and its scheduled lives (see
// docs/design/client/admin/direct.md). It asks again 30 seconds after each answer, rather than every 30 seconds, so that a
// late answer never replaces a newer one.

const POLL_MS = 30_000

type VideoLive = Schema<'VideoLive'>

// What the server answered last, if it has, and why asking it failed since, if it did.
type Shown = { value?: VideoLive; error?: string }

export function Direct() {
  const [shown, setShown] = useState<Shown>({})
  const seesConfiguration = useSees('Configuration')

  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined

    async function check() {
      const answer = await api.GET('/api/admin/video/live')
      if (stopped) return
      setShown((shown) => (answer.ok ? { value: answer } : { ...shown, error: answer.error }))
      timer = setTimeout(check, POLL_MS)
    }

    check()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [])

  const { value, error } = shown
  return (
    <>
      <h1>En direct</h1>
      {value && !value.credentialsEntered && (
        <p className="admin-placeholder">
          Les directs ne peuvent pas être détectés tant que les identifiants YouTube n'ont pas été entrés dans la{' '}
          {seesConfiguration ? <Link to="/admin/configuration">configuration</Link> : 'configuration'}.
        </p>
      )}
      {value && <Live value={value} />}
      {error !== undefined && (
        <p className="admin-error" role="alert">
          Le direct n'a pas pu être chargé&nbsp;: {error}
        </p>
      )}
    </>
  )
}

function Live({ value: { live, scheduled, error } }: { value: VideoLive }) {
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
      {scheduled.length > 0 && (
        <>
          <h2>Prochains directs</h2>
          <ul className="live-scheduled">
            {scheduled.map(({ id, title, scheduledStart }) => (
              <li key={id}>
                {formatDateTime(scheduledStart)}&nbsp;:{' '}
                <a href={youtubeVideoUrl(id)} target="_blank" rel="noreferrer">
                  {title}
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  )
}
