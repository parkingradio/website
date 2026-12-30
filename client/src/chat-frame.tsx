import './chat-frame.css'

// What goes in the box of a chat, the home page's, new or legacy, or one of « En direct »: the page that shows it, at
// `address`, named `title`, or `unavailable`, which says why there's none, when it's null. Nothing while it's undefined,
// until that's known. Another address is another iframe, since changing one's would add to the browser's history.
export function ChatFrame({ address, title, unavailable, allow }: { address: string | null | undefined; title: string; unavailable: string; allow?: string }) {
  if (address === undefined) return null
  if (address === null) return <p className="chat-unavailable">{unavailable}</p>
  return <iframe key={address} className="chat-frame" title={title} src={address} allow={allow} />
}

// The Discord channel's, whose page is WidgetBot's (see "The chat on Home" in docs/design/server/chat.md).
export function DiscordFrame({ address }: { address: string | null | undefined }) {
  return <ChatFrame address={address} title="Parking Radio Discord" unavailable="Le chat n'est pas disponible pour le moment." allow="clipboard-write; fullscreen" />
}
