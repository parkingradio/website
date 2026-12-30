import { useChatAddress } from '../../config-context'

// The home page's chat (see "The chat" in docs/design/client/home.md), in a frame on wider screens (see home.css).
export function Chat() {
  return (
    <aside className="home-chat" aria-label="chat Discord">
      <ChatFrame />
    </aside>
  )
}

// What goes in the chat's box, here and on the legacy page: the page that shows the chat, or that there's none.
export function ChatFrame() {
  const address = useChatAddress()
  if (address === undefined) return null
  if (address === null) return <p className="chat-unavailable">Le chat n'est pas disponible pour le moment.</p>
  return <iframe title="Parking Radio Discord" src={address} allow="clipboard-write; fullscreen" />
}
