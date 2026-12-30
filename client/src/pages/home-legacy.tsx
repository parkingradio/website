import { RotationBanner } from './home/rotation-banner'
import { DiscordFrame } from '../chat-frame'
import { useChatAddress } from '../config-context'
import { RadioPicture } from '../video/radio-picture'
import './home-legacy.css'

// The home page as it was before the `nouvel-accueil` feature flag, which it shows while the flag is off (see
// docs/design/client/home-legacy.md): the rotation banner, the radio's picture and Parking Radio's Discord chat. The last
// two used to be part of a single "combined widget", an iframe of a page hosted on R2, whose look they keep. It's laid
// out in the home page's own element (see Home). Retiring the flag takes deleting it, along with the rotation banner and
// their tests.
export function HomeLegacy() {
  return (
    <>
      <RotationBanner />
      <RadioPicture />
      <div className="home-legacy-spacer" />
      <div className="home-legacy-chat">
        <DiscordFrame address={useChatAddress()} />
      </div>
    </>
  )
}
