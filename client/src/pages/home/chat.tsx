// WidgetBot's embed of the #chat channel of our Discord server.
export const DISCORD_CHAT_URL = 'https://e.widgetbot.io/channels/1516532918527328428/1516532918527328431'

// The home page's chat (see "The chat" in docs/design/client/home.md): WidgetBot's embed, in a frame on wider screens (see
// home.css).
export function Chat() {
  return (
    <aside className="home-chat" aria-label="chat Discord">
      <iframe title="Parking Radio Discord" src={DISCORD_CHAT_URL} allow="clipboard-write; fullscreen" />
    </aside>
  )
}
