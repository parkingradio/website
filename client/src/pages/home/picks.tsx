import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router'
import { loadedValue, useApi } from '../../api/use-api'
import { PreparedVideos, SetCard } from '../archives/set-parts'
import { revealFocused } from '../../reveal-focused'
import './picks.css'

// ℗picks, on the home page (see "℗picks" in docs/design/client/home.md): the week's staff picks, as
// Archives' cards, in a row that scrolls sideways, with arrows. It shows without cards while they're read, and goes
// away if they can't be, or if there are none.
export function Picks() {
  const picks = useApi('/api/weekly-staff-picks')
  const sets = loadedValue(picks)?.sets ?? []
  const title = useId()
  const row = useRef<HTMLDivElement>(null)
  // Whether the row is at its start, and at its end, where the arrow that leads further is greyed out.
  const [atStart, setAtStart] = useState(true)
  const [atEnd, setAtEnd] = useState(true)

  // Browsers can leave the row a fraction of a pixel from its ends.
  const measure = () => {
    const { scrollLeft, clientWidth, scrollWidth } = row.current!
    setAtStart(scrollLeft <= 1)
    setAtEnd(scrollLeft + clientWidth >= scrollWidth - 1)
  }

  const shown = sets.length > 0
  useEffect(() => {
    if (!shown || typeof ResizeObserver === 'undefined') return
    // Which also measures it at first.
    const observer = new ResizeObserver(measure)
    observer.observe(row.current!)
    return () => observer.disconnect()
  }, [shown])

  // Scrolls to a card, as far as it can without skipping one that isn't whole, clear of the fades: forward, to the first
  // one past the row's end, and back, to the first one from which the last one before its start fits. By a distance, it
  // would stop at another card, since the row's end isn't where one stops. At the row's ends, it does nothing.
  const scroll = (direction: 1 | -1) => {
    const scroller = row.current!
    const { left, right } = scroller.getBoundingClientRect()
    // Where the cards stop (see .picks-row in set-parts.css). Browsers can leave them a fraction of a pixel from it.
    const padding = parseFloat(getComputedStyle(scroller).scrollPaddingLeft)
    const [start, end] = [left + padding, right - padding]
    const cards = [...scroller.querySelectorAll('.card')].map((card) => card.getBoundingClientRect())
    const before = cards.findLast((card) => card.left < start - 1)
    const next =
      direction === 1 ? cards.find((card) => card.right > end + 1) : before && cards.find((card) => card.left >= before.right - (end - start) - 1)
    if (next) scroller.scrollBy({ left: next.left - start })
  }

  if (picks.kind !== 'loading' && !shown) return null
  return (
    <section className="picks home-picks" aria-labelledby={title}>
      <PreparedVideos sets={sets} />
      <div className="home-picks-head">
        <h2 id={title}>
          <span className="p">℗</span>picks
        </h2>
        {/* Only aria-disabled, so that they keep the focus. */}
        <button type="button" className="home-button" aria-label="sets précédents" aria-disabled={atStart || undefined} onClick={() => scroll(-1)}>
          ←
        </button>
        <button type="button" className="home-button" aria-label="sets suivants" aria-disabled={atEnd || undefined} onClick={() => scroll(1)}>
          →
        </button>
        <Link className="home-button" to="/archives">
          archives&nbsp;→
        </Link>
      </div>
      <div ref={row} className="picks-row scroll-fades-x" onScroll={measure} onFocus={revealFocused}>
        {/* A list for screen readers, which Safari doesn't make of one without its markers. */}
        <ol role="list">
          {sets.map((set) => (
            <SetCard key={set.id} set={set} pick />
          ))}
        </ol>
      </div>
    </section>
  )
}
