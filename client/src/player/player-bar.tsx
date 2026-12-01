import { usePicture } from '../video/picture-context'
import { usePlayer } from './player-context'
import { described, isLive, videoOf } from './radio'
import { VolumeControl } from './volume-control'
import { Waveform } from './waveform'
import './player.css'

const PLAY_ICON = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M7 4v16l13-8z" fill="currentColor" />
  </svg>
)
const PAUSE_ICON = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M6 4h4v16H6zM14 4h4v16h-4z" fill="currentColor" />
  </svg>
)

/**
 * The player's black bar, at the bottom of every page: a single row with the play/pause button, "● rediffusion", the
 * artist, the event of a takeover, a waveform, the date, and the volume, or during a live, "● en ondes", its title and
 * when it started (see described in radio.ts). While the radio is off air, unless something is still playing, it only
 * says "● hors ondes", next to the play button, which can't be pressed, nor can it during a live until YouTube's player
 * has the live ready. Until what's on air is known, it's there, empty and hidden from screen readers, so that nothing
 * moves once it is.
 */
export function PlayerBar() {
  const { radio, playing, loading, current, toggleRadio } = usePlayer()
  const { view } = usePicture()
  if (!current && radio.kind === 'loading') return <section className="player" aria-label="lecteur" aria-hidden="true" />
  const shown = current && described(current)
  const state = !shown ? 'off-air' : loading && playing ? 'loading' : null
  // A live only plays from the radio's picture, which a click can only start once its video is ready.
  const playable = current !== null && (playing !== null || !isLive(current) || view.readyVideo === videoOf(current))

  return (
    <section className={state ? `player ${state}` : 'player'} aria-label="lecteur">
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
            <span className="on-air-dot" aria-hidden="true" />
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
            <span className="player-meta">{shown.meta}</span>
          </>
        )}
      </div>
      {shown && <VolumeControl />}
    </section>
  )
}
