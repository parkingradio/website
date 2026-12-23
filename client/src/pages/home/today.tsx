import { memo, useId } from 'react'
import { Link } from 'react-router'
import { usePlayer } from '../../player/player-context'
import type { OnAir } from '../../player/radio'
import { formatLength, formatQuebecTime, formatShortDay, formatShortWeekday, quebecDay, quebecDayAndTime } from '../../quebec-time'
import './today.css'

// « Aujourd'hui », under the home page's picture and chat (see "Aujourd'hui" in docs/design/client/home.md): the
// rotation's sets of the next 24 hours, from the set on air, as the player knows them, so that it moves along as the
// player learns of it.
export function Today() {
  const { radio, rotation } = usePlayer()
  const title = useId()
  // During a live, the rotation goes on underneath, unless it's off air: then there's nothing to list.
  if (radio.kind === 'live' && rotation.length === 0) return null
  return (
    <section className="today">
      <div className="today-frame">
        <h2 id={title} className="today-title">
          Aujourd'hui
        </h2>
        {radio.kind === 'off-air' ? (
          <p className="today-off-air">
            La radio est hors ondes pour le moment. <Link className="home-button" to="/archives">écouter les archives&nbsp;→</Link>
          </p>
        ) : (
          // A list for screen readers, which Safari doesn't make of one without its markers, and focusable once it has rows,
          // so that it scrolls with the keyboard, which Safari doesn't otherwise allow.
          <ol className="today-list" role="list" tabIndex={rotation.length > 0 ? 0 : undefined} aria-labelledby={title}>
            <Rows rotation={rotation} onAir={radio.kind === 'on-air'} />
          </ol>
        )}
      </div>
    </section>
  )
}

// The rows of `rotation`, the first of which is the set on air: `onAir` unless it's under a live. Only rendered again as
// they change, rather than e.g. as the volume does.
const Rows = memo(function Rows({ rotation, onAir }: { rotation: OnAir[]; onAir: boolean }) {
  const today = quebecDayAndTime(new Date()).day
  // The first row of tomorrow has its day: 24 hours don't go further.
  const tomorrow = rotation.findIndex(({ startedAt }, i) => i > 0 && quebecDay(startedAt) > today)
  return rotation.map(({ track, startedAt }, i) => {
    const current = i === 0 && onAir
    const newDay = i === tomorrow
    return (
      <li key={`${track.id} ${startedAt}`} className={newDay ? 'new-day' : undefined} aria-current={current || undefined}>
        <span className="today-start">
          {current ? (
            <>
              <span className="on-air-dot" aria-hidden="true" />
              rediffusion
            </>
          ) : (
            <time dateTime={startedAt}>
              {newDay && <span className="today-day">{formatShortWeekday(startedAt)} </span>}
              {formatQuebecTime(startedAt)}
            </time>
          )}
        </span>
        <span className="today-artist" title={track.artist}>
          {track.artist}
        </span>
        <span className="today-event">{track.event && <span title={track.event}>{track.event}</span>}</span>
        <span className="today-date">{formatShortDay(track.date)}</span>
        <span className="today-length">{formatLength(track.durationMs)}</span>
      </li>
    )
  })
})
