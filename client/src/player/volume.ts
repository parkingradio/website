import { recall, remember } from '../remembered'

// The player's volume: a level from 0 to 1, and whether the sound is muted. The browser remembers it for the next visit.
export type Volume = { level: number; muted: boolean }

const STORAGE_KEY = 'parking-volume'
const FULL: Volume = { level: 1, muted: false }

/** The volume the browser remembered, or full volume. */
export function loadVolume(): Volume {
  const saved = recall(STORAGE_KEY, (saved) => {
    const { level, muted } = (saved ?? {}) as Partial<Volume>
    return typeof level === 'number' && level >= 0 && level <= 1 && typeof muted === 'boolean' ? { level, muted } : null
  })
  return saved ?? FULL
}

export function saveVolume(volume: Volume) {
  remember(STORAGE_KEY, volume)
}

/** Whether no sound comes out, which is also the case with the level at zero. */
export function isSilent({ level, muted }: Volume): boolean {
  return muted || level === 0
}

/** What the mute button does: mutes, or unmutes, at half volume if the level had been slid down to zero. */
export function toggledMute(volume: Volume): Volume {
  if (!isSilent(volume)) return { ...volume, muted: true }
  return { level: volume.level === 0 ? 0.5 : volume.level, muted: false }
}
