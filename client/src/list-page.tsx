import type { ReactNode } from 'react'
import { weekday } from './public-lists'
import { QUEBEC_TIME_ZONE } from './quebec-time'
import './list-page.css'

// What the public pages that list things share, Programmation and Archives, on their root, `.list-page` (see
// list-page.css).

// The page's title, and what's under it once what it lists is loaded, e.g. a link and counts.
export function ListHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="list-header">
      <h1>{title}</h1>
      {children && <p className="links">{children}</p>}
    </header>
  )
}

const dayFormat = new Intl.DateTimeFormat('fr-CA', { timeZone: QUEBEC_TIME_ZONE, day: 'numeric' })

// The day of `instant` within its month, in Québec, e.g. "mer 14", under the month that the list groups it by.
export function DayOfMonth({ instant }: { instant: string }) {
  const date = new Date(instant)
  return (
    <time dateTime={instant}>
      {weekday(date)} <span className="day">{dayFormat.format(date)}</span>
    </time>
  )
}
