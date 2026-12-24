import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { usePlayer } from '../player/player-context'
import type { FloatingPosition } from './floating-position'
import { PictureWindow } from './picture-window'
import { YouTubeArchiveVideo } from './youtube-archive-video'

/**
 * The video of the set from Archives that the player holds, while it's open, which always floats (see "The video of a set
 * from Archives" in docs/design/client/player.md). Its window is only there once a video was first opened: it then waits
 * unseen, with YouTube's player, for the next one.
 */
export function ArchiveVideoWindow({ position, onPosition }: { position: FloatingPosition; onPosition: (position: FloatingPosition) => void }) {
  const { attachArchiveVideo, closeArchiveVideo } = usePlayer()
  const [video] = useState(() => new YouTubeArchiveVideo())
  const shown = useSyncExternalStore(video.subscribe, video.getShown)
  const container = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const detach = attachArchiveVideo(video)
    // YouTube's player has to be made in the click itself, in the window, which is rendered right then.
    const disconnect = video.connect(() => {
      flushSync(() => {})
      return frame.current!
    })
    return () => {
      disconnect()
      detach()
    }
  }, [video, attachArchiveVideo])

  if (shown === null) return null
  return (
    <PictureWindow
      container={container}
      frame={frame}
      shown={shown}
      docked={false}
      parked={shown ? null : 'floating'}
      label="vidéo du set"
      closeLabel="fermer la vidéo"
      onClose={closeArchiveVideo}
      position={position}
      onPosition={onPosition}
    />
  )
}
