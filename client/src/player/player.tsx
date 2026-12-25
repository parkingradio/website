import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { ArchivePlayerContext, PlayerContext } from './player-context'
import type { ArchivePlayer, Player } from './player-context'
import { RadioPlayer, shown } from './radio-player'

/**
 * The audio player shared by every page: it's mounted once, above the pages, so that it keeps playing from one page to
 * the next. It plays the radio's rotation of sets, or the live, or a set from Archives on its own.
 */
export function PlayerProvider({ children }: { children: ReactNode }) {
  const [player] = useState(() => new RadioPlayer())
  const state = useSyncExternalStore(player.subscribe, player.getState)

  useEffect(() => player.connect(), [player])

  const value = useMemo<Player>(
    () => ({
      ...state,
      current: shown(state),
      toggleRadio: player.toggleRadio,
      play: player.play,
      pause: player.pause,
      setLevel: player.setLevel,
      toggleMute: player.toggleMute,
      showPicture: player.showPicture,
      startMuted: player.startMuted,
      forgoMutedStart: player.forgoMutedStart,
      attachPicture: player.attachPicture,
      toggleArchive: player.toggleArchive,
      attachArchiveVideo: player.attachArchiveVideo,
      closeArchiveVideo: player.closeArchiveVideo,
      seek: player.seek,
      getPosition: player.getPosition,
      subscribePosition: player.subscribePosition,
    }),
    [state, player],
  )

  const held = state.archive?.set.id ?? null
  const playing = state.archive?.playing ?? false
  const video = state.archive?.video ?? false
  const { unplayable } = state
  const archivePlayer = useMemo<ArchivePlayer>(() => {
    const { playArchive, playArchiveVideo, prepareArchiveVideos } = player
    return { held, playing, video, unplayable, playArchive, playArchiveVideo, prepareArchiveVideos }
  }, [held, playing, video, unplayable, player])

  return (
    <PlayerContext value={value}>
      <ArchivePlayerContext value={archivePlayer}>{children}</ArchivePlayerContext>
    </PlayerContext>
  )
}
