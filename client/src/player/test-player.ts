import { act } from '@testing-library/react'
import { vi } from 'vitest'

// What the player's tests share: stand-ins for hls.js, for Chrome's own HLS and for the system's media controls.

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
    // It gives it a stream of its own.
    media.load()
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

/** Lets what's under way happen, e.g. YouTube's player being made, so that a test can check that nothing more did. */
export const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)))

/**
 * Has audio elements, whose methods the test already mocks, say whether they're paused, in a browser that has the
 * MediaSource that hls.js needs, and plays HLS itself, but not in MP3, like Chrome. Returns what has `audio` fail to load
 * its stream: it then refuses to play until it's given another one, e.g. by hls.js.
 */
export function stubChrome(): (audio: HTMLMediaElement) => void {
  vi.stubGlobal('MediaSource', class {})
  const media = HTMLMediaElement.prototype
  let paused = true
  let failed = false
  vi.spyOn(media, 'paused', 'get').mockImplementation(() => paused)
  vi.mocked(media.play).mockImplementation(async () => {
    if (failed) throw new DOMException('The element has no supported sources.', 'NotSupportedError')
    paused = false
  })
  vi.mocked(media.pause).mockImplementation(() => {
    paused = true
  })
  vi.mocked(media.load).mockImplementation(() => {
    failed = false
  })
  return (audio) => {
    failed = true
    act(() => {
      audio.dispatchEvent(new Event('error'))
    })
  }
}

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
