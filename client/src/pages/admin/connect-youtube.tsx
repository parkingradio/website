import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { api } from '../../api/client'
import type { ConfigurationState } from './configuration'
import { ErrorMessage } from './error-message'
import { sectionOf } from './roles'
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
  // As the page opened, since it's then taken out of its address.
  const [answer] = useState(() => answerIn(search))
  // Why the channel couldn't be connected, and whether loading the page again tries again.
  const [failure, setFailure] = useState<{ error: string; retriable?: boolean } | null>('error' in answer ? answer : null)
  // Sent only once, since it doesn't work twice, while React runs effects twice in development, in StrictMode.
  const request = useRef<ReturnType<typeof connect>>(null)

  useEffect(() => {
    if ('error' in answer) return
    let cancelled = false
    request.current ??= connect(answer)
    request.current.then((result) => {
      if (cancelled) return
      if (result.ok) return navigate(sectionOf('Configuration')!.path, { replace: true, state: { youtubeConnected: true } satisfies ConfigurationState })
      // An answer of the server's, rather than a failure to reach it, after which loading the page again tries again.
      if ('status' in result) {
        // The session ended: once logged in, the page is shown again, loaded anew, and needs what's in its address.
        if (result.status === 401) return
        navigate(pathname, { replace: true })
      }
      setFailure({ error: `La chaîne n'a pas pu être connectée\u00a0: ${result.error}`, retriable: result.fromServer === false })
    })
    return () => {
      cancelled = true
    }
  }, [answer, pathname, navigate])

  return (
    <>
      <h1>Connexion de la chaîne YouTube</h1>
      {failure === null ? (
        <p className="admin-notice" role="status">
          Connexion de la chaîne en cours…
        </p>
      ) : (
        <>
          <ErrorMessage error={failure.error} />
          {failure.retriable ? (
            <p>
              Rechargez la page pour réessayer, ou retournez à la page <SectionLink page="Configuration">Configuration</SectionLink>{' '}
              pour recommencer.
            </p>
          ) : (
            <p>
              Pour recommencer, retournez à la page <SectionLink page="Configuration">Configuration</SectionLink>.
            </p>
          )}
        </>
      )}
    </>
  )
}
