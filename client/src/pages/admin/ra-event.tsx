import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { api } from '../../api/client'
import { useEnvironmentStamp } from '../../config-context'
import { quebecDay } from '../../quebec-time'
import type { RaEventLink, Session } from '../../session-fields'
import { Button } from './button'
import { raEventName } from './describe'
import { failure } from './session-errors'
import { useEveryRaEvent } from './use-every-ra-event'

// A session's event on Resident Advisor, on its page, named once it's read from RA (see "A session's page" in
// docs/design/client/admin/sessions.md). While it has none, it's created by publishing it with the bookmarklet (see
// docs/design/client/admin/publier-sur-ra.md), from a panel (see "Creating its event on RA" in
// docs/design/client/admin/sessions.md).

const RA_CREATE_EVENT = 'https://ra.co/pro/event/create'

// The session's event on RA, linking to it, named once it's found among Parking Radio's events, or else by its address,
// e.g. while they're read, or when it's another promoter's. When the session has a date and the event doesn't start on
// that day, it warns of it.
export function SessionRaEvent({ event, start }: { event: RaEventLink; start: string | null }) {
  const events = useEveryRaEvent()
  const found = events.kind === 'loaded' ? [...events.value.upcoming, ...events.value.past].find(({ id }) => id === event.id) : undefined
  return (
    <>
      <a href={event.url} target="_blank" rel="noreferrer">
        {found ? raEventName(found) : event.url}
      </a>
      {found && start !== null && quebecDay(found.start) !== quebecDay(start) && (
        <p className="admin-notice admin-warning" role="status">
          {/* With U+FE0E, so that phones don't draw it as a colored emoji. */}
          {'\u26a0\ufe0e'} L'événement RA n'a pas lieu le jour de la session.
        </p>
      )}
    </>
  )
}

// Why the session's event can't be published on RA, if it can't, as the server refuses to publish it (see "Which sessions
// can be published" in docs/design/server/ra-publication.md). The panel only opens while it has none.
function whyNotPublished(session: Session): string | null {
  if (session.start === null) return "La session n'a pas de date."
  if (session.status === 'cancelled') return 'La session est annulée.'
  if (session.status === 'done') return 'La session a été jouée.'
  if (session.end !== null && Date.parse(session.end) <= Date.now()) return 'La session est terminée.'
  return null
}

// « Publier sur RA », after the session's "Événement RA" while it has none, which opens the panel below with `onClick`,
// and has the id `id`, which gives it the focus back once the panel is closed. It can't be used either for why the team
// member can't change the session, `notTheirs`, if they can't.
export function PublishButton({ session, id, notTheirs, onClick }: { session: Session; id: string; notTheirs: string | null; onClick: () => void }) {
  return (
    <Button id={id} unavailable={notTheirs ?? whyNotPublished(session)} onClick={onClick}>
      Publier sur RA
    </Button>
  )
}

// The panel that « Publier sur RA » opens under the session's "Événement RA" while it has none: how to publish it with
// the bookmarklet, or by hand, then « Ouvrir RA », which opens RA's form for the bookmarklet.
export function RaEventPanel({ session, onCancel }: { session: Session; onCancel: () => void }) {
  // Outside production, the event is created on RA all the same, and the bookmarklet's name has the stamp too.
  const stamp = useEnvironmentStamp()
  const [publishing, setPublishing] = useState(false)
  const [publishError, setPublishError] = useState<ReactNode>(null)
  // « Ouvrir RA » gets the focus as the panel opens, since « Publier sur RA », which had it, is gone.
  const openButton = useRef<HTMLButtonElement>(null)
  useEffect(() => openButton.current?.focus(), [])

  // Opens RA's form to create an event, in a new tab, with a token for the session in its fragment, which never reaches
  // RA's server, for the bookmarklet. Browsers only let a page open a tab right when it's clicked, so the tab is opened
  // first, then sent to RA's form once the server gave the token.
  const publish = async () => {
    setPublishError(null)
    const tab = window.open('', '_blank')
    if (!tab) return setPublishError("RA n'a pas pu s'ouvrir dans un nouvel onglet.")
    // RA's page mustn't reach this one.
    tab.opener = null
    setPublishing(true)
    const result = await api.POST('/api/admin/sessions/{id}/ra-publication', { params: { path: { id: session.id } } })
    setPublishing(false)
    // The team member closed it in the meantime.
    if (tab.closed) return
    if (!result.ok) {
      tab.close()
      return setPublishError(failure("La publication sur RA n'a pas pu être préparée", result, session.id))
    }
    tab.location.replace(`${RA_CREATE_EVENT}#parking-radio=${result.token}`)
  }

  return (
    <div className="admin-ra-panel">
      <p>
        «&nbsp;Ouvrir RA&nbsp;» ouvre le formulaire de RA, où le favori «&nbsp;Parking Radio → RA{stamp && ` [${stamp}]`}
        &nbsp;» vous montre l'événement, puis le crée et l'enregistre dans la session. Assurez-vous d'être connecté au bon
        compte RA <strong>avant</strong> de cliquer sur «&nbsp;Ouvrir RA&nbsp;».
      </p>
      <p>
        Si le favori ne fonctionne pas, créez l'événement{' '}
        <a href={RA_CREATE_EVENT} target="_blank" rel="noreferrer">
          sur RA
        </a>{' '}
        à la main d'après la page de la session, puis choisissez-le dans «&nbsp;Événement RA&nbsp;» avec «&nbsp;modifier&nbsp;».
      </p>
      <div className="admin-actions">
        <Button ref={openButton} unavailable={whyNotPublished(session)} busy={publishing} onClick={publish}>
          Ouvrir RA
        </Button>
        <button type="button" onClick={onCancel}>
          annuler
        </button>
      </div>
      {publishError && (
        <p className="admin-error" role="alert">
          {publishError}
        </p>
      )}
      {stamp && (
        <p className="admin-error">
          Attention&nbsp;: l'événement sera vraiment créé sur RA, à partir d'une session de {stamp}.
        </p>
      )}
    </div>
  )
}
