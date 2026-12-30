import { DiscordFrame } from '../../chat-frame'
import { useChatAddress } from '../../config-context'

// The home page's chat (see "The chat" in docs/design/client/home.md), in a frame on wider screens (see home.css).
export function Chat() {
  return (
    <aside className="home-chat" aria-label="chat Discord">
      <DiscordFrame address={useChatAddress()} />
    </aside>
  )
}
