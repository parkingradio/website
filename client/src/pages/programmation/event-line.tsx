import { useState } from 'react'
import { QUEBEC_TIME_ZONE, formatLongQuebecDay, formatQuebecTime } from '../../quebec-time'
import { lineupOf, thumbnailOf, weekday } from './events'
import type { PublicEvent } from './events'

// What Programmation shows of each event wherever it is (see docs/design/client/programmation.md): its times, its lineup,
// the link of its box to RA, and its line, in the list, and in the calendar on phones.

const dayFormat = new Intl.DateTimeFormat('fr-CA', { timeZone: QUEBEC_TIME_ZONE, day: 'numeric' })

export function Times({ event }: { event: PublicEvent }) {
  return (
    <span className="times">
      {/* The "–" stays with the start, should the times wrap. */}
      {formatQuebecTime(event.start)}&nbsp;– {formatQuebecTime(event.end)}
    </span>
  )
}

// The event's lineup, its names separated by "/", or « à confirmer ».
export function Lineup({ event }: { event: PublicEvent }) {
  const lineup = lineupOf(event)
  if (lineup.kind === 'to-confirm') return <span className="lineup to-confirm">à confirmer</span>
  return (
    <span className="lineup">
      {lineup.names.map((name, index) => (
        <span key={index}>
          {index > 0 && <span className="separator"> / </span>}
          {name}
        </span>
      ))}
    </span>
  )
}

// The name of a link to the event on RA, which tells apart the events of the same title, e.g. "voir sur RA : SYNTH
// MEETUPS, samedi 3 octobre 2026".
const raLabel = (event: PublicEvent) => `voir sur RA : ${event.title}, ${formatLongQuebecDay(event.start)}`

// The link to the event on RA, if it has one, of its box in "cette semaine" and the calendar, after what the box says. It
// has no words of its own, and covers the whole box (see .box-link in programmation.css).
export function BoxLink({ event }: { event: PublicEvent }) {
  if (!event.raEvent) return null
  return <a className="box-link" href={event.raEvent} target="_blank" rel="noreferrer" aria-label={raLabel(event)} />
}

// The event's flyer, or the cover in its place (see thumbnailOf), or else the placeholder.
function Flyer({ event }: { event: PublicEvent }) {
  const thumbnail = thumbnailOf(event)
  if (!thumbnail) return <Placeholder />
  if (thumbnail.kind === 'flyer') return <img src={thumbnail.url} alt="" loading="lazy" />
  return <Cover url={thumbnail.url} />
}

// A cover, or the placeholder in its place when it can't be loaded.
function Cover({ url }: { url: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) return <Placeholder />
  return <img src={url} alt="" loading="lazy" onError={() => setFailed(true)} />
}

function Placeholder() {
  return (
    <span className="placeholder">
      parking
      <br />
      .radio
    </span>
  )
}

export function EventLine({ event, firstOfDay }: { event: PublicEvent; firstOfDay: boolean }) {
  const start = new Date(event.start)
  return (
    <li className={event.cancelled ? 'event cancelled' : 'event'}>
      <span className="date">
        {firstOfDay && (
          <time dateTime={event.start}>
            {weekday(start)} <span className="day">{dayFormat.format(start)}</span>
          </time>
        )}
      </span>
      <span className="flyer" aria-hidden="true">
        <Flyer event={event} />
      </span>
      <span className="main">
        <Lineup event={event} />
      </span>
      <span className="tags">
        <span className="tag title">{event.title}</span>
        {event.cancelled && <span className="tag annule">annulé</span>}
      </span>
      <Times event={event} />
      <span className="ra">
        {event.raEvent && (
          <a href={event.raEvent} target="_blank" rel="noreferrer" aria-label={raLabel(event)}>
            <span className="long">voir sur RA</span>
            <span className="short">RA</span> →
          </a>
        )}
      </span>
    </li>
  )
}
