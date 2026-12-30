import type { Schema } from '../../api/client'
import { ChatFrame } from '../../chat-frame'
import { youtubeVideoUrl } from '../../session-links'
import { useMediaQuery } from '../../use-media-query'

// Devices whose main pointer is a finger, i.e. phones and tablets, where YouTube doesn't show an embedded chat, however wide
// they are: https://support.google.com/youtube/answer/2524549.
const TOUCH = '(pointer: coarse)'

// `page`, an address or a path of the site, as YouTube needs it to show the chat in a frame: with the host of the page it's
// in, which only the browser knows for sure.
function embedded(page: string): string {
  const address = new URL(page, window.location.href)
  address.searchParams.set('embed_domain', window.location.hostname)
  return address.href
}

// YouTube's chat of the live, on « En direct », in its box, with a link to it (see "Relais du chat" in
// docs/design/client/admin/direct.md). `live` is null without one, and undefined until that's known.
export function YouTubeChat({ live }: { live: Schema<'VideoLive'>['live'] | undefined }) {
  const touch = useMediaQuery(TOUCH)
  const page = live && live.chatPage

  let unavailable = "Le chat de YouTube ne peut pas s'afficher sur cet appareil."
  if (!live) unavailable = "Le chat s'affichera ici pendant un direct."
  else if (!page) unavailable = "Le chat n'est pas disponible pour ce direct."

  return (
    <>
      <div className="relay-box relay-box-youtube">
        {/* Keyed by the live, since the stand-in has the same page for all of them. */}
        <ChatFrame key={live?.id} address={page && (touch ? null : embedded(page))} title="Chat du direct sur YouTube" unavailable={unavailable} />
      </div>
      {live && page && (
        <p>
          {/* On phones, the live's page opens YouTube's app, which has the chat. */}
          <a href={touch ? youtubeVideoUrl(live.id) : page} target="_blank" rel="noreferrer">
            ouvrir le chat sur YouTube&nbsp;↗
          </a>
        </p>
      )}
    </>
  )
}
