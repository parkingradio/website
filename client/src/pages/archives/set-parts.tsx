import { Placeholder } from '../../cover'
import { genreName } from '../../artist-profile'
import type { GenreId } from '../../artist-profile'
import { DayOfMonth } from '../../list-page'
import { archivedSet } from '../../player/archive-playback'
import { PAUSE_ICON, PLAY_ICON } from '../../player/icons'
import { useArchivePlayer } from '../../player/player-context'
import { setArtist, setEvent } from '../../player/radio'
import { dateOf, linkLabel } from './sets'
import type { PublicSet } from './sets'
import './set-parts.css'

// What Archives shows of each set wherever it is (see "A set" in docs/design/client/archives.md): its line in the list,
// its card in the grid and in ℗picks, which the home page has too, and what they share.

// The genres selected in the filters, which each set's genres select or unselect.
export type GenreFilter = { selected: ReadonlySet<GenreId>; toggle: (genre: GenreId) => void }

// What the player does with the set: whether it can be played, i.e. it has a track on SoundCloud, and its button can be
// pressed, unless the player was told it can't be played at all, whether the player holds it, and whether it plays, and
// what plays or pauses it, the set's ▶, as screen readers name it, e.g. "écouter : Talia, vendredi 13 novembre 2026".
function usePlayback(set: PublicSet) {
  const { held, playing, unplayable, playArchive } = useArchivePlayer()
  const isHeld = held === set.id
  const isPlaying = isHeld && playing
  return {
    playable: set.soundcloudTrack !== null,
    usable: !unplayable.has(set.id),
    held: isHeld,
    playing: isPlaying,
    label: linkLabel(isPlaying ? 'pause' : 'écouter', set),
    toggle: () => playArchive(archivedSet(set)),
  }
}

type Playback = ReturnType<typeof usePlayback>

// The set's ▶, in the list, which plays it, or pauses it while it plays.
function PlayButton({ playback }: { playback: Playback }) {
  return (
    <button type="button" className="play" aria-label={playback.label} disabled={!playback.usable} onClick={playback.toggle}>
      {playback.playing ? PAUSE_ICON : PLAY_ICON}
    </button>
  )
}

// The set's cover, or the placeholder. For a set that can be played, on cards, it's the set's ▶, with ▶ over it; in the
// list, where the set has its own ▶, a click on it does the same, without screen readers or the keyboard reaching it. It's
// only a picture otherwise, which screen readers skip.
function SetCover({ set, playback, button }: { set: PublicSet; playback: Playback; button: boolean }) {
  const image = set.cover ? <img src={set.cover} alt="" loading="lazy" /> : <Placeholder />
  const { playable, usable, held, playing, label, toggle } = playback
  const className = !playable || (!button && !usable) ? 'cover cover-box' : held ? 'cover cover-box playable held' : 'cover cover-box playable'
  if (!playable || !button) {
    return (
      <span className={className} aria-hidden="true" onClick={playable && usable ? toggle : undefined}>
        {image}
      </span>
    )
  }
  return (
    <button type="button" className={className} aria-label={label} disabled={!usable} onClick={toggle}>
      {image}
      <span className="cover-play">{playing ? PAUSE_ICON : PLAY_ICON}</span>
    </button>
  )
}

// The set's artist, after a small equalizer while the player holds it, which moves while it plays.
function Artist({ set, playback }: { set: PublicSet; playback: Playback }) {
  return (
    <span className="artist">
      {playback.held && (
        <span className={playback.playing ? 'equalizer playing' : 'equalizer'} aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
      )}
      {setArtist(set)}
    </span>
  )
}

// The set's event, for a takeover, and its genres, each a button that selects it in the filters, or unselects it, or only
// a tag without filters.
function Tags({ set, genres }: { set: PublicSet; genres?: GenreFilter }) {
  const event = setEvent(set)
  return (
    <span className="tags">
      {event && <span className="tag">{event}</span>}
      {set.genres.map((genre) =>
        genres ? (
          <button key={genre} type="button" className="genre" aria-pressed={genres.selected.has(genre)} onClick={() => genres.toggle(genre)}>
            {genreName(genre)}
          </button>
        ) : (
          <span key={genre} className="genre">
            {genreName(genre)}
          </span>
        ),
      )}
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
  const playback = usePlayback(set)
  return (
    <li className={playback.held ? 'archived-set set held' : 'archived-set set'}>
      <span className="date">{firstOfDay && <DayOfMonth instant={set.session.start} />}</span>
      {playback.playable ? <PlayButton playback={playback} /> : <span className="play" />}
      <SetCover set={set} playback={playback} button={false} />
      <Artist set={set} playback={playback} />
      <Tags set={set} genres={genres} />
      <span className="links">
        <SoundcloudLink set={set} />
      </span>
    </li>
  )
}

// The set's card, in ℗picks, with its whole date, e.g. "19 avril 2026", or in the grid, under its month, with its day.
// Its cover is its ▶. On the home page, which has no filters, there are no `genres`.
export function SetCard({ set, genres, pick = false }: { set: PublicSet; genres?: GenreFilter; pick?: boolean }) {
  const playback = usePlayback(set)
  return (
    <li className="archived-set card">
      <SetCover set={set} playback={playback} button />
      <Artist set={set} playback={playback} />
      <span className="date">{pick ? <time dateTime={set.session.start}>{dateOf(set)}</time> : <DayOfMonth instant={set.session.start} />}</span>
      <Tags set={set} genres={genres} />
    </li>
  )
}
