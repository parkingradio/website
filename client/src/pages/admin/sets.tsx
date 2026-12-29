import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { api } from '../../api/client'
import { useApi } from '../../api/use-api'
import type { Loaded } from '../../api/use-api'
import { STATUSES, checkSet, performersApplications, setFormValues, setsWithSession, videoOffsetText } from '../../session-fields'
import type { Session, SessionStatus, SetWithSession } from '../../session-fields'
import { NotCreated, SetYouTube } from './broadcast'
import type { BroadcastFields, CreationFailure } from './broadcast'
import { Button, ToggleButton } from './button'
import {
  MISSING,
  SET_STATUS_LABELS,
  SET_STATUS_PLURALS,
  byWhom,
  capitalized,
  describePerformanceTypes,
  genreNames,
  liveInTheWay,
  receivedOn,
  applicationPath,
  sessionDay,
  sessionName,
  setDuration,
  setName,
  setOnItsOwnSearchFields,
  setPageTitle,
  setTitle,
} from './describe'
import { compareText, listedWith, search, useListAddress, useQueryFilter, useSearchQuery, useSort, withStatus } from './list'
import type { SortColumn, Sorting } from './list'
import { ListPager, SearchField, SortHeader, StatusButtons, StatusFilters, StatusSelect } from './list-controls'
import { changedFields } from './checked-form'
import { useNotForResidents, useNotTheirs } from './logged-in'
import { ErrorMessage } from './error-message'
import { SetsFailure } from './profile-details'
import { errorOf, errorAboveList } from './row-error'
import type { RowError } from './row-error'
import { failure, sessionPath, setPath } from './session-errors'
import { MoveSet } from './session-picker'
import { Performers, SetCells, SetCover, SetsTooLong } from './set-cells'
import { SetFormWithChoices, WithTakeover } from './set-form'
import type { TakeoverCollective } from './set-form'
import { EntryRow } from './span-row'
import { useFocusBack } from './use-form-opened-by'

// The sets section: every set, whatever its session, whose status is changed from its row, and each one's page, where
// it's changed, moved to another session, or deleted (see docs/design/client/admin/sets.md).

function BackToSets({ to }: { to: string }) {
  return (
    <Link to={to} className="admin-back">
      ← sets
    </Link>
  )
}

// What the list of sets opens on.
const DEFAULT_STATUS: SessionStatus = 'planned'

// The list's toggles, which show only the staff picks, and only the unlisted sets: each is named by the field of the sets
// it shows, which is also its query parameter, and is on or off.
const TOGGLES = ['staffPick', 'unlisted'] as const
type Only = Record<(typeof TOGGLES)[number], boolean>
// Whether the toggle `name` is on, which its parameter being "true" says, and what turns it on or off.
function useToggle(name: keyof Only): [boolean, (on: boolean) => void] {
  const [value, setValue] = useQueryFilter(name, ['true'])
  return [value !== null, (on) => setValue(on ? 'true' : null)]
}
// Those of `sets` that every toggle that's on in `only` shows.
const withOnly = (sets: SetWithSession[], only: Only) => sets.filter((set) => TOGGLES.every((name) => !only[name] || set[name]))

// The list of sets as the address says (see `useListAddress`), whose filters also include its toggles.
const useSetsAddress = () => useListAddress('/admin/sets', STATUSES, DEFAULT_STATUS, TOGGLES)

// Why a set of a cancelled session can't be given another status (see "Status" in docs/design/server/sessions.md).
const CANT_RESTORE = 'La session est annulée\u00a0: on ne peut pas rétablir le set.'
// Why `set` can't be given another status than cancelled, if it can't.
const cantRestore = (set: SetWithSession): string | null => (set.session.status === 'cancelled' ? CANT_RESTORE : null)

// Why a set without both its links can't be made a staff pick (see "Staff picks" in docs/design/server/sessions.md).
const NEEDS_LINKS = 'Il faut une piste SoundCloud et une vidéo YouTube pour faire du set un ℗pick.'
// Why `set` can't be made a staff pick, if it can't, or null when it is one, since it can always be un-picked.
const cantPickSet = (set: SetWithSession): string | null => (set.staffPick || (set.soundcloudTrack && set.youtubeVideo) ? null : NEEDS_LINKS)

// What deleting the live created for a set asks to confirm (see "Broadcasts" in docs/design/server/video.md).
const CONFIRM_DELETING_BROADCAST = 'Supprimer définitivement ce direct de YouTube\u00a0?'

// What's said when a live isn't deleted since the set doesn't have it anymore, but another one, or a video.
const SET_HAD_CHANGED = "Le direct n'a pas été supprimé\u00a0: le set avait changé. La page est maintenant à jour."

// What unlisting a set asks to confirm (see "Unlisted sets" in docs/design/server/sessions.md).
const CONFIRM_UNLISTING = "Unlister ce set\u00a0? Il n'apparaîtra plus publiquement sur le site, mais restera sur SoundCloud et YouTube."

// The columns the list of sets can be sorted by, where statuses are in the order sets go through them.
type SetColumn = 'date' | 'session' | 'artists' | 'status'

// Sets by date are by session, in the order of the list of sessions (see `compareStarts`), which is the reverse of the
// one the server gives them in, and a session's sets keep their order, either way, since the order keeps equals as
// they are. `ranks` has each session's place in that order, by its id. The soonest come first in the default view, and
// the latest otherwise.
function setColumns(status: SessionStatus | null, ranks: Map<string, number>): Record<SetColumn, SortColumn<SetWithSession>> {
  const rank = (set: SetWithSession) => ranks.get(set.session.id) ?? 0
  const performers = (set: SetWithSession) => set.performers.map((performer) => performer.name).join(', ')
  return {
    date: { compare: (a, b) => rank(a) - rank(b), descendingFirst: status !== DEFAULT_STATUS },
    session: { compare: (a, b) => compareText(a.session.title, b.session.title) },
    artists: { compare: (a, b) => compareText(performers(a), performers(b)) },
    status: { compare: (a, b) => STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status) },
  }
}

// Each session's place among the sessions of `sets`, as the server gives them, the latest first, from the earliest.
function sessionRanks(sets: SetWithSession[]): Map<string, number> {
  const ranks = new Map<string, number>()
  for (const set of sets) if (!ranks.has(set.session.id)) ranks.set(set.session.id, -ranks.size)
  return ranks
}

// Changing the status of sets of a list from their rows: `current` gives the sets loaded as the changes left them,
// every set of the session the server answers with included, `changeStatus` changes one, and `error` says why the last
// change couldn't be made, if it couldn't.
function useSetChanges() {
  const [changed, setChanged] = useState<Record<string, SetWithSession>>({})
  const [error, setError] = useState<RowError | null>(null)
  return {
    current: (sets: SetWithSession[]) => sets.map((set) => changed[set.id] ?? set),
    error,
    async changeStatus(set: SetWithSession, status: SessionStatus) {
      setError(null)
      const result = await api.PUT('/api/admin/sets/{id}/status', { params: { path: { id: set.id } }, body: { status } })
      if (!result.ok) return setError({ id: set.id, message: failure(`Le statut de «\u00a0${setName(set, set.session)}\u00a0» n'a pas pu être changé`, result) })
      const answered = setsWithSession(result.session)
      setChanged((changed) => ({ ...changed, ...Object.fromEntries(answered.map((each) => [each.id, each])) }))
    },
  }
}

type SetChanges = ReturnType<typeof useSetChanges>

// Sets with their sessions, as listed in this section, or on an artist's page, under the heading whose id is
// `labelledBy`. The columns sort the list when there's `sorting`, and their status is a dropdown that changes it with
// `changes`, when there are some, whose error shows under its set's row, or else only shown. The links to the sets' pages
// keep `linkQuery`, the list they go through, if any.
function SetsAcrossSessions({
  sets,
  sorting,
  changes,
  linkQuery = '',
  labelledBy,
}: {
  sets: SetWithSession[]
  sorting?: Sorting<SetColumn>
  changes?: SetChanges
  linkQuery?: string
  labelledBy?: string
}) {
  const notTheirs = useNotTheirs()
  const header = (column: SetColumn, label: string) =>
    sorting ? (
      <SortHeader column={column} sorting={sorting}>
        {label}
      </SortHeader>
    ) : (
      <th>{label}</th>
    )
  return (
    <table className="admin-table admin-sets-table" aria-labelledby={labelledBy}>
      <thead>
        <tr>
          <th aria-label="Pochette" />
          {header('date', 'Date')}
          {header('session', 'Session')}
          <th>Durée</th>
          {header('artists', 'Artistes')}
          <th>Prestation</th>
          <th>Genres</th>
          <th>Liens</th>
          {header('status', 'Statut')}
        </tr>
      </thead>
      <tbody>
        {sets.map((set) => (
          <EntryRow key={set.id} columns={9} className={`admin-status-${set.status}`} error={errorOf(changes?.error, set.id)}>
            <td>
              <SetCover cover={set.cover} staffPick={set.staffPick} />
            </td>
            {/* Its day never breaks across lines, but "date à déterminer" does, as does "à déterminer", so that the
                list fits beside the menu (see `.admin-sets-table` in admin.css). Screen readers, which skip the cover,
                read that it's a staff pick with it. */}
            <td>
              <Link to={setPath(set) + linkQuery}>
                {sessionDay(set.session)}
                {set.staffPick && <span className="visually-hidden">, ℗pick</span>}
              </Link>
              {set.unlisted && <span className="admin-unlisted">unlisté</span>}
            </td>
            <td>
              <Link to={sessionPath(set.session)}>{set.session.title}</Link>
            </td>
            <SetCells set={set} durationWraps />
            <td>
              {changes ? (
                <StatusSelect
                  label={`Statut : ${setName(set, set.session)}`}
                  statuses={STATUSES}
                  labels={SET_STATUS_LABELS}
                  status={set.status}
                  unavailable={notTheirs(set.session) ?? cantRestore(set)}
                  greyedOut={liveInTheWay(set) ? 'cancelled' : null}
                  onChange={(status) => changes.changeStatus(set, status)}
                />
              ) : (
                SET_STATUS_LABELS[set.status]
              )}
            </td>
          </EntryRow>
        ))}
      </tbody>
    </table>
  )
}

// The sets an artist played, on their page, with their sessions, where they're only shown.
export function OwnSets({ sets }: { sets: Loaded<{ sets: SetWithSession[] }> }) {
  const headingId = useId()
  return (
    <>
      <h2 id={headingId}>Sets</h2>
      {sets.kind === 'error' && <SetsFailure message={sets.message} />}
      {sets.kind === 'loaded' &&
        (sets.value.sets.length === 0 ? (
          <p className="admin-placeholder">Aucun set.</p>
        ) : (
          <SetsAcrossSessions sets={sets.value.sets} labelledBy={headingId} />
        ))}
    </>
  )
}

// Every set.
export function SetsPage() {
  const { query, setQuery } = useSearchQuery()
  return (
    <>
      <h1>Sets</h1>
      <div className="admin-toolbar">
        <SearchField query={query} onChange={setQuery} />
      </div>
      <SetsList />
    </>
  )
}

// The sets, to list them as the address says, which the list and the sets' pages share: `list` gives those of `all`
// that the search finds, and those of them that the list shows, in its order, with `kept` among them (see
// `listedWith`).
function useSetList() {
  const sets = useApi('/api/admin/sets')
  const { query } = useSearchQuery()
  const address = useSetsAddress()
  const [staffPick, setStaffPicksOnly] = useToggle('staffPick')
  const [unlisted, setUnlistedOnly] = useToggle('unlisted')
  const only: Only = { staffPick, unlisted }
  const ranks = sessionRanks(sets.kind === 'loaded' ? sets.value.sets : [])
  const sorting = useSort(setColumns(address.status, ranks), 'date')
  return {
    sets,
    address,
    only,
    setStaffPicksOnly,
    setUnlistedOnly,
    sorting,
    list(all: SetWithSession[], kept?: SetWithSession) {
      const found = search(all, query, setOnItsOwnSearchFields)
      const shown = new Set(withStatus(withOnly(found, only), address.status))
      return { found, listed: listedWith(all, shown, sorting.sorted, kept) }
    },
  }
}

// The sets with the status in the `status` query parameter, the default view without one, or every set, and only the
// staff picks and the unlisted sets when their query parameters say so, or those of them that the search finds. Each
// status button and each toggle counts the sets it would show, with the search and the other filters as they are.
function SetsList() {
  const { sets, address, only, setStaffPicksOnly, setUnlistedOnly, sorting, list } = useSetList()
  const changes = useSetChanges()

  if (sets.kind === 'error') return <SetsFailure message={sets.message} />
  if (sets.kind === 'loading') return null

  const all = changes.current(sets.value.sets)
  const { found, listed } = list(all)
  const count = (status: SessionStatus | null, counted: Only) => withStatus(withOnly(found, counted), status).length
  let empty = 'Aucun set ne correspond à la recherche.'
  if (all.length === 0) empty = 'Aucun set.'
  else if (listed.length === 0 && withStatus(withOnly(all, only), address.status).length === 0)
    empty = TOGGLES.some((name) => only[name]) ? 'Aucun set ne correspond à ces filtres.' : 'Aucun set avec ce statut.'
  return (
    <>
      <div className="admin-filter-row">
        <StatusFilters
          all="tous"
          statuses={STATUSES}
          labels={SET_STATUS_PLURALS}
          status={address.status}
          count={(status) => count(status, only)}
          onChange={address.setStatus}
        />
        <ToggleButton pressed={only.staffPick} onToggle={setStaffPicksOnly}>
          ℗picks ({count(address.status, { ...only, staffPick: true })})
        </ToggleButton>
        <ToggleButton pressed={only.unlisted} onToggle={setUnlistedOnly}>
          unlistés ({count(address.status, { ...only, unlisted: true })})
        </ToggleButton>
      </div>
      <ErrorMessage error={errorAboveList(changes.error, listed)} />
      {listed.length === 0 ? (
        <p className="admin-placeholder">{empty}</p>
      ) : (
        <SetsAcrossSessions sets={listed} sorting={sorting} changes={changes} linkQuery={address.query} />
      )}
    </>
  )
}

// A set's page. It starts afresh for each set, rather than showing the last one while the next one loads.
export function SetPage() {
  const { id } = useParams() as { id: string }
  return <SetById key={id} id={id} />
}

function SetById({ id }: { id: string }) {
  const loaded = useApi('/api/admin/sets/{id}', { params: { path: { id } } })
  return (
    <>
      <SetPageLinks id={id} set={loaded} />
      {loaded.kind === 'error' && <ErrorMessage error={`Le set n'a pas pu être chargé : ${loaded.message}`} />}
      {loaded.kind === 'loaded' && <LoadedSet loaded={loaded.value.set} />}
    </>
  )
}

// Above a set's title: back to the list, then, when the address gives the list's status, précédente and suivante, which
// go through it, with the `set` as it was when its page opened (see "Going through a list" in
// docs/design/client/admin/layout.md).
function SetPageLinks({ id, set }: { id: string; set: Loaded<{ set: SetWithSession }> }) {
  const address = useSetsAddress()
  return (
    <div className="admin-page-links">
      <BackToSets to={address.listPath} />
      {address.given && set.kind !== 'error' && <SetListNavigation id={id} set={set.kind === 'loaded' ? set.value.set : undefined} />}
    </div>
  )
}

function SetListNavigation({ id, set }: { id: string; set: SetWithSession | undefined }) {
  const { sets, address, list } = useSetList()
  return (
    <ListPager
      id={id}
      listed={set && sets.kind === 'loaded' ? list(sets.value.sets, set).listed : undefined}
      failure={sets.kind === 'error' ? `La liste des sets n'a pas pu être chargée\u00a0: ${sets.message}` : undefined}
      path={(to) => setPath(to) + address.query}
    />
  )
}

// The one form open on a set's page, if any: the set's, the panel that moves it to another session, or the one that creates
// its live on YouTube.
type OpenForm = 'set' | 'move' | 'broadcast' | null

function LoadedSet({ loaded }: { loaded: SetWithSession }) {
  // The set as it was loaded, or as the last change left it.
  const [set, setSet] = useState(loaded)
  // Its session as the server answered the last change, which says when its sets then add up to more than it, until another
  // change is saved.
  const [answered, setAnswered] = useState<Session | null>(null)
  const showAnswered = (session: Session) => {
    setAnswered(session)
    setSet(setsWithSession(session).find((each) => each.id === loaded.id)!)
  }
  // The session it left once it's moved to another one, until another change is saved, or a form opens.
  const [left, setLeft] = useState<Session | null>(null)
  const [open, setOpen] = useState<OpenForm>(null)
  const [busy, setBusy] = useState(false)
  // Why its status couldn't be changed, why whether it's a staff pick, or unlisted, couldn't be, why its live couldn't be
  // created, or deleted, and why it couldn't be deleted itself.
  const [statusError, setStatusError] = useState<ReactNode>(null)
  const [staffPickError, setStaffPickError] = useState<ReactNode>(null)
  const [unlistedError, setUnlistedError] = useState<ReactNode>(null)
  const [youtubeError, setYoutubeError] = useState<ReactNode>(null)
  const [deleteError, setDeleteError] = useState<ReactNode>(null)
  const notTheirs = useNotTheirs()(set.session)
  // Only staff and admins choose the staff picks, whatever the session (see "Staff picks" in docs/design/server/sessions.md).
  const cantPick = useNotForResidents('choisir les ℗picks') ?? cantPickSet(set)
  const navigate = useNavigate()
  const address = useSetsAddress()
  // Each of "modifier" and "déplacer" gets the focus back once what it opened closes, saved or not.
  const { button: editButton, close: closeEdit } = useFocusBack(open === 'set', () => setOpen(null))
  const { button: moveButton, close: closeMove } = useFocusBack(open === 'move', () => setOpen(null))
  const params = { path: { id: set.id } }

  // Opening a form clears what the page said of the last change.
  const openForm = (form: OpenForm) => {
    setOpen(form)
    clearMessages()
  }
  const clearMessages = () => {
    setStatusError(null)
    setStaffPickError(null)
    setUnlistedError(null)
    setYoutubeError(null)
    setDeleteError(null)
    setLeft(null)
  }

  // Sends a change to the set with `send`, then shows the set as the server answers, or else, with `setError`, that it
  // couldn't be changed, as `what` says, and why.
  const change = async (
    send: () => Promise<{ ok: true; session: Session } | ({ ok: false } & Parameters<typeof failure>[1])>,
    setError: (error: ReactNode) => void,
    what: string,
  ) => {
    setBusy(true)
    clearMessages()
    const result = await send()
    setBusy(false)
    if (result.ok) showAnswered(result.session)
    else setError(failure(what, result))
  }

  const changeStatus = (status: SessionStatus) =>
    change(() => api.PUT('/api/admin/sets/{id}/status', { params, body: { status } }), setStatusError, "Le statut n'a pas pu être changé")

  const changeStaffPick = (staffPick: boolean) =>
    change(() => api.PUT('/api/admin/sets/{id}/staff-pick', { params, body: { staffPick } }), setStaffPickError, "Le ℗pick n'a pas pu être changé")

  const changeUnlisted = (unlisted: boolean) => {
    if (unlisted && !window.confirm(CONFIRM_UNLISTING)) return
    change(() => api.PUT('/api/admin/sets/{id}/unlisted', { params, body: { unlisted } }), setUnlistedError, "La visibilité sur le site n'a pas pu être changée")
  }

  // Creates or deletes the set's live with `send`, during which nothing else can change the set, then shows the set as the
  // server answers. When that fails, the set is loaded again, since it can have changed all the same, e.g. when the answer
  // was lost. Returns why it failed, with the set as it then shows, or null when it didn't.
  const changeBroadcast = async (send: () => Promise<{ ok: true; session: Session } | ({ ok: false } & CreationFailure)>) => {
    setBusy(true)
    clearMessages()
    const result = await send()
    const reloaded = result.ok ? null : await api.GET('/api/admin/sets/{id}', { params })
    setBusy(false)
    if (result.ok) {
      showAnswered(result.session)
      return null
    }
    const now = reloaded?.ok ? reloaded.set : set
    setSet(now)
    return { why: result, now }
  }

  // Creates the set's live, and returns why it couldn't be, for the panel to show, unless the panel closes, since the set has
  // a live, or a video.
  const createBroadcast = async (fields: BroadcastFields) => {
    const failed = await changeBroadcast(() => api.POST('/api/admin/sets/{id}/youtube-broadcast', { params, body: fields }))
    if (!failed) {
      setOpen(null)
      return null
    }
    const { why, now } = failed
    const error = <NotCreated result={why} />
    const shown = now.youtubeVideo ?? now.youtubeBroadcast
    if (shown) {
      setOpen(null)
      // YouTube can have another live than what the set has: after an error of the server's own, unless it's about that one,
      // or without an answer, when the set has a video, since a live is then taken for the one that was created.
      const another = why.status === undefined ? now.youtubeVideo !== null : why.status >= 500 && shown.id !== why.youtubeBroadcast?.id
      if (another) setYoutubeError(error)
    }
    return error
  }

  // Deletes the live `broadcastId`, which the page shows as the set's.
  const deleteBroadcast = async (broadcastId: string) => {
    if (!window.confirm(CONFIRM_DELETING_BROADCAST)) return
    const path = { id: set.id, broadcastId }
    const failed = await changeBroadcast(() => api.DELETE('/api/admin/sets/{id}/youtube-broadcast/{broadcastId}', { params: { path } }))
    if (!failed) return
    const { why, now } = failed
    if (now.youtubeBroadcast?.id === broadcastId) setYoutubeError(failure("Le direct n'a pas pu être supprimé", why))
    else if (now.youtubeBroadcast || now.youtubeVideo) setYoutubeError(SET_HAD_CHANGED)
  }

  const remove = async () => {
    if (!window.confirm(`Supprimer définitivement ce set (${setTitle(set)}) ?`)) return
    setBusy(true)
    clearMessages()
    const result = await api.DELETE('/api/admin/sets/{id}', { params })
    if (result.ok) {
      // To the list it was opened from, or else to its session's page, e.g. from there.
      navigate(address.given ? address.listPath : sessionPath(set.session))
    } else {
      setBusy(false)
      setDeleteError(failure("Le set n'a pas pu être supprimé", result))
    }
  }

  const name = setName(set, set.session)
  return (
    <>
      <h1>{setPageTitle(set, set.session)}</h1>
      <p className="admin-meta">{byWhom('Ajouté', set.createdBy, set.createdAt)}</p>
      {set.updatedBy && <p className="admin-meta">{byWhom('Modifié', set.updatedBy, set.updatedAt)}</p>}

      <h2>Statut</h2>
      <StatusButtons
        statuses={STATUSES}
        labels={SET_STATUS_LABELS}
        status={set.status}
        busy={busy}
        unavailable={(status) => notTheirs ?? (status === 'cancelled' ? liveInTheWay(set) : cantRestore(set))}
        onChange={changeStatus}
      />
      {set.statusUpdatedBy && <p className="admin-meta">{byWhom('Statut changé', set.statusUpdatedBy, set.statusUpdatedAt)}</p>}
      <ErrorMessage error={statusError} />
      <div className="admin-filters">
        <ToggleButton pressed={set.staffPick} busy={busy} unavailable={cantPick} onToggle={changeStaffPick}>
          ℗pick
        </ToggleButton>
      </div>
      {set.staffPickUpdatedBy && <p className="admin-meta">{byWhom('℗pick changé', set.staffPickUpdatedBy, set.staffPickUpdatedAt)}</p>}
      <ErrorMessage error={staffPickError} />
      <div className="admin-filters">
        <ToggleButton pressed={set.unlisted} busy={busy} unavailable={notTheirs} onToggle={changeUnlisted}>
          unlisté
        </ToggleButton>
      </div>
      {set.unlistedUpdatedBy && <p className="admin-meta">{byWhom('Visibilité sur le site changée', set.unlistedUpdatedBy, set.unlistedUpdatedAt)}</p>}
      <ErrorMessage error={unlistedError} />

      <h2>Session</h2>
      {/* What the page says of the last change comes first, so that the panel that moves the set is right under its
          button. */}
      {left && (
        <p className="admin-notice" role="status">
          Le set a été déplacé de la session <Link to={sessionPath(left)}>{sessionName(left)}</Link>.
        </p>
      )}
      {answered && <SetsTooLong sets={answered.sets} durationMinutes={answered.durationMinutes} session={answered} />}
      <p>
        <Link to={sessionPath(set.session)}>{sessionName(set.session)}</Link>{' '}
        <Button ref={moveButton} unavailable={notTheirs} busy={busy} onClick={() => openForm('move')}>
          déplacer
        </Button>
      </p>
      {open === 'move' && (
        <MoveSet
          set={set}
          onCancel={closeMove}
          onMoved={({ session, previousSession }) => {
            showAnswered(session)
            setLeft(previousSession)
            closeMove()
          }}
        />
      )}

      <h2>Set</h2>
      {open === 'set' ? (
        <SetEditForm
          set={set}
          onCancel={closeEdit}
          onSaved={(session) => {
            if (session) showAnswered(session)
            closeEdit()
          }}
        />
      ) : (
        <>
          <div className="admin-toolbar">
            <Button ref={editButton} unavailable={notTheirs} busy={busy} onClick={() => openForm('set')}>
              modifier
            </Button>
          </div>
          <SetRecord
            set={set}
            name={name}
            youtube={
              <SetYouTube
                set={set}
                open={open === 'broadcast'}
                onOpen={() => openForm('broadcast')}
                onClose={() => setOpen(null)}
                onCreate={createBroadcast}
                onDelete={deleteBroadcast}
                error={youtubeError}
                busy={busy}
                notTheirs={notTheirs}
              />
            }
          />
        </>
      )}

      <h2>Supprimer</h2>
      <p>{deleteText(set)}</p>
      <ErrorMessage error={deleteError} />
      <Button unavailable={notTheirs ?? liveInTheWay(set)} busy={busy} onClick={remove}>
        supprimer le set
      </Button>
    </>
  )
}

// The form of `set`, in place of its details, under the heading of its name, which saves what was changed in it (see
// `changedFields`). Once it's saved, its session as the server then has it, with the set, goes to `onSaved`, or null when
// nothing was changed, which only closes the form.
function SetEditForm({ set, onCancel, onSaved }: { set: SetWithSession; onCancel: () => void; onSaved: (session: Session | null) => void }) {
  // The set as it was when its form opened, when this mounted, which the form starts from, and compares with.
  const [opened] = useState(() => setFormValues(set))
  const form = (takeover: Loaded<TakeoverCollective> | null) => (
    <SetFormWithChoices
      title={setTitle(set)}
      initial={opened}
      takeover={takeover}
      setId={set.id}
      status={set.status}
      hasBroadcast={set.youtubeBroadcast !== null}
      submitLabel="enregistrer"
      onCancel={onCancel}
      onSubmit={async (fields) => {
        const changes = changedFields(fields, checkSet(opened).fields)
        if (!changes) {
          onSaved(null)
          return null
        }
        const result = await api.PATCH('/api/admin/sets/{id}', { params: { path: { id: set.id } }, body: changes })
        if (!result.ok) return failure("Le set n'a pas pu être enregistré", result)
        onSaved(result.session)
        return null
      }}
    />
  )
  const { takeover } = set.session
  return takeover ? <WithTakeover id={takeover.id}>{form}</WithTakeover> : form(null)
}

// A set's details, under its `name`, with what `youtube` shows of its video, or its live.
function SetRecord({ set, name, youtube }: { set: SetWithSession; name: string; youtube: ReactNode }) {
  // Each application, after its artist, in the order of the performers (see "Applications" in
  // docs/design/server/sessions.md).
  const applications = set.performers.flatMap((performer) =>
    performersApplications(set.applications, [performer]).map((application) => (
      <li key={application.id}>
        <Link to={applicationPath(application)}>
          {performer.name}, {receivedOn(application)}
        </Link>
      </li>
    )),
  )
  return (
    <dl className="admin-record" aria-label="Set">
      <dt>Durée</dt>
      <dd>{setDuration(set)}</dd>
      <dt>Artistes</dt>
      <dd>{set.performers.length > 0 ? <Performers performers={set.performers} /> : MISSING}</dd>
      <dt>Prestation</dt>
      <dd>{describePerformanceTypes(set) || MISSING}</dd>
      <dt>Genres</dt>
      <dd>{genreNames(set.genres)}</dd>
      <dt>SoundCloud</dt>
      <dd>
        {set.soundcloudTrack ? (
          <a href={set.soundcloudTrack.url} target="_blank" rel="noreferrer">
            {set.soundcloudTrack.url}
          </a>
        ) : (
          MISSING
        )}
      </dd>
      <dt>YouTube</dt>
      <dd>{youtube}</dd>
      <dt>Décalage de la vidéo</dt>
      <dd>{set.youtubeVideo ? <>{videoOffsetText(set.youtubeVideoOffsetMs) || '0'}&nbsp;s</> : MISSING}</dd>
      <dt>Pochette</dt>
      <dd>{set.cover ? <img className="admin-set-cover" src={set.cover} alt={`Pochette de ${name}`} /> : MISSING}</dd>
      <dt>Candidatures</dt>
      <dd>{applications.length > 0 ? <ul>{applications}</ul> : MISSING}</dd>
      <dt>Tracklist</dt>
      <dd>{set.tracklist.length > 0 ? <Tracks tracks={set.tracklist} /> : MISSING}</dd>
    </dl>
  )
}

// A set's tracks, one per line. With its role, since Safari doesn't read a list without markers as one.
const Tracks = ({ tracks }: { tracks: string[] }) => (
  <ul role="list" className="admin-tracklist">
    {tracks.map((track, i) => (
      <li key={i}>{track}</li>
    ))}
  </ul>
)

// What deleting a set deletes, and what stays of what it has: its artists and its applications.
function deleteText(set: SetWithSession): string {
  // What stays of `count` things, as `one` or `many` of them.
  const of = (count: number, one: string, many: string) => (count === 0 ? [] : [count === 1 ? one : many])
  const stay = [...of(set.performers.length, 'son artiste', 'ses artistes'), ...of(set.applications.length, 'sa candidature', 'ses candidatures')]
  const deleted = 'Le set sera supprimé pour de bon.'
  if (stay.length === 0) return deleted
  return `${deleted} ${capitalized(stay.join(' et '))} ${set.performers.length + set.applications.length > 1 ? 'restent' : 'reste'}.`
}
