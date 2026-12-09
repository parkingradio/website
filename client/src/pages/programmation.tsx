import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useApi } from '../api/use-api'
import { useFeature } from '../config-context'
import { RA_PROMOTER_URL } from '../ra'
import { QUEBEC_TIME_ZONE, formatLongQuebecDay, formatQuebecTime, quebecDayAndTime, quebecInstant } from '../quebec-time'
import { LoadStatus } from './programmation/load-status'
import { CATEGORIES, EVERY_EVENT, byMonth, categoriesOf, filtered, lineupOf, searchedWords, weekOf } from './programmation/events'
import type { Category, PublicEvent } from './programmation/events'
import { ProgrammationLegacy } from './programmation-legacy'
import './programmation.css'

// Programmation (see docs/design/client/programmation.md), while the `nouvelle-programmation` flag is on, and otherwise
// the legacy page (programmation-legacy.tsx), which asks for other events. Until the page knows which one to show, it only
// says that it's loading, without the layout of either.
export function Programmation() {
  const nouvelle = useFeature('nouvelle-programmation')
  if (nouvelle === undefined) {
    return (
      <div className="programmation-loading">
        <LoadStatus failed={false} />
      </div>
    )
  }
  return nouvelle ? <EveryEvent /> : <ProgrammationLegacy />
}

function EveryEvent() {
  const events = useApi('/api/events', { params: { query: EVERY_EVENT } })
  if (events.kind !== 'loaded') return <Status failed={events.kind === 'error'} />
  return <ProgrammationPage upcoming={events.value.upcoming} past={events.value.past} />
}

type Tab = 'upcoming' | 'past'

// The page's title, and what's under it once the events are loaded: the link to RA and the counts.
function Header({ children }: { children?: ReactNode }) {
  return (
    <header className="programmation-header">
      <h1>Programmation</h1>
      {children && <p className="links">{children}</p>}
    </header>
  )
}

// The page while the events are loading, or once they couldn't be.
function Status({ failed }: { failed: boolean }) {
  return (
    <div className="programmation">
      <Header />
      <LoadStatus failed={failed} />
    </div>
  )
}

// What the page says when the tab shows no events: when it has none, or else, when the filters find none of them, with
// what's searched, if anything.
function nothingShown(tab: Tab, empty: boolean, searched: string | null): string {
  if (empty) return tab === 'upcoming' ? 'Rien de prévu pour le moment. Revenez bientôt.' : 'Aucun événement passé.'
  const events = tab === 'upcoming' ? 'Aucun événement à venir' : 'Aucun événement passé'
  return searched ? `${events} pour « ${searched} ».` : `${events} dans ces catégories.`
}

// E.g. "1 passé" or "20 passés".
const plural = (count: number, word: string) => `${count} ${word}${count > 1 ? 's' : ''}`

export function ProgrammationPage({ upcoming, past }: { upcoming: PublicEvent[]; past: PublicEvent[] }) {
  const [tab, setTab] = useState<Tab>('upcoming')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<ReadonlySet<Category>>(new Set())
  const searchField = useRef<HTMLInputElement>(null)
  // Where the focus goes when what has it goes away, e.g. « tout effacer » once it's clicked.
  const focusSearch = () => searchField.current?.focus()

  const tabEvents = tab === 'upcoming' ? upcoming : past
  const words = searchedWords(search)
  const filtering = words.length > 0 || selected.size > 0
  const shown = filtered(tabEvents, words, selected)

  const toggle = (category: Category) =>
    setSelected((current) => {
      const next = new Set(current)
      if (!next.delete(category)) next.add(category)
      return next
    })

  return (
    <div className="programmation">
      <Header>
        <a href={RA_PROMOTER_URL} target="_blank" rel="noreferrer">
          parking.radio sur Resident Advisor ↗
        </a>
        <span className="counts" aria-live="polite">
          {filtering
            ? `${shown.length} sur ${plural(tabEvents.length, 'événement')}`
            : `${upcoming.length} à venir · ${plural(past.length, 'passé')}`}
        </span>
      </Header>

      <div className="filters">
        <div className="search">
          <input
            ref={searchField}
            type="text"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="artiste / événement"
            aria-label="Rechercher un artiste ou un événement"
          />
          {search !== '' && (
            <button
              type="button"
              aria-label="effacer la recherche"
              onClick={() => {
                setSearch('')
                focusSearch()
              }}
            >
              ×
            </button>
          )}
        </div>
        <div className="tabs" role="group" aria-label="période">
          <button type="button" aria-pressed={tab === 'upcoming'} onClick={() => setTab('upcoming')}>
            à venir
          </button>
          <button type="button" aria-pressed={tab === 'past'} onClick={() => setTab('past')}>
            passés
          </button>
        </div>
        <div className="categories">
          <div role="group" aria-label="catégories">
            {categoriesOf(tabEvents, selected).map(({ category, count }) => (
              <button
                key={category}
                type="button"
                aria-pressed={selected.has(category)}
                onClick={() => {
                  toggle(category)
                  // Unselected, a category without events goes away, and the focus with it, unless it's moved.
                  if (count === 0) focusSearch()
                }}
              >
                {CATEGORIES[category]} <span className="count">{count}</span>
              </button>
            ))}
          </div>
          {/* Outside the categories, which scroll sideways on phones, so that it's always in view. */}
          {selected.size > 0 && (
            <button
              type="button"
              className="clear"
              onClick={() => {
                setSelected(new Set())
                focusSearch()
              }}
            >
              tout effacer <span aria-hidden="true">×</span>
            </button>
          )}
        </div>
      </div>

      {tab === 'upcoming' && !filtering && upcoming.length > 0 && <Week upcoming={upcoming} />}

      {shown.length === 0 ? (
        <p className="status">{nothingShown(tab, tabEvents.length === 0, words.length > 0 ? search.trim() : null)}</p>
      ) : (
        byMonth(shown).map(({ month, lines }) => (
          <section key={month} className="month">
            <h2>{month}</h2>
            <ol>
              {lines.map(({ event, firstOfDay }) => (
                <EventLine key={event.id} event={event} firstOfDay={firstOfDay} />
              ))}
            </ol>
          </section>
        ))
      )}
    </div>
  )
}

const inQuebec = { timeZone: QUEBEC_TIME_ZONE } as const
// E.g. "mer", without the dot Intl writes.
const weekdayFormat = new Intl.DateTimeFormat('fr-CA', { ...inQuebec, weekday: 'short' })
const weekday = (date: Date) => weekdayFormat.format(date).replace('.', '')
const dayFormat = new Intl.DateTimeFormat('fr-CA', { ...inQuebec, day: 'numeric' })

// "cette semaine": the next 7 days from today, in Québec, with the events that start each day.
function Week({ upcoming }: { upcoming: PublicEvent[] }) {
  const today = quebecDayAndTime(new Date()).day
  return (
    <section className="week">
      <h2>cette semaine</h2>
      <ol>
        {weekOf(upcoming, today).map(({ day, events }, offset) => {
          const noon = quebecInstant(day, '12:00')!
          return (
            <li key={day} className={events.length === 0 ? 'empty' : undefined} aria-current={offset === 0 ? 'date' : undefined}>
              <time className="week-day" dateTime={day}>
                <span className="day">{Number(day.slice(8))}</span>{' '}
                <span className="label">{offset === 0 ? 'auj.' : offset === 1 ? 'demain' : weekday(noon)}</span>
              </time>
              {events.length === 0 ? (
                <p className="nothing">—</p>
              ) : (
                <ul>
                  {events.map((event) => (
                    <li key={event.id} className={event.cancelled ? 'cancelled' : undefined}>
                      <Times event={event} />
                      <span className="title">{event.title}</span>
                      <Lineup event={event} />
                      {event.cancelled && <span className="tag annule">annulé</span>}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

function Times({ event }: { event: PublicEvent }) {
  return (
    <span className="times">
      {/* The "–" stays with the start, should the times wrap. */}
      {formatQuebecTime(event.start)}&nbsp;– {formatQuebecTime(event.end)}
    </span>
  )
}

// The event's lineup, its names separated by "/", or « à confirmer ».
function Lineup({ event }: { event: PublicEvent }) {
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

function EventLine({ event, firstOfDay }: { event: PublicEvent; firstOfDay: boolean }) {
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
        {event.flyer ? (
          <img src={event.flyer[320]} alt="" loading="lazy" />
        ) : (
          <span className="placeholder">
            parking
            <br />
            .radio
          </span>
        )}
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
          <a href={event.raEvent} target="_blank" rel="noreferrer" aria-label={`voir sur RA : ${event.title}, ${formatLongQuebecDay(event.start)}`}>
            <span className="long">voir sur RA</span>
            <span className="short">RA</span> →
          </a>
        )}
      </span>
    </li>
  )
}
