import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { PlayerContext } from './player-context'
import type { Player } from './player-context'
import { RadioPlayer, shown } from './radio-player'

/**
 * The audio player shared by every page: it's mounted once, above the pages, so that it keeps playing from one page to
 * the next. It plays the radio's rotation of sets, or the live.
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
      pause: player.pause,
      setLevel: player.setLevel,
      toggleMute: player.toggleMute,
      showPicture: player.showPicture,
      startMuted: player.startMuted,
      forgoMutedStart: player.forgoMutedStart,
      attachPicture: player.attachPicture,
    }),
    [state, player],
  )

  return <PlayerContext value={value}>{children}</PlayerContext>
}
