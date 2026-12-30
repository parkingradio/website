import { useState } from 'react'
import { api } from '../../api/client'
import type { Schema } from '../../api/client'
import { usePolledApi } from '../../api/use-api'
import { Button } from './button'
import { byWhom, formatDateTime } from './describe'
import { ErrorMessage } from './error-message'

// The relay between the YouTube live's chat and Discord, on « En direct », which the team connects and disconnects (see
// "Relais du chat" in docs/design/client/admin/direct.md).

type Relay = Schema<'ChatRelay'>

// What the chip says of each state.
const STATES: Record<Relay['state'], string> = {
  disconnected: 'déconnecté',
  waiting: 'en attente',
  active: 'actif',
  limited: 'actif en partie',
  paused: 'en pause',
  failing: 'en erreur',
}

// `pollMs` is how long after an answer it asks the server again.
export function ChatRelay({ pollMs }: { pollMs: number }) {
  const { value: relay, error: loadError, show } = usePolledApi('/api/admin/chat/relay', pollMs)
  const [busy, setBusy] = useState(false)
  // Why it couldn't be connected or disconnected, if it couldn't.
  const [error, setError] = useState<string | null>(null)

  async function change(connected: boolean) {
    setBusy(true)
    const answer = await api.PUT('/api/admin/chat/relay', { body: { connected } })
    setBusy(false)
    setError(answer.ok ? null : `Le relais n'a pas pu être ${connected ? 'connecté' : 'déconnecté'}\u00a0: ${answer.error}`)
    if (answer.ok) show(answer)
  }

  return (
    <>
      <div className="relay-title">
        <h2>Relais du chat</h2>
        {/* The same element whatever the state, so that screen readers announce when what it says changes. */}
        {relay && (
          <span className={`relay-state relay-state-${relay.state}`} role="status">
            <span className="visually-hidden">Le relais est </span>
            {STATES[relay.state]}
          </span>
        )}
      </div>
      {relay && <Explanation relay={relay} />}
      <p>
        Pendant un direct, le site copie les messages du chat YouTube dans #chat, sur Discord, et ceux de #chat dans le chat
        YouTube.
      </p>
      {relay && (
        <>
          <Button busy={busy} onClick={() => change(!relay.connected)}>
            {relay.connected ? 'déconnecter le relais' : 'connecter le relais'}
          </Button>
          <ErrorMessage error={error} />
          <p className="admin-meta">{byWhom(relay.connected ? 'Connecté' : 'Déconnecté', relay.updatedBy, relay.updatedAt)}</p>
        </>
      )}
      <ErrorMessage error={loadError && `L'état du relais n'a pas pu être chargé\u00a0: ${loadError}`} />
    </>
  )
}

// What there is to explain of the relay's state, if anything.
function Explanation({ relay: { state, pausedUntil, error } }: { relay: Relay }) {
  if (state === 'waiting') return <p>Il copiera les messages dès le prochain direct.</p>
  if (state === 'limited') {
    return (
      <p>
        Seuls les messages de YouTube sont copiés pour l'instant, puisqu'il ne reste plus assez de quota YouTube aujourd'hui
        pour y écrire ceux de #chat.
      </p>
    )
  }
  if (state === 'paused') {
    return (
      <p>
        Il ne reste presque plus de quota YouTube pour aujourd'hui. Le relais reprendra tout seul, au plus tard
        le {pausedUntil && formatDateTime(pausedUntil)}. Les messages écrits d'ici là ne seront pas copiés.
      </p>
    )
  }
  if (state === 'failing') return <p className="admin-error">Le relais ne copie pas tous les messages, et réessaie tout seul&nbsp;: {error}</p>
  return null
}
