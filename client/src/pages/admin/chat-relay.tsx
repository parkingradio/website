import { useState } from 'react'
import { api } from '../../api/client'
import type { Schema } from '../../api/client'
import { usePolledApi } from '../../api/use-api'
import { DiscordFrame } from '../../chat-frame'
import { Button } from './button'
import { byWhom, formatDateTime } from './describe'
import { ErrorMessage } from './error-message'
import { YouTubeChat } from './youtube-chat'

// The YouTube live's chat and Discord's channel, on « En direct », side by side, and between them the relay, which the team
// connects and disconnects (see "Relais du chat" in docs/design/client/admin/direct.md).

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

// `live` is the channel's, null without one, and undefined until that's known, and `pollMs` how long after an answer it asks
// the server about the relay again.
export function ChatRelay({ live, pollMs }: { live: Schema<'VideoLive'>['live'] | undefined; pollMs: number }) {
  const { value: relay, error: loadError, show } = usePolledApi('/api/admin/chat/relay', pollMs)
  const [busy, setBusy] = useState(false)
  // Why it couldn't be connected or disconnected, if it couldn't.
  const [error, setError] = useState<string | null>(null)

  const action = relay?.connected ? 'déconnecter' : 'connecter'

  async function change(connected: boolean) {
    setBusy(true)
    const answer = await api.PUT('/api/admin/chat/relay', { body: { connected } })
    setBusy(false)
    setError(answer.ok ? null : `Le relais n'a pas pu être ${connected ? 'connecté' : 'déconnecté'}\u00a0: ${answer.error}`)
    if (answer.ok) show(answer)
  }

  return (
    <>
      <h2>Relais du chat</h2>
      <div className="relay">
        <div className="relay-chats">
          <div>
            <h3 className="admin-subheading">Chat YouTube</h3>
            <YouTubeChat live={live} />
          </div>
          <div className="relay-between">
            {relay && (
              <>
                <Arrow on={relay.state === 'active' || relay.state === 'limited'}>→</Arrow>
                {/* The same element whatever the state, so that screen readers announce when what it says changes. */}
                <span className={`relay-state relay-state-${relay.state}`} role="status">
                  <span className="visually-hidden">Le relais est </span>
                  {STATES[relay.state]}
                </span>
                <Arrow on={relay.state === 'active'}>←</Arrow>
                <Button busy={busy} aria-label={`${action} le relais`} onClick={() => change(!relay.connected)}>
                  {action}
                </Button>
              </>
            )}
          </div>
          {/* Right after the button, so that it's in view on phones, or under the chats when they're side by side. */}
          <ErrorMessage error={error} />
          <div>
            <h3 className="admin-subheading">#chat</h3>
            <div className="relay-box">
              <DiscordFrame address={relay?.chatAddress} />
            </div>
          </div>
        </div>
      </div>
      {relay && <Explanation relay={relay} />}
      <p>
        Pendant un direct, le site copie les messages du chat YouTube dans #chat, sur Discord, et ceux de #chat dans le chat
        YouTube.
      </p>
      {relay && <p className="admin-meta">{byWhom(relay.connected ? 'Connecté' : 'Déconnecté', relay.updatedBy, relay.updatedAt)}</p>}
      <ErrorMessage error={loadError && `L'état du relais n'a pas pu être chargé\u00a0: ${loadError}`} />
    </>
  )
}

// A way messages go, black while they're copied that way, as far as the server says: when the relay is failing, one way can
// still work, but it doesn't say which, so both are grey. Screen readers skip it, since the chip says it.
function Arrow({ on, children }: { on: boolean; children: string }) {
  return (
    <span className={on ? 'relay-arrow relay-arrow-on' : 'relay-arrow'} aria-hidden="true">
      {children}
    </span>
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
