import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { useFeature } from '../config-context'
import { PlayerContext } from './player-context'
import type { Player } from './player-context'
import { RadioPlayer } from './radio-player'
import { PLAYLIST, ROTATION_OF_SETS } from './sources'

/**
 * The audio player shared by every page: it's mounted once, above the pages, so that it keeps playing from one page to
 * the next. It plays the playlist, or the rotation of sets while the `rotation-de-sets` feature flag is on, and asks
 * nothing until it knows whether it is.
 */
export function PlayerProvider({ children }: { children: ReactNode }) {
  const [player] = useState(() => new RadioPlayer())
  const state = useSyncExternalStore(player.subscribe, player.getState)
  const sets = useFeature('rotation-de-sets')

  useEffect(() => (sets === undefined ? undefined : player.connect(sets ? ROTATION_OF_SETS : PLAYLIST)), [sets, player])

  const value = useMemo<Player>(
    () => ({
      ...state,
      current: state.playing ?? (state.radio.kind === 'on-air' ? state.radio.onAir : null),
      toggleRadio: player.toggleRadio,
      pause: player.pause,
      setLevel: player.setLevel,
      toggleMute: player.toggleMute,
    }),
    [state, player],
  )

  return <PlayerContext value={value}>{children}</PlayerContext>
}
