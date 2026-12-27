import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { usePlayer } from '../player/player-context'
import type { FloatingPosition } from './floating-position'
import { PictureWindow } from './picture-window'
import { YouTubeArchiveVideo } from './youtube-archive-video'

/**
 * The video of the set from Archives that the player holds, while it's open, which always floats (see "The video of a set
 * from Archives" in docs/design/client/player.md). While none is, its window waits unseen, with YouTube's player, once it's
 * made (see `YouTubeArchiveVideo.prepare`).
 */
export function ArchiveVideoWindow({ position, onPosition }: { position: FloatingPosition; onPosition: (position: FloatingPosition) => void }) {
  const { attachArchiveVideo, closeArchiveVideo } = usePlayer()
  const [video] = useState(() => new YouTubeArchiveVideo())
  const shown = useSyncExternalStore(video.subscribe, video.getShown)
  const container = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const detach = attachArchiveVideo(video)
    const disconnect = video.connect(frame.current!)
    return () => {
      disconnect()
      detach()
    }
  }, [video, attachArchiveVideo])

  return (
    <PictureWindow
      container={container}
      frame={frame}
      shown={shown}
      place="floating"
      label="vidéo du set"
      closeLabel="fermer la vidéo"
      onClose={closeArchiveVideo}
      position={position}
      onPosition={onPosition}
    />
  )
}
