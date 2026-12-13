import { useEffect, useId, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { api } from '../../api/client'
import { useApi } from '../../api/use-api'
import type { Application } from '../../application-fields'
import { Combobox } from '../../combobox'
import type { ComboboxFilter, ComboboxOption } from '../../combobox'
import { quebecDayAndTime } from '../../quebec-time'
import type { ApplicationLink, Session, SessionStatus, StudioSet } from '../../session-fields'
import { Button } from './button'
import { FieldError } from './fields'
import {
  SESSION_STATUS_LABELS,
  SET_STATUS_LABELS,
  applicationOwner,
  capitalized,
  compareStarts,
  receivedOn,
  sessionHours,
  sessionName,
  sessionSearchFields,
  setInSentence,
  setName,
  setSearchFields,
} from './describe'
import { search } from './list'
import { useCantAddSession, useNotTheirs, useRole } from './logged-in'
import { SessionsFailure } from './profile-details'
import { NewSessionLink } from './new-session-link'
import { failure, newSessionPath, sessionPath } from './session-errors'
import { useFocusBack } from './use-form-opened-by'

// Picking a session or a set:
// - On an artist's application's page, "créer un set", the session to add a set to, picked among the planned ones, or a
//   new one, which then opens with a new set's form filled in from the application (see "From an application" in
//   docs/design/client/admin/sessions.md).
// - On an application's page, "lier un set existant" or "lier une session existante", the set or the session to link to
//   the application (see "Adding or linking sets and sessions" in docs/design/client/admin/candidatures.md).
// - On a session's page, the session to move one of its sets to (see "Moving a set to another session" in
//   docs/design/client/admin/sessions.md).
// Each one only offers the sessions the team member can change, e.g. a resident's own, or their sets.

// A session, as the fields offer it: by its title and its day, with its times in short.
function sessionOption(session: Session): ComboboxOption {
  return { key: session.id, label: sessionName(session), detail: sessionHours(session) }
}

// The planned sessions, in the order of the default view of the list of sessions.
function plannedSessions(sessions: Session[]): Session[] {
  return sessions.filter((session) => session.status === 'planned').toSorted(compareStarts)
}

// `items`, by their `status`, the planned ones first, in the order of the default view of the list of sessions, then the
// others, in the order of its "toutes" view, the latest first, by their `session`. Those of the same session keep their
// order.
function plannedFirst<T>(items: T[], status: (item: T) => SessionStatus, session: (item: T) => Session): T[] {
  const byStart = (a: T, b: T) => compareStarts(session(a), session(b))
  return [
    ...items.filter((item) => status(item) === 'planned').toSorted(byStart),
    ...items.filter((item) => status(item) !== 'planned').toSorted((a, b) => byStart(b, a)),
  ]
}

// Searches the options by the fields `searched` has for them, by their key, e.g. as the list of sessions searches them,
// and those it doesn't have, e.g. "nouvelle session", by what they show.
function searchFilter(searched: Map<string, string[]>): ComboboxFilter {
  return (options, query) => search(options, query, (option) => searched.get(option.key) ?? [option.label])
}

const sessionFilter = (sessions: Session[]) => searchFilter(new Map(sessions.map((session) => [session.id, sessionSearchFields(session)])))

const NEW_SESSION: ComboboxOption = { key: '', label: 'nouvelle session' }

// What the fields offer while the sessions aren't loaded, the same list each time, so that what's worked out from it is
// kept from one render to the next (see `useMemo` below).
const NO_SESSIONS: Session[] = []

// The address that adds a set to `session`, or to a new one when it's null, from `application`.
function fromApplicationPath(session: Session | null, application: Pick<Application, 'id'>): string {
  return session ? `${sessionPath(session)}?${new URLSearchParams({ application: application.id })}` : newSessionPath({ application: application.id })
}

// The sessions of `sessions` the logged-in team member can change, e.g. a resident's own (see "Assignees" in
// docs/design/server/sessions.md), kept from one render to the next while they're the same.
function useChangeable(sessions: Session[]): Session[] {
  const notTheirs = useNotTheirs()
  return useMemo(() => sessions.filter((session) => !notTheirs(session)), [sessions, notTheirs])
}

// "nouvelle session", unless the team member can't add sessions (`canAdd`), then the planned sessions, those on one of the
// days the artist would like to play first, by date, marked as such, then the others, in the order of the default view
// of the list of sessions.
function sessionOptions(sessions: Session[], dates: string[], canAdd: boolean): ComboboxOption[] {
  const wished: ComboboxOption[] = []
  const others: ComboboxOption[] = []
  for (const session of plannedSessions(sessions)) {
    const option = sessionOption(session)
    if (session.start !== null && dates.includes(quebecDayAndTime(new Date(session.start)).day)) wished.push({ ...option, detail: `${option.detail} · date souhaitée` })
    else others.push(option)
  }
  return [...(canAdd ? [NEW_SESSION] : []), ...wished, ...others]
}

// Why a rejected application can't be given a set or a session from its page (see "Applications" in
// docs/design/server/sessions.md).
const REJECTED_CANT_BOOK = 'Une candidature refusée ne peut pas avoir de set ou de session planifié ou joué.'

// What's open in place of the buttons of an application's "Sets" or "Sessions": the field of "créer un set", or that of
// "lier un set existant" or "lier une session existante", or nothing.
type Open = 'create' | 'link' | null

// The buttons of an application's "Sets", for an artist's, or "Sessions", for a collective's, which add a set or a
// session from it, or link an existing one to it, which then goes to `onLinked` with the application as it then is.
export function ApplicationBookings({ application, onLinked }: { application: Application; onLinked: (application: Application) => void }) {
  const [open, setOpen] = useState<Open>(null)
  // Closed once the application is rejected, which can't then be given one, without giving the focus back to its button.
  if (open !== null && application.decision === 'rejected') setOpen(null)
  // What couldn't be shown once a set or a session was linked to `application`, which only shows until the application
  // is replaced, e.g. by another one being linked, or its status being changed.
  const [unreloaded, setUnreloaded] = useState<{ application: Application; message: ReactNode } | null>(null)
  // Each field gives the focus back to its button once it's closed, e.g. once a set is linked (see `useFocusBack`).
  const { button: createButton, close: closeCreate } = useFocusBack(open === 'create', () => setOpen(null))
  const { button: linkButton, close: closeLink } = useFocusBack(open === 'link', () => setOpen(null))
  const kind = applicationOwner(application).kind === 'collective' ? 'session' : 'set'
  const words = LINK_WORDS[kind]
  const create = kind === 'session' ? 'créer une session' : 'créer un set'
  // Why residents can't add a session, which comes first (see "Controls that can't be used" in
  // docs/design/client/admin/layout.md).
  const cantAddSession = useCantAddSession()

  let content
  if (open === 'create') {
    content = <SessionPicker application={application} onClose={closeCreate} />
  } else if (open === 'link') {
    content = (
      <LinkPicker
        application={application}
        kind={kind}
        onClose={closeLink}
        onLinked={(linked, failed) => {
          if (linked) onLinked(linked)
          else setUnreloaded({ application, message: failed })
          closeLink()
        }}
      />
    )
  } else if (application.decision === 'rejected') {
    content = (
      <div className="admin-toolbar">
        <Button unavailable={(kind === 'session' ? cantAddSession : null) ?? REJECTED_CANT_BOOK}>{create}</Button>
        <Button unavailable={REJECTED_CANT_BOOK}>{words.open}</Button>
      </div>
    )
  } else {
    content = (
      <div className="admin-toolbar">
        {kind === 'session' ? (
          <NewSessionLink to={newSessionPath({ application: application.id })} label={create} />
        ) : (
          <button ref={createButton} type="button" onClick={() => setOpen('create')}>
            {create}
          </button>
        )}
        <button ref={linkButton} type="button" onClick={() => setOpen('link')}>
          {words.open}
        </button>
      </div>
    )
  }
  return (
    <>
      {content}
      {unreloaded?.application === application && (
        <p className="admin-error" role="alert">
          {unreloaded.message}
        </p>
      )}
    </>
  )
}

// The field that picks the session, loaded each time it opens, and what leads to it once it's picked.
function SessionPicker({ application, onClose }: { application: Pick<Application, 'id' | 'dates'>; onClose: () => void }) {
  const id = useId()
  const navigate = useNavigate()
  const loaded = useApi('/api/admin/sessions')
  const [picked, setPicked] = useState<string | null>(null)
  // What the field says once it's left with what's typed but not picked, which the button then says too.
  const [unpicked, setUnpicked] = useState<string | null>(null)
  // The field gets the focus as it opens.
  useEffect(() => document.getElementById(id)?.focus(), [id])

  // Kept from one render to the next, so that the field doesn't search them again on every render (see combobox.tsx).
  const sessions = useChangeable(loaded.kind === 'loaded' ? loaded.value.sessions : NO_SESSIONS)
  const canAdd = !useCantAddSession()
  const options = useMemo(() => sessionOptions(sessions, application.dates, canAdd), [sessions, application.dates, canAdd])
  const filter = useMemo(() => sessionFilter(sessions), [sessions])
  let placeholder = 'choisir une session…'
  if (loaded.kind === 'loading') placeholder = 'chargement des sessions…'
  else if (loaded.kind === 'loaded' && !canAdd && options.length === 0) placeholder = 'Aucune session planifiée ne vous est attribuée.'

  return (
    <div className="admin-form admin-form-wide">
      <div className="admin-field">
        <label htmlFor={id}>Session</label>
        <Combobox
          id={id}
          options={options}
          selected={picked}
          onSelect={setPicked}
          filter={filter}
          placeholder={placeholder}
          unpickedError={UNPICKED_SESSION}
          onUnpicked={setUnpicked}
        />
        <FieldError message={unpicked} />
      </div>
      {loaded.kind === 'error' && <SessionsFailure message={loaded.message} />}
      <div className="admin-actions">
        <Button
          unavailable={unpicked ?? (picked === null ? "Choisissez d'abord une session." : null)}
          onClick={() => navigate(fromApplicationPath(sessions.find((session) => session.id === picked) ?? null, application))}
        >
          créer le set
        </Button>
        <button type="button" onClick={onClose}>
          annuler
        </button>
      </div>
    </div>
  )
}

// `option`, with its `status` after its detail unless it's planned, e.g. "20 h – 21 h · jouée", as `labels` name it.
function withStatus(option: ComboboxOption, status: SessionStatus, labels: Record<SessionStatus, string>): ComboboxOption {
  return status === 'planned' ? option : { ...option, detail: `${option.detail} · ${labels[status]}` }
}

// A set or a session that can be linked to an application, as its field offers it, with what it's searched by, the
// application it would be taken from, if any, as the confirmation names it, e.g. "une autre candidature de Aurore, reçue
// le 1 septembre 2026", how the confirmation names it, e.g. "Le set de Aurore, HAUTE RIVE TAKEOVER, sam. 14 nov. 2026",
// and what linking it sends.
type Linkable = {
  option: ComboboxOption
  searched: string[]
  replaced: string | null
  named: string
  body: { applications: string[] } | { application: string }
}

// Another application, `application`, as the confirmation names it, after its artist, `artist`, if they need naming.
const another = (application: ApplicationLink, artist?: string) => `une autre candidature${artist ? ` de ${artist}` : ''}, ${receivedOn(application)}`

// The sets of `sessions` that the artist `artistId` plays in, other than those of `application`, first the planned ones,
// then the others, by their own status (see `plannedFirst`), since a set can be cancelled in a planned session. The
// sessions are those where the artist has a set, with all of their sets, of which only the artist's are offered.
// Linking one makes `application` the artist's in it, in place of another of theirs, which the confirmation names after
// them when the set has other performers, and keeps the other performers'.
function linkableSets(sessions: Session[], artistId: string, application: Pick<Application, 'id'>): Linkable[] {
  const sets = sessions.flatMap((session) =>
    session.sets
      .filter((set) => !set.applications.some(({ id }) => id === application.id) && set.performers.some((performer) => performer.id === artistId))
      .map((set) => ({ set, session })),
  )
  return plannedFirst(
    sets,
    ({ set }) => set.status,
    ({ session }) => session,
  ).map(({ set, session }) => {
    const others = set.applications.filter((other) => other.artistId !== artistId)
    const replaced = set.applications.find((other) => other.artistId === artistId)
    const several = set.performers.length > 1
    return {
      option: withStatus({ key: set.id, label: setName(set, session), detail: sessionHours(session) }, set.status, SET_STATUS_LABELS),
      searched: setSearchFields(set, session),
      replaced: replaced ? another(replaced, several ? set.performers.find(({ id }) => id === artistId)!.name : undefined) : null,
      named: `${capitalized(setInSentence(set))}, ${sessionName(session)}`,
      // From the set as it was loaded, which the list sent replaces as a whole: one given to it since stays only if
      // it's among them.
      body: { applications: [...others.map(({ id }) => id), application.id] },
    }
  })
}

// The sessions of `sessions`, a collective's takeovers, other than those of `application`, first the planned ones, then
// the others (see `plannedFirst`).
function linkableSessions(sessions: Session[], application: Pick<Application, 'id'>): Linkable[] {
  return plannedFirst(
    sessions.filter((session) => session.application?.id !== application.id),
    (session) => session.status,
    (session) => session,
  ).map((session) => ({
    option: withStatus(sessionOption(session), session.status, SESSION_STATUS_LABELS),
    searched: sessionSearchFields(session),
    replaced: session.application && another(session.application),
    named: `La session ${sessionName(session)}`,
    body: { application: application.id },
  }))
}

const UNPICKED_SESSION = 'Choisissez une session dans la liste.'

// What the field that links a set, or a session, says.
const LINK_WORDS = {
  set: {
    open: 'lier un set existant',
    label: 'Set',
    loading: 'chargement des sets…',
    choose: 'choisir un set…',
    none: 'Aucun set de cet artiste à lier.',
    noneOfYours: 'Aucun set de cet artiste à lier parmi vos sessions.',
    pickFirst: "Choisissez d'abord un set.",
    unpicked: 'Choisissez un set dans la liste.',
    button: 'lier le set',
    already: 'est déjà lié',
    again: 'Le lier plutôt à celle-ci ?',
    failed: "Le set n'a pas pu être lié",
    unreloaded: "Le set a été lié, mais la candidature n'a pas pu être rechargée",
  },
  session: {
    open: 'lier une session existante',
    label: 'Session',
    loading: 'chargement des sessions…',
    choose: 'choisir une session…',
    none: 'Aucune session de ce collectif à lier.',
    noneOfYours: 'Aucune session de ce collectif à lier parmi vos sessions.',
    pickFirst: "Choisissez d'abord une session.",
    unpicked: UNPICKED_SESSION,
    button: 'lier la session',
    already: 'est déjà liée',
    again: 'La lier plutôt à celle-ci ?',
    failed: "La session n'a pas pu être liée",
    unreloaded: "La session a été liée, mais la candidature n'a pas pu être rechargée",
  },
}

// The field that picks the set the artist of `application` plays in, or the takeover of its collective, to link to it,
// loaded each time it opens, and what links it, after confirming when it comes from another application, which this one
// then replaces. Once it's linked, the application, loaded again, goes to `onLinked`, or else why it couldn't be. When it
// can't be linked, the field says why.
function LinkPicker({
  application,
  kind,
  onClose,
  onLinked,
}: {
  application: Application
  kind: keyof typeof LINK_WORDS
  onClose: () => void
  onLinked: (application: Application | null, unreloaded: ReactNode) => void
}) {
  const id = useId()
  const owner = applicationOwner(application)
  const words = LINK_WORDS[kind]
  const loaded = useApi('/api/admin/sessions', { params: { query: kind === 'session' ? { takeover: owner.id } : { artist: owner.id } } })
  const [picked, setPicked] = useState<string | null>(null)
  // What the field says once it's left with what's typed but not picked, which the button then says too.
  const [unpicked, setUnpicked] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ReactNode>(null)
  useEffect(() => document.getElementById(id)?.focus(), [id])

  // Kept from one render to the next, so that the field doesn't search them again on every render (see combobox.tsx).
  const sessions = useChangeable(loaded.kind === 'loaded' ? loaded.value.sessions : NO_SESSIONS)
  const resident = useRole() === 'resident'
  const linkable = useMemo(
    () => (kind === 'session' ? linkableSessions(sessions, application) : linkableSets(sessions, owner.id, application)),
    [kind, sessions, owner.id, application],
  )
  const options = useMemo(() => linkable.map(({ option }) => option), [linkable])
  const filter = useMemo(() => searchFilter(new Map(linkable.map(({ option, searched }) => [option.key, searched]))), [linkable])
  const target = linkable.find(({ option }) => option.key === picked)

  const link = async () => {
    const { option, replaced, named, body } = target!
    if (replaced && !window.confirm(`${named}, ${words.already} à ${replaced}. ${words.again}`)) return
    setBusy(true)
    setError(null)
    const params = { path: { id: option.key } }
    const result =
      'application' in body ? await api.PATCH('/api/admin/sessions/{id}', { params, body }) : await api.PATCH('/api/admin/sets/{id}', { params, body })
    if (!result.ok) {
      setBusy(false)
      return setError(failure(words.failed, result))
    }
    const reloaded = await api.GET('/api/admin/applications/{id}', { params: { path: { id: application.id } } })
    if (reloaded.ok) onLinked(reloaded.application, null)
    else onLinked(null, failure(words.unreloaded, reloaded))
  }

  let placeholder = words.choose
  if (loaded.kind === 'loading') placeholder = words.loading
  else if (loaded.kind === 'loaded' && options.length === 0) placeholder = resident ? words.noneOfYours : words.none
  return (
    <div className="admin-form admin-form-wide">
      <div className="admin-field">
        <label htmlFor={id}>{words.label}</label>
        <Combobox
          id={id}
          options={options}
          selected={picked}
          onSelect={setPicked}
          filter={filter}
          placeholder={placeholder}
          unpickedError={words.unpicked}
          onUnpicked={setUnpicked}
        />
        <FieldError message={unpicked} />
      </div>
      {loaded.kind === 'error' && <SessionsFailure message={loaded.message} />}
      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
      <div className="admin-actions">
        <Button unavailable={unpicked ?? (target ? null : words.pickFirst)} busy={busy} onClick={link}>
          {words.button}
        </Button>
        <button type="button" onClick={onClose}>
          annuler
        </button>
      </div>
    </div>
  )
}

// The sessions other than the one whose id is `from` that a set of it can be moved to: first the planned ones, then the
// others, each with its status unless it's planned (see `plannedFirst`).
function moveOptions(sessions: Session[], from: string): ComboboxOption[] {
  return plannedFirst(
    sessions.filter((other) => other.id !== from),
    (other) => other.status,
    (other) => other,
  ).map((other) => withStatus(sessionOption(other), other.status, SESSION_STATUS_LABELS))
}

export type MovedSet = { session: Session; previousSession: Session }

// The panel that moves `set`, of the session whose id is `from`, to another session, picked among every other one the
// team member can change, e.g. a resident's own, loaded each time it opens, whose field gets the focus as it opens.
// What the server answers once it's moved goes to `onMoved`. When it can't be moved, the panel says why.
export function MoveSet({
  set,
  from,
  onCancel,
  onMoved,
}: {
  set: StudioSet
  from: string
  onCancel: () => void
  onMoved: (moved: MovedSet) => void
}) {
  const id = useId()
  const headingId = useId()
  const loaded = useApi('/api/admin/sessions')
  const [picked, setPicked] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ReactNode>(null)
  useEffect(() => document.getElementById(id)?.focus(), [id])

  // Kept from one render to the next, so that the field doesn't search them again on every render (see combobox.tsx).
  const sessions = useChangeable(loaded.kind === 'loaded' ? loaded.value.sessions : NO_SESSIONS)
  const options = useMemo(() => moveOptions(sessions, from), [sessions, from])
  const filter = useMemo(() => sessionFilter(sessions), [sessions])
  const target = sessions.find((other) => other.id === picked) ?? null
  // What the field says once it's left with what's typed but not picked, which the button then says too.
  const [unpicked, setUnpicked] = useState<string | null>(null)
  let unavailable: string | null = null
  if (unpicked) unavailable = unpicked
  else if (!target) unavailable = "Choisissez d'abord une session."
  else if (target.status === 'cancelled' && set.status !== 'cancelled') unavailable = 'La session est annulée\u00a0: on ne peut pas y déplacer le set.'

  const move = async () => {
    setBusy(true)
    setError(null)
    const result = await api.PUT('/api/admin/sets/{id}/session', { params: { path: { id: set.id } }, body: { session: target!.id } })
    setBusy(false)
    if (!result.ok) return setError(failure(`Le set «\u00a0${setName(set)}\u00a0» n'a pas pu être déplacé dans une autre session`, result))
    onMoved(result)
  }

  return (
    <section aria-labelledby={headingId}>
      <h3 id={headingId}>Déplacer {setInSentence(set)}</h3>
      <div className="admin-form admin-form-wide">
        <div className="admin-field">
          <label htmlFor={id}>Session</label>
          <Combobox
            id={id}
            options={options}
            selected={picked}
            onSelect={setPicked}
            filter={filter}
            placeholder={loaded.kind === 'loading' ? 'chargement des sessions…' : 'choisir une session…'}
            unpickedError={UNPICKED_SESSION}
            onUnpicked={setUnpicked}
          />
          <FieldError message={unpicked} />
        </div>
        {loaded.kind === 'error' && <SessionsFailure message={loaded.message} />}
        {error && (
          <p className="admin-error" role="alert">
            {error}
          </p>
        )}
        <div className="admin-actions">
          <Button unavailable={unavailable} busy={busy} onClick={move}>
            déplacer
          </Button>
          <button type="button" onClick={onCancel}>
            annuler
          </button>
        </div>
      </div>
    </section>
  )
}

