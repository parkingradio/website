import { RotationBanner } from './home/rotation-banner'
import { RadioPicture } from '../video/radio-picture'
import './home.css'

const DISCORD_CHAT_URL = 'https://e.widgetbot.io/channels/1516532918527328428/1516532918527328431'

// The home page: the rotation banner, the radio's picture and Parking Radio's Discord chat. The last two used to be part
// of a single "combined widget", an iframe of a page hosted on R2, whose look they keep.
export function Home() {
  return (
    <div className="home">
      <RotationBanner />
      <RadioPicture />
      <div className="home-spacer" />
      {/* WidgetBot's embed of a channel of our Discord server. */}
      <div className="home-chat">
        <iframe title="Parking Radio Discord" src={DISCORD_CHAT_URL} allow="clipboard-write; fullscreen" />
      </div>
    </div>
  )
}
