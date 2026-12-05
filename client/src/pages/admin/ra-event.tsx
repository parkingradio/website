import { useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { api } from '../../api/client'
import { useEnvironmentStamp } from '../../config-context'
import { quebecDay } from '../../quebec-time'
import type { RaEventLink, Session } from '../../session-fields'
import { raEventId } from '../../session-links'
import { Button } from './button'
import { raEventName } from './describe'
import { useEveryRaEvent } from './use-every-ra-event'
import { FormActions, Labeled } from './fields'
import { failure } from './session-errors'

// A session's event on Resident Advisor, on its page, named once it's read from RA (see "A session's page" in
// docs/design/client/admin/sessions.md). While it has none, it's created by publishing it with the bookmarklet (see
// docs/design/client/admin/publier-sur-ra.md), or by hand, then its link is pasted in a field (see "Creating its event on
// RA" in docs/design/client/admin/sessions.md).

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

// Why the session's event can't be published on RA, if it can't. The panel only opens while it has none.
function whyNotPublished(session: Session): string | null {
  if (session.start === null) return "La session n'a pas de date."
  if (session.status === 'cancelled') return 'La session est annulée.'
  if (session.status === 'done') return 'La session a été jouée.'
  if (session.end !== null && Date.parse(session.end) <= Date.now()) return 'La session est terminée.'
  return null
}

// The panel that opens under the session's "Événement RA" while it has none: « Publier sur RA », and the field the
// event's link is pasted in, which saves it as the session's event.
export function RaEventPanel({ session, onSaved, onCancel }: { session: Session; onSaved: (session: Session) => void; onCancel: () => void }) {
  // Outside production, the event is created on RA all the same, and the bookmarklet's name has the stamp too.
  const stamp = useEnvironmentStamp()
  const [link, setLink] = useState('')
  const [linkError, setLinkError] = useState<string | null>(null)
  const [error, setError] = useState<ReactNode>(null)
  const [busy, setBusy] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [publishError, setPublishError] = useState<ReactNode>(null)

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

  // Saves the event as the session's, and only it: the session's other fields stay as they are, even if they changed since
  // the page loaded it.
  const save = async (event: FormEvent) => {
    event.preventDefault()
    const typed = link.trim()
    // Its number, or a link to it, with or without its https://.
    const id = raEventId(typed) ?? raEventId(`https://${typed}`)
    if (!id) return setLinkError(typed ? "Ce n'est pas le lien d'un événement RA, p. ex. https://ra.co/events/6683745." : "Collez le lien de l'événement RA.")
    setLinkError(null)
    setBusy(true)
    setError(null)
    const result = await api.PATCH('/api/admin/sessions/{id}', { params: { path: { id: session.id } }, body: { raEvent: id } })
    setBusy(false)
    if (!result.ok) return setError(failure("L'événement RA n'a pas pu être enregistré", result, session.id))
    onSaved(result.session)
  }

  return (
    <div className="admin-ra-panel">
      <div className="admin-toolbar">
        <Button unavailable={whyNotPublished(session)} busy={publishing} onClick={publish}>
          Publier sur RA
        </Button>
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
      <p>
        «&nbsp;Publier sur RA&nbsp;» ouvre RA, où le favori «&nbsp;Parking Radio → RA{stamp && ` [${stamp}]`}&nbsp;» vous
        montre l'événement, puis le crée et l'enregistre dans la session. Assurez-vous d'être connecté au bon compte RA{' '}
        <strong>avant</strong> de cliquer sur «&nbsp;Publier sur RA&nbsp;». Si le favori ne fonctionne pas, créez
        l'événement{' '}
        <a href={RA_CREATE_EVENT} target="_blank" rel="noreferrer">
          sur RA
        </a>{' '}
        à la main d'après la page de la session, puis collez son lien ci-dessous.
      </p>
      <form className="admin-form" onSubmit={save} noValidate>
        <Labeled label="Lien de l'événement RA" error={linkError}>
          <input type="url" value={link} placeholder="https://ra.co/events/…" onChange={(change) => setLink(change.target.value)} />
        </Labeled>
        <FormActions error={error} busy={busy} submitLabel="enregistrer" onCancel={onCancel} />
      </form>
    </div>
  )
}
