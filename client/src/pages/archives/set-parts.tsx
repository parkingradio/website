import { Placeholder } from '../../cover'
import { genreName } from '../../artist-profile'
import type { GenreId } from '../../artist-profile'
import { DayOfMonth } from '../../list-page'
import { setArtist, setEvent } from '../../player/radio'
import { dateOf, linkLabel } from './sets'
import type { PublicSet } from './sets'

// What Archives shows of each set wherever it is (see "A set" in docs/design/client/archives.md): its line in the list,
// its card in the grid and in ℗picks, and what they share.

// The genres selected in the filters, which each set's genres select or unselect.
export type GenreFilter = { selected: ReadonlySet<GenreId>; toggle: (genre: GenreId) => void }

// The set's cover, a link to its video, or the placeholder, which is only a link when the set has a video, and which screen
// readers skip otherwise.
function SetCover({ set }: { set: PublicSet }) {
  if (!set.youtubeVideo) {
    return (
      <span className="cover cover-box" aria-hidden="true">
        <Placeholder />
      </span>
    )
  }
  return (
    <a className="cover cover-box" href={set.youtubeVideo.url} target="_blank" rel="noreferrer" aria-label={linkLabel('youtube', set)}>
      {set.cover ? <img src={set.cover} alt="" loading="lazy" /> : <Placeholder />}
    </a>
  )
}

// The set's event, for a takeover, and its genres, each a button that selects it in the filters, or unselects it.
function Tags({ set, genres }: { set: PublicSet; genres: GenreFilter }) {
  const event = setEvent(set)
  return (
    <span className="tags">
      {event && <span className="tag">{event}</span>}
      {set.genres.map((genre) => (
        <button key={genre} type="button" className="genre" aria-pressed={genres.selected.has(genre)} onClick={() => genres.toggle(genre)}>
          {genreName(genre)}
        </button>
      ))}
    </span>
  )
}

// "soundcloud ↗", in the list, for a set whose track's link isn't private.
function SoundcloudLink({ set }: { set: PublicSet }) {
  const url = set.soundcloudTrack?.url
  if (!url) return null
  return (
    <a className="soundcloud" href={url} target="_blank" rel="noreferrer" aria-label={linkLabel('soundcloud', set)}>
      soundcloud&nbsp;↗
    </a>
  )
}

// The set's line in the list, with its date on the first line of its day.
export function SetLine({ set, firstOfDay, genres }: { set: PublicSet; firstOfDay: boolean; genres: GenreFilter }) {
  return (
    <li className="set">
      <span className="date">{firstOfDay && <DayOfMonth instant={set.session.start} />}</span>
      <SetCover set={set} />
      <span className="artist">{setArtist(set)}</span>
      <Tags set={set} genres={genres} />
      <span className="links">
        <SoundcloudLink set={set} />
      </span>
    </li>
  )
}

// The set's card, in ℗picks, with its whole date, e.g. "19 avril 2026", or in the grid, under its month, with its day.
// Its cover is its only link.
export function SetCard({ set, genres, pick = false }: { set: PublicSet; genres: GenreFilter; pick?: boolean }) {
  return (
    <li className="card">
      <SetCover set={set} />
      <span className="artist">{setArtist(set)}</span>
      <span className="date">{pick ? <time dateTime={set.session.start}>{dateOf(set)}</time> : <DayOfMonth instant={set.session.start} />}</span>
      <Tags set={set} genres={genres} />
    </li>
  )
}
