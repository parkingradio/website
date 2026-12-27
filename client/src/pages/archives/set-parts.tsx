import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { Placeholder } from '../../cover'
import { genreName } from '../../artist-profile'
import type { GenreId } from '../../artist-profile'
import { DayOfMonth } from '../../list-page'
import { archivedSet } from '../../player/archive-playback'
import { PAUSE_ICON, PLAY_ICON, VIDEO_ICON } from '../../player/icons'
import { useArchivePlayer } from '../../player/player-context'
import { setArtist, setEvent } from '../../player/radio'
import { dateOf, linkLabel } from './sets'
import type { PublicSet } from './sets'
import '../../scroll-fades.css'
import './set-parts.css'

// What Archives shows of each set wherever it is (see "A set" in docs/design/client/archives.md): its line in the list,
// its card in the grid and in ℗picks, which the home page has too, and what they share.

// The genres selected in the filters, which each set's genres select or unselect.
export type GenreFilter = { selected: ReadonlySet<GenreId>; toggle: (genre: GenreId) => void }

// What a button of the set does: its name for screen readers, e.g. "écouter : Talia, vendredi 13 novembre 2026", its icon,
// whether it can be pressed, and what a click on it does.
type Action = { label: string; icon: ReactNode; usable: boolean; toggle: () => void }

// What the player does with the set: whether it can be played, i.e. it has a track on SoundCloud, whether the player holds
// it, and whether it plays, and what plays or pauses it: its ▶, unless the player was told that its track can't be played
// at all, and its video isn't open, and its cover, which plays it with its video, or as ▶ does when it has none.
function usePlayback(set: PublicSet) {
  const { held, playing, video, unplayable, playArchive, playArchiveVideo } = useArchivePlayer()
  const isHeld = held === set.id
  const isPlaying = isHeld && playing
  const videoOpen = isHeld && video
  const videoPlays = videoOpen && playing
  const play: Action = {
    label: linkLabel(isPlaying ? 'pause' : 'écouter', set),
    icon: isPlaying ? PAUSE_ICON : PLAY_ICON,
    usable: videoOpen || !unplayable.has(set.id),
    toggle: () => playArchive(archivedSet(set)),
  }
  const playVideo: Action | null = set.youtubeVideo && {
    label: linkLabel(videoPlays ? 'mettre la vidéo en pause' : 'voir la vidéo', set),
    icon: videoPlays ? PAUSE_ICON : VIDEO_ICON,
    usable: true,
    toggle: () => playArchiveVideo(archivedSet(set)),
  }
  return { playable: set.soundcloudTrack !== null, held: isHeld, playing: isPlaying, play, playVideo }
}

type Playback = ReturnType<typeof usePlayback>

// The set's ▶, in the list, which plays it, or pauses it while it plays.
function PlayButton({ action: { label, icon, usable, toggle } }: { action: Action }) {
  return (
    <button type="button" className="play" aria-label={label} disabled={!usable} onClick={toggle}>
      {icon}
    </button>
  )
}

// The set's cover, or the placeholder. For a set that can be played, it's a button, with its icon over it, which plays it
// with its video, or without one, on cards, is the set's ▶; in the list, where a set has its own ▶, a click on a cover
// without a video does the same, without screen readers or the keyboard reaching it. It's only a picture otherwise, which
// screen readers skip.
function SetCover({ set, playback, card }: { set: PublicSet; playback: Playback; card: boolean }) {
  const image = set.cover ? <img src={set.cover} alt="" loading="lazy" /> : <Placeholder />
  const { playable, held, play, playVideo } = playback
  const { label, icon, usable, toggle } = playVideo ?? play
  if (!playable || (!playVideo && !card)) {
    const clickable = playable && usable
    return (
      <span className={clickable ? 'cover cover-box playable' : 'cover cover-box'} aria-hidden="true" onClick={clickable ? toggle : undefined}>
        {image}
      </span>
    )
  }
  return (
    <button type="button" className={held ? 'cover cover-box playable held' : 'cover cover-box playable'} aria-label={label} disabled={!usable} onClick={toggle}>
      {image}
      <span className="cover-play">{icon}</span>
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

// "soundcloud ↗", in the list, for a set that has a track.
function SoundcloudLink({ set }: { set: PublicSet }) {
  if (!set.soundcloudTrack) return null
  return (
    <a className="soundcloud" href={set.soundcloudTrack.url} target="_blank" rel="noreferrer" aria-label={linkLabel('soundcloud', set)}>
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
      {playback.playable ? <PlayButton action={playback.play} /> : <span className="play" />}
      <SetCover set={set} playback={playback} card={false} />
      <Artist set={set} playback={playback} />
      <Tags set={set} genres={genres} />
      <span className="links">
        <SoundcloudLink set={set} />
      </span>
    </li>
  )
}

// The set's card, in ℗picks, with its whole date, e.g. "19 avril 2026", or in the grid, under its month, with its day.
// Its cover is its only play button. On the home page, which has no filters, there are no `genres`.
export function SetCard({ set, genres, pick = false }: { set: PublicSet; genres?: GenreFilter; pick?: boolean }) {
  const playback = usePlayback(set)
  return (
    <li className="archived-set card">
      <SetCover set={set} playback={playback} card />
      <Artist set={set} playback={playback} />
      <span className="date">{pick ? <time dateTime={set.session.start}>{dateOf(set)}</time> : <DayOfMonth instant={set.session.start} />}</span>
      <Tags set={set} genres={genres} />
    </li>
  )
}

// Has what the videos of `sets`, which the page shows, take from YouTube loaded, if any of them can be played, so that a
// click on a cover can open one at once. It shows nothing: on its own, it's all that follows the player, not the page.
export function PreparedVideos({ sets }: { sets: PublicSet[] }) {
  const { prepareArchiveVideos } = useArchivePlayer()
  const some = sets.some((set) => set.soundcloudTrack && set.youtubeVideo)
  useEffect(() => {
    if (some) prepareArchiveVideos()
  }, [some, prepareArchiveVideos])
  return null
}
