import { useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useApi } from '../api/use-api'
import { useFeature } from '../config-context'
import { RA_PROMOTER_URL } from '../ra'
import { formatMonth, monthOf, quebecDayAndTime, quebecInstant } from '../quebec-time'
import { Calendar } from './programmation/calendar'
import { BoxLink, EventLine, Lineup, Times } from './programmation/event-line'
import { LoadStatus } from './programmation/load-status'
import { CATEGORIES, EVERY_EVENT, byMonth, calendarMonths, categoriesOf, filtered, plural, searchedWords, weekOf, weekday } from './programmation/events'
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

type Tab = 'upcoming' | 'past' | 'calendar'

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

// What the page says when "à venir" or "passés" shows no events: when it has none, or else, when the filters find none of
// them, with what's searched, if anything.
function nothingShown(tab: Exclude<Tab, 'calendar'>, empty: boolean, searched: string | null): string {
  if (empty) return tab === 'upcoming' ? 'Rien de prévu pour le moment. Revenez bientôt.' : 'Aucun événement passé.'
  return nothingFound(tab === 'upcoming' ? 'Aucun événement à venir' : 'Aucun événement passé', searched)
}

// What the page says when the filters find none of `events`, e.g. "Aucun événement passé", with what's searched, if
// anything, or else in the categories selected.
const nothingFound = (events: string, searched: string | null) => (searched ? `${events} pour « ${searched} ».` : `${events} dans ces catégories.`)

export function ProgrammationPage({ upcoming, past }: { upcoming: PublicEvent[]; past: PublicEvent[] }) {
  const [tab, setTab] = useState<Tab>('upcoming')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<ReadonlySet<Category>>(new Set())
  const searchField = useRef<HTMLInputElement>(null)
  // Where the focus goes when what has it goes away, e.g. « tout effacer » once it's clicked.
  const focusSearch = () => searchField.current?.focus()

  const today = quebecDayAndTime(new Date()).day
  // The day the page opened, whose month the calendar first shows, and always can, even once the clock goes past midnight
  // into the next month.
  const [openedOn] = useState(today)
  // The calendar's month, and the day selected in it on phones, which stay as they are when changing tabs.
  const [month, setMonth] = useState(() => monthOf(openedOn))
  const [day, setDay] = useState<string | null>(null)

  // What the calendar needs of every event, whatever the filters.
  const calendar = useMemo(() => {
    const all = [...upcoming, ...past]
    return { all, past: new Set(past.map(({ id }) => id)), months: calendarMonths(all, openedOn) }
  }, [upcoming, past, openedOn])

  const tabEvents = { upcoming, past, calendar: calendar.all }[tab]
  const words = searchedWords(search)
  const filtering = words.length > 0 || selected.size > 0
  const shown = filtered(tabEvents, words, selected)
  const searched = words.length > 0 ? search.trim() : null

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
        <div className="tabs" role="group" aria-label="vue">
          <button type="button" aria-pressed={tab === 'upcoming'} onClick={() => setTab('upcoming')}>
            à venir
          </button>
          <button type="button" aria-pressed={tab === 'past'} onClick={() => setTab('past')}>
            passés
          </button>
          <button type="button" aria-pressed={tab === 'calendar'} onClick={() => setTab('calendar')}>
            calendrier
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

      {tab === 'upcoming' && !filtering && upcoming.length > 0 && <Week upcoming={upcoming} today={today} />}

      {tab === 'calendar' ? (
        <Calendar
          events={shown}
          past={calendar.past}
          months={calendar.months}
          today={today}
          month={month}
          onMonth={(shown) => {
            setMonth(shown)
            setDay(null)
          }}
          selected={day}
          onSelect={setDay}
          nothing={filtering ? nothingFound(`Aucun événement en ${formatMonth(month)}`, searched) : `Aucun événement en ${formatMonth(month)}.`}
        />
      ) : shown.length === 0 ? (
        <p className="status">{nothingShown(tab, tabEvents.length === 0, searched)}</p>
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

// "cette semaine": the next 7 days from today, in Québec, with the events that start each day.
function Week({ upcoming, today }: { upcoming: PublicEvent[]; today: string }) {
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
                      <BoxLink event={event} />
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
