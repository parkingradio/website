import { Link } from 'react-router'
import { SESSION_STATUS_LABELS, THING_KIND_LABELS } from '../describe'
import { sessionPath } from '../session-errors'
import type { SessionStatus } from '../../../session-fields'
import type { AdminReference } from '../../../session-fields'
import { MINE } from './model'
import type { Thing, UnavailabilityName } from './model'

// A session's title, linking to its page, and its status, unless it's planned, wherever the Calendrier page shows it.
export function SessionTitle({ id, title, status, inMonth = false }: { id: string; title: string; status: SessionStatus; inMonth?: boolean }) {
  return (
    <>
      {/* The month leaves its links out of the keyboard's way, since the chosen day has them. */}
      <Link to={sessionPath({ id })} tabIndex={inMonth ? -1 : undefined}>
        {title}
      </Link>
      <SessionStatus status={status} />
    </>
  )
}

// A session's status, after its title, unless it's planned.
export function SessionStatus({ status }: { status: SessionStatus }) {
  return status !== 'planned' && <span className="calendar-status"> {SESSION_STATUS_LABELS[status]}</span>
}

// An unavailability's title, or its calendar's name in its place, as it's written.
export function UnavailabilityTitle({ title, calendar }: UnavailabilityName) {
  return <span className={`calendar-unavailability-title${title === null ? ' calendar-feed-name' : ''}`}>{title ?? calendar}</span>
}

// An unavailability's calendar, after its title, which screen readers read after ", calendrier".
export function UnavailabilityCalendar({ calendar }: { calendar: string }) {
  return (
    <>
      <span className="visually-hidden">, calendrier</span> {calendar}
    </>
  )
}

// An unavailability's name, within a line: its title, then its calendar, or its calendar alone.
export function UnavailabilityLabel({ title, calendar }: UnavailabilityName) {
  return (
    <>
      <UnavailabilityTitle title={title} calendar={calendar} />
      {title !== null && (
        <span className="admin-meta">
          <UnavailabilityCalendar calendar={calendar} />
        </span>
      )}
    </>
  )
}

// A thing's kind, "session", "★ session" for the admin's own (`mine`), which screen readers read "ma session", or
// "indisponible", in its color and with its shape, framed in red when it's in a conflict.
export function ThingKind({ kind, mine, conflict }: { kind: Thing['kind']; mine: boolean; conflict: boolean }) {
  const classes = ['calendar-kind', `calendar-${kind}`, mine && 'calendar-mine', conflict && 'calendar-conflict']
  return (
    <span className={classes.filter(Boolean).join(' ')}>
      {mine ? (
        <>
          <span aria-hidden="true">★ {THING_KIND_LABELS[kind]}</span>
          <span className="visually-hidden">{MINE}</span>
        </>
      ) : (
        THING_KIND_LABELS[kind]
      )}
    </span>
  )
}

// Who's responsible for a session, on a line of its own: "vous" for the admin's own, whose id is `you`, or else its
// assignee's email, which never breaks across lines, or none.
export function SessionAssignee({ assignee, you }: { assignee: AdminReference | null; you: string | undefined }) {
  if (assignee === null) return <span className="calendar-note-line">sans responsable</span>
  return (
    <span className="calendar-note-line">
      responsable&nbsp;: {assignee.id === you ? 'vous' : <span className="calendar-email">{assignee.email}</span>}
    </span>
  )
}
