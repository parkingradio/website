import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { CSSProperties } from 'react'
import { Placeholder } from '../cover'
import { quebecDay } from '../quebec-time'
import { usePicture } from '../video/picture-context'
import { formatPosition, setLabel, spokenPosition } from './archive-playback'
import type { ArchiveState } from './archive-playback'
import { PAUSE_ICON, PLAY_ICON } from './icons'
import { usePlayer } from './player-context'
import { described, formatSessionDate, isLive, videoOf } from './radio'
import { VolumeControl } from './volume-control'
import { Waveform } from './waveform'
import './player.css'

// The red dot, which only what's live has.
const LIVE_DOT = <span className="live-dot" aria-hidden="true" />

/**
 * The player's black bar, at the bottom of every page: a single row with the play/pause button, "rediffusion", the
 * artist, the event of a takeover, a waveform, the date, or while the radio waits, that it will be back, and the volume,
 * or during a live, "● live", its title and when it started (see described in radio.ts). While the radio is off air,
 * unless something is still playing, it only says "hors ondes", next to the play button, which can't be pressed, nor can
 * it during a live until YouTube's player has the live ready. Until what's on air is known, it's there, empty and hidden
 * from screen readers, so that nothing moves once it is. While the player holds a set from Archives, it shows that set
 * instead (see ArchiveBar).
 */
export function PlayerBar() {
  const { radio, playing, loading, waiting, current, archive, toggleRadio } = usePlayer()
  const { view } = usePicture()
  if (archive) return <ArchiveBar archive={archive} />
  if (!current && radio.kind === 'loading') return <section className="player" aria-label="lecteur" aria-hidden="true" />
  const shown = current && described(current)
  // A live only plays from the radio's picture, which a click can only start once its video is ready.
  const playable = current !== null && (playing !== null || !isLive(current) || view.readyVideo === videoOf(current))

  return (
    <section className={loading && playing ? 'player loading' : 'player'} aria-label="lecteur">
      <button
        type="button"
        className="player-play"
        aria-label={playing ? 'pause' : 'écouter la radio'}
        disabled={!playable}
        onClick={toggleRadio}
      >
        {playing ? PAUSE_ICON : PLAY_ICON}
      </button>
      <div className="player-now">
        <div className="player-info">
          <span className="player-label">
            {isLive(current) && LIVE_DOT}
            {shown?.label ?? 'hors ondes'}
          </span>
          {shown && (
            <>
              <p className="player-artist">{shown.name}</p>
              {shown.event && <span className="player-event">{shown.event}</span>}
            </>
          )}
        </div>
        {shown && (
          <>
            <Waveform trackId={shown.id} moving={playing !== null && !loading} />
            <span className={waiting ? 'player-meta waiting' : 'player-meta'}>
              {!waiting && shown.meta}
              {/* Always there, so that screen readers read what it says once it changes. */}
              <span role="status">{waiting && 'la radio reprendra dès que possible'}</span>
            </span>
          </>
        )}
      </div>
      {shown && <VolumeControl />}
    </section>
  )
}

// What the bar says when the set from Archives can't be played.
const FAILURES = { unplayable: 'ce set ne peut pas être joué', unavailable: 'ce set ne peut pas être joué pour le moment' }

// The bar while the player holds a set from Archives (see "The bar" in docs/design/client/player.md): the play/pause
// button, its cover, "archives" and its artist, its session and date, and its progress, or why it can't be played, then
// « écouter la radio », "soundcloud ↗", and the volume. Phones leave out its cover, its session and date, "soundcloud ↗"
// and the volume's slider (see player.css).
function ArchiveBar({ archive }: { archive: ArchiveState }) {
  const { toggleArchive } = usePlayer()
  const { set, playing, loading, durationS, failure } = archive
  const message = failure && FAILURES[failure]

  return (
    <section className={loading ? 'player archive loading' : 'player archive'} aria-label="lecteur">
      <button
        type="button"
        className="player-play"
        aria-label={setLabel(playing ? 'pause' : 'écouter', set.artist, set.start)}
        disabled={failure === 'unplayable'}
        onClick={toggleArchive}
      >
        {playing ? PAUSE_ICON : PLAY_ICON}
      </button>
      <span className="player-cover cover-box" aria-hidden="true">
        {set.cover ? <img src={set.cover} alt="" /> : <Placeholder />}
      </span>
      <div className="player-now">
        <div className="player-info">
          <span className="player-event">archives</span>
          <p className="player-artist">{set.artist}</p>
        </div>
        <p className="player-meta player-session">
          {set.session} · {formatSessionDate(quebecDay(set.start))}
        </p>
        {/* Always there, so that screen readers read what it says once it changes. */}
        <p className="player-failure" role="status">
          {message}
        </p>
        {!message && <ArchiveProgress durationS={durationS} />}
      </div>
      <RadioButton />
      <a className="player-link" href={set.url} target="_blank" rel="noreferrer" aria-label={setLabel('soundcloud', set.artist, set.start)}>
        soundcloud&nbsp;↗
      </a>
      <VolumeControl />
    </section>
  )
}

// How far the arrow keys move the set, in seconds.
const ARROW_STEP_S = 10

// The set's position, a progress bar that moves through it, and its length, once its stream has said it. The position is
// followed on its own, since it changes several times a second. While it's dragged, the bar shows where it's dragged to,
// and the set only moves there once it's let go of, or with each press of the arrow keys, which move it by 10 seconds
// from where it is.
function ArchiveProgress({ durationS }: { durationS: number | null }) {
  const { getPosition, subscribePosition, seek } = usePlayer()
  const position = useSyncExternalStore(subscribePosition, getPosition)
  const [dragged, setDragged] = useState<number | null>(null)
  const slider = useRef<HTMLInputElement>(null)
  const shown = dragged ?? position
  // Once it's let go of, the set moves where it was dragged to, if anywhere: browsers send no change event when it's let
  // go of where it was taken, e.g. with a finger, and it would then stay where it was dragged to, rather than follow the
  // set.
  const letGo = () => {
    if (dragged !== null) seek(dragged)
    setDragged(null)
  }

  // React's onChange is the input event, which comes with every move: the change event only comes once it's let go of.
  useEffect(() => {
    const input = slider.current!
    const moved = () => {
      seek(Number(input.value))
      setDragged(null)
    }
    input.addEventListener('change', moved)
    return () => input.removeEventListener('change', moved)
  }, [seek])

  const length = durationS ?? 0
  const value = Math.min(shown, length)
  return (
    <div className="player-progress">
      <span className="player-time">{formatPosition(shown)}</span>
      <input
        ref={slider}
        type="range"
        className="player-slider"
        aria-label="position"
        aria-valuetext={durationS === null ? undefined : `${spokenPosition(shown)} sur ${spokenPosition(durationS)}`}
        min={0}
        max={length}
        step={1}
        value={value}
        disabled={durationS === null}
        // The part of the track left of the thumb is drawn in full, the rest dimmed, as the volume's.
        style={{ '--level': `${length ? (value / length) * 100 : 0}%` } as CSSProperties}
        onChange={(event) => setDragged(Number(event.target.value))}
        onPointerUp={letGo}
        onPointerCancel={letGo}
        onBlur={letGo}
        onKeyDown={(event) => {
          const by = { ArrowRight: ARROW_STEP_S, ArrowUp: ARROW_STEP_S, ArrowLeft: -ARROW_STEP_S, ArrowDown: -ARROW_STEP_S }[event.key]
          if (by === undefined) return
          event.preventDefault()
          seek(getPosition() + by)
        }}
      />
      <span className="player-time">{durationS === null ? '' : formatPosition(durationS)}</span>
    </div>
  )
}

// « écouter la radio », which plays the radio in place of the set from Archives, only « radio » on narrow screens (see
// player.css), or during a live, "● live", which can only be pressed once the live is ready in YouTube's player, as the
// bar's play button. While the radio is off air, it's "hors ondes", which can't be pressed, nor can « écouter la radio »
// until the page knows what's on air.
function RadioButton() {
  const { radio, current, play } = usePlayer()
  const { view } = usePicture()
  const live = isLive(current)
  const ready = live ? view.readyVideo === videoOf(current) : radio.kind === 'on-air'
  // Its name for screen readers, where what it shows isn't enough, and what it shows.
  const [name, text] = live
    ? ['live : écouter le live', <>{LIVE_DOT}live</>]
    : radio.kind === 'off-air'
      ? [undefined, 'hors ondes']
      : ['écouter la radio', <><span className="player-radio-verb">écouter la </span>radio</>]
  return (
    <button type="button" className="player-radio" aria-label={name} disabled={!ready} onClick={play}>
      {text}
    </button>
  )
}
