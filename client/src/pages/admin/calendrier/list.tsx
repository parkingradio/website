import { Fragment } from 'react'
import { formatDay, formatDayInYear, formatMonth, sessionPerformers } from '../describe'
import { useLoggedInUser } from '../logged-in'
import { briefTimes, isMine, nameOf, nothingIn, startDay } from './model'
import type { ListedMonth, ListedThing, NothingListed } from './model'
import { SessionAssignee, SessionStatus, ThingKind, UnavailabilityLabel } from './things'

// The list: the sessions and unavailabilities of the 365 days from today, month by month, each thing once, in columns,
// and one line for months in a row where nothing is listed (see "The list" in docs/design/client/admin/calendrier.md).

type ListProps = {
  // The id of the toolbar's heading, which names the list.
  nameId: string
  // The list's last day.
  to: string
  // What's in it, once the calendar is read for its days, or else null.
  months: (ListedMonth | NothingListed)[] | null
  // Shows a day, chosen, in the month.
  onShowDay: (day: string) => void
}

export function List({ nameId, to, months, onShowDay }: ListProps) {
  return (
    <section className="calendar-list" aria-labelledby={nameId}>
      {months?.map((month) =>
        'last' in month ? (
          <p key={month.first} className="admin-placeholder calendar-nothing">
            {nothingIn(month)}
          </p>
        ) : (
          <div key={month.month}>
            <h3>{formatMonth(month.month)}</h3>
            <ul className="calendar-lines">
              {month.things.map((listed, i) => (
                <li key={i} className={listed.thing.kind === 'session' ? `admin-status-${listed.thing.status}` : undefined}>
                  <button type="button" className="calendar-line calendar-listed" onClick={() => onShowDay(listed.day)}>
                    <ListedText listed={listed} />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ),
      )}
      {months && <p className="admin-placeholder">La liste s'arrête au {formatDay(to)}.</p>}
    </section>
  )
}

// A thing's row, in columns: its day, its kind, its times in brief on that day, then what it is, whether it's a session
// outside protected time, and each of its conflicts, with the day it starts when it's on another day, then a session's
// assignee, on a line of its own, which alone wrap.
function ListedText({ listed: { day, thing, conflicts } }: { listed: ListedThing }) {
  const you = useLoggedInUser()?.id
  const performers = thing.kind === 'session' && sessionPerformers(thing)
  return (
    <>
      <span className="calendar-line-when">{formatDayInYear(day)}</span> <ThingKind kind={thing.kind} mine={isMine(thing, you)} conflict={conflicts.length > 0} />{' '}
      <span>{briefTimes(thing, day)}</span>{' '}
      <span className="calendar-line-what">
        {thing.kind === 'session' ? (
          <>
            <strong>{thing.title}</strong>
            <SessionStatus status={thing.status} />
            {performers && ` · ${performers}`}
            {thing.unprotected && ' · hors plage protégée'}
          </>
        ) : (
          <UnavailabilityLabel title={thing.title} calendar={thing.calendar} />
        )}
        {conflicts.map(({ conflict, other, elsewhere }, i) => (
          <Fragment key={i}>
            {' · '}
            <span className="calendar-conflict-text">
              conflit avec {nameOf(other)}
              {elsewhere && ` (${startDay(conflict, day)})`}
            </span>
          </Fragment>
        ))}
        {thing.kind === 'session' && <SessionAssignee assignee={thing.assignee} you={you} />}
      </span>
    </>
  )
}
