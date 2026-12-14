import { Fragment } from 'react'
import type { ReactElement } from 'react'
import { Link } from 'react-router'
import { performersApplications, setsMinutes } from '../../session-fields'
import type { Session, SetValues, StudioSet } from '../../session-fields'
import { MISSING, applicationPath, describePerformanceTypes, entryPath, formatDuration, genreNames, receivedOn, sessionName, setDuration } from './describe'
import { sessionPath } from './session-errors'

// What the lists of sets show, their rows and what they say of the sets together, on a session's page, in a new
// session's form, in the section of sets, and in the radio's rotation.

// What a link opens, with `newTab`: the page it links to, in a new tab, e.g. so that a form that isn't saved isn't left.
const inNewTab = (newTab: boolean) => (newTab ? { target: '_blank', rel: 'noreferrer' } : {})

// A set's "Durée", "Artistes", "Prestation", "Genres" and "Liens", as cells of its row (see "A session's page" in
// docs/design/client/admin/sessions.md). With `newTab`, its links open in a new tab. Its duration never breaks across
// lines, unless `durationWraps`, e.g. "à déterminer" in a list with more columns, so that it fits.
export function SetCells({ set, newTab = false, durationWraps = false }: { set: SetValues; newTab?: boolean; durationWraps?: boolean }) {
  return (
    <>
      <td className={durationWraps ? undefined : 'admin-day'}>{setDuration(set)}</td>
      <td>{set.performers.length > 0 ? <Performers performers={set.performers} newTab={newTab} /> : MISSING}</td>
      <td>{describePerformanceTypes(set)}</td>
      <td>{genreNames(set.genres)}</td>
      <td>
        <SetLinks set={set} newTab={newTab} />
      </td>
    </>
  )
}

// Performers, each linking to their page, separated by commas.
export function Performers({ performers, newTab = false }: { performers: StudioSet['performers']; newTab?: boolean }) {
  return joined(
    performers.map((performer) => (
      <Link key={performer.id} to={entryPath('artist', performer.id)} {...inNewTab(newTab)}>
        {performer.name}
      </Link>
    )),
    ', ',
  )
}

// `elements`, each with its key, separated by `separator`.
const joined = (elements: ReactElement[], separator: string) =>
  elements.map((element, i) => (
    <Fragment key={element.key}>
      {i > 0 && separator}
      {element}
    </Fragment>
  ))

// A set's links, by the names of their sites, each leading to it, then those of the applications it comes from, in the
// order of its performers, each leading to its page: "Candidature" for a single one, which screen readers name by when
// it was received, or else each named after its artist, on a line of its own, which only wraps before the artist's
// name, and which screen readers follow with when it was received.
function SetLinks({
  set,
  newTab = false,
}: {
  set: Pick<SetValues, 'performers' | 'applications' | 'soundcloudTrack' | 'youtubeVideo'>
  newTab?: boolean
}) {
  const links = [
    { name: 'SoundCloud', link: set.soundcloudTrack },
    { name: 'YouTube', link: set.youtubeVideo },
  ]
    .filter((link) => link.link)
    .map(({ name, link }) => (
      <a key={name} href={link!.url} target="_blank" rel="noreferrer">
        {name}
      </a>
    ))
  const several = set.applications.length > 1
  // Each one's artist is one of the performers (see "Applications" in docs/design/server/sessions.md).
  const applications = set.performers.flatMap((performer) =>
    performersApplications(set.applications, [performer]).map((application) => {
      const label = several ? `Candidature de ${performer.name}, ${receivedOn(application)}` : `Candidature ${receivedOn(application)}`
      return (
        <Link key={application.id} to={applicationPath(application)} aria-label={label} {...inNewTab(newTab)}>
          {several ? (
            <>
              Candidature de <span className="admin-set-application-artist">{performer.name}</span>
            </>
          ) : (
            'Candidature'
          )}
        </Link>
      )
    }),
  )
  if (!several) return joined([...links, ...applications], ' · ')
  return (
    <>
      {joined(links, ' · ')}
      {applications.map((link) => (
        <span key={link.key} className="admin-set-application-line">
          {link}
        </span>
      ))}
    </>
  )
}

// What the sets of a session that lasts `durationMinutes` say when they add up to more than it, as a warning, e.g. « ⚠
// Les sets durent 4 h 58, plus que la session (1 h). », or nothing, which is also the case while the session's duration
// isn't known. Outside the session's page, it names the `session`, linking to it, e.g. « ⚠ Les sets de HAUTE RIVE
// TAKEOVER, sam. 14 nov. 2026 durent 4 h 58, plus que la session (4 h). ».
export function SetsTooLong({
  sets,
  durationMinutes,
  session,
}: {
  sets: Pick<StudioSet, 'durationMinutes'>[]
  durationMinutes: number | null
  session?: Pick<Session, 'id' | 'title' | 'start'>
}) {
  const minutes = setsMinutes(sets)
  if (durationMinutes === null || minutes <= durationMinutes) return null
  return (
    <p className="admin-notice admin-warning" role="status">
      {/* With U+FE0E, so that phones don't draw it as a colored emoji. */}
      {'\u26a0\ufe0e'} Les sets{session && <> de <Link to={sessionPath(session)}>{sessionName(session)}</Link></>} durent {formatDuration(minutes)}, plus
      que la session ({formatDuration(durationMinutes)}).
    </p>
  )
}

// A set's cover, small, in 16:9, or a plain box of the same size when it has none, so that the rows of a list line up,
// with a "℗" in its corner for a staff pick. It's decorative, since what's around it names the set, and says it's a
// staff pick. The "℗" is drawn, rather than written, since fonts that lack it, like the site's, fall back to one that
// draws it small and raised, like a superscript.
export function SetCover({ cover, staffPick = false }: { cover: string | null; staffPick?: boolean }) {
  // Lazily, since the lists can be long, and the covers are YouTube's large size.
  const image = cover ? <img className="admin-cover" src={cover} alt="" loading="lazy" /> : <span className="admin-cover" />
  if (!staffPick) return image
  return (
    <span className="admin-cover-frame">
      {image}
      <svg className="admin-staff-pick-badge" viewBox="0 0 11 11" aria-hidden="true">
        <circle cx="5.5" cy="5.5" r="4" />
        <path d="M4.25 7.75v-4.5h1.25a1.25 1.25 0 0 1 0 2.5h-1.25" />
      </svg>
    </span>
  )
}
