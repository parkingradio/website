import { useFeature } from '../config-context'
import { RadioPicture } from '../video/radio-picture'
import { Band } from './home/band'
import { Chat } from './home/chat'
import { HomeLinks } from './home/links'
import { Picks } from './home/picks'
import { Today } from './home/today'
import { HomeLegacy } from './home-legacy'
import './home.css'

// The home page (see docs/design/client/home.md), while the `nouvel-accueil` flag is on, and otherwise the legacy page
// (home-legacy.tsx). Until the page knows which one to show, it shows nothing. Either way, one element wraps everything
// above the radio's box, from the start: the picture laid over the box follows it as that element changes size, e.g.
// once the band shows or goes away (see PictureProvider).
export function Home() {
  const nouvel = useFeature('nouvel-accueil')
  return (
    <div className="home">
      {nouvel === true && (
        <>
          <Band />
          <div className="home-row">
            <RadioPicture />
            <Chat />
          </div>
          <Today />
          <Picks />
          <HomeLinks />
        </>
      )}
      {nouvel === false && <HomeLegacy />}
    </div>
  )
}
