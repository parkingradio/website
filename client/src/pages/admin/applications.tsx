import { Fragment, useId, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { api } from '../../api/client'
import { useApi } from '../../api/use-api'
import type { Loaded } from '../../api/use-api'
import { APPLICATION_STATUSES, NOTES_MAX_LENGTH, checkApplication, isDecision, pickableDecisions, statusSession } from '../../application-fields'
import type { Application, ApplicationDecision, ApplicationStatus } from '../../application-fields'
import type { Artist } from '../../artist-profile'
import type { Collective } from '../../collective-profile'
import { ApplicationForm } from './application-form'
import { ApplicationWishes } from './application-wishes'
import { changedFields } from './checked-form'
import {
  KIND_LABELS,
  LISTED_DATES,
  SESSION_STATUS_LABELS,
  SET_STATUS_LABELS,
  STATUS_LABELS,
  STATUS_PLURALS,
  applicationOwner,
  applicationPath,
  artistEntry,
  byWhom,
  collectiveEntry,
  comparePlaces,
  dateFormat,
  describePerformanceTypes,
  entryPath,
  formatDay,
  formatShortDay,
  genreNames,
  place,
  receivedOn,
  sessionName,
} from './describe'
import type { Entry, EntryKind, Owner } from './describe'
import { FormActions } from './fields'
import { ApplicationsFailure, ArtistDetails, ArtistsFailure, CollectiveDetails, CollectivesFailure } from './profile-details'
import { sessionPath } from './session-errors'
import { ApplicationSessions, ApplicationSets } from './sessions'
import { useFocusBack } from './use-form-opened-by'
import { compareText, listedWith, search, useListAddress, useSearchQuery, useSort } from './list'
import type { SortColumn, Sorting } from './list'
import { ListPager, SearchField, SortHeader, StatusButtons, StatusFilters, StatusSelect } from './list-controls'
import { Button } from './button'
import { useNotForResidents } from './logged-in'

// The applications section: every application, each one's page, where its status is changed and it's changed or
// deleted, and creating one by hand, e.g. to bring in one that came through the original Google Form.

function BackToApplications({ to = '/admin/candidatures' }: { to?: string }) {
  return (
    <Link to={to} className="admin-back">
      ← candidatures
    </Link>
  )
}

// Who applications are for, artists and collectives, by the address of their page, which tells them apart.
type Owners = Map<string, Entry>

// Without the `artists`, which couldn't be loaded, the collectives' genres are unknown.
function owners(artists: Artist[] | null, collectives: Collective[]): Owners {
  const byId = artists && new Map(artists.map((artist) => [artist.id, artist]))
  const entries = [...(artists ?? []).map(artistEntry), ...collectives.map((collective) => collectiveEntry(collective, byId))]
  return new Map(entries.map((entry) => [entryPath(entry.kind, entry.id), entry]))
}

function ownerOf(application: Application, owners: Owners): Entry | undefined {
  const { kind, id } = applicationOwner(application)
  return owners.get(entryPath(kind, id))
}

// What's shown in place of the name of who an application is for, when it isn't known.
const unknownOwner = (kind: EntryKind) => `${KIND_LABELS[kind]} inconnu`

// An application as it's named among others, e.g. "Candidature de Aurore, reçue le 28 mars 2026", since an artist can have
// several.
function applicationName(application: Application, owner: Entry | undefined): string {
  const name = owner?.name ?? unknownOwner(applicationOwner(application).kind)
  return `Candidature de ${name}, ${receivedOn(application)}`
}

// What the list of applications opens on.
const DEFAULT_STATUS: ApplicationStatus = 'new'

// Those still to go through, where the oldest come first, rather than the most recently received.
const OLDEST_FIRST: (ApplicationStatus | null)[] = [DEFAULT_STATUS, 'accepted']

// Why `application` can't be given `status`, or null when it can (see `pickableDecisions`), about its sets, or its
// sessions for a collective's.
function unpickable(application: Application, status: ApplicationStatus): string | null {
  if (isDecision(status) && pickableDecisions(application).includes(status)) return null
  const sessions = applicationOwner(application).kind === 'collective'
  const { planned, done, cancelled } = sessions ? SESSION_STATUS_LABELS : SET_STATUS_LABELS
  const [them, one, ofThem, none] = sessions ? ['sessions', 'une de ses sessions', "l'une d'elles", 'aucune'] : ['sets', 'un de ses sets', "l'un d'eux", 'aucun']
  if (status === 'planned') return `Une candidature est planifiée quand ${one} est ${planned}.`
  if (status === 'done') return `Une candidature est jouée quand ${one} a été ${done}, et qu'${none} n'est ${planned}.`
  if (!isDecision(application.status)) return `Son statut vient de ses ${them} tant que ${ofThem} est ${planned} ou ${done}.`
  return `Elle reste retenue tant qu'elle a des ${them}, même ${cancelled}s.`
}

// The columns the list of applications can be sorted by, where statuses are in the order applications usually go through
// them.
type ApplicationColumn = 'received' | 'artist' | 'city' | 'dates' | 'status'

function applicationColumns(owners: Owners, status: ApplicationStatus | null): Record<ApplicationColumn, SortColumn<Application>> {
  const name = (application: Application) => ownerOf(application, owners)?.name ?? ''
  // An unknown artist or collective has no city or country, like one whose place is left out.
  const placeOf = (application: Application) => ownerOf(application, owners) ?? { city: '', country: '' }
  return {
    received: { compare: (a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt), descendingFirst: !OLDEST_FIRST.includes(status) },
    artist: { compare: (a, b) => compareText(name(a), name(b)) },
    city: { compare: (a, b) => comparePlaces(placeOf(a), placeOf(b)) },
    // By the first day the artist would like to play.
    dates: { compare: (a, b) => a.dates[0].localeCompare(b.dates[0]) },
    status: { compare: (a, b) => APPLICATION_STATUSES.indexOf(a.status) - APPLICATION_STATUSES.indexOf(b.status) },
  }
}

// The status of `application`, linking to the page of the session it comes from, if any (see `statusSession`, and
// "Candidatures" in docs/design/client/admin/candidatures.md).
function StatusOf({ application }: { application: Application }) {
  const label = STATUS_LABELS[application.status]
  const session = statusSession(application)
  if (!session) return label
  return (
    <Link to={sessionPath(session)} aria-label={`${label} : ${sessionName(session)}`}>
      {label}
    </Link>
  )
}

// Applications, as listed in this section, or on an artist's or a collective's page, under the heading whose id is
// `labelledBy`, where `owners` is left out since they're all theirs, and so are the columns about them. The columns sort
// the list when there's `sorting`, and the statuses that team members decide are dropdowns that change them when
// there's `decide`, while those that sets and sessions give link to where they come from (see `StatusOf`). The links to
// the applications' pages keep `linkQuery`, the list they go through, if any.
export function ApplicationsTable({
  applications,
  owners,
  sorting,
  decide,
  linkQuery = '',
  labelledBy,
}: {
  applications: Application[]
  owners?: Owners
  sorting?: Sorting<ApplicationColumn>
  decide?: (application: Application, decision: ApplicationDecision) => Promise<void>
  linkQuery?: string
  labelledBy?: string
}) {
  const header = (column: ApplicationColumn, label: string) =>
    sorting ? (
      <SortHeader column={column} sorting={sorting}>
        {label}
      </SortHeader>
    ) : (
      <th>{label}</th>
    )
  return (
    <table className="admin-table" aria-labelledby={labelledBy}>
      <thead>
        <tr>
          {header('received', 'Reçue le')}
          {owners && (
            <>
              {header('artist', 'Artiste')}
              {header('city', 'Ville')}
              <th>Genres</th>
            </>
          )}
          {header('dates', 'Dates')}
          <th>Prestations</th>
          {header('status', 'Statut')}
        </tr>
      </thead>
      <tbody>
        {applications.map((application) => {
          const more = application.dates.length - LISTED_DATES
          // Unknown when the artists or the collectives couldn't be loaded, which leaves their place and genres blank
          // rather than left out, like a collective's genres when only the artists couldn't be.
          const owner = owners && ownerOf(application, owners)
          return (
            <tr key={application.id} className={`admin-status-${application.status}`}>
              <td>
                <Link to={applicationPath(application) + linkQuery}>{dateFormat.format(new Date(application.receivedAt))}</Link>
              </td>
              {owners && (
                <>
                  <td>
                    <OwnerName application={application} owner={owner} />
                  </td>
                  <td>{owner && place(owner)}</td>
                  <td>{owner?.genres && genreNames(owner.genres)}</td>
                </>
              )}
              <td>
                {application.dates.slice(0, LISTED_DATES).map((day, i) => (
                  <Fragment key={day}>
                    {i > 0 && ', '}
                    <span className="admin-day">{formatShortDay(day)}</span>
                  </Fragment>
                ))}
                {more > 0 && ` (+${more})`}
              </td>
              <td>{describePerformanceTypes(application)}</td>
              <td className="admin-status">
                {decide && isDecision(application.status) ? (
                  <StatusSelect
                    label={`Statut : ${applicationName(application, owner)}`}
                    statuses={pickableDecisions(application)}
                    labels={STATUS_LABELS}
                    status={application.status}
                    onChange={(decision) => decide(application, decision)}
                  />
                ) : (
                  <StatusOf application={application} />
                )}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

// Who an application is for, linking to their page, followed by "(collectif)" for a collective.
function OwnerName({ application, owner }: { application: Application; owner: Entry | undefined }) {
  if (!owner) {
    const { kind, id } = applicationOwner(application)
    return <Link to={entryPath(kind, id)}>{unknownOwner(kind)}</Link>
  }
  return (
    <>
      <Link to={entryPath(owner.kind, owner.id)}>{owner.name}</Link>
      {owner.kind === 'collective' && ` (${KIND_LABELS.collective})`}
    </>
  )
}

// The applications of an artist or a collective, on their page, with a link to `newPath`, which creates another one.
export function OwnApplications({ applications, newPath }: { applications: Loaded<{ applications: Application[] }>; newPath: string }) {
  const headingId = useId()
  return (
    <>
      <h2 id={headingId}>Candidatures</h2>
      <div className="admin-toolbar">
        <Link to={newPath} className="admin-button">
          nouvelle candidature
        </Link>
      </div>
      {applications.kind === 'error' && <ApplicationsFailure message={applications.message} />}
      {applications.kind === 'loaded' &&
        (applications.value.applications.length === 0 ? (
          <p className="admin-placeholder">Aucune candidature.</p>
        ) : (
          <ApplicationsTable applications={applications.value.applications} labelledBy={headingId} />
        ))}
    </>
  )
}

// Every application.
export function ApplicationsPage() {
  const { query, setQuery } = useSearchQuery()
  return (
    <>
      <h1>Candidatures</h1>
      <div className="admin-toolbar">
        <Link to="/admin/candidatures/nouvelle" className="admin-button">
          nouvelle candidature
        </Link>
        <SearchField query={query} onChange={setQuery} />
      </div>
      <ApplicationsList />
    </>
  )
}

// What an application is searched by, besides its artist or collective (see `Entry`): its performance types, details,
// and the days the artist would like to play, written out, e.g. "jeudi 10 décembre 2026", so that "décembre" or "jeudi"
// finds them.
function applicationSearchFields(application: Application): string[] {
  return [describePerformanceTypes(application), application.details, ...application.dates.map(formatDay)].filter(Boolean)
}

// The list of applications as the address says (see `useListAddress`).
const useApplicationsAddress = () => useListAddress('/admin/candidatures', APPLICATION_STATUSES, DEFAULT_STATUS)

// The applications, and who they're for, to list them as the address says, which the list and the applications' pages
// share: `inView` tells whether an application has the status listed, `sorting` is the list's order, and `list` gives
// those of `all` that the search finds, and those of them that the list shows, in its order, with `kept` among them (see
// `listedWith`).
function useApplicationList() {
  const applications = useApi('/api/admin/applications')
  const artists = useApi('/api/admin/artists')
  const collectives = useApi('/api/admin/collectives')
  // Without the artists or the collectives, the applications are still listed, without their names, places and genres.
  const byKey = owners(
    artists.kind === 'loaded' ? artists.value.artists : null,
    collectives.kind === 'loaded' ? collectives.value.collectives : [],
  )
  const { query } = useSearchQuery()
  const address = useApplicationsAddress()
  const sorting = useSort(applicationColumns(byKey, address.status), 'received')
  const inView = (application: Application) => address.status === null || application.status === address.status
  return {
    applications,
    artists,
    collectives,
    byKey,
    address,
    sorting,
    inView,
    list(all: Application[], kept?: Application) {
      const found = search(all, query, (application) => [...(ownerOf(application, byKey)?.searchFields ?? []), ...applicationSearchFields(application)])
      return { found, listed: listedWith(all, new Set(found.filter(inView)), sorting.sorted, kept) }
    },
  }
}

// The applications with the status in the `status` query parameter, the default view without one, or every application,
// or those of them that the search finds. The status's buttons count the applications the search finds.
function ApplicationsList() {
  const { applications, artists, collectives, byKey, address, sorting, inView, list } = useApplicationList()
  // The applications as the changes of their status left them, which replace the ones loaded.
  const [changed, setChanged] = useState<Record<string, Application>>({})
  const [statusError, setStatusError] = useState<string | null>(null)

  if (applications.kind === 'error') {
    return (
      <p className="admin-error" role="alert">
        Les candidatures n'ont pas pu être chargées&nbsp;: {applications.message}
      </p>
    )
  }
  if (applications.kind === 'loading' || artists.kind === 'loading' || collectives.kind === 'loading') return null

  const all = applications.value.applications.map((application) => changed[application.id] ?? application)
  const { found, listed } = list(all)

  const decide = async (application: Application, decision: ApplicationDecision) => {
    setStatusError(null)
    const result = await api.PUT('/api/admin/applications/{id}/decision', { params: { path: { id: application.id } }, body: { decision } })
    if (result.ok) setChanged((changed) => ({ ...changed, [application.id]: result.application }))
    else setStatusError(`Le statut de «\u00a0${applicationName(application, ownerOf(application, byKey))}\u00a0» n'a pas pu être changé : ${result.error}`)
  }

  return (
    <>
      <StatusFilters
        all="toutes"
        statuses={APPLICATION_STATUSES}
        labels={STATUS_PLURALS}
        status={address.status}
        count={(status) => (status ? found.filter((application) => application.status === status).length : found.length)}
        onChange={address.setStatus}
      />
      {artists.kind === 'error' && <ArtistsFailure message={artists.message} />}
      {collectives.kind === 'error' && <CollectivesFailure message={collectives.message} />}
      {statusError && (
        <p className="admin-error" role="alert">
          {statusError}
        </p>
      )}
      {listed.length === 0 ? (
        <p className="admin-placeholder">
          {all.length === 0
            ? 'Aucune candidature.'
            : all.filter(inView).length === 0
              ? 'Aucune candidature avec ce statut.'
              : 'Aucune candidature ne correspond à la recherche.'}
        </p>
      ) : (
        <ApplicationsTable applications={listed} owners={byKey} sorting={sorting} decide={decide} linkQuery={address.query} />
      )}
    </>
  )
}

// An application's page. It starts afresh for each application, rather than showing the last one while the next one
// loads.
export function ApplicationPage() {
  const { id } = useParams() as { id: string }
  return <ApplicationById key={id} id={id} />
}

function ApplicationById({ id }: { id: string }) {
  const loaded = useApi('/api/admin/applications/{id}', { params: { path: { id } } })
  return (
    <>
      <ApplicationLinks id={id} application={loaded} />
      <ApplicationContent loaded={loaded} />
    </>
  )
}

function ApplicationContent({ loaded }: { loaded: Loaded<{ application: Application }> }) {
  if (loaded.kind === 'loading') return null
  if (loaded.kind === 'error') {
    return (
      <p className="admin-error" role="alert">
        La candidature n'a pas pu être chargée&nbsp;: {loaded.message}
      </p>
    )
  }
  const application = loaded.value.application
  const owner = applicationOwner(application)
  return owner.kind === 'collective' ? (
    <CollectiveApplication loaded={application} collectiveId={owner.id} />
  ) : (
    <ArtistApplication loaded={application} artistId={owner.id} />
  )
}

// An artist's application, with who the artist is.
function ArtistApplication({ loaded, artistId }: { loaded: Application; artistId: string }) {
  const artist = useApi('/api/admin/artists/{id}', { params: { path: { id: artistId } } })
  return (
    <LoadedApplication
      loaded={loaded}
      name={artist.kind === 'loaded' ? artist.value.artist.name : null}
      stays="L'artiste reste."
      owner={
        <>
          <h2>Artiste</h2>
          {artist.kind === 'error' && (
            <p className="admin-error" role="alert">
              L'artiste n'a pas pu être chargé&nbsp;: {artist.message}
            </p>
          )}
          {artist.kind === 'loaded' && <ArtistDetails artist={artist.value.artist} named />}
        </>
      }
    />
  )
}

// A collective's application, with what the collective is, and its artists, for its genres.
function CollectiveApplication({ loaded, collectiveId }: { loaded: Application; collectiveId: string }) {
  const collective = useApi('/api/admin/collectives/{id}', { params: { path: { id: collectiveId } } })
  const members = useApi('/api/admin/artists', { params: { query: { collective: collectiveId } } })
  return (
    <LoadedApplication
      loaded={loaded}
      name={collective.kind === 'loaded' ? collective.value.collective.name : null}
      stays="Le collectif reste."
      owner={
        <>
          <h2>Collectif</h2>
          {collective.kind === 'error' && (
            <p className="admin-error" role="alert">
              Le collectif n'a pas pu être chargé&nbsp;: {collective.message}
            </p>
          )}
          {members.kind === 'error' && <ArtistsFailure message={members.message} />}
          {collective.kind === 'loaded' && members.kind !== 'loading' && (
            <CollectiveDetails collective={collective.value.collective} members={members.kind === 'loaded' ? members.value.artists : null} named />
          )}
        </>
      }
    />
  )
}

// Above an application's title: back to the list, then précédente and suivante, which go through it, with the
// `application` as it was when its page opened. When the address gives the list's status, as the list's links do, the
// list is the one it was opened from, as it was, which then loads along with the application. Otherwise, e.g. from an
// artist's page, the link leads to the list's default view, and there's no list to go through.
function ApplicationLinks({ id, application }: { id: string; application: Loaded<{ application: Application }> }) {
  const address = useApplicationsAddress()
  return (
    <div className="admin-page-links">
      <BackToApplications to={address.listPath} />
      {address.given && application.kind !== 'error' && (
        <ListNavigation id={id} application={application.kind === 'loaded' ? application.value.application : undefined} />
      )}
    </div>
  )
}

// Précédente and suivante, and where `application` is in the list, as it was when its page opened, once it's loaded. It
// keeps its place in the list even when it wouldn't be listed, e.g. once its status changed and the page was loaded again,
// so that going back to it doesn't lose it.
function ListNavigation({ id, application }: { id: string; application: Application | undefined }) {
  const { applications, artists, collectives, address, list } = useApplicationList()
  const failed = [applications, artists, collectives].find((each) => each.kind === 'error')
  const loaded = application && applications.kind === 'loaded' && artists.kind === 'loaded' && collectives.kind === 'loaded'
  return (
    <ListPager
      id={id}
      listed={loaded ? list(applications.value.applications, application).listed : undefined}
      failure={failed && `La liste des candidatures n'a pas pu être chargée\u00a0: ${failed.message}`}
      path={(to) => applicationPath(to) + address.query}
    />
  )
}

// An application, with `owner`, the section about who it's for, whose `name` is null until it's known, and who `stays` once
// it's deleted.
function LoadedApplication({ loaded, name, owner, stays }: { loaded: Application; name: string | null; owner: ReactNode; stays: string }) {
  // The application as the last change left it, which replaces the one loaded, and as the last change of its notes left
  // it, which is where they're shown from. The notes and the rest are saved on their own, and can be at the same time,
  // e.g. a status while the notes are saved: so a response that arrives last doesn't put back what the other one changed.
  const [application, setApplication] = useState(loaded)
  const [noted, setNoted] = useState(loaded)
  // The application as it was when its form opened, which the form starts from, and compares with (see `changedFields`).
  const [opened, setOpened] = useState(loaded)
  // The one form open on the page, if any, the notes' or the application's: opening one closes the other, losing what
  // wasn't saved, and what goes wrong if it was being saved.
  const [open, setOpen] = useState<'notes' | 'application' | null>(null)
  // Closes `form` once it's saved or cancelled, unless the other one opened meanwhile.
  const close = (form: 'notes' | 'application') => setOpen((open) => (open === form ? null : open))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const navigate = useNavigate()
  const cantDelete = useNotForResidents('supprimer une candidature')
  const address = useApplicationsAddress()
  const params = { path: { id: application.id } }

  const decide = async (decision: ApplicationDecision) => {
    setBusy(true)
    setError(null)
    const result = await api.PUT('/api/admin/applications/{id}/decision', { params, body: { decision } })
    setBusy(false)
    if (result.ok) setApplication(result.application)
    else setError(`Le statut n'a pas pu être changé : ${result.error}`)
  }

  const remove = async () => {
    if (!window.confirm(`Supprimer définitivement cette candidature${name ? ` de ${name}` : ''} ?`)) return
    setBusy(true)
    setError(null)
    const result = await api.DELETE('/api/admin/applications/{id}', { params })
    if (result.ok) {
      navigate(address.listPath)
    } else {
      setBusy(false)
      setError(`La candidature n'a pas pu être supprimée : ${result.error}`)
    }
  }

  return (
    <>
      <h1>{name ? `Candidature de ${name}` : 'Candidature'}</h1>
      {/* Unless it was received the day it was created, e.g. if it was sent through the form. */}
      {dateFormat.format(new Date(application.receivedAt)) !== dateFormat.format(new Date(application.createdAt)) && (
        <p className="admin-meta">Reçue le {dateFormat.format(new Date(application.receivedAt))}.</p>
      )}
      <p className="admin-meta">
        {byWhom('Créée', application.createdBy, application.createdAt) ??
          `Envoyée par le formulaire «\u00a0appliquer\u00a0» le ${dateFormat.format(new Date(application.createdAt))}.`}
      </p>
      {application.updatedBy && <p className="admin-meta">{byWhom('Modifiée', application.updatedBy, application.updatedAt)}</p>}

      <h2>Statut</h2>
      <StatusButtons
        statuses={APPLICATION_STATUSES}
        labels={STATUS_LABELS}
        status={application.status}
        busy={busy}
        unavailable={(status) => unpickable(application, status)}
        onChange={(status) => isDecision(status) && decide(status)}
      />
      {/* Who decided, which doesn't show while its sets or sessions decide its status. */}
      {application.decisionUpdatedBy && isDecision(application.status) && (
        <p className="admin-meta">{byWhom('Changé', application.decisionUpdatedBy, application.decisionUpdatedAt)}</p>
      )}
      <ApplicationNotes
        application={noted}
        open={open === 'notes'}
        onOpen={() => setOpen('notes')}
        onSaved={setNoted}
        onClose={() => close('notes')}
      />
      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}

      {owner}

      <h2>Candidature</h2>
      {open === 'application' ? (
        <ApplicationForm
          application={opened}
          submitLabel="enregistrer"
          onCancel={() => close('application')}
          onSubmit={async (fields) => {
            const changes = changedFields(fields, checkApplication(opened).application)
            if (changes) {
              const result = await api.PATCH('/api/admin/applications/{id}', { params, body: changes })
              if (!result.ok) return `La candidature n'a pas pu être enregistrée : ${result.error}`
              setApplication(result.application)
            }
            close('application')
            return null
          }}
        />
      ) : (
        <>
          <div className="admin-toolbar">
            <button
              type="button"
              onClick={() => {
                setOpened(application)
                setOpen('application')
              }}
            >
              modifier
            </button>
          </div>
          <dl className="admin-record">
            <ApplicationWishes application={application} />
            <dt>Type de prestation</dt>
            <dd>{describePerformanceTypes(application) || '—'}</dd>
            <dt>Questions ou détails</dt>
            <dd className="admin-text">{application.details || '—'}</dd>
          </dl>
        </>
      )}

      {application.collectiveId === null ? (
        <ApplicationSets application={application} onLinked={setApplication} />
      ) : (
        <ApplicationSessions application={application} onLinked={setApplication} />
      )}

      <h2>Supprimer</h2>
      <p>
        La candidature sera supprimée pour de bon. {stays}
        {application.sets.length > 0 && ' Les sets associés restent.'}
        {application.sessions.length > 0 && ' Les sessions associées restent.'}
      </p>
      <Button unavailable={cantDelete} onClick={remove} busy={busy}>
        supprimer la candidature
      </Button>
    </>
  )
}

// What team members note about `application`, for each other, under its status, in a light frame, and who last changed
// them, with « modifier » next to that, or only « ajouter une note » when there are none: either changes them in a
// field in the frame, while it's `open`, and `onSaved` gets the application as they're saved.
function ApplicationNotes({
  application,
  open,
  onOpen,
  onSaved,
  onClose,
}: {
  application: Application
  open: boolean
  onOpen: () => void
  onSaved: (saved: Application) => void
  onClose: () => void
}) {
  // The focus goes back to whichever button is shown once the field is saved or cancelled, « ajouter une note » becoming
  // « modifier » once there are notes, or the other way around, but not when the application's form closes it.
  const { button, close } = useFocusBack(open, onClose)
  // What's typed in the field, while it's open.
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const edit = () => {
    setDraft(application.notes)
    setError(null)
    onOpen()
  }
  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (draft === application.notes) return close()
    setBusy(true)
    setError(null)
    const result = await api.PUT('/api/admin/applications/{id}/notes', { params: { path: { id: application.id } }, body: { notes: draft } })
    setBusy(false)
    if (!result.ok) return setError(`Les notes n'ont pas pu être enregistrées : ${result.error}`)
    onSaved(result.application)
    close()
  }

  if (open) {
    return (
      <div className="admin-notes">
        <form className="admin-form admin-form-wide" onSubmit={save}>
          <textarea value={draft} rows={5} maxLength={NOTES_MAX_LENGTH} aria-label="Notes" ref={focusAtEnd} onChange={(event) => setDraft(event.target.value)} />
          <FormActions error={error} busy={busy} submitLabel="enregistrer" onCancel={close} />
        </form>
      </div>
    )
  }
  if (!application.notes) {
    return (
      <p className="admin-meta admin-notes-add">
        <button type="button" ref={button} onClick={edit}>
          ajouter une note
        </button>
      </p>
    )
  }
  return (
    <div className="admin-notes">
      <p className="admin-text">{application.notes}</p>
      <p className="admin-meta">
        {byWhom('Notes modifiées', application.notesUpdatedBy, application.notesUpdatedAt)}{' '}
        <button type="button" ref={button} aria-label="modifier les notes" onClick={edit}>
          modifier
        </button>
      </p>
    </div>
  )
}

// Gives `field` the focus, with the cursor at the end of its text, placed first so that browsers scroll the field to
// it. It's module-level so that, as a ref, it isn't called again on each render, moving the cursor back to the end.
function focusAtEnd(field: HTMLTextAreaElement | null) {
  if (!field) return
  field.setSelectionRange(field.value.length, field.value.length)
  field.focus()
}

// Creating an application, for the artist in the `artist` query parameter, or the collective in `collective`, at first,
// if any.
export function NewApplicationPage() {
  const artists = useApi('/api/admin/artists')
  const collectives = useApi('/api/admin/collectives')
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const initialArtist = searchParams.get('artist')
  const initialCollective = searchParams.get('collective')

  let content
  if (artists.kind === 'loading' || collectives.kind === 'loading') {
    content = null
  } else if (artists.kind === 'error' || collectives.kind === 'error') {
    content = (
      <>
        {artists.kind === 'error' && <ArtistsFailure message={artists.message} />}
        {collectives.kind === 'error' && <CollectivesFailure message={collectives.message} />}
      </>
    )
  } else if (artists.value.artists.length === 0 && collectives.value.collectives.length === 0) {
    content = (
      <p className="admin-placeholder">
        Une candidature est celle d'un artiste ou d'un collectif&nbsp;: ajoutez d'abord{' '}
        <Link to="/admin/artistes/nouveau">l'artiste</Link> ou <Link to="/admin/artistes/collectifs/nouveau">le collectif</Link>.
      </p>
    )
  } else {
    const initial: Owner | null =
      initialArtist !== null ? { kind: 'artist', id: initialArtist } : initialCollective !== null ? { kind: 'collective', id: initialCollective } : null
    content = (
      <ApplicationForm
        owners={{ artists: artists.value.artists, collectives: collectives.value.collectives, initial }}
        submitLabel="créer la candidature"
        onSubmit={async (fields, owner) => {
          const body = { ...fields, ...(owner.kind === 'artist' ? { artistId: owner.id } : { collectiveId: owner.id }) }
          const result = await api.POST('/api/admin/applications', { body })
          if (!result.ok) return `La candidature n'a pas pu être créée : ${result.error}`
          navigate(applicationPath(result.application))
          return null
        }}
      />
    )
  }

  return (
    <>
      <BackToApplications />
      <h1>Nouvelle candidature</h1>
      {content}
    </>
  )
}
