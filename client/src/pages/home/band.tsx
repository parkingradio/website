import { useApi } from '../../api/use-api'
import { setArtist } from '../../player/radio'
import './band.css'

// How fast the names scroll by, in pixels per second.
const SPEED = 45

// The black band at the top of the home page: the artists of the radio's rotation of sets, from the set on air, once per
// set, scrolling from right to left in a loop (see "The band" in docs/design/client/home.md). Without `upcoming`, the sets
// that come next are one round of the rotation.
export function Band() {
  const onAir = useApi('/api/on-air')
  if (onAir.kind === 'error') return null
  if (onAir.kind === 'loading') return <div className="band" />
  const { current, upcoming } = onAir.value
  if (!current) return null
  const names = [current, ...upcoming].map(({ set }) => setArtist(set))
  return (
    <div className="band">
      <div ref={scroll} className="band-track">
        <Names names={names} />
        <Names names={names} hidden />
      </div>
    </div>
  )
}

// The names, as a list, so that screen readers, and what's copied, keep them apart. `hidden` is the copy that follows them.
function Names({ names, hidden = false }: { names: string[]; hidden?: boolean }) {
  return (
    <ul aria-label={hidden ? undefined : 'rotation'} aria-hidden={hidden || undefined}>
      {names.map((name, i) => (
        <li key={i}>{name}</li>
      ))}
    </ul>
  )
}

// The names are there twice in a row, and scroll by the width of one of the two, so that they loop without a gap. That
// width changes with their size, e.g. from phones to wider screens, so it's measured again then.
function scroll(track: HTMLElement | null) {
  if (!track) return
  const measure = () => track.style.setProperty('--duration', `${track.scrollWidth / 2 / SPEED}s`)
  measure()
  if (typeof ResizeObserver === 'undefined') return
  const observer = new ResizeObserver(measure)
  observer.observe(track)
  return () => observer.disconnect()
}
