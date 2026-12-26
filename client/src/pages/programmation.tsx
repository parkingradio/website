import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useApi } from '../api/use-api'
import { useFeature } from '../config-context'
import { RA_PROMOTER_URL } from '../ra'
import { WEEKDAYS, addDays, formatMonth, monthOf, quebecDayAndTime } from '../quebec-time'
import { Calendar } from './programmation/calendar'
import { BoxLink, EventLine, Lineup, Times } from './programmation/event-line'
import { LoadStatus } from './programmation/load-status'
import { FilterButtons, SearchField, ViewButtons } from '../list-filters'
import { ListHeader } from '../list-page'
import { byMonth, plural, searchedWords } from '../public-lists'
import { CATEGORIES, EVERY_EVENT, calendarMonths, categoriesOf, eventClasses, filtered, weekOf } from './programmation/events'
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
      <div className="list-page-loading">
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

// The tabs, by their names, in order.
const TABS: Record<Tab, string> = { upcoming: 'à venir', past: 'passés', calendar: 'calendrier' }

// The page while the events are loading, or once they couldn't be.
function Status({ failed }: { failed: boolean }) {
  return (
    <div className="programmation list-page">
      <ListHeader title="Programmation" />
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

  // What the calendar and the week need of every event, whatever the filters.
  const every = useMemo(() => {
    const all = [...upcoming, ...past]
    return { all, past: new Set(past.map(({ id }) => id)), months: calendarMonths(all, openedOn) }
  }, [upcoming, past, openedOn])

  const tabEvents = { upcoming, past, calendar: every.all }[tab]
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
    <div className="programmation list-page">
      <ListHeader title="Programmation">
        <a href={RA_PROMOTER_URL} target="_blank" rel="noreferrer">
          parking.radio sur Resident Advisor&nbsp;↗
        </a>
        <span className="counts" aria-live="polite">
          {filtering
            ? `${shown.length} sur ${plural(tabEvents.length, 'événement')}`
            : `${upcoming.length} à venir · ${plural(past.length, 'passé')}`}
        </span>
      </ListHeader>

      <div className="filters">
        <SearchField
          value={search}
          onChange={setSearch}
          placeholder="artiste / événement"
          label="Rechercher un artiste ou un événement"
          inputRef={searchField}
        />
        <ViewButtons views={TABS} view={tab} onView={setTab} />
        <FilterButtons
          label="catégories"
          className="categories"
          buttons={categoriesOf(tabEvents, selected).map(({ category, count }) => ({ key: category, name: CATEGORIES[category], count }))}
          selected={selected}
          onToggle={(category, count) => {
            toggle(category)
            // Unselected, a category without events goes away, and the focus with it, unless it's moved.
            if (count === 0) focusSearch()
          }}
          onClear={() => {
            setSelected(new Set())
            focusSearch()
          }}
        />
      </div>

      {tab === 'upcoming' && !filtering && upcoming.length > 0 && <Week events={every.all} past={every.past} today={today} />}

      {tab === 'calendar' ? (
        <Calendar
          events={shown}
          past={every.past}
          months={every.months}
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
        byMonth(shown, (event) => event.start).map(({ month, lines }) => (
          <section key={month} className="month">
            <h2>{month}</h2>
            <ol>
              {lines.map(({ item: event, firstOfDay }) => (
                <EventLine key={event.id} event={event} firstOfDay={firstOfDay} />
              ))}
            </ol>
          </section>
        ))
      )}
    </div>
  )
}

// "cette semaine": the current week in Québec, from Sunday to Saturday, with the events that start each day, of `events`,
// upcoming and past, whose ids are `past`. On narrow screens, where the days scroll sideways, they start at today.
function Week({ events, past, today }: { events: PublicEvent[]; past: ReadonlySet<string>; today: string }) {
  const todayColumn = useRef<HTMLLIElement>(null)
  useLayoutEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    const column = todayColumn.current!
    const row = column.parentElement!
    let width = 0
    // Which also measures the column at first, once it's laid out: Safari can get here before the stylesheets are loaded.
    const observer = new ResizeObserver(([{ contentRect }]) => {
      // Its height can change on its own, e.g. as a font loads, which leaves the row where it was scrolled to.
      if (contentRect.width === width) return
      width = contentRect.width
      // Rather than scrollIntoView, which would scroll the page too.
      row.scrollLeft = column.offsetLeft - (row.firstElementChild as HTMLElement).offsetLeft
    })
    observer.observe(column)
    return () => observer.disconnect()
  }, [today])

  return (
    <section className="week">
      <h2>cette semaine</h2>
      <ol>
        {weekOf(events, today).map(({ day, events }, weekday) => {
          const isToday = day === today
          const classes = [events.length === 0 && 'empty', day < today && 'before-today'].filter(Boolean).join(' ')
          return (
            <li key={day} ref={isToday ? todayColumn : undefined} className={classes || undefined} aria-current={isToday ? 'date' : undefined}>
              <time className="week-day" dateTime={day}>
                <span className="day">{Number(day.slice(8))}</span>{' '}
                <span className="label">{isToday ? 'auj.' : day === addDays(today, 1) ? 'demain' : WEEKDAYS[weekday]}</span>
              </time>
              {events.length === 0 ? (
                <p className="nothing">—</p>
              ) : (
                <ul>
                  {events.map((event) => (
                    <li key={event.id} className={eventClasses(event, past)}>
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
