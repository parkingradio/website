import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { usePlayer } from '../player/player-context'
import { YouTubePicture } from './youtube-picture'
import './radio-picture.css'

/**
 * The radio's picture, on the home page (see "The radio's picture" in docs/design/client/home.md): the video of the set
 * the radio plays, where the radio is, which the radio is heard from while it's on, or else the set's cover, and the
 * button that turns it on and off. YouTubePicture (youtube-picture.ts) plays it in YouTube's player, which nothing is
 * ever drawn over: the cover takes its place instead.
 */
export function RadioPicture() {
  const { radio, current, picture: on, togglePicture, attachPicture } = usePlayer()
  const [picture] = useState(() => new YouTubePicture())
  const view = useSyncExternalStore(picture.subscribe, picture.getView)
  const box = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)

  useEffect(() => picture.connect(frame.current!, box.current!, attachPicture(picture)), [picture, attachPicture])

  const video = current?.track.video ?? null
  return (
    <div className="youtube">
      <div ref={box} className="youtube-player">
        {/* YouTube's player goes in it (see YouTubePicture), which React leaves to it. */}
        <div ref={frame} className="youtube-frame" hidden={!view.player} />
        {!view.player && radio.kind === 'off-air' && !current && <div className="youtube-offline">hors ondes</div>}
        {!view.player && current && (
          <div className={on ? 'youtube-cover' : 'youtube-cover playable'} onClick={on ? undefined : togglePicture}>
            {video && <img src={`https://i.ytimg.com/vi/${video.id}/maxresdefault.jpg`} alt="" />}
            {!on && (
              <div className="youtube-cover-button">
                <svg width="18" height="20" viewBox="0 0 10 12" fill="none" aria-hidden="true">
                  <path d="M1 1l8 5-8 5V1z" fill="#fff" />
                </svg>
              </div>
            )}
          </div>
        )}
      </div>
      {current && (
        <div className="youtube-bar">
          {view.waiting && <p className="youtube-hint">Écouter le stream.</p>}
          <button type="button" className="youtube-toggle" onClick={togglePicture}>
            {on ? "masquer l'image" : "voir l'image"}
          </button>
        </div>
      )}
    </div>
  )
}
