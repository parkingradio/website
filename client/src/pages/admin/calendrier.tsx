import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../api/client'
import { useApi } from '../../api/use-api'
import { gridDays, monthOf, quebecDayAndTime, shiftMonth } from '../../quebec-time'
import { Button } from './button'
import { useTabShownCount } from '../../api/use-tab-shown'
import { useReportConflicts } from './conflict-count'
import { ANNOUNCED_LABELS, SESSION_STATUS_LABELS, formatMonth } from './describe'
import { useQueryParams } from './list'
import { useBroughtIntoView } from './use-brought-into-view'
import { ChosenDay } from './calendrier/day'
import { NewSessionForm } from './calendrier/new-session'
import { Issues } from './calendrier/issues'
import { List } from './calendrier/list'
import { Month } from './calendrier/month'
import { FIRST_MONTH, LAST_MONTH, calendarDays, gridRange, listRange, listedMonths, needsSettling, readDay, readMonth, withNothingTogether } from './calendrier/model'
import type { Calendar, Conflict, Conflicts } from './calendrier/model'
import './calendrier/calendrier.css'

// The studio's calendar: its sessions and unavailabilities, month by month or as a list, and what needs settling (see
// docs/design/client/admin/calendrier.md).

// A day's button in the month, and its "+", by their selectors.
const dayInMonth = (day: string) => `.calendar-month [data-day="${day}"]`
const addInMonth = (day: string) => `.calendar-month [data-add="${day}"]`

// Brings the chosen day's heading, under the month, into view, then the day in the month, which has to stay in view.
function bringIntoView(day: string) {
  // jsdom has no scrollIntoView.
  document.querySelector('.calendar-day h2')?.scrollIntoView?.({ block: 'nearest' })
  document.querySelector(dayInMonth(day))?.closest('td')?.scrollIntoView?.({ block: 'nearest' })
}

// The page's views, and their buttons' names.
const VIEWS = ['month', 'list'] as const
type View = (typeof VIEWS)[number]
const VIEW_LABELS: Record<View, string> = { month: 'mois', list: 'liste' }

// The calendar, and the days it was read for.
type Read = { from: string; to: string; calendar: Calendar }

// Reads the calendar of the days from `from` to `to`, again whenever they change, or `version` does, and when the tab is
// shown again, at most once a minute. Only the last request's answer counts. Returns the calendar last read, whatever its
// days, the one read for these days, once it is, why the last request failed, whatever its days, if it did, and whether
// it was for these days. The last two reads are kept, whatever their days, so that going back to what was shown just
// before shows it while it's read again.
function useCalendar(from: string, to: string, version: number): { last: Calendar | null; shown: Calendar | null; error: string | null; failed: boolean } {
  const [reads, setReads] = useState<{ recent: Read[]; failure: { from: string; to: string; error: string } | null }>({ recent: [], failure: null })
  const tabShown = useTabShownCount()

  useEffect(() => {
    let cancelled = false
    api.GET('/api/admin/calendar', { params: { query: { from, to } } }).then((result) => {
      if (cancelled) return
      if (!result.ok) return setReads((reads) => ({ ...reads, failure: { from, to, error: result.error } }))
      const read = { from, to, calendar: result }
      setReads(({ recent }) => ({ recent: [read, ...recent.filter((other) => other.from !== from || other.to !== to)].slice(0, 2), failure: null }))
    })
    return () => {
      cancelled = true
    }
  }, [from, to, version, tabShown])

  const { recent, failure } = reads
  const shown = recent.find((read) => read.from === from && read.to === to)
  return { last: recent[0]?.calendar ?? null, shown: shown?.calendar ?? null, error: failure?.error ?? null, failed: failure?.from === from && failure.to === to }
}

// Reads the conflicts of the year ahead, again whenever `version` changes, once a conflict is approved or un-approved, and
// when the tab is shown again, at most once a minute, and tells the menu's badge how many need settling. Only the last
// request's answer counts. Returns the conflicts last read, or null until then, why the last request failed, if it did,
// and `approve` and `unapprove`, which approve a conflict or un-approve it, then show it on every conflict with its id,
// and resolve with why that failed, or null.
function useConflicts(version: number) {
  const [state, setState] = useState<{ conflicts: Conflicts | null; error: string | null }>({ conflicts: null, error: null })
  const tabShown = useTabShownCount()
  const report = useReportConflicts()
  // How many times a conflict was approved or un-approved.
  const [settled, setSettled] = useState(0)

  useEffect(() => {
    let cancelled = false
    api.GET('/api/admin/calendar/conflicts').then((result) => {
      if (cancelled) return
      if (!result.ok) return setState((state) => ({ ...state, error: result.error }))
      setState({ conflicts: result, error: null })
    })
    return () => {
      cancelled = true
    }
  }, [version, tabShown, settled])

  useEffect(() => {
    if (state.conflicts) report(state.conflicts.conflicts.filter(needsSettling).length)
  }, [state.conflicts, report])

  // Shows what the server answered, then reads the conflicts again, or says why it failed.
  const settle = (result: { ok: true; conflict: Conflict } | { ok?: false; error: string }) => {
    if (!result.ok) return result.error
    const { id, approval } = result.conflict
    setState(({ conflicts }) => ({
      conflicts: conflicts && { ...conflicts, conflicts: conflicts.conflicts.map((each) => (each.id === id ? { ...each, approval } : each)) },
      error: null,
    }))
    setSettled((count) => count + 1)
    return null
  }
  return {
    ...state,
    approve: async (id: string, reason: string) => settle(await api.PUT('/api/admin/calendar/conflicts/{id}/approval', { params: { path: { id } }, body: { reason } })),
    unapprove: async (id: string) => settle(await api.DELETE('/api/admin/calendar/conflicts/{id}/approval', { params: { path: { id } } })),
  }
}

// The feeds whose read failed, by their names, e.g. « « Séjours » et « Airbnb » ».
const namesFormat = new Intl.ListFormat('fr', { type: 'conjunction' })

// Whether the feeds are being read again, what screen readers are told about it, and why the request failed, if it did.
type FeedsRefresh = { reading: boolean; said: string; error: string | null }

// Reads the calendar feeds again, then calls `onRead`, so that the calendar is read again.
function useFeedsRefresh(onRead: () => void): FeedsRefresh & { refresh: () => Promise<void> } {
  const [state, setState] = useState<FeedsRefresh>({ reading: false, said: '', error: null })
  const refresh = async () => {
    setState({ reading: true, said: 'Lecture des calendriers externes…', error: null })
    const result = await api.POST('/api/admin/calendar/feeds/refresh')
    if (!result.ok) return setState({ reading: false, said: '', error: result.error })
    // Sighted team members see the warnings of "À régler" change: screen readers are told which feeds they're about.
    const failed = result.feeds.filter((feed) => feed.error !== null).map(({ name }) => `«\u00a0${name}\u00a0»`)
    const said = failed.length === 0 ? 'Calendriers externes relus.' : `Calendriers externes relus, sauf ${namesFormat.format(failed)}\u00a0: voir «\u00a0À régler\u00a0».`
    setState({ reading: false, said, error: null })
    onRead()
  }
  return { ...state, refresh }
}

export function Calendrier() {
  const [params, change] = useQueryParams()
  const today = quebecDayAndTime(new Date()).day
  const view: View = params.get('view') === 'list' ? 'list' : 'month'
  const day = readDay(params.get('day'))
  const month = readMonth(params.get('month')) ?? monthOf(day ?? today)
  const grid = gridDays(month)
  // The chosen day, which is in the month's grid, while the month is shown.
  const chosen = view === 'month' && day !== null && grid.includes(day) ? day : null
  const issuesOpen = params.get('issues') === 'open'
  const { from, to } = view === 'list' ? listRange(today) : gridRange(grid)
  // How many times the calendar was changed, e.g. by adding a session, or reading the feeds again, each of which reads it
  // again.
  const [changes, setChanges] = useState(0)
  const changed = () => setChanges((count) => count + 1)
  const reads = useCalendar(from, to, changes)
  const conflicts = useConflicts(changes)
  const feeds = useFeedsRefresh(changed)
  const feedsError = useBroughtIntoView<HTMLParagraphElement>(feeds.error)
  // The token of the legend's links to the team member's calendars, read once, rather than each time the legend is
  // shown again.
  const subscription = useApi('/api/admin/ics-subscription-token')
  // Only a calendar read for the view's days is shown in it, with, for the month, the grid of its own, which depends on
  // the month alone, unlike `grid`, which is made again on each render.
  const days = useMemo(
    () => (view === 'month' && reads.shown ? calendarDays(reads.shown, conflicts.conflicts, gridDays(month)) : null),
    [view, reads.shown, conflicts.conflicts, month],
  )
  const months = useMemo(
    () => (view === 'list' && reads.shown ? withNothingTogether(listedMonths(reads.shown, conflicts.conflicts, from, to)) : null),
    [view, reads.shown, conflicts.conflicts, from, to],
  )
  const headingId = useId()

  // The day the form for a new session was opened on, which shows while it's the chosen day. Choosing another day, or
  // none, in any way, e.g. going back in the history, or showing the list, closes the form.
  const [adding, setAdding] = useState<string | null>(null)
  const [lastChosen, setLastChosen] = useState(chosen)
  if (chosen !== lastChosen) {
    setLastChosen(chosen)
    if (adding !== chosen) setAdding(null)
  }

  // How many times a "+" was used, each of which puts the focus on the form, even when it's open already.
  const [addings, setAddings] = useState(0)

  // What gets the focus once the page shows it, by its selector, e.g. the day in the month once the chosen day is
  // closed.
  const focusNext = useRef<string | null>(null)
  // The day to bring into view (see `bringIntoView`), e.g. once it's chosen by clicking it, and whether it was already:
  // it is as soon as it's chosen, then once more when the calendar is read, if it wasn't yet, since what's on the month's
  // days makes them taller. Not on the renders in between, which would take back a team member who scrolled meanwhile,
  // nor once the day isn't the chosen one anymore, or its calendar couldn't be read: a later read, e.g. when the tab is
  // shown again, comes long after the click.
  const scrollTo = useRef<{ day: string; scrolled?: boolean } | null>(null)
  // A layout effect, as in LoadedSession in sessions.tsx: a passive one runs in a later task when the update follows a
  // request, e.g. once a session is added, and one still pending then could take `focusNext` from a click before the page
  // shows what it names.
  useLayoutEffect(() => {
    const next = focusNext.current
    focusNext.current = null
    if (next) document.querySelector<HTMLElement>(next)?.focus()
    const wanted = scrollTo.current
    if (wanted) {
      const shown = wanted.day === chosen
      if (shown && (days || !wanted.scrolled)) bringIntoView(wanted.day)
      scrollTo.current = shown && !days && !reads.failed ? { ...wanted, scrolled: true } : null
    }
  })

  // Changing the view or the month adds a step to the history, but choosing a day in the month doesn't.
  const showView = (shown: View) => {
    if (shown !== view) change({ view: shown === 'list' ? shown : null })
  }
  const showMonth = (shown: string) => change({ month: shown, day: null })
  const showDay = (shown: string) => change({ view: null, month: monthOf(shown), day: shown }, { replace: view === 'month' && monthOf(shown) === month })
  // The same, from a row of "À régler" or of the list, or once a session that starts outside the month's grid is added,
  // with the focus on the day, and the chosen day in view.
  const goToDay = (shown: string) => {
    focusNext.current = dayInMonth(shown)
    scrollTo.current = { day: shown }
    showDay(shown)
  }
  // With the month, since a day of the month before or after would otherwise show its own.
  const choose = (shown: string | null) => change({ month, day: shown }, { replace: true })

  return (
    <>
      <h1>Calendrier</h1>
      {reads.error !== null && (
        <p className="admin-error" role="alert">
          Le calendrier n'a pas pu être chargé&nbsp;: {reads.error}
        </p>
      )}
      {conflicts.error !== null && (
        <p className="admin-error" role="alert">
          Les conflits n'ont pas pu être chargés&nbsp;: {conflicts.error}
        </p>
      )}
      {(reads.last || conflicts.conflicts) && (
        <Issues
          calendar={reads.last}
          conflicts={conflicts.conflicts}
          today={today}
          open={issuesOpen}
          onToggle={() => change({ issues: issuesOpen ? null : 'open' }, { replace: true })}
          onShowDay={goToDay}
          onApprove={conflicts.approve}
          onUnapprove={conflicts.unapprove}
        />
      )}
      {/* One toolbar for both views, whose heading, which screen readers announce, and the views' buttons are the same
          elements in both, so that the buttons keep the focus, and stay where they are. */}
      <div className="admin-toolbar calendar-toolbar">
        {view === 'month' && (
          <Button
            aria-label="mois précédent"
            unavailable={month === FIRST_MONTH ? 'Le calendrier commence en 2000.' : null}
            onClick={() => showMonth(shiftMonth(month, -1))}
          >
            ←
          </Button>
        )}
        <h2 id={headingId} className={`calendar-heading calendar-toolbar-heading${view === 'month' ? ' calendar-toolbar-heading-month' : ''}`} aria-live="polite">
          {view === 'list' ? 'À venir' : formatMonth(month)}
        </h2>
        {view === 'month' && (
          <>
            <Button
              aria-label="mois suivant"
              unavailable={month === LAST_MONTH ? "Le calendrier s'arrête en 2999." : null}
              onClick={() => showMonth(shiftMonth(month, 1))}
            >
              →
            </Button>
            <button type="button" onClick={() => showDay(today)}>
              aujourd'hui
            </button>
          </>
        )}
        <div className="calendar-toolbar-end">
          <div className="admin-filters calendar-views" role="group" aria-label="Vue">
            {VIEWS.map((each) => (
              <button key={each} type="button" aria-pressed={view === each} onClick={() => showView(each)}>
                {VIEW_LABELS[each]}
              </button>
            ))}
          </div>
          <Button className="calendar-refresh" aria-label="relire les calendriers externes" busy={feeds.reading} onClick={feeds.refresh}>
            <span aria-hidden="true">↻</span>
          </Button>
        </div>
      </div>
      {feeds.error !== null && (
        <p ref={feedsError} className="admin-error" role="alert">
          Les calendriers externes n'ont pas pu être relus&nbsp;: {feeds.error}
        </p>
      )}
      <p className="visually-hidden" role="status">
        {feeds.said}
      </p>
      {view === 'list' ? (
        <List nameId={headingId} months={months} onShowDay={goToDay} />
      ) : (
        <>
          <Legend token={subscription.kind === 'loaded' ? subscription.value.token : null} />
          <Month
            key={month}
            month={month}
            grid={grid}
            nameId={headingId}
            today={today}
            chosen={chosen}
            days={days}
            onChoose={(shown) => {
              const next = shown === chosen ? null : shown
              scrollTo.current = next === null ? null : { day: next }
              choose(next)
            }}
            onAdd={(shown) => {
              // The form gets the focus, and the view with it.
              scrollTo.current = null
              if (shown !== chosen) choose(shown)
              setAdding(shown)
              setAddings((addings) => addings + 1)
            }}
          />
        </>
      )}
      {chosen && (
        <ChosenDay
          day={chosen}
          today={today}
          entries={days?.get(chosen) ?? null}
          onClose={() => {
            focusNext.current = dayInMonth(chosen)
            choose(null)
          }}
        >
          {adding === chosen && (
            <NewSessionForm
              key={chosen}
              day={chosen}
              focusRequests={addings}
              onCancel={() => {
                focusNext.current = addInMonth(chosen)
                setAdding(null)
              }}
              onAdded={(session) => {
                // The day it starts on is chosen, with the focus on it, and shows it once it's read: in the month's grid, or
                // else in its own month, which is shown. The form always gives it a start.
                const start = quebecDayAndTime(new Date(session.start!)).day
                setAdding(null)
                if (grid.includes(start)) {
                  focusNext.current = dayInMonth(start)
                  scrollTo.current = { day: start }
                  choose(start)
                } else {
                  goToDay(start)
                }
                changed()
              }}
            />
          )}
        </ChosenDay>
      )}
    </>
  )
}

// The legend's entries: their looks, as the month's blocks have them, their swatch's mark, if any, their tooltips, and
// the team member's calendar each links to, if any.
type LegendEntry = { kind: string; look: string; mark?: string; name: string; tip: string; calendar: { path: string; of: string } | null }
const LEGEND: LegendEntry[] = [
  { kind: 'session', look: 'calendar-session', name: 'session', tip: 'Toutes les sessions qui ont une date.', calendar: { path: 'sessions', of: 'des sessions' } },
  {
    kind: 'mine',
    look: 'calendar-session calendar-mine',
    mark: '★',
    name: 'mes sessions',
    tip: 'Session dont vous êtes responsable.',
    calendar: { path: 'my-sessions', of: 'de mes sessions' },
  },
  {
    kind: 'unavailability',
    look: 'calendar-unavailability',
    name: 'indisponible',
    tip: "Période où le studio n'est pas disponible pour des sessions.",
    calendar: { path: 'unavailabilities', of: 'des indisponibilités' },
  },
  {
    kind: 'available',
    look: 'calendar-available',
    name: 'disponible',
    tip: 'Plage protégée pour les sessions, sans session ni indisponibilité.',
    calendar: { path: 'availability', of: 'des disponibilités' },
  },
  { kind: 'conflict', look: 'calendar-conflict', name: 'conflit', tip: 'Une session et une indisponibilité qui se chevauchent, sauf si le conflit a été approuvé.', calendar: null },
  {
    kind: 'unprotected',
    look: 'calendar-session calendar-unprotected',
    name: 'hors plage protégée',
    tip: "Session qui n'est pas dans une plage protégée.",
    calendar: null,
  },
  {
    kind: 'unannounced',
    look: 'calendar-session calendar-unannounced',
    name: ANNOUNCED_LABELS.false,
    tip: "Session qui n'est pas annoncée publiquement.",
    calendar: null,
  },
]

// What each kind of thing is, in tooltips, with its look, and on narrow screens its mark (see calendrier.css), and the
// links to the team member's calendars once their token is known. Narrow screens fold it behind "légende", until it's
// unfolded, while wider screens don't show that button.
function Legend({ token }: { token: string | null }) {
  const [open, setOpen] = useState(false)
  const listId = useId()
  return (
    <>
      <button type="button" className="calendar-legend-toggle" aria-expanded={open} aria-controls={listId} onClick={() => setOpen(!open)}>
        légende
        <span aria-hidden="true" className="calendar-issues-chevron">
          {open ? '⌄' : '›'}
        </span>
      </button>
      <ul id={listId} className={open ? 'calendar-legend calendar-legend-open' : 'calendar-legend'} aria-label="Légende">
        {LEGEND.map(({ kind, look, mark, name, tip, calendar }) => (
          <li key={kind}>
            <span className={`calendar-swatch ${look}`} aria-hidden="true">
              {mark}
            </span>
            <Button className="calendar-legend-tip" tip={tip}>
              {name}
            </Button>
            {calendar !== null && token !== null && <SubscribeLink calendar={calendar} token={token} />}
          </li>
        ))}
        {/* Which only narrow screens need, whose month doesn't write sessions' status. */}
        {(['done', 'cancelled'] as const).map((status) => (
          <li key={status} className="calendar-legend-narrow">
            <span className={`calendar-mark calendar-mark-session calendar-mark-${status}`} /> {SESSION_STATUS_LABELS[status]}
          </li>
        ))}
      </ul>
    </>
  )
}

// A link to one of the team member's calendars, at `path`, the calendar `of` what it has, e.g. « des sessions », which
// opens the calendar app (see docs/design/server/team-calendars.md): a calendar with a plus.
function SubscribeLink({ calendar: { path, of }, token }: { calendar: { path: string; of: string }; token: string }) {
  const name = `s'abonner au calendrier ${of}`
  return (
    <a className="calendar-subscribe" href={`webcal://${window.location.host}/${path}.ics?token=${token}`} aria-label={name} title={name}>
      <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5">
        <rect x="1.75" y="3" width="12.5" height="11.25" rx="1" />
        <path d="M1.75 6.5h12.5M5 1.5v3M11 1.5v3M8 8.25v4.5M5.75 10.5h4.5" />
      </svg>
    </a>
  )
}
