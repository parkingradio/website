import { createContext, use } from 'react'
import type { Programme } from './radio'
import type { PlayerState, RadioPlayer } from './radio-player'

// The audio player shared by every page (see PlayerProvider in player.tsx). This lives in its own file because a module
// exporting both a component and a hook breaks Fast Refresh.
export type Player = PlayerState &
  Pick<
    RadioPlayer,
    | 'toggleRadio'
    | 'play'
    | 'pause'
    | 'setLevel'
    | 'toggleMute'
    | 'showPicture'
    | 'startMuted'
    | 'forgoMutedStart'
    | 'attachPicture'
    | 'toggleArchive'
    | 'attachArchiveVideo'
    | 'closeArchiveVideo'
    | 'seek'
    | 'getPosition'
    | 'subscribePosition'
  > & {
    // What the player shows: what's playing, or else what's on air, a set or the live. Null while the radio is off air and
    // nothing plays.
    current: Programme | null
  }

export const PlayerContext = createContext<Player | null>(null)

export function usePlayer(): Player {
  const player = use(PlayerContext)
  if (!player) throw new Error('usePlayer must be used inside a PlayerProvider')
  return player
}

// What Archives and ℗picks need of the player for each of their sets: the set from Archives it holds, if any, whether it
// plays, whether its video is open, the sets whose tracks can't be played, and what plays one, without or with its video.
// It's apart from the rest, so that the sets are only rendered again as it changes, rather than e.g. as the volume does.
export type ArchivePlayer = { held: string | null; playing: boolean; video: boolean; unplayable: ReadonlySet<string> } & Pick<
  RadioPlayer,
  'playArchive' | 'playArchiveVideo' | 'prepareArchiveVideos'
>

export const ArchivePlayerContext = createContext<ArchivePlayer | null>(null)

export function useArchivePlayer(): ArchivePlayer {
  const player = use(ArchivePlayerContext)
  if (!player) throw new Error('useArchivePlayer must be used inside a PlayerProvider')
  return player
}
