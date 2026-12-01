import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import { MemoryRouter, useNavigate } from 'react-router'
import type { Schema } from '../api/client'
import App from '../app'
import { OFF_AIR, ON_AIR_SET, UNAUTHORIZED, held, mockFetch, requestsTo } from '../test-utils'
import type { Body } from '../test-utils'
import { positionAt, rediffusion, untilEnd, videoPositionAt } from './radio'
import { loadVolume, toggledMute } from './volume'
import { FakePlayer, fakeYouTube } from '../video/test-youtube'
import { PlayerState } from '../video/youtube-api'

// A stand-in for hls.js, for browsers that don't play HLS themselves: the instances the player creates are kept in
// `hlsInstances`, newest last.
type FakeHls = {
  config: { startPosition: number }
  source: string | null
  media: HTMLMediaElement | null
  destroyed: boolean
  // Reports a fatal error, like hls.js does when the stream can't be played anymore.
  fail: () => void
}
const { hlsInstances } = vi.hoisted(() => ({ hlsInstances: [] as FakeHls[] }))
vi.mock('hls.js/light', () => {
  class Hls implements FakeHls {
    static Events = { ERROR: 'hlsError' }
    source: string | null = null
    media: HTMLMediaElement | null = null
    destroyed = false
    private onError: ((event: string, data: { fatal: boolean }) => void) | null = null
    config: { startPosition: number }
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
    fail() {
      this.onError?.('hlsError', { fatal: true })
    }
  }
  return { default: Hls }
})

// The radio's picture plays through a stand-in for YouTube's player (see video/test-youtube.ts), whose API is loaded
// through `loadYouTubeApi`.
const { loadYouTubeApi } = vi.hoisted(() => ({ loadYouTubeApi: vi.fn() }))
vi.mock('../video/youtube-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../video/youtube-api')>()),
  loadYouTubeApi,
}))

// A takeover that started at 21 h in Québec on April 19, which was already April 20 in UTC.
const TAKEOVER: Schema<'OnAirSet'>['session'] = {
  id: 'haute-rive',
  title: 'HAUTE RIVE TAKEOVER',
  start: '2026-04-20T01:00:00.000Z',
  takeover: { id: 'collective', name: 'Haute Rive' },
}
const AURORE: Schema<'OnAirSet'> = {
  ...ON_AIR_SET,
  id: 'aurore',
  performers: [
    { id: 'a', name: 'Aurore' },
    { id: 'b', name: 'Brume' },
  ],
  session: TAKEOVER,
}
const CYAN: Schema<'OnAirSet'> = { ...ON_AIR_SET, id: 'cyan', performers: [{ id: 'c', name: 'Cyan' }] }

const SETS_URL = '/api/on-air?upcoming=0'
const SERVER_FAILS = { ok: false, error: 'Boom' }
const IN_AN_HOUR = () => new Date(Date.now() + 60 * 60 * 1000).toISOString()

// What's on air: `set`, which started `secondsAgo` seconds ago, and lasts `durationMs`.
function airing(set: Schema<'OnAirSet'>, secondsAgo: number, durationMs = 60 * 60 * 1000) {
  return { ok: true, current: { set, startedAt: new Date(Date.now() - secondsAgo * 1000).toISOString(), durationMs }, upcoming: [] }
}

function setStream(set: Schema<'OnAirSet'>, expiresAt = IN_AN_HOUR()) {
  return { [`/api/radio/sets/${set.id}/stream`]: { ok: true, url: `https://cdn.test/${set.id}.m3u8`, expiresAt } }
}

// The site, with `onAir` on air, AURORE by default, which started a minute ago.
function mockSets({ onAir = airing(AURORE, 60) }: { onAir?: Body | Promise<Body> } = {}) {
  mockFetch({ [SETS_URL]: onAir, ...setStream(AURORE), ...setStream(CYAN) })
}

function renderSite(path = '/contribuer') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  )
}

// Presses the bar's play button, once the bar shows.
async function startRadio() {
  fireEvent.click(await screen.findByRole('button', { name: 'écouter la radio en ondes' }))
}

// Has the audio element the player plays through report `type`, e.g. that the set ended.
function fire(type: string) {
  act(() => {
    audio()!.dispatchEvent(new Event(type))
  })
}

const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

// Has the tab be shown or hidden, e.g. as the phone locks.
function tabShown(state: DocumentVisibilityState) {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(state === 'hidden')
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
}

// Checks that `seconds` is where AURORE is at: it started a minute ago, as `mockSets` has it by default.
function expectAMinuteIn(seconds: number | null) {
  expect(seconds).toBeGreaterThanOrEqual(60)
  expect(seconds).toBeLessThan(65)
}

// Stands in for the system's media controls, which jsdom doesn't have, until `navigator.mediaSession` is deleted again.
function stubMediaSession() {
  const handlers: Partial<Record<MediaSessionAction, MediaSessionActionHandler | null>> = {}
  const session = {
    metadata: null as { title: string } | null,
    playbackState: 'none',
    setActionHandler: (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      handlers[action] = handler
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

// jsdom doesn't play media: the audio element the player plays through is the one it last asked to play, and where it
// was asked to seek is recorded.
let play: MockInstance<HTMLMediaElement['play']>
const audio = () => play.mock.contexts.at(-1) as HTMLMediaElement | undefined
let seekedTo: number | null
beforeEach(() => {
  loadYouTubeApi.mockReset().mockImplementation(async () => fakeYouTube)
  seekedTo = null
  hlsInstances.length = 0
  localStorage.clear()
  // Plays HLS itself, like Safari, so that hls.js isn't needed.
  vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('maybe')
  play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'currentTime', 'set').mockImplementation((time: number) => {
    seekedTo = time
  })
})
afterEach(() => {
  // Unmounting stops the player, which pauses the audio element: it has to happen while that's still mocked.
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('the player', () => {
  const bar = () => screen.getByRole('region', { name: 'lecteur' })
  const waveform = () => bar().querySelector('.player-wave')

  // Plays the radio until its sound arrives.
  async function playing(id: string) {
    await startRadio()
    await waitFor(() => expect(audio()?.src).toBe(`https://cdn.test/${id}.m3u8`))
    fire('loadedmetadata')
    fire('playing')
  }

  it("shows the set on air at the bottom of the page and in the navigation bar: its performers, takeover and day in Québec", async () => {
    mockSets()
    renderSite()
    const shown = await screen.findByRole('region', { name: 'lecteur' })
    expect(shown).toHaveTextContent('Aurore / Brume')
    expect(shown).toHaveTextContent('HAUTE RIVE TAKEOVER')
    expect(shown).toHaveTextContent('rediffusion · 19 avril 2026')
    expect(screen.getByRole('button', { name: 'en ondes · aurore / brume' })).toHaveAttribute('aria-pressed', 'false')

    // A set of another kind of session has no event.
    cleanup()
    mockSets({ onAir: airing(CYAN, 60) })
    renderSite()
    expect(await screen.findByRole('region', { name: 'lecteur' })).toHaveTextContent('Cyan')
    expect(document.querySelector('.player-event')).not.toBeInTheDocument()
  })

  it("plays the radio even when the configuration can't be read", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockFetch({ '/api/config': { ok: false, error: 'Boom' }, [SETS_URL]: airing(AURORE, 60) })
    renderSite()
    expect(await screen.findByRole('region', { name: 'lecteur' })).toHaveTextContent('Aurore / Brume')
    expect(screen.getByRole('button', { name: 'en ondes · aurore / brume' })).toBeInTheDocument()
  })

  it("says the radio is off air when what's on air can't be known", async () => {
    mockSets({ onAir: SERVER_FAILS })
    renderSite()
    expect(await screen.findByRole('button', { name: 'hors ondes' })).toBeDisabled()
    expect(screen.queryByRole('region', { name: 'lecteur' })).not.toBeInTheDocument()
  })

  it("plays the radio from where it's at, pauses it, and plays it again where it's at by then", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    mockSets()
    renderSite()
    await startRadio()

    // The waveform only scrolls once the sound plays.
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/aurore.m3u8'))
    expect(waveform()).not.toHaveClass('moving')
    fire('loadedmetadata')
    fire('playing')
    expectAMinuteIn(seekedTo)
    expect(screen.getByRole('button', { name: 'en ondes · aurore / brume' })).toHaveAttribute('aria-pressed', 'true')
    expect(waveform()).toHaveClass('moving')

    // Pausing keeps the stream.
    fireEvent.click(screen.getByRole('button', { name: 'pause' }))
    expect(audio()!.src).toBe('https://cdn.test/aurore.m3u8')
    expect(screen.getByRole('button', { name: 'en ondes · aurore / brume' })).toHaveAttribute('aria-pressed', 'false')
    expect(waveform()).not.toHaveClass('moving')

    // Playing again half a minute later goes on with it, half a minute further.
    await act(() => vi.advanceTimersByTimeAsync(30 * 1000))
    fireEvent.click(screen.getByRole('button', { name: 'écouter la radio en ondes' }))
    expect(seekedTo).toBeGreaterThanOrEqual(90)
    expect(play).toHaveBeenCalledTimes(2)
    expect(requestsTo('GET', '/api/radio/sets/aurore/stream')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'pause' })).toBeInTheDocument()
  })

  it("doesn't play again a stream that stopped working while it was paused", async () => {
    mockSets()
    renderSite()
    await startRadio()
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/aurore.m3u8'))
    fire('playing')
    fireEvent.click(screen.getByRole('button', { name: 'pause' }))
    fire('error')
    expect(audio()!.hasAttribute('src')).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: 'écouter la radio en ondes' }))
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/aurore.m3u8'))
    fire('loadedmetadata')
    expectAMinuteIn(seekedTo)
  })

  it("plays through hls.js where the browser doesn't play HLS itself", async () => {
    vi.mocked(HTMLMediaElement.prototype.canPlayType).mockReturnValue('')
    mockSets()
    renderSite()
    await startRadio()

    await waitFor(() => expect(hlsInstances).toHaveLength(1))
    const [hls] = hlsInstances
    expect(hls.source).toBe('https://cdn.test/aurore.m3u8')
    expect(hls.media).toBe(audio())
    expectAMinuteIn(hls.config.startPosition)

    // A stream that stops working is asked for again.
    act(() => hls.fail())
    await waitFor(() => expect(hlsInstances).toHaveLength(2))
    expect(hls.destroyed).toBe(true)
    expect(requestsTo('GET', '/api/radio/sets/aurore/stream')).toHaveLength(2)

    // Pausing keeps the stream.
    fireEvent.click(screen.getByRole('button', { name: 'pause' }))
    expect(hlsInstances[1].destroyed).toBe(false)
  })

  it('asks for a stream again when it stops working, and stops when it keeps failing', async () => {
    mockSets()
    renderSite()
    await startRadio()
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/aurore.m3u8'))
    fire('playing')

    // After the first failure, the stream is asked for again, and played from where the radio is at. Dropping the one
    // that failed pauses the element, which isn't taken for a pause from elsewhere.
    mockSets()
    fire('error')
    fire('pause')
    await waitFor(() => expect(requestsTo('GET', '/api/radio/sets/aurore/stream')).toHaveLength(1))
    await waitFor(() => expect(play).toHaveBeenCalledTimes(2))
    fire('loadedmetadata')
    expectAMinuteIn(seekedTo)

    // Once it failed again and again without playing in between, the player gives up.
    fire('error')
    await waitFor(() => expect(play).toHaveBeenCalledTimes(3))
    fire('error')
    expect(await screen.findByRole('button', { name: 'écouter la radio en ondes' })).toBeInTheDocument()
    expect(play).toHaveBeenCalledTimes(3)
  })

  it('stops when the browser refuses to play', async () => {
    play.mockRejectedValue(new DOMException('Not allowed', 'NotAllowedError'))
    mockSets()
    renderSite()
    await startRadio()
    await waitFor(() => expect(play).toHaveBeenCalled())
    expect(await screen.findByRole('button', { name: 'écouter la radio en ondes' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'en ondes · aurore / brume' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('pauses when something else pauses it, e.g. AirPods taken out, and plays again when the system plays it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    mockSets()
    renderSite()
    await startRadio()
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/aurore.m3u8'))
    fire('playing')

    fire('pause')
    expect(screen.getByRole('button', { name: 'écouter la radio en ondes' })).toBeInTheDocument()
    expect(audio()!.src).toBe('https://cdn.test/aurore.m3u8')

    // The system plays the element again itself, from where it was paused: it catches up with the radio.
    await act(() => vi.advanceTimersByTimeAsync(30 * 1000))
    vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockReturnValue(false)
    fire('play')
    expect(screen.getByRole('button', { name: 'pause' })).toBeInTheDocument()
    expect(seekedTo).toBeGreaterThanOrEqual(90)
    expect(screen.getByRole('region', { name: 'lecteur' })).not.toHaveClass('loading')
  })

  it("is played and paused from the system's media controls, which show what plays", async () => {
    const { session, handlers } = stubMediaSession()
    try {
      mockSets()
      renderSite()
      await screen.findByRole('region', { name: 'lecteur' })

      act(() => handlers.play!({ action: 'play' }))
      await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/aurore.m3u8'))
      fire('playing')
      expect(session.metadata?.title).toBe('Aurore / Brume')
      expect(session.playbackState).toBe('playing')
      // Playing what already plays does nothing.
      act(() => handlers.play!({ action: 'play' }))
      expect(play).toHaveBeenCalledTimes(1)

      act(() => handlers.pause!({ action: 'pause' }))
      expect(session.playbackState).toBe('paused')
      expect(screen.getByRole('button', { name: 'écouter la radio en ondes' })).toBeInTheDocument()
    } finally {
      cleanup()
      Reflect.deleteProperty(navigator, 'mediaSession')
    }
  })

  it('sets the volume, mutes it, and remembers it for the next visit', async () => {
    mockSets()
    renderSite()
    await startRadio()
    await waitFor(() => expect(audio()).toBeDefined())
    const slider = screen.getByRole('slider', { name: 'volume' })
    fireEvent.change(slider, { target: { value: '0.3' } })
    expect(audio()!.volume).toBe(0.3)
    expect(loadVolume()).toEqual({ level: 0.3, muted: false })

    fireEvent.click(screen.getByRole('button', { name: 'couper le son' }))
    expect(audio()!.muted).toBe(true)
    expect(loadVolume()).toEqual({ level: 0.3, muted: true })
    expect(slider).toHaveValue('0')

    fireEvent.click(screen.getByRole('button', { name: 'remettre le son' }))
    expect(audio()!.muted).toBe(false)
    expect(slider).toHaveValue('0.3')
  })

  it('starts at the volume it remembered', async () => {
    localStorage.setItem('parking-volume', JSON.stringify({ level: 0.4, muted: false }))
    mockSets()
    renderSite()
    expect(await screen.findByRole('slider', { name: 'volume' })).toHaveValue('0.4')
  })

  it('asks every 30 seconds, and cuts to what goes on air right away, where the radio is at', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    mockSets()
    renderSite()
    await playing('aurore')
    expectAMinuteIn(seekedTo)

    mockSets({ onAir: airing(CYAN, 10) })
    await later(30 * 1000)
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/cyan.m3u8'))
    fire('loadedmetadata')
    expect(seekedTo).toBeGreaterThanOrEqual(40)
    expect(seekedTo).toBeLessThan(45)
    expect(bar()).toHaveTextContent('Cyan')
    expect(screen.getByRole('button', { name: 'pause' })).toBeInTheDocument()
    expect(requestsTo('GET', SETS_URL)).toHaveLength(1)
  })

  it('cuts to the same set from another start, e.g. when the rotation has only it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    mockSets()
    renderSite()
    await playing('aurore')

    mockSets({ onAir: airing(AURORE, 0) })
    await later(30 * 1000)
    await waitFor(() => expect(play).toHaveBeenCalledTimes(2))
    fire('loadedmetadata')
    expect(seekedTo).toBeLessThan(35)
  })

  it('shows what changed of the set it plays without stopping it, in the media controls too', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { session } = stubMediaSession()
    try {
      const startedAt = new Date(Date.now() - 60 * 1000).toISOString()
      const renamed = { ...AURORE, performers: [{ id: 'a', name: 'Aurora' }] }
      mockSets({ onAir: { ok: true, current: { set: AURORE, startedAt, durationMs: 60 * 60 * 1000 }, upcoming: [] } })
      renderSite()
      await playing('aurore')
      expect(session.metadata?.title).toBe('Aurore / Brume')

      mockSets({ onAir: { ok: true, current: { set: renamed, startedAt, durationMs: 60 * 60 * 1000 }, upcoming: [] } })
      await later(30 * 1000)
      await waitFor(() => expect(bar()).toHaveTextContent('Aurora'))
      expect(session.metadata?.title).toBe('Aurora')
      expect(play).toHaveBeenCalledTimes(1)
      expect(audio()!.src).toBe('https://cdn.test/aurore.m3u8')
      expect(screen.getByRole('button', { name: 'pause' })).toBeInTheDocument()
    } finally {
      cleanup()
      Reflect.deleteProperty(navigator, 'mediaSession')
    }
  })

  it('stops when the server says the radio is off air', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    mockSets()
    renderSite()
    await playing('aurore')

    mockSets({ onAir: OFF_AIR })
    await later(30 * 1000)
    expect(await screen.findByRole('button', { name: 'hors ondes' })).toBeDisabled()
    expect(screen.queryByRole('region', { name: 'lecteur' })).not.toBeInTheDocument()
    expect(audio()!.hasAttribute('src')).toBe(false)
  })

  it("goes on with what it last heard while the server can't be asked, until that set ends", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    // AURORE ends in a minute.
    mockSets({ onAir: airing(AURORE, 60, 2 * 60 * 1000) })
    renderSite()
    await screen.findByRole('region', { name: 'lecteur' })

    mockSets({ onAir: SERVER_FAILS })
    await later(30 * 1000)
    expect(requestsTo('GET', SETS_URL)).toHaveLength(1)
    expect(bar()).toHaveTextContent('Aurore / Brume')
    expect(screen.getByRole('button', { name: 'en ondes · aurore / brume' })).toBeEnabled()

    // While it plays, too.
    await playing('aurore')
    await later(5 * 1000)
    expect(screen.getByRole('button', { name: 'pause' })).toBeInTheDocument()

    // Once it's over by the browser's clock, the radio is off air, but what still sounds goes on until it ends.
    await later(30 * 1000)
    expect(bar()).toHaveTextContent('Aurore / Brume')
    expect(screen.getByRole('button', { name: 'pause' })).toBeInTheDocument()
    fire('ended')
    await later(10 * 1000)
    expect(await screen.findByRole('button', { name: 'hors ondes' })).toBeDisabled()
    expect(screen.queryByRole('region', { name: 'lecteur' })).not.toBeInTheDocument()
  })

  it('comes back on air within 30 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    mockSets({ onAir: OFF_AIR })
    renderSite()
    expect(await screen.findByRole('button', { name: 'hors ondes' })).toBeDisabled()

    mockSets()
    await later(30 * 1000)
    expect(await screen.findByRole('button', { name: 'en ondes · aurore / brume' })).toBeEnabled()
  })

  it("doesn't ask again and again when the browser's clock is ahead", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    // By the browser's clock, AURORE ended 5 seconds ago, but the server still has it on air.
    mockSets({ onAir: airing(AURORE, 60 * 60 + 5) })
    renderSite()
    await waitFor(() => expect(requestsTo('GET', SETS_URL)).toHaveLength(1))

    // Playing it asks the server first, but no sooner than 10 seconds after its last answer.
    await startRadio()
    await later(8 * 1000)
    expect(requestsTo('GET', SETS_URL)).toHaveLength(1)
    await later(3 * 1000)
    expect(requestsTo('GET', SETS_URL)).toHaveLength(2)
    await later(5 * 1000)
    expect(requestsTo('GET', SETS_URL)).toHaveLength(2)

    // Then what goes on air plays.
    mockSets({ onAir: airing(CYAN, 0) })
    await later(6 * 1000)
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/cyan.m3u8'))
  })

  it('waits for the server to move along when a set ends before it has, asking no sooner than 10 seconds after', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    // AURORE ends in 2 seconds.
    mockSets({ onAir: airing(AURORE, 60 * 60 - 2) })
    renderSite()
    await playing('aurore')

    // It ends a little early, and then again, but the server still has it on air.
    await later(1000)
    fire('ended')
    fire('ended')
    await later(5 * 1000)
    expect(requestsTo('GET', SETS_URL)).toHaveLength(1)
    await later(5 * 1000)
    expect(requestsTo('GET', SETS_URL)).toHaveLength(2)
    expect(play).toHaveBeenCalledTimes(1)

    mockSets({ onAir: airing(CYAN, 0) })
    await later(11 * 1000)
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/cyan.m3u8'))
  })

  it('plays what went on air while it was paused', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    mockSets()
    renderSite()
    await playing('aurore')
    fireEvent.click(screen.getByRole('button', { name: 'pause' }))

    mockSets({ onAir: airing(CYAN, 10) })
    await later(30 * 1000)
    await waitFor(() => expect(bar()).toHaveTextContent('Cyan'))
    expect(play).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'écouter la radio en ondes' }))
    expect(audio()?.src).toBe('https://cdn.test/cyan.m3u8')
  })

  it("plays right away, even after a long while, with a stream it kept ready, and doesn't wait for the server", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    // The stream it gets first expires in a minute and a half.
    mockFetch({
      [SETS_URL]: airing(AURORE, 60),
      ...setStream(AURORE, new Date(Date.now() + 90 * 1000).toISOString()),
    })
    renderSite()
    await screen.findByRole('region', { name: 'lecteur' })

    mockSets()
    await later(40 * 1000)
    const asked = requestsTo('GET', SETS_URL).length
    fireEvent.click(screen.getByRole('button', { name: 'écouter la radio en ondes' }))
    expect(audio()?.src).toBe('https://cdn.test/aurore.m3u8')
    expect(requestsTo('GET', SETS_URL)).toHaveLength(asked)
  })

  it("doesn't ask while the tab is hidden and the radio doesn't play, and asks again once it's shown", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    const shown = (state: DocumentVisibilityState) =>
      act(() => {
        visibility.mockReturnValue(state)
        document.dispatchEvent(new Event('visibilitychange'))
      })
    mockSets()
    renderSite()
    await waitFor(() => expect(requestsTo('GET', SETS_URL)).toHaveLength(1))

    shown('hidden')
    await later(90 * 1000)
    expect(requestsTo('GET', SETS_URL)).toHaveLength(1)
    shown('visible')
    await waitFor(() => expect(requestsTo('GET', SETS_URL)).toHaveLength(2))

    // Shown again within 30 seconds of its last answer, it doesn't.
    shown('hidden')
    await later(1000)
    shown('visible')
    await later(1000)
    expect(requestsTo('GET', SETS_URL)).toHaveLength(2)
  })
  it('asks once the tab is shown again when it was due to ask while it was hidden, e.g. once a set ended', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    // AURORE ends in 3 seconds.
    mockSets({ onAir: airing(AURORE, 60 * 60 - 3) })
    renderSite()
    await waitFor(() => expect(requestsTo('GET', SETS_URL)).toHaveLength(1))

    // It would ask 10 seconds after its answer, but the tab is hidden then.
    tabShown('hidden')
    mockSets({ onAir: airing(CYAN, 0) })
    await later(12 * 1000)
    expect(requestsTo('GET', SETS_URL)).toHaveLength(0)
    tabShown('visible')
    await waitFor(() => expect(bar()).toHaveTextContent('Cyan'))
    expect(requestsTo('GET', SETS_URL)).toHaveLength(1)

    // And goes on asking.
    await later(30 * 1000)
    expect(requestsTo('GET', SETS_URL)).toHaveLength(2)
  })

  it('goes on asking while the tab is hidden and the radio plays, and asks when it is played again from the system', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { handlers } = stubMediaSession()
    try {
      mockSets()
      renderSite()
      await playing('aurore')
      tabShown('hidden')
      await later(30 * 1000)
      expect(requestsTo('GET', SETS_URL)).toHaveLength(2)

      // Paused from the lock screen, it stops asking, and played again from it, it plays what it knows right away, then
      // what the server says.
      act(() => handlers.pause!({ action: 'pause' }))
      mockSets({ onAir: airing(CYAN, 0) })
      await later(60 * 1000)
      expect(requestsTo('GET', SETS_URL)).toHaveLength(0)
      act(() => handlers.play!({ action: 'play' }))
      expect(play).toHaveBeenCalledTimes(2)
      expect(audio()?.src).toBe('https://cdn.test/aurore.m3u8')
      await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/cyan.m3u8'))
      expect(requestsTo('GET', SETS_URL)).toHaveLength(1)
    } finally {
      cleanup()
      Reflect.deleteProperty(navigator, 'mediaSession')
    }
  })

  it("doesn't go back to what an earlier request says when it's answered last", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    // AURORE ends in 2 seconds.
    mockSets({ onAir: airing(AURORE, 60 * 60 - 2) })
    renderSite()
    await screen.findByRole('region', { name: 'lecteur' })

    // The next request takes a while to be answered.
    const late = held()
    mockSets({ onAir: late.body })
    await later(11 * 1000)
    expect(requestsTo('GET', SETS_URL)).toHaveLength(1)

    // Playing asks again, since AURORE is over, and that's answered first.
    mockSets({ onAir: airing(CYAN, 0) })
    fireEvent.click(screen.getByRole('button', { name: 'écouter la radio en ondes' }))
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/cyan.m3u8'))

    await late.answer(airing(AURORE, 0))
    expect(audio()?.src).toBe('https://cdn.test/cyan.m3u8')
    expect(bar()).toHaveTextContent('Cyan')
  })

  it('keeps what changed of the set it plays when it plays it again, after a pause or once its stream stopped working', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const startedAt = new Date(Date.now() - 60 * 1000).toISOString()
    const answer = (set: Schema<'OnAirSet'>) => ({ ok: true, current: { set, startedAt, durationMs: 60 * 60 * 1000 }, upcoming: [] })
    mockSets({ onAir: answer(AURORE) })
    renderSite()
    await playing('aurore')
    fireEvent.click(screen.getByRole('button', { name: 'pause' }))

    mockSets({ onAir: answer({ ...AURORE, performers: [{ id: 'a', name: 'Aurora' }] }) })
    await later(30 * 1000)
    await waitFor(() => expect(bar()).toHaveTextContent('Aurora'))
    fireEvent.click(screen.getByRole('button', { name: 'écouter la radio en ondes' }))
    expect(play).toHaveBeenCalledTimes(2)
    expect(bar()).toHaveTextContent('Aurora')

    // Its stream is asked for again, and picks up where the radio is at.
    fire('error')
    await waitFor(() => expect(requestsTo('GET', '/api/radio/sets/aurore/stream')).toHaveLength(1))
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/aurore.m3u8'))
    fire('loadedmetadata')
    expect(seekedTo).toBeGreaterThanOrEqual(90)
    expect(bar()).toHaveTextContent('Aurora')
    expect(screen.getByRole('button', { name: 'pause' })).toBeInTheDocument()
  })

  it('stops asking once it is gone', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    mockSets()
    const { unmount } = renderSite()
    await waitFor(() => expect(requestsTo('GET', SETS_URL)).toHaveLength(1))

    unmount()
    await later(2 * 60 * 1000)
    expect(requestsTo('GET', SETS_URL)).toHaveLength(1)
  })
})

describe("the radio's picture", () => {
  // AURORE, filmed: its track starts 4.5 seconds into its video.
  const FILMED: Schema<'OnAirSet'> = {
    ...AURORE,
    youtubeVideo: { id: 'aurore-vid1', url: 'https://www.youtube.com/watch?v=aurore-vid1' },
    youtubeVideoOffsetMs: 4500,
  }
  const CYAN_FILMED: Schema<'OnAirSet'> = { ...CYAN, youtubeVideo: { id: 'cyan-video1', url: 'https://www.youtube.com/watch?v=cyan-video1' } }
  const player = () => FakePlayer.last!
  // The cover, which turns the picture on, once YouTube's player can start its video.
  const cover = () => screen.queryByRole('button', { name: "voir l'image" })
  const showPicture = () => fireEvent.click(cover()!)
  // Goes to another page, or back to the home page.
  const leaveHome = () => fireEvent.click(screen.getAllByRole('link', { name: 'contribuer' })[0])
  const goHome = () => fireEvent.click(screen.getAllByRole('link', { name: 'parking.radio' })[0])
  // The floating picture, if it shows, and what holds YouTube's player, which has the class `docked` while it's laid
  // over the home page's box, and `idle` too while it isn't shown there.
  const floating = () => screen.queryByRole('region', { name: 'image de la radio' })
  const shownPicture = () => document.querySelector('.picture')!
  // Stops the radio with the floating picture's « × », from another page.
  function stopFromFloating() {
    leaveHome()
    fireEvent.click(within(floating()!).getByRole('button', { name: 'arrêter la radio' }))
  }
  // The bar's button, which pauses the radio while it plays.
  const playButton = () => within(screen.getByRole('region', { name: 'lecteur' })).getAllByRole('button')[0]
  const bar = () => screen.getByRole('region', { name: 'lecteur' })
  // Whether the radio's stream plays.
  const streamPlays = () => audio()?.getAttribute('src') === 'https://cdn.test/aurore.m3u8'

  beforeEach(() => {
    FakePlayer.players = []
  })

  // The home page, with FILMED on air, which started a minute ago, once its cover can be clicked.
  async function home(onAir: Body = airing(FILMED, 60)) {
    mockFetch({ [SETS_URL]: onAir, ...setStream(FILMED), ...setStream(CYAN_FILMED) })
    const site = renderSite('/')
    await screen.findByRole('button', { name: "voir l'image" })
    return site
  }

  // Turns the picture on, until its video plays, with its sound.
  function heard() {
    showPicture()
    player().plays()
  }

  it('plays the radio from the video of the set on air, where the radio is, at once in answer to a click on its cover', async () => {
    mockFetch({ [SETS_URL]: airing(FILMED, 60), ...setStream(FILMED) })
    const site = renderSite('/')
    // YouTube's player is made with the home page, laid over the box, unseen, with the video cued where the radio is.
    await waitFor(() => expect(site.container.querySelector('.youtube-cover img')).toHaveAttribute('src', 'https://i.ytimg.com/vi/aurore-vid1/maxresdefault.jpg'))
    await screen.findByRole('button', { name: "voir l'image" })
    expect(FakePlayer.players).toHaveLength(1)
    expect(player().calls).toHaveLength(1)
    const [, cued] = /^cue aurore-vid1 at ([\d.]+)$/.exec(player().calls[0])!
    expectAMinuteIn(Number(cued) - 4.5)
    expect(shownPicture()).toHaveClass('docked', 'idle')
    expect(screen.getByRole('button', { name: 'écouter la radio en ondes' })).toBeInTheDocument()

    // The click puts the video where the radio is and plays it before anything else happens, and loads the radio's audio
    // element, without playing its stream.
    vi.mocked(HTMLMediaElement.prototype.load).mockImplementation(() => player().calls.push('load the audio'))
    showPicture()
    const [, at] = /^seek ([\d.]+)$/.exec(player().calls.at(-2)!)!
    expect(player().calls.slice(1)).toEqual(['load the audio', `seek ${at}`, 'play'])
    expectAMinuteIn(Number(at) - 4.5)
    expect(player().volume).toBe(100)
    expect(play).not.toHaveBeenCalled()
    expect(playButton()).toHaveAccessibleName('pause')
    expect(bar()).toHaveClass('loading')
    expect(shownPicture()).toHaveClass('docked')
    expect(shownPicture()).not.toHaveClass('idle')
    // The cover isn't a button while the picture is on.
    expect(cover()).not.toBeInTheDocument()

    player().plays()
    expect(bar()).not.toHaveClass('loading')
    expect(play).not.toHaveBeenCalled()
  })

  it('stops the radio with the floating picture’s « × », which plays from its stream again, with the cover in the box', async () => {
    await home()
    heard()
    stopFromFloating()
    expect(playButton()).toHaveAccessibleName('écouter la radio en ondes')
    expect(floating()).not.toBeInTheDocument()
    expect(player().calls.at(-1)).toMatch(/^cue aurore-vid1 at /)
    expect(player().destroyed).toBe(false)

    await startRadio()
    await waitFor(() => expect(streamPlays()).toBe(true))
    expect(floating()).not.toBeInTheDocument()
    goHome()
    expect(await screen.findByRole('button', { name: "voir l'image" })).toBeInTheDocument()
    expect(FakePlayer.players).toHaveLength(1)
  })

  it('plays from the video when the radio already plays from its stream, which stops', async () => {
    await home()
    await startRadio()
    await waitFor(() => expect(streamPlays()).toBe(true))
    fire('playing')
    showPicture()
    expect(audio()!.hasAttribute('src')).toBe(false)
    expect(player().calls.at(-1)).toBe('play')
    expect(playButton()).toHaveAccessibleName('pause')
  })

  it('is turned off when the radio is paused, from anywhere, which stops the video at once', async () => {
    await home()
    heard()
    fireEvent.click(playButton())
    expect(player().calls.at(-1)).toMatch(/^cue aurore-vid1 at /)
    expect(player().destroyed).toBe(false)
    expect(shownPicture()).toHaveClass('idle')
    expect(await screen.findByRole('button', { name: "voir l'image" })).toBeInTheDocument()
    expect(play).not.toHaveBeenCalled()
  })

  it('stops the radio when its video is paused otherwise, e.g. by a click on YouTube’s player', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await home()
    heard()
    player().report(PlayerState.PAUSED)
    await later(1000)
    expect(playButton()).toHaveAccessibleName('écouter la radio en ondes')
    expect(player().calls.at(-1)).toMatch(/^cue aurore-vid1 at /)
    expect(play).not.toHaveBeenCalled()
  })

  it('sets the volume of the video, which the stream takes once it plays again', async () => {
    await home()
    heard()
    fireEvent.change(screen.getByRole('slider'), { target: { value: '0.3' } })
    expect(player().volume).toBe(30)
    stopFromFloating()
    await startRadio()
    await waitFor(() => expect(streamPlays()).toBe(true))
    expect(audio()!.volume).toBe(0.3)
    expect(audio()!.muted).toBe(false)
  })

  it('shows the video waiting for the network in the bar', async () => {
    await home()
    heard()
    expect(bar()).not.toHaveClass('loading')
    player().report(PlayerState.BUFFERING)
    expect(bar()).toHaveClass('loading')
    player().report(PlayerState.PLAYING)
    expect(bar()).not.toHaveClass('loading')
  })

  it('cuts to the next set’s video when it goes on air, without playing its stream', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await home()
    heard()
    // The server says the same set is on air.
    await later(30 * 1000)
    await waitFor(() => expect(requestsTo('GET', SETS_URL)).toHaveLength(2))
    expect(player().calls.filter((call) => call.startsWith('load'))).toEqual([])
    expect(play).not.toHaveBeenCalled()

    mockFetch({ [SETS_URL]: airing(CYAN_FILMED, 1), ...setStream(FILMED), ...setStream(CYAN_FILMED) })
    await later(30 * 1000)
    await waitFor(() => expect(player().calls.at(-1)).toMatch(/^load cyan-video1 at /))
    expect(FakePlayer.players).toHaveLength(1)
    expect(bar()).toHaveClass('loading')
    player().plays()
    expect(bar()).not.toHaveClass('loading')
    expect(screen.getByText('Cyan')).toBeInTheDocument()
    expect(play).not.toHaveBeenCalled()
  })

  it('plays the stream once the video ends, until the next set’s video, which stops it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await home()
    heard()
    player().report(PlayerState.ENDED)
    await waitFor(() => expect(streamPlays()).toBe(true))
    fire('playing')
    expect(playButton()).toHaveAccessibleName('pause')
    expect(bar()).not.toHaveClass('loading')
    expect(document.querySelector('.youtube-player .youtube-cover img')).toHaveAttribute('src', 'https://i.ytimg.com/vi/aurore-vid1/maxresdefault.jpg')
    // The cover isn't a button meanwhile: the picture is still on.
    expect(cover()).not.toBeInTheDocument()

    mockFetch({ [SETS_URL]: airing(CYAN_FILMED, 1), ...setStream(FILMED), ...setStream(CYAN_FILMED) })
    await later(30 * 1000)
    await waitFor(() => expect(player().calls.at(-1)).toMatch(/^load cyan-video1 at /))
    expect(audio()!.hasAttribute('src')).toBe(false)
    expect(play).toHaveBeenCalledOnce()
    expect(bar()).toHaveClass('loading')
  })

  it('plays the stream once, when the next set has no video to show', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await home()
    heard()
    const sources: string[] = []
    const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')!
    vi.spyOn(HTMLMediaElement.prototype, 'src', 'set').mockImplementation(function (this: HTMLMediaElement, url: string) {
      sources.push(url)
      src.set!.call(this, url)
    })
    mockFetch({ [SETS_URL]: airing(CYAN, 1), ...setStream(FILMED), ...setStream(CYAN) })
    await later(30 * 1000)
    await waitFor(() => expect(play).toHaveBeenCalled())
    await later(100)
    expect(sources).toEqual(['https://cdn.test/cyan.m3u8'])
    expect(play).toHaveBeenCalledOnce()
  })

  it('goes on with the set its video plays while the server can’t be asked as the set ends', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    // It ends 30 seconds from now.
    await home(airing(FILMED, 60, 90 * 1000))
    heard()
    mockFetch({ [SETS_URL]: SERVER_FAILS, ...setStream(FILMED) })
    await later(32 * 1000)
    expect(playButton()).toHaveAccessibleName('pause')
    expect(player().calls.filter((call) => call.startsWith('cue'))).toHaveLength(1)
  })

  it('plays on from the video when the stream of its set ended before the clock says the set has', async () => {
    await home()
    await startRadio()
    await waitFor(() => expect(streamPlays()).toBe(true))
    fire('playing')
    fire('ended')
    showPicture()
    expect(player().calls.at(-1)).toBe('play')
    player().plays()
    expect(playButton()).toHaveAccessibleName('pause')
    expect(bar()).not.toHaveClass('loading')
  })

  it('goes on from its stream once the page is hidden, and is ready again once it’s shown, without playing', async () => {
    await home()
    heard()
    const first = player()
    tabShown('hidden')
    await waitFor(() => expect(streamPlays()).toBe(true))
    expect(playButton()).toHaveAccessibleName('pause')
    // YouTube's player is only destroyed once the stream plays.
    expect(first.destroyed).toBe(false)
    expect(first.calls.at(-1)).toMatch(/^cue aurore-vid1 at /)
    fire('playing')
    await waitFor(() => expect(first.destroyed).toBe(true))

    tabShown('visible')
    expect(await screen.findByRole('button', { name: "voir l'image" })).toBeInTheDocument()
    expect(FakePlayer.players).toHaveLength(2)
    expect(player().calls).toHaveLength(1)
    expect(player().calls[0]).toMatch(/^cue aurore-vid1 at /)
    expect(play).toHaveBeenCalledOnce()
    expect(streamPlays()).toBe(true)
  })

  it('shows the radio in the system’s controls again once its stream plays in place of the video', async () => {
    const { session } = stubMediaSession()
    try {
      await home()
      heard()
      expect(session.metadata?.title).toBe('Aurore / Brume')
      // YouTube's player took them over.
      session.metadata = { title: 'Aurore — live' }
      tabShown('hidden')
      await waitFor(() => expect(streamPlays()).toBe(true))
      fire('playing')
      expect(session.metadata?.title).toBe('Aurore / Brume')
      expect(session.playbackState).toBe('playing')
    } finally {
      cleanup()
      Reflect.deleteProperty(navigator, 'mediaSession')
    }
  })

  it('goes on from its stream when YouTube doesn’t play the video, with the cover a button again', async () => {
    await home()
    showPicture()
    player().refuses()
    await waitFor(() => expect(streamPlays()).toBe(true))
    expect(playButton()).toHaveAccessibleName('pause')
    expect(cover()).toBeInTheDocument()
    expect(player().calls.at(-1)).toMatch(/^cue aurore-vid1 at /)
  })

  it('can’t be turned on for a set that has ended by the clock, e.g. while the server hasn’t moved along yet', async () => {
    // It started a minute ago, and lasted 30 seconds.
    mockFetch({ [SETS_URL]: airing(FILMED, 60, 30 * 1000), ...setStream(FILMED) })
    const site = renderSite('/')
    await waitFor(() => expect(site.container.querySelector('.youtube-cover img')).toBeInTheDocument())
    await waitFor(() => expect(player()?.calls).toHaveLength(1))
    expect(cover()).not.toBeInTheDocument()
  })

  it('makes YouTube’s player once the home page shows, not before, and keeps it from then on', async () => {
    mockFetch({ [SETS_URL]: airing(FILMED, 60), ...setStream(FILMED) })
    renderSite('/contribuer')
    await startRadio()
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(loadYouTubeApi).not.toHaveBeenCalled()
    expect(shownPicture()).not.toBeVisible()
    goHome()
    expect(await screen.findByRole('button', { name: "voir l'image" })).toBeInTheDocument()
    expect(FakePlayer.players).toHaveLength(1)
    leaveHome()
    expect(shownPicture()).not.toBeVisible()
    goHome()
    expect(await screen.findByRole('button', { name: "voir l'image" })).toBeInTheDocument()
    expect(FakePlayer.players).toHaveLength(1)
    expect(player().calls).toHaveLength(1)
  })

  it('makes one player under React’s strict mode', async () => {
    mockFetch({ [SETS_URL]: airing(FILMED, 60), ...setStream(FILMED) })
    render(
      <StrictMode>
        <MemoryRouter initialEntries={['/']}>
          <App />
        </MemoryRouter>
      </StrictMode>,
    )
    await screen.findByRole('button', { name: "voir l'image" })
    expect(FakePlayer.players).toHaveLength(1)
    heard()
    expect(playButton()).toHaveAccessibleName('pause')
  })

  it('goes on from page to page in the same player, floating away from the home page, and back in its box once home', async () => {
    await home()
    heard()
    expect(shownPicture()).toHaveClass('docked')
    expect(floating()).not.toBeInTheDocument()
    // What YouTube's player is in, which may never be taken out of the page, since an iframe that is loads again.
    const frame = document.querySelector('.youtube-frame')!
    const element = player().element
    const calls = player().calls.length
    const inPlace = () => {
      expect(document.querySelector('.youtube-frame')).toBe(frame)
      expect(frame.isConnected).toBe(true)
      expect(element.isConnected).toBe(true)
    }

    leaveHome()
    inPlace()
    expect(floating()).toBe(shownPicture())
    expect(within(floating()!).getByRole('button', { name: 'arrêter la radio' })).toBeInTheDocument()
    expect(player().calls).toHaveLength(calls)

    goHome()
    inPlace()
    expect(shownPicture()).toHaveClass('docked')
    expect(floating()).not.toBeInTheDocument()
    // The box doesn't show its cover under it.
    expect(document.querySelector('.youtube-player .youtube-cover')).not.toBeInTheDocument()
    expect(FakePlayer.players).toHaveLength(1)
    expect(player().calls).toHaveLength(calls)
  })

  it('never floats while the picture is off', async () => {
    await home()
    await startRadio()
    leaveHome()
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(floating()).not.toBeInTheDocument()
    expect(shownPicture()).not.toBeVisible()

    // Nor once the radio is paused.
    goHome()
    expect(shownPicture()).toHaveClass('docked', 'idle')
    fireEvent.click(playButton())
    heard()
    leaveHome()
    expect(floating()).toBeInTheDocument()
    fireEvent.click(playButton())
    expect(floating()).not.toBeInTheDocument()
  })

  describe('on the home page', () => {
    // Stands in for IntersectionObserver, which jsdom doesn't have: `visible` says how much of the box is on screen, and
    // `observedWith` is what the observer was made with.
    let visible: (ratio: number) => void
    let observedWith: IntersectionObserverInit | undefined
    beforeEach(() => {
      vi.stubGlobal(
        'IntersectionObserver',
        class {
          constructor(callback: (entries: { intersectionRatio: number }[]) => void, options?: IntersectionObserverInit) {
            visible = (intersectionRatio) => act(() => callback([{ intersectionRatio }]))
            observedWith = options
          }
          observe() {}
          disconnect() {}
        },
      )
    })

    it('floats while less than half of the box is on screen, and goes back in it once more than half of it is', async () => {
      await home()
      heard()
      const calls = player().calls.length
      visible(0.5)
      expect(floating()).toBe(shownPicture())
      // The box shows the set's cover meanwhile.
      expect(document.querySelector('.youtube-player .youtube-cover img')).toHaveAttribute('src', 'https://i.ytimg.com/vi/aurore-vid1/maxresdefault.jpg')
      visible(0.55)
      expect(floating()).not.toBeInTheDocument()
      expect(shownPicture()).toHaveClass('docked')
      expect(FakePlayer.players).toHaveLength(1)
      expect(player().calls).toHaveLength(calls)
    })

    it('stays over the box, unseen, while the picture is off, wherever the box is', async () => {
      await home()
      visible(0)
      expect(floating()).not.toBeInTheDocument()
      expect(shownPicture()).toHaveClass('docked', 'idle')
      expect(cover()).toBeInTheDocument()
    })

    it('only counts the box as on screen where it isn’t under the navigation bar or the player’s bar, as they are', async () => {
      document.documentElement.style.setProperty('--navbar-cover', '55px')
      document.documentElement.style.setProperty('--player-height', '78px')
      try {
        await home()
        expect(observedWith?.rootMargin).toBe('-55px 0px -78px 0px')

        // E.g. once the screen is short enough that the navigation bar scrolls away.
        document.documentElement.style.setProperty('--navbar-cover', '0px')
        act(() => {
          window.dispatchEvent(new Event('resize'))
        })
        expect(observedWith?.rootMargin).toBe('-0px 0px -78px 0px')
      } finally {
        document.documentElement.style.removeProperty('--navbar-cover')
        document.documentElement.style.removeProperty('--player-height')
      }
    })

    it('goes back in the box at once on coming back from a page that was scrolled, once the page opens at its top', async () => {
      // The box is 100 px down the page, and 400 px high, and the page is scrolled `scrolled` px down.
      let scrolled = 0
      vi.mocked(window.scrollTo).mockImplementation(() => {
        scrolled = 0
      })
      const getBoundingClientRect = HTMLElement.prototype.getBoundingClientRect
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        if (!this.classList.contains('youtube-player')) return getBoundingClientRect.call(this)
        return DOMRect.fromRect({ x: 0, y: 100 - scrolled, width: 700, height: 400 })
      })
      await home()
      heard()
      leaveHome()
      scrolled = 3000

      goHome()
      expect(scrolled).toBe(0)
      expect(shownPicture()).toHaveClass('docked')
      expect(floating()).not.toBeInTheDocument()
    })
  })

  it('cuts to the next set’s video while it floats, without ceasing to float meanwhile', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await home()
    heard()
    leaveHome()
    const changes = new MutationObserver(() => {})
    changes.observe(shownPicture(), { attributes: true, attributeFilter: ['hidden', 'class'] })

    mockFetch({ [SETS_URL]: airing(CYAN_FILMED, 1), ...setStream(FILMED), ...setStream(CYAN_FILMED) })
    await later(30 * 1000)
    await waitFor(() => expect(player().calls.at(-1)).toMatch(/^load cyan-video1 at /))
    // Still loading it, 5 seconds later.
    await later(5 * 1000)
    player().plays()
    expect(FakePlayer.players).toHaveLength(1)
    expect(floating()).toBeInTheDocument()
    expect(changes.takeRecords()).toEqual([])
  })

  it('doesn’t float while YouTube’s player isn’t shown, e.g. once the video has ended, until the next set’s video', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await home()
    heard()
    leaveHome()
    player().report(PlayerState.ENDED)
    expect(floating()).not.toBeInTheDocument()
    await waitFor(() => expect(streamPlays()).toBe(true))

    mockFetch({ [SETS_URL]: airing(CYAN_FILMED, 1), ...setStream(FILMED), ...setStream(CYAN_FILMED) })
    await later(30 * 1000)
    await waitFor(() => expect(player().calls.at(-1)).toMatch(/^load cyan-video1 at /))
    expect(floating()).toBeInTheDocument()
  })

  it('stops floating once the radio goes off air', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await home()
    heard()
    leaveHome()

    mockFetch({ [SETS_URL]: OFF_AIR })
    await later(30 * 1000)
    await waitFor(() => expect(screen.queryByRole('region', { name: 'lecteur' })).not.toBeInTheDocument())
    expect(floating()).not.toBeInTheDocument()
    expect(player().calls.at(-1)).toMatch(/^cue aurore-vid1 at /)
  })

  it('floats on the admin pages too', async () => {
    function ToAdmin() {
      const navigate = useNavigate()
      return <button onClick={() => navigate('/admin')}>admin</button>
    }
    mockFetch({ [SETS_URL]: airing(FILMED, 60), ...setStream(FILMED), '/api/admin/me': UNAUTHORIZED })
    render(
      <MemoryRouter initialEntries={['/']}>
        <App />
        <ToAdmin />
      </MemoryRouter>,
    )
    await screen.findByRole('button', { name: "voir l'image" })
    heard()
    fireEvent.click(screen.getByRole('button', { name: 'admin' }))
    expect(await screen.findByRole('heading', { name: 'Connexion' })).toBeInTheDocument()
    expect(floating()).toBeInTheDocument()
    expect(FakePlayer.players).toHaveLength(1)
  })

  it('is dragged by its bar anywhere in the room the screen leaves it, which the browser remembers', async () => {
    // The room is 1000 px by 500 px, from (8, 63), and the picture is 356 px by 228 px, at the bottom right of it.
    const room = { x: 8, y: 63, width: 1000, height: 500 }
    const getBoundingClientRect = HTMLElement.prototype.getBoundingClientRect
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('picture-room')) return DOMRect.fromRect(room)
      if (this.classList.contains('floating')) return DOMRect.fromRect({ x: 8 + 644, y: 63 + 272, width: 356, height: 228 })
      return getBoundingClientRect.call(this)
    })
    await home()
    heard()
    leaveHome()
    const bar = floating()!.querySelector('.picture-bar')!
    expect(floating()).toHaveStyle({ '--x': '1', '--y': '1' })

    // Half way left, and all the way up, though it's dragged further.
    fireEvent.pointerDown(bar, { pointerId: 1, button: 0, clientX: 900, clientY: 350 })
    expect(floating()).toHaveClass('dragging')
    fireEvent.pointerMove(bar, { pointerId: 1, clientX: 900 - 322, clientY: 350 - 1000 })
    expect(floating()).toHaveStyle({ '--x': '0.5', '--y': '0' })
    fireEvent.pointerUp(bar, { pointerId: 1 })
    expect(floating()).not.toHaveClass('dragging')
    expect(JSON.parse(localStorage.getItem('parking-picture-position')!)).toEqual({ x: 0.5, y: 0 })

    // The « × » doesn't drag it.
    fireEvent.pointerDown(within(floating()!).getByRole('button', { name: 'arrêter la radio' }), { pointerId: 2, button: 0, clientX: 0, clientY: 0 })
    expect(floating()).not.toHaveClass('dragging')
  })

  it('floats where the browser remembers it was put, or at the bottom right', async () => {
    localStorage.setItem('parking-picture-position', JSON.stringify({ x: 0.25, y: 0.75 }))
    await home()
    heard()
    leaveHome()
    expect(floating()).toHaveStyle({ '--x': '0.25', '--y': '0.75' })
  })

  it('says « hors ondes » while the radio is off air', async () => {
    mockSets({ onAir: OFF_AIR })
    renderSite('/')
    expect(await screen.findByText('hors ondes')).toBeInTheDocument()
    expect(cover()).not.toBeInTheDocument()
  })
})

describe('the admin pages', () => {
  afterEach(() => {
    vi.doUnmock('../pages/admin/admin-pages')
    vi.resetModules()
  })

  it('load under the navigation bar, while the radio keeps playing', async () => {
    // The admin pages are held back until `loaded` is answered, to see the site while they load. An App module loads them
    // once, hence a new one.
    const { body: loading, answer: loaded } = held()
    vi.resetModules()
    vi.doMock('../pages/admin/admin-pages', async (importOriginal) => {
      await loading
      return importOriginal()
    })
    const { default: App } = await import('../app')
    function ToAdmin() {
      const navigate = useNavigate()
      return <button onClick={() => navigate('/admin')}>admin</button>
    }
    mockFetch({ [SETS_URL]: airing(AURORE, 60), ...setStream(AURORE), '/api/admin/me': UNAUTHORIZED })
    render(
      <MemoryRouter initialEntries={['/contribuer']}>
        <App />
        <ToAdmin />
      </MemoryRouter>,
    )
    await startRadio()
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/aurore.m3u8'))
    fire('playing')
    const playing = audio()
    const pause = vi.mocked(HTMLMediaElement.prototype.pause)
    pause.mockClear()

    fireEvent.click(screen.getByRole('button', { name: 'admin' }))
    await act(() => Promise.resolve())
    expect(screen.queryByTitle('Parking Radio Contribuer')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'archives' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'lecteur' })).toHaveTextContent('Aurore / Brume')
    expect(screen.getByRole('button', { name: 'pause' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Connexion' })).not.toBeInTheDocument()

    await loaded({})
    expect(await screen.findByRole('heading', { name: 'Connexion' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'pause' })).toBeInTheDocument()
    expect(audio()).toBe(playing)
    expect(audio()!.src).toBe('https://cdn.test/aurore.m3u8')
    expect(play).toHaveBeenCalledOnce()
    expect(pause).not.toHaveBeenCalled()
  })
})

describe('the radio', () => {
  const track = { id: 'aurore', artist: 'Aurore / Brume', event: 'HAUTE RIVE TAKEOVER', date: '2026-04-19', durationMs: 60 * 60 * 1000, video: null }
  const current = { track, startedAt: '2026-10-12T20:00:00.000Z' }
  const at = (time: string) => Date.parse(`2026-10-12T${time}Z`)

  it('is at the time since its track started', () => {
    expect(positionAt(current, at('20:12:30'))).toBe(750)
    // A clock slightly behind the server's doesn't go below the start.
    expect(positionAt(current, at('19:59:59'))).toBe(0)
  })

  it("puts its video where its track is, plus where the track starts in it", () => {
    expect(videoPositionAt(current, at('20:12:30'))).toBeNull()
    const filmed = (offsetMs: number) => ({ ...current, track: { ...track, video: { id: 'aurore-vid1', offsetMs } } })
    expect(videoPositionAt(filmed(4500), at('20:12:30'))).toBe(754.5)
    // Before the video starts, it's negative.
    expect(videoPositionAt(filmed(-4500), at('20:00:02'))).toBe(-2.5)
  })

  it('moves along when its track ends', () => {
    expect(untilEnd(current, at('20:59:00'))).toBe(60 * 1000)
    expect(untilEnd(current, at('21:30:00'))).toBe(0)
  })

  it('says when the set was recorded', () => {
    expect(rediffusion(track)).toBe('rediffusion · 19 avril 2026')
  })
})

describe('the mute button', () => {
  it('mutes, and unmutes at the same level', () => {
    expect(toggledMute({ level: 0.7, muted: false })).toEqual({ level: 0.7, muted: true })
    expect(toggledMute({ level: 0.7, muted: true })).toEqual({ level: 0.7, muted: false })
  })

  it('unmutes at half volume after the level was slid down to zero', () => {
    expect(toggledMute({ level: 0, muted: false })).toEqual({ level: 0.5, muted: false })
  })
})
