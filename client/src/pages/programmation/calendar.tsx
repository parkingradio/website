import { useId } from 'react'
import { WEEKDAYS, formatDay, formatMonth, formatQuebecTime, gridDays, monthOf, shiftMonth } from '../../quebec-time'
import { useGridFocus } from '../../use-grid-focus'
import { useMediaQuery } from '../../use-media-query'
import { CalendarLink } from './calendar-link'
import { BoxLink, EventLine, Lineup } from './event-line'
import { byMonth, plural } from '../../public-lists'
import { eventsByDay } from './events'
import type { PublicEvent } from './events'

// "calendrier", Programmation's month (see "Calendrier" in docs/design/client/programmation.md): a month at a time, its days
// with their events, or on phones, a square for each event, and under the month, the events of its days, or of the day
// selected.

// The narrow layout, whose event lines (see event-line.tsx) programmation.css lays out for phones at the same width,
// which this has to stay equal to.
const NARROW = '(max-width: 800px)'

// E.g. "aucun événement", "1 événement" or "2 événements".
const eventCount = (count: number) => (count === 0 ? 'aucun événement' : plural(count, 'événement'))

// The classes of what stands for `event` in a day: past or not, cancelled or not.
const eventClasses = (base: string, event: PublicEvent, past: ReadonlySet<string>) => [base, past.has(event.id) && 'past', event.cancelled && 'cancelled'].filter(Boolean).join(' ')

type CalendarProps = {
  // The events that the filters keep, upcoming and past.
  events: PublicEvent[]
  // The ids of the past events.
  past: ReadonlySet<string>
  // The first and last months that can be shown.
  months: { first: string; last: string }
  today: string
  month: string
  onMonth: (month: string) => void
  // The day selected on phones, if any.
  selected: string | null
  onSelect: (day: string | null) => void
  // What the month says when none of its days has an event that the filters keep.
  nothing: string
}

export function Calendar({ events, past, months, today, month, onMonth, selected, onSelect, nothing }: CalendarProps) {
  const narrow = useMediaQuery(NARROW)
  const nameId = useId()
  const grid = gridDays(month)
  const byDay = eventsByDay(events, grid)
  const daySelected = narrow && selected !== null
  // The events of the day selected on phones, or else of the month's own days.
  const listed = daySelected ? (byDay.get(selected) ?? []) : grid.filter((day) => monthOf(day) === month).flatMap((day) => byDay.get(day)!)

  return (
    <section className={narrow ? 'calendar narrow' : 'calendar'}>
      <div className="calendar-bar">
        <h2 id={nameId} aria-live="polite">
          {formatMonth(month)}
        </h2>
        <div className="calendar-nav">
          <MonthButton label="mois précédent" to={month > months.first ? shiftMonth(month, -1) : null} onMonth={onMonth}>
            ←
          </MonthButton>
          <MonthButton label="mois suivant" to={month < months.last ? shiftMonth(month, 1) : null} onMonth={onMonth}>
            →
          </MonthButton>
        </div>
        <CalendarLink className="feed" />
      </div>
      <div className="calendar-days">
        <Month month={month} grid={grid} byDay={byDay} past={past} today={today} nameId={nameId} narrow={narrow} selected={selected} onSelect={onSelect} />
        {narrow && listed.length > 0 && (
          <ol className="calendar-events">
            {byMonth(listed, (event) => event.start).flatMap(({ lines }) => lines.map(({ item: event, firstOfDay }) => <EventLine key={event.id} event={event} firstOfDay={firstOfDay} />))}
          </ol>
        )}
        {listed.length === 0 && <p className="status">{daySelected ? 'Rien ce jour-là.' : nothing}</p>}
      </div>
    </section>
  )
}

// "←" or "→", which shows the month `to`, or else is greyed out and does nothing, but keeps the focus.
function MonthButton({ label, to, onMonth, children }: { label: string; to: string | null; onMonth: (month: string) => void; children: string }) {
  return (
    <button type="button" aria-label={label} aria-disabled={to === null || undefined} onClick={() => to !== null && onMonth(to)}>
      {children}
    </button>
  )
}

type MonthProps = {
  month: string
  // The days of its grid, and the events of each.
  grid: string[]
  byDay: Map<string, PublicEvent[]>
  past: ReadonlySet<string>
  today: string
  // The id of the month's name, which names the table.
  nameId: string
  narrow: boolean
  selected: string | null
  onSelect: (day: string | null) => void
}

// The month's table. On phones, its days are buttons, which are one stop for the keyboard: the one with the focus, or else
// the selected day, or else today, or else the month's first day.
function Month({ month, grid, byDay, past, today, nameId, narrow, selected, onSelect }: MonthProps) {
  const { table, onBlur, stopProps } = useGridFocus(grid, [selected, today, `${month}-01`])
  return (
    <table className="calendar-month" aria-labelledby={nameId} ref={table} onBlur={onBlur}>
      <thead>
        <tr>
          {WEEKDAYS.map((weekday) => (
            <th key={weekday} scope="col">
              {weekday}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {Array.from({ length: grid.length / 7 }, (_, week) => (
          <tr key={grid[week * 7]}>
            {grid.slice(week * 7, week * 7 + 7).map((day) => {
              const events = byDay.get(day)!
              const classes = [monthOf(day) !== month && 'other-month', day < today && 'before-today', narrow && day === selected && 'selected'].filter(Boolean).join(' ')
              return (
                <td key={day} className={classes || undefined} aria-current={!narrow && day === today ? 'date' : undefined}>
                  {narrow ? (
                    <button
                      type="button"
                      data-day={day}
                      aria-label={`${formatDay(day)}, ${eventCount(events.length)}`}
                      aria-pressed={day === selected}
                      aria-current={day === today ? 'date' : undefined}
                      {...stopProps(day)}
                      onClick={() => onSelect(day === selected ? null : day)}
                    >
                      <span className="number">{Number(day.slice(8))}</span>
                      <span className="marks">
                        {events.map((event) => (
                          <span key={event.id} className={eventClasses('mark', event, past)} />
                        ))}
                      </span>
                    </button>
                  ) : (
                    <DayEvents day={day} events={events} past={past} />
                  )}
                </td>
              )
            })}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

// A day of the month on wider screens: its number, which screen readers read as its date, and its events, each with its
// start time, its title and its lineup, « annulé » once cancelled, and its link to RA, if any.
function DayEvents({ day, events, past }: { day: string; events: PublicEvent[]; past: ReadonlySet<string> }) {
  return (
    <>
      <span className="number">
        <span aria-hidden="true">{Number(day.slice(8))}</span>
        <span className="visually-hidden">{formatDay(day)}</span>
      </span>
      {events.length > 0 && (
        <ul>
          {events.map((event) => (
            <li key={event.id} className={eventClasses('event-box', event, past)}>
              <span className="start">{formatQuebecTime(event.start)}</span> <span className="title">{event.title}</span> <Lineup event={event} />
              {event.cancelled && (
                <>
                  {' '}
                  <span className="tag annule">annulé</span>
                </>
              )}
              <BoxLink event={event} />
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
