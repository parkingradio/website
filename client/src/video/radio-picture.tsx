import { usePlayer } from '../player/player-context'
import { usePicture } from './picture-context'
import './radio-picture.css'

/**
 * The radio's picture's box, on the home page (see "The radio's picture" in docs/design/client/home.md): YouTube's
 * player, which every page shares, is laid over it while it's shown there (see PictureProvider). Otherwise, the box shows
 * the set's cover, which turns the picture on, while it's off, once YouTube's player can start its video at once.
 */
export function RadioPicture() {
  const { radio, current, picture: on, showPicture } = usePlayer()
  const { view, docked, dock } = usePicture()

  const video = current?.track.video ?? null
  const cover = video && <img src={`https://i.ytimg.com/vi/${video.id}/maxresdefault.jpg`} alt="" />
  const playable = !on && video !== null && view.readyVideo === video.id
  return (
    <div className="youtube">
      <div ref={dock} className="youtube-player">
        {!docked && radio.kind === 'off-air' && !current && <div className="youtube-offline">hors ondes</div>}
        {!docked && current && !playable && <div className="youtube-cover">{cover}</div>}
        {!docked && current && playable && (
          <button type="button" className="youtube-cover playable" aria-label="voir l'image" onClick={showPicture}>
            {cover}
            <div className="youtube-cover-button">
              <svg width="18" height="20" viewBox="0 0 10 12" fill="none" aria-hidden="true">
                <path d="M1 1l8 5-8 5V1z" fill="#fff" />
              </svg>
            </div>
          </button>
        )}
      </div>
    </div>
  )
}
