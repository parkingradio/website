import { Fragment } from 'react'
import { Link } from 'react-router'
import { ANNOUNCED_LABELS, SESSION_STATUS_LABELS, THING_KIND_LABELS } from '../describe'
import { sessionPath } from '../session-errors'
import type { SessionStatus, TeamMemberReference } from '../../../session-fields'
import { MINE, isUnannounced } from './model'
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

// A thing's kind, "session", "★ session" for the team member's own (`mine`), which screen readers read "ma session", or
// "indisponible", in its color and with its shape, dashed for a session that isn't announced, striped for one outside
// protected time, framed in red when it's in a conflict that isn't approved (`conflict`).
export function ThingKind({ thing, mine, conflict }: { thing: Thing; mine: boolean; conflict: boolean }) {
  const { kind } = thing
  const classes = [
    'calendar-kind',
    `calendar-${kind}`,
    isUnannounced(thing) && 'calendar-unannounced',
    thing.kind === 'session' && thing.unprotected && 'calendar-unprotected',
    conflict && 'calendar-conflict',
  ]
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

// Whether a thing is a session that isn't announced, on a line of its own, "non annoncée", or nothing.
export function UnannouncedLine({ thing }: { thing: Thing }) {
  return isUnannounced(thing) && <span className="calendar-note-line">{ANNOUNCED_LABELS.false}</span>
}

// Who's responsible for a session, on a line of its own: its assignees, in the server's order, "vous" for the team
// member's own, whose id is `you`, or else their emails, which never break across lines, or none.
export function SessionAssignees({ assignees, you }: { assignees: TeamMemberReference[]; you: string | undefined }) {
  if (assignees.length === 0) return <span className="calendar-note-line">sans responsable</span>
  return (
    <span className="calendar-note-line">
      {assignees.length === 1 ? 'responsable' : 'responsables'}&nbsp;:{' '}
      {assignees.map((assignee, i) => (
        <Fragment key={assignee.id}>
          {i > 0 && ', '}
          {assignee.id === you ? 'vous' : <span className="admin-email">{assignee.email}</span>}
        </Fragment>
      ))}
    </span>
  )
}
