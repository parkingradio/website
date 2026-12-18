import { vi } from 'vitest'

// What the player's tests share: stand-ins for hls.js and for the system's media controls.

/**
 * A stand-in for hls.js, for browsers that don't play HLS themselves, which a test has the player use with
 *
 *     vi.mock('hls.js/light', async () => ({ default: (await import('./test-player')).FakeHls }))
 *
 * The instances the player creates are kept in `hlsInstances`, newest last.
 */
export class FakeHls {
  static Events = { ERROR: 'hlsError' }
  source: string | null = null
  media: HTMLMediaElement | null = null
  destroyed = false
  readonly config: { startPosition: number }
  private onError: ((event: string, data: { fatal: boolean }) => void) | null = null

  constructor(config: { startPosition: number }) {
    this.config = config
    hlsInstances.push(this)
  }

  on(_event: string, handler: (event: string, data: { fatal: boolean }) => void) {
    this.onError = handler
  }

  loadSource(url: string) {
    this.source = url
  }

  attachMedia(media: HTMLMediaElement) {
    this.media = media
  }

  destroy() {
    this.destroyed = true
  }

  // Reports a fatal error, like hls.js does when the stream can't be played anymore.
  fail() {
    this.onError?.('hlsError', { fatal: true })
  }
}

export const hlsInstances: FakeHls[] = []

/**
 * Stands in for the system's media controls, which jsdom doesn't have, until `navigator.mediaSession` is deleted again:
 * what they show, and the handlers of their actions.
 */
export function stubMediaSession() {
  const handlers: Partial<Record<MediaSessionAction, MediaSessionActionHandler | null>> = {}
  const session = {
    metadata: null as { title: string; artist: string } | null,
    playbackState: 'none',
    positionState: undefined as MediaPositionState | undefined,
    setActionHandler: (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      handlers[action] = handler
    },
    setPositionState(state?: MediaPositionState) {
      session.positionState = state
    },
  }
  Object.defineProperty(navigator, 'mediaSession', { value: session, configurable: true })
  vi.stubGlobal(
    'MediaMetadata',
    class {
      constructor(init: object) {
        Object.assign(this, init)
      }
    },
  )
  return { session, handlers }
}
