import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { quebecDayAndTime } from '../../../quebec-time'
import { conflictCount, formatMinutes, sessionPerformers } from '../describe'
import { useCheckedForm } from '../checked-form'
import { Button } from '../button'
import { FormActions, Labeled } from '../fields'
import { useNotForResidents, useSees } from '../logged-in'
import { SectionLink } from '../section-link'
import { sessionPath } from '../session-errors'
import { briefTimes, nameOf, namedThing, needsSettling, startDay } from './model'
import type { Calendar, Conflict, Conflicts, Feed } from './model'
import { SessionStatus } from './things'

// "À régler": one box, whose first row opens it, with how many conflicts that aren't approved, sessions outside
// protected time, sessions without an assignee and sessions without a date there are, and approved conflicts, then what
// the feeds' reads say, and, opened, each of them, in groups that fold, the conflicts with what approves them, or
// un-approves them (see "À régler" in docs/design/client/admin/calendrier.md).

// The longest reason the server takes (see docs/design/server/calendar.md).
const REASON_MAX_LENGTH = 500

type IssuesProps = {
  // The calendar and the conflicts last read, or null until they are.
  calendar: Calendar | null
  conflicts: Conflicts | null
  // Today, whose year the days of the rows don't say.
  today: string
  open: boolean
  onToggle: () => void
  // Shows a day, chosen, in the month.
  onShowDay: (day: string) => void
  // Approve a conflict with a reason, or un-approve it, and resolve with why that failed, or null once it's done and the
  // conflicts show it.
  onApprove: (id: string, reason: string) => Promise<string | null>
  onUnapprove: (id: string) => Promise<string | null>
}

// A conflict in "À régler", with its key, its id, then its place among those with that id, from 0, since several can
// have the same, e.g. with two unavailabilities that are the same, its things' names, and what its row says.
type Row = { key: string; conflict: Conflict; names: [string, string]; text: string }

// The groups of "À régler", by what they have.
type Group = 'conflicts' | 'unprotected' | 'unassigned' | 'undated' | 'approved'

export function Issues({ calendar, conflicts, today, open, onToggle, onShowDay, onApprove, onUnapprove }: IssuesProps) {
  const titleId = useId()
  const contentId = useId()
  const box = useRef<HTMLElement>(null)
  const rows = useMemo(() => conflictRows(conflicts, today), [conflicts, today])
  const toSettle = rows.filter(({ conflict }) => needsSettling(conflict))
  const approved = rows.filter(({ conflict }) => !needsSettling(conflict))
  const unprotected = calendar?.unprotectedSessions ?? []
  const unassigned = calendar?.unassignedSessions ?? []
  const undated = calendar?.undatedSessions ?? []
  const sessionsToSettle = unprotected.length + unassigned.length + undated.length
  // Nothing to settle, which it only says once both are read.
  const nothing = calendar !== null && conflicts !== null && toSettle.length + sessionsToSettle === 0
  const empty = toSettle.length + sessionsToSettle + approved.length === 0

  // The groups that are folded, the approved conflicts when the page opens, and the conflict whose form is open, by its
  // row's key, which closes once its row leaves the conflicts to settle, or they're folded.
  const [folded, setFolded] = useState<ReadonlySet<Group>>(() => new Set(['approved']))
  const fold = (group: Group) => ({
    group,
    folded: folded.has(group),
    onToggle: () =>
      setFolded((was) => {
        const now = new Set(was)
        if (!now.delete(group)) now.add(group)
        return now
      }),
  })
  const [approving, setApproving] = useState<string | null>(null)
  if (approving !== null && (folded.has('conflicts') || !toSettle.some(({ key }) => key === approving))) setApproving(null)
  // What screen readers are told once a conflict is approved or un-approved.
  const [said, setSaid] = useState('')
  // What gets the focus once the box shows a change: the first of these selectors that something shown matches.
  const focusNext = useRef<string[]>([])
  useLayoutEffect(() => {
    const next = focusNext.current
    focusNext.current = []
    for (const selector of next) {
      const found = box.current?.querySelector<HTMLElement>(selector)
      if (found) return found.focus()
    }
  })

  // Every conflict with the row's id is approved with it: the focus goes to the approved conflicts' heading when none is
  // left to settle, or else to the next conflict to settle, or else the one before, unless the conflicts are folded by
  // then, which leaves it where it is.
  const approve = async (row: Row, reason: string) => {
    setSaid('')
    const failed = await onApprove(row.conflict.id, reason)
    if (failed === null) {
      const place = toSettle.indexOf(row)
      const other = ({ conflict }: Row) => conflict.id !== row.conflict.id
      const next = toSettle.slice(place + 1).find(other) ?? toSettle.slice(0, place).findLast(other)
      focusNext.current = [next ? `[data-line-key="${next.key}"]` : '[data-group="approved"]']
      setSaid('Conflit approuvé.')
    }
    return failed
  }
  // The focus goes to its first row's "approuver", since every conflict with its id moves back with it, or to the
  // conflicts' heading while they're folded.
  const unapprove = async ({ conflict: { id } }: Row) => {
    setSaid('')
    const failed = await onUnapprove(id)
    if (failed === null) {
      focusNext.current = [`[data-approve-key="${id}-0"]`, '[data-group="conflicts"]']
      setSaid('Conflit désapprouvé.')
    }
    return failed
  }
  const closeForm = (key: string) => {
    focusNext.current = [`[data-approve-key="${key}"]`]
    setApproving(null)
  }

  const title = (
    <span id={titleId} className="calendar-issues-title">
      À régler
    </span>
  )
  // "rien", or how many there are of each kind of thing to settle, then of approved conflicts, in tags.
  const counts = [
    nothing && <span key="nothing" className="admin-meta">rien</span>,
    toSettle.length > 0 && <Tag key="conflicts" conflict>{conflictCount(toSettle.length)}</Tag>,
    unprotected.length > 0 && <Tag key="unprotected">{unprotected.length} hors plage protégée</Tag>,
    unassigned.length > 0 && <Tag key="unassigned">{unassigned.length} sans responsable</Tag>,
    undated.length > 0 && <Tag key="undated">{undated.length} sans date</Tag>,
    approved.length > 0 && (
      <Tag key="approved" approved>
        {approved.length} {approved.length === 1 ? 'approuvé' : 'approuvés'}
      </Tag>
    ),
  ].filter(Boolean)

  return (
    <section ref={box} className="calendar-issues" aria-labelledby={titleId}>
      <h2 className="calendar-heading">
        {/* The same button whether there's something to settle or not, so that it keeps the focus when that changes. */}
        <button
          type="button"
          className="calendar-issues-header"
          aria-disabled={empty || undefined}
          aria-expanded={empty ? undefined : open}
          aria-controls={open && !empty ? contentId : undefined}
          onClick={empty ? undefined : onToggle}
        >
          {title}
          {!empty && (
            <span aria-hidden="true" className="calendar-issues-chevron">
              {open ? '⌄' : '›'}
            </span>
          )}
          {/* Spaces, which the layout doesn't show, keep the title and each count apart in the button's name. */}
          {counts.length > 0 && (
            <>
              {' '}
              <span className="calendar-issues-counts">{counts.flatMap((count, i) => (i === 0 ? [count] : [' ', count]))}</span>
            </>
          )}
        </button>
      </h2>
      <FeedWarnings feeds={calendar?.feeds ?? conflicts?.feeds ?? []} />
      <p className="visually-hidden" role="status">
        {said}
      </p>
      {open && !empty && (
        <div id={contentId}>
          {toSettle.length > 0 && (
            <IssueGroup {...fold('conflicts')} tag={<Tag conflict>conflits</Tag>} heading="chevauchements à résoudre">
              {toSettle.map((row) => (
                <ConflictToSettle
                  key={row.key}
                  row={row}
                  today={today}
                  approving={approving === row.key}
                  onShowDay={onShowDay}
                  onOpen={() => setApproving(row.key)}
                  onClose={() => closeForm(row.key)}
                  onApprove={(reason) => approve(row, reason)}
                />
              ))}
            </IssueGroup>
          )}
          {unprotected.length > 0 && (
            <IssueGroup {...fold('unprotected')} tag={<Tag>hors plage protégée</Tag>} heading="sessions à protéger ou à déplacer">
              {unprotected.map((session) => (
                <li key={session.id}>
                  <DayLine times={session} today={today} onShowDay={onShowDay}>
                    <strong>{session.title}</strong>
                  </DayLine>
                </li>
              ))}
            </IssueGroup>
          )}
          {unassigned.length > 0 && (
            <IssueGroup {...fold('unassigned')} tag={<Tag>sans responsable</Tag>} heading="sessions à attribuer">
              {unassigned.map((session) => (
                <li key={session.id}>
                  <DayLine times={session} today={today} to={sessionPath(session)}>
                    <strong>{session.title}</strong>
                  </DayLine>
                </li>
              ))}
            </IssueGroup>
          )}
          {undated.length > 0 && (
            <IssueGroup {...fold('undated')} tag={<Tag>sans date</Tag>} heading="sessions à placer">
              {undated.map((session) => (
                <li key={session.id} className={`admin-status-${session.status}`}>
                  <Link to={sessionPath(session)} className="calendar-line">
                    <LineText when="à déterminer">
                      <strong>{session.title}</strong>
                      <SessionStatus status={session.status} /> ·{' '}
                      {[sessionPerformers(session), formatMinutes(session.durationMinutes)].filter(Boolean).join(', ')}
                    </LineText>
                  </Link>
                </li>
              ))}
            </IssueGroup>
          )}
          {approved.length > 0 && (
            <IssueGroup {...fold('approved')} tag={<Tag approved>conflits approuvés</Tag>}>
              {approved.map((row) => (
                <ApprovedConflict key={row.key} row={row} today={today} onShowDay={onShowDay} onUnapprove={() => unapprove(row)} />
              ))}
            </IssueGroup>
          )}
        </div>
      )}
    </section>
  )
}

// The rows of `conflicts`, in the server's order, each with its unavailability's name, with the feeds the conflicts were
// read with, which have every one of theirs, then its session's title.
function conflictRows(conflicts: Conflicts | null, today: string): Row[] {
  const seen = new Map<string, number>()
  return (conflicts?.conflicts ?? []).map((conflict) => {
    const place = seen.get(conflict.id) ?? 0
    seen.set(conflict.id, place + 1)
    const a = nameOf(namedThing({ kind: 'unavailability', ...conflict.unavailability }, conflicts!.feeds))
    const b = conflict.session.title
    const day = quebecDayAndTime(new Date(conflict.start)).day
    return { key: `${conflict.id}-${place}`, conflict, names: [a, b], text: `${startDay(conflict, today)} ${briefTimes(conflict, day)} · ${a} et ${b}` }
  })
}

// A conflict to settle: its row, which shows its day, then "approuver", which opens the form that approves it under it,
// and, while it's open, sends it, as the form's own "approuver" does.
function ConflictToSettle({
  row,
  today,
  approving,
  onShowDay,
  onOpen,
  onClose,
  onApprove,
}: {
  row: Row
  today: string
  approving: boolean
  onShowDay: (day: string) => void
  onOpen: () => void
  onClose: () => void
  onApprove: (reason: string) => Promise<string | null>
}) {
  const formId = useId()
  const cantApprove = useNotForResidents('approuver un conflit')
  // Whether the form is being sent, which greys out the row's "approuver" too, even once the form is closed.
  const [sending, setSending] = useState(false)
  const approve = async (reason: string) => {
    setSending(true)
    try {
      return await onApprove(reason)
    } finally {
      setSending(false)
    }
  }
  return (
    <li>
      <div className="calendar-line-with-action">
        <ConflictLine row={row} today={today} onShowDay={onShowDay} />
        {/* Not a submit button, which would send the form it opens as it's clicked, and take Enter's place in it. */}
        <Button
          data-approve-key={row.key}
          aria-label={`approuver le conflit ${row.text}`}
          busy={sending}
          unavailable={cantApprove}
          onClick={approving ? () => (document.getElementById(formId) as HTMLFormElement | null)?.requestSubmit() : onOpen}
        >
          approuver
        </Button>
      </div>
      {approving && <ApprovalForm id={formId} onApprove={approve} onCancel={onClose} />}
    </li>
  )
}

// The form that approves a conflict: its reason, which it has to have, then "approuver" and "annuler", which Escape does
// too.
function ApprovalForm({ id, onApprove, onCancel }: { id: string; onApprove: (reason: string) => Promise<string | null>; onCancel: () => void }) {
  const [reason, setReason] = useState('')
  const missing = reason.trim() === ''
  const { form, submit, busy, error, shown } = useCheckedForm(missing ? { reason: 'Indiquez la raison.' } : {}, { reason: missing }, async () => {
    const failed = await onApprove(reason.trim())
    // Once it's approved, the form is gone.
    return failed && `Le conflit n'a pas pu être approuvé\u00a0: ${failed}`
  })

  return (
    <form
      ref={form}
      id={id}
      className="admin-form calendar-approval-form"
      noValidate
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !busy) onCancel()
      }}
    >
      <Labeled label="Raison" error={shown('reason')}>
        <input type="text" value={reason} maxLength={REASON_MAX_LENGTH} autoFocus aria-invalid={shown('reason') !== undefined} onChange={(event) => setReason(event.target.value)} />
      </Labeled>
      <FormActions error={error} busy={busy} submitLabel="approuver" onCancel={onCancel} />
    </form>
  )
}

// An approved conflict: its row, which shows its day, then who approved it, when, and why, and "désapprouver".
function ApprovedConflict({ row, today, onShowDay, onUnapprove }: { row: Row; today: string; onShowDay: (day: string) => void; onUnapprove: () => Promise<string | null> }) {
  const cantUnapprove = useNotForResidents('désapprouver un conflit')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { approvedBy, approvedAt, reason } = row.conflict.approval!
  const unapprove = async () => {
    setBusy(true)
    setError(null)
    const failed = await onUnapprove()
    // Once it's un-approved, the row is gone.
    if (failed !== null) {
      setBusy(false)
      setError(`Le conflit n'a pas pu être désapprouvé\u00a0: ${failed}`)
    }
  }
  return (
    <li>
      <div className="calendar-line-with-action">
        <ConflictLine row={row} today={today} onShowDay={onShowDay} />
        <Button aria-label={`désapprouver le conflit ${row.text}`} busy={busy} unavailable={cantUnapprove} onClick={unapprove}>
          désapprouver
        </Button>
      </div>
      <p className="calendar-approval">
        approuvé par {approvedBy} le {startDay({ start: approvedAt }, today)}&nbsp;: {reason}
      </p>
      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
    </li>
  )
}

// What a row says, on one line: when, then what it is. The whole row is what's done about it, a button or a link, so its
// text, which names it, has no links of its own.
function LineText({ when, children }: { when: string; children: ReactNode }) {
  return (
    <>
      <span className="calendar-line-when">{when}</span> <span className="calendar-line-what">{children}</span>
    </>
  )
}

// A row about something on a day: the day it starts, then its times in brief on it, and what it is. It shows that day, or
// with `to`, leads there instead, e.g. to a session's page.
function DayLine({
  times,
  today,
  onShowDay,
  to,
  lineKey,
  children,
}: {
  times: { start: string; end: string }
  today: string
  onShowDay?: (day: string) => void
  to?: string
  // What the row is found by, e.g. to put the focus on it.
  lineKey?: string
  children: ReactNode
}) {
  const day = quebecDayAndTime(new Date(times.start)).day
  const text = (
    <LineText when={startDay(times, today)}>
      {briefTimes(times, day)} · {children}
    </LineText>
  )
  return to ? (
    <Link to={to} className="calendar-line">
      {text}
    </Link>
  ) : (
    <button type="button" className="calendar-line" data-line-key={lineKey} onClick={() => onShowDay?.(day)}>
      {text}
    </button>
  )
}

// A conflict's row: when its two things overlap, then their names.
function ConflictLine({ row: { key, conflict, names }, today, onShowDay }: { row: Row; today: string; onShowDay: (day: string) => void }) {
  return (
    <DayLine times={conflict} today={today} onShowDay={onShowDay} lineKey={key}>
      <strong>{names[0]}</strong> et <strong>{names[1]}</strong>
    </DayLine>
  )
}

// A count, or a group's kind, in a tag: conflicts' in their red, and approved ones' in grey.
function Tag({ conflict = false, approved = false, children }: { conflict?: boolean; approved?: boolean; children: ReactNode }) {
  return <span className={['calendar-tag', conflict && 'calendar-conflict-tag', approved && 'calendar-approved-tag'].filter(Boolean).join(' ')}>{children}</span>
}

// A group: its tag and its heading, if it has one, then a chevron, which fold it and unfold it, then, unfolded, a row for
// each thing in it.
function IssueGroup({
  group,
  folded,
  onToggle,
  tag,
  heading,
  children,
}: {
  group: Group
  folded: boolean
  onToggle: () => void
  tag: ReactNode
  heading?: string
  children: ReactNode
}) {
  const listId = useId()
  return (
    <div className="calendar-issue-group">
      <h3>
        <button type="button" className="calendar-group-toggle" data-group={group} aria-expanded={!folded} aria-controls={folded ? undefined : listId} onClick={onToggle}>
          {tag}
          {heading && ` ${heading}`}
          <span aria-hidden="true" className="calendar-issues-chevron">
            {folded ? '›' : '⌄'}
          </span>
        </button>
      </h3>
      {!folded && (
        <ul id={listId} className="calendar-lines">
          {children}
        </ul>
      )}
    </div>
  )
}

// The feeds whose last read failed, which are changed in Configuration, which those who see it are led to, or that
// haven't been read yet, each with what it affects: an `unavailabilities` feed's conflicts, and, while there's a `holds`
// feed, available time and sessions outside protected time, which there are none of otherwise, and a `holds` feed's
// available time and sessions outside protected time.
function FeedWarnings({ feeds }: { feeds: Feed[] }) {
  const holds = feeds.some(({ kind }) => kind === 'holds')
  const seesConfiguration = useSees('Configuration')
  return feeds
    .filter((feed) => feed.error !== null || feed.readAt === null)
    .map((feed) => {
      // What a failed read can make missing or out of date, and what a feed not read yet can make missing or wrong.
      const [affected, missing] =
        feed.kind === 'holds'
          ? [
              'Des plages disponibles et des sessions hors plage protégée',
              'des plages disponibles peuvent manquer, et des sessions être signalées à tort hors plage protégée',
            ]
          : holds
            ? [
                'Des conflits, des plages disponibles et des sessions hors plage protégée',
                'des conflits peuvent manquer, des plages être indiquées disponibles à tort, et des sessions être signalées à tort hors plage protégée',
              ]
            : ['Des conflits', 'des conflits peuvent manquer']
      return (
        <p key={feed.id} className="admin-notice admin-warning">
          ⚠{' '}
          {feed.error !== null ? (
            <>
              {affected} peuvent manquer, ou ne plus être à jour, car la dernière lecture du calendrier «&nbsp;{feed.name}&nbsp;» a
              échoué&nbsp;: {feed.error}.
              {seesConfiguration && (
                <> Voir <SectionLink page="Configuration">Configuration</SectionLink>.</>
              )}
            </>
          ) : (
            `Le calendrier «\u00a0${feed.name}\u00a0» n'a pas encore été lu\u00a0: ${missing}.`
          )}
        </p>
      )
    })
}
