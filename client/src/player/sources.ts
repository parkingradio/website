import { api } from '../api/client'
import type { Schema } from '../api/client'
import { onAirSet } from './radio'
import type { OnAir } from './radio'

// The rotations the player plays, which the `rotation-de-sets` feature flag chooses between (see
// docs/design/client/player.md): the playlist while it's off, and the rotation of sets once it's on.

// Where to stream a set from, until `expiresAt`, as either rotation gives it.
export type Stream = Schema<'RadioStream'>

// What the server says is on air: a set, or null when the radio is off air. Not ok when it can't say.
export type OnAirAnswer = { ok: true; onAir: OnAir | null } | { ok: false }

export type RadioSource = {
  // Whether what's on air takes over right away, as on the rotation of sets, rather than the set that plays going on
  // until it ends, as on the playlist.
  follows: boolean
  onAir(): Promise<OnAirAnswer>
  // Null when it can't be had.
  stream(id: string): Promise<Stream | null>
}

export const PLAYLIST: RadioSource = {
  follows: false,
  async onAir() {
    const result = await api.GET('/api/radio', { params: { query: { upcoming: '0' } } })
    return result.ok ? { ok: true, onAir: result.current } : { ok: false }
  },
  async stream(id) {
    const result = await api.GET('/api/radio/tracks/{id}/stream', { params: { path: { id } } })
    return result.ok ? result : null
  },
}

export const ROTATION_OF_SETS: RadioSource = {
  follows: true,
  async onAir() {
    const result = await api.GET('/api/on-air', { params: { query: { upcoming: '0' } } })
    return result.ok ? { ok: true, onAir: result.current && onAirSet(result.current) } : { ok: false }
  },
  async stream(id) {
    const result = await api.GET('/api/radio/sets/{id}/stream', { params: { path: { id } } })
    return result.ok ? result : null
  },
}
