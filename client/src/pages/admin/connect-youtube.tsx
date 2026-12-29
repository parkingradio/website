import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { api } from '../../api/client'
import { ErrorMessage } from './error-message'
import { SectionLink } from './section-link'

// Where Google sends an admin's browser back once they've logged in to connect the YouTube channel, or refused to (see
// docs/design/client/admin/connexion-youtube.md).

const connect = (body: { code: string; state: string }) => api.POST('/api/admin/video/google-login', { body })

// What the page's address has: what to send to the server, or why there's nothing to.
function answerIn(search: string): { code: string; state: string } | { error: string } {
  const query = new URLSearchParams(search)
  if (query.has('error')) return { error: "L'accès à la chaîne n'a pas été accordé sur la page de Google." }
  const [code, state] = [query.get('code'), query.get('state')]
  return code && state ? { code, state } : { error: "Ce lien n'est pas valide, ou a déjà servi." }
}

export function ConnectYouTube() {
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  // As the page opened, since it's taken out of its address once the channel is connected.
  const [answer] = useState(() => answerIn(search))
  const [connected, setConnected] = useState(false)
  // Why the channel couldn't be connected, if it couldn't.
  const [error, setError] = useState('error' in answer ? answer.error : null)
  // Sent only once, since it doesn't work twice, while React runs effects twice in development, in StrictMode.
  const request = useRef<ReturnType<typeof connect>>(null)

  useEffect(() => {
    if ('error' in answer) return
    let cancelled = false
    request.current ??= connect(answer)
    request.current.then((result) => {
      if (cancelled) return
      if (!result.ok) return setError(`La chaîne n'a pas pu être connectée\u00a0: ${result.error}`)
      setConnected(true)
      navigate(pathname, { replace: true })
    })
    return () => {
      cancelled = true
    }
  }, [answer, pathname, navigate])

  const configuration = <SectionLink page="Configuration">Configuration</SectionLink>
  return (
    <>
      <h1>Connexion de la chaîne YouTube</h1>
      {error === null ? (
        <>
          <p className="admin-notice" role="status">
            {connected ? 'La chaîne YouTube est connectée.' : 'Connexion de la chaîne en cours…'}
          </p>
          {connected && <p>Retournez à la page {configuration}.</p>}
        </>
      ) : (
        <>
          <ErrorMessage error={error} />
          <p>Pour recommencer, retournez à la page {configuration}.</p>
        </>
      )}
    </>
  )
}
