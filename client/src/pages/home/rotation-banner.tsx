import { useApi } from '../../api/use-api'
import { useFeature } from '../../config-context'
import { setArtist } from '../../player/radio'
import './rotation-banner.css'

// The banner at the top of the home page: the artists of the radio's rotation, from the set on air, once per set,
// scrolling from right to left in a loop. They're the playlist's, or the rotation of sets' while the `rotation-de-sets`
// feature flag is on (see docs/design/client/home.md). Its band shows, empty, until the page knows whether it is.
export function RotationBanner() {
  const sets = useFeature('rotation-de-sets')
  if (sets === undefined) return <Banner names={null} />
  return sets ? <SetsBanner /> : <PlaylistBanner />
}

function PlaylistBanner() {
  const radio = useApi('/api/radio')
  if (radio.kind === 'error') return null
  return <Banner names={radio.kind === 'loaded' ? [radio.value.current.track, ...radio.value.upcoming].map(({ artist }) => artist) : null} />
}

// Without `upcoming`, the sets that come next are one round of the rotation.
function SetsBanner() {
  const onAir = useApi('/api/on-air')
  if (onAir.kind === 'error') return null
  if (onAir.kind === 'loading') return <Banner names={null} />
  const { current, upcoming } = onAir.value
  if (!current) return null
  return <Banner names={[current, ...upcoming].map(({ set }) => setArtist(set))} />
}

// The band, with `names` once they're known.
function Banner({ names }: { names: string[] | null }) {
  const text = names?.map((name) => `${name} · `).join('') ?? null
  return (
    <div className="rotation-banner">
      {text && (
        <div ref={scroll} className="rotation-banner-track">
          <span>{text}</span>
          <span aria-hidden="true">{text}</span>
        </div>
      )}
    </div>
  )
}

// The names are there twice in a row, and scroll by the width of one of the two, so that they loop without a gap. The
// width is in ems, so that the speed stays the same whatever the font size (see rotation-banner.css).
function scroll(track: HTMLElement | null) {
  if (!track) return
  const width = track.scrollWidth / 2 / parseFloat(getComputedStyle(track).fontSize)
  track.style.setProperty('--width', String(width))
}
