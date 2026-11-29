import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import { MemoryRouter, useNavigate } from 'react-router'
import type { Schema } from '../api/client'
import App from '../app'
import { CONFIG, ON_AIR_SET, UNAUTHORIZED, held, mockFetch, requestsTo } from '../test-utils'
import type { Body } from '../test-utils'
import { positionAt, rediffusion, untilEnd } from './radio'
import { loadVolume, toggledMute } from './volume'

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

const KRAKA: Schema<'RadioTrack'> = {
  id: '1',
  artist: 'KRAKA',
  event: 'HAUTE RIVE TAKEOVER',
  date: '2026-04-19',
  durationMs: 60 * 60 * 1000,
}
const NEBULO: Schema<'RadioTrack'> = { ...KRAKA, id: '2', artist: 'NEBULO', event: null }

const RADIO_URL = '/api/radio?upcoming=0'
const IN_AN_HOUR = () => new Date(Date.now() + 60 * 60 * 1000).toISOString()

// What's on air: `track`, which started `secondsAgo` seconds ago.
function onAir(track: Schema<'RadioTrack'>, secondsAgo: number) {
  return { current: { track, startedAt: new Date(Date.now() - secondsAgo * 1000).toISOString() }, upcoming: [] }
}

function streamOf(track: Schema<'RadioTrack'>) {
  return { [`/api/radio/tracks/${track.id}/stream`]: { url: `https://cdn.test/${track.id}.m3u8`, expiresAt: IN_AN_HOUR() } }
}

// The video the home page shows.
const VIDEO = { '/api/video': { video: { id: 'latest' } } }

function mockSite({ radio = onAir(KRAKA, 60) }: { radio?: Body } = {}) {
  mockFetch({
    [RADIO_URL]: radio,
    ...streamOf(KRAKA),
    ...streamOf(NEBULO),
    ...VIDEO,
  })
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

// Has the audio element the player plays through report `type`, e.g. that the track ended.
function fire(type: string) {
  act(() => {
    audio()!.dispatchEvent(new Event(type))
  })
}

// Checks that `seconds` is where KRAKA is at: it started a minute ago, as `mockSite` has it by default.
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
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
})
afterEach(() => {
  // Unmounting stops the player, which pauses the audio element: it has to happen while that's still mocked.
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('the player', () => {
  it("shows what's on air at the bottom of the page, and in the navigation bar", async () => {
    mockSite()
    renderSite()
    const bar = await screen.findByRole('region', { name: 'lecteur' })
    expect(bar).toHaveTextContent('en ondes')
    expect(bar).toHaveTextContent('KRAKA')
    expect(bar).toHaveTextContent('HAUTE RIVE TAKEOVER')
    expect(bar).toHaveTextContent('rediffusion · 19 avril 2026')
    expect(screen.getByRole('button', { name: 'en ondes · kraka' })).toHaveAttribute('aria-pressed', 'false')
  })

  it("plays the playlist when the configuration can't be read", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockFetch({ '/api/config': { ok: false, error: 'Boom' }, [RADIO_URL]: onAir(KRAKA, 60) })
    renderSite()
    expect(await screen.findByRole('region', { name: 'lecteur' })).toHaveTextContent('KRAKA')
    expect(screen.getByRole('button', { name: 'en ondes · kraka' })).toBeInTheDocument()
  })

  it("says the radio is off air when what's on air can't be known", async () => {
    mockSite({ radio: { ok: false, error: 'No playlist has been chosen for the radio yet' } })
    renderSite()
    expect(await screen.findByRole('button', { name: 'hors ondes' })).toBeDisabled()
    expect(screen.queryByRole('region', { name: 'lecteur' })).not.toBeInTheDocument()
  })

  it("plays the radio from where it's at, pauses it, and plays it again where it's at by then", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    mockSite()
    renderSite()
    await startRadio()

    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/1.m3u8'))
    fire('loadedmetadata')
    fire('playing')
    expectAMinuteIn(seekedTo)
    expect(screen.getByRole('button', { name: 'en ondes · kraka' })).toHaveAttribute('aria-pressed', 'true')

    // Pausing keeps the stream.
    fireEvent.click(screen.getByRole('button', { name: 'pause' }))
    expect(audio()!.src).toBe('https://cdn.test/1.m3u8')
    expect(screen.getByRole('button', { name: 'en ondes · kraka' })).toHaveAttribute('aria-pressed', 'false')

    // Playing again half a minute later goes on with it, half a minute further.
    await act(() => vi.advanceTimersByTimeAsync(30 * 1000))
    fireEvent.click(screen.getByRole('button', { name: 'écouter la radio en ondes' }))
    expect(seekedTo).toBeGreaterThanOrEqual(90)
    expect(play).toHaveBeenCalledTimes(2)
    expect(requestsTo('GET', '/api/radio/tracks/1/stream')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'pause' })).toBeInTheDocument()
  })

  it("plays what's on air when the track it paused has ended", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    mockSite({ radio: onAir(KRAKA, 60 * 60 - 2) })
    renderSite()
    await startRadio()
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/1.m3u8'))
    fire('playing')
    fireEvent.click(screen.getByRole('button', { name: 'pause' }))

    mockSite({ radio: onAir(NEBULO, 0) })
    await act(() => vi.advanceTimersByTimeAsync(3500))
    await waitFor(() => expect(screen.getByRole('region', { name: 'lecteur' })).toHaveTextContent('NEBULO'))
    fireEvent.click(screen.getByRole('button', { name: 'écouter la radio en ondes' }))
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/2.m3u8'))
  })

  it("doesn't play again a stream that stopped working while it was paused", async () => {
    mockSite()
    renderSite()
    await startRadio()
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/1.m3u8'))
    fire('playing')
    fireEvent.click(screen.getByRole('button', { name: 'pause' }))
    fire('error')
    expect(audio()!.hasAttribute('src')).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: 'écouter la radio en ondes' }))
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/1.m3u8'))
    fire('loadedmetadata')
    expectAMinuteIn(seekedTo)
  })

  it("goes on with what's on air next when a track ends", async () => {
    mockSite()
    renderSite()
    fireEvent.click(await screen.findByRole('button', { name: 'en ondes · kraka' }))
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/1.m3u8'))

    mockSite({ radio: onAir(NEBULO, 1) })
    fire('ended')
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/2.m3u8'))
    expect(screen.getByRole('region', { name: 'lecteur' })).toHaveTextContent('NEBULO')
    expect(screen.getByRole('button', { name: 'pause' })).toBeInTheDocument()
  })

  it("plays through hls.js where the browser doesn't play HLS itself", async () => {
    vi.mocked(HTMLMediaElement.prototype.canPlayType).mockReturnValue('')
    mockSite()
    renderSite()
    await startRadio()

    await waitFor(() => expect(hlsInstances).toHaveLength(1))
    const [hls] = hlsInstances
    expect(hls.source).toBe('https://cdn.test/1.m3u8')
    expect(hls.media).toBe(audio())
    expectAMinuteIn(hls.config.startPosition)

    // A stream that stops working is asked for again.
    act(() => hls.fail())
    await waitFor(() => expect(hlsInstances).toHaveLength(2))
    expect(hls.destroyed).toBe(true)
    expect(requestsTo('GET', '/api/radio/tracks/1/stream')).toHaveLength(2)

    // Pausing keeps the stream.
    fireEvent.click(screen.getByRole('button', { name: 'pause' }))
    expect(hlsInstances[1].destroyed).toBe(false)
  })

  it('asks for a stream again when it stops working, and stops when it keeps failing', async () => {
    mockSite()
    renderSite()
    await startRadio()
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/1.m3u8'))
    fire('playing')

    // After the first failure, the stream is asked for again, and played from where the radio is at. Dropping the one
    // that failed pauses the element, which isn't taken for a pause from elsewhere.
    mockSite()
    fire('error')
    fire('pause')
    await waitFor(() => expect(requestsTo('GET', '/api/radio/tracks/1/stream')).toHaveLength(1))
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
    mockSite()
    renderSite()
    await startRadio()
    await waitFor(() => expect(play).toHaveBeenCalled())
    expect(await screen.findByRole('button', { name: 'écouter la radio en ondes' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'en ondes · kraka' })).toHaveAttribute('aria-pressed', 'false')
  })

  it("waits for the server to move along when a track ends before it has, and isn't thrown off by a stop", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    // KRAKA ends in 2 seconds, as far as the server knows.
    const ending = onAir(KRAKA, 60 * 60 - 2)
    mockSite({ radio: ending })
    renderSite()
    await startRadio()
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/1.m3u8'))

    // The track ends a little early: the server still has it on air, so the player asks again once it's over.
    fire('ended')
    await waitFor(() => expect(requestsTo('GET', RADIO_URL)).toHaveLength(2))
    // A short set, so that it can end a little early too.
    const nebulo = onAir({ ...NEBULO, durationMs: 10 * 1000 }, 0)
    mockSite({ radio: nebulo })
    await act(() => vi.advanceTimersByTimeAsync(3500))
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/2.m3u8'))

    // Stopping and playing again while the player waits for the server plays what's on air then, i.e. the end of NEBULO,
    // and the wait is dropped: it doesn't cut NEBULO short when the wait is over.
    fire('ended')
    await act(() => vi.advanceTimersByTimeAsync(10))
    fireEvent.click(screen.getByRole('button', { name: 'pause' }))
    fireEvent.click(screen.getByRole('button', { name: 'écouter la radio en ondes' }))
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/2.m3u8'))
    const plays = play.mock.calls.length
    mockSite({ radio: onAir(KRAKA, 0) })
    await act(() => vi.advanceTimersByTimeAsync(8000))
    expect(audio()?.src).toBe('https://cdn.test/2.m3u8')
    expect(play).toHaveBeenCalledTimes(plays)
  })

  it("keeps playing its track until it ends, even once something else is on air", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    mockSite({ radio: onAir(KRAKA, 60 * 60 - 2) })
    renderSite()
    await startRadio()
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/1.m3u8'))

    // The server moves along before KRAKA is over for this listener, e.g. because its sound took a while to arrive.
    mockSite({ radio: onAir(NEBULO, 0) })
    await act(() => vi.advanceTimersByTimeAsync(3500))
    await waitFor(() => expect(requestsTo('GET', RADIO_URL)).toHaveLength(1))
    expect(audio()?.src).toBe('https://cdn.test/1.m3u8')
    expect(screen.getByRole('region', { name: 'lecteur' })).toHaveTextContent('KRAKA')
    expect(screen.getByRole('button', { name: 'en ondes · kraka' })).toHaveAttribute('aria-pressed', 'true')

    fire('ended')
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/2.m3u8'))
    expect(screen.getByRole('region', { name: 'lecteur' })).toHaveTextContent('NEBULO')
  })

  it('pauses when something else pauses it, e.g. AirPods taken out, and plays again when the system plays it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    mockSite()
    renderSite()
    await startRadio()
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/1.m3u8'))
    fire('playing')

    fire('pause')
    expect(screen.getByRole('button', { name: 'écouter la radio en ondes' })).toBeInTheDocument()
    expect(audio()!.src).toBe('https://cdn.test/1.m3u8')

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
      mockSite()
      renderSite()
      await screen.findByRole('region', { name: 'lecteur' })

      act(() => handlers.play!({ action: 'play' }))
      await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/1.m3u8'))
      fire('playing')
      expect(session.metadata?.title).toBe('KRAKA')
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

  it('comes back on air on its own', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    mockSite({ radio: { ok: false, error: 'SoundCloud could not be reached' } })
    renderSite()
    expect(await screen.findByRole('button', { name: 'hors ondes' })).toBeDisabled()
    await waitFor(() => expect(requestsTo('GET', RADIO_URL)).toHaveLength(1))

    mockSite()
    await act(() => vi.advanceTimersByTimeAsync(60 * 1000))
    expect(await screen.findByRole('button', { name: 'en ondes · kraka' })).toBeEnabled()
    expect(screen.getByRole('region', { name: 'lecteur' })).toHaveTextContent('KRAKA')
  })

  it('sets the volume, mutes it, and remembers it for the next visit', async () => {
    mockSite()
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
    mockSite()
    renderSite()
    expect(await screen.findByRole('slider', { name: 'volume' })).toHaveValue('0.4')
  })
})

describe('the player, on the rotation of sets', () => {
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
  const SETS_CONFIG = { ...CONFIG, features: { 'rotation-de-sets': true } }
  const OFF_AIR = { ok: true, current: null, upcoming: [] }
  const SERVER_FAILS = { ok: false, error: 'Boom' }

  // What's on air: `set`, which started `secondsAgo` seconds ago, and lasts `durationMs`.
  function airing(set: Schema<'OnAirSet'>, secondsAgo: number, durationMs = 60 * 60 * 1000) {
    return { ok: true, current: { set, startedAt: new Date(Date.now() - secondsAgo * 1000).toISOString(), durationMs }, upcoming: [] }
  }

  function setStream(set: Schema<'OnAirSet'>, expiresAt = IN_AN_HOUR()) {
    return { [`/api/radio/sets/${set.id}/stream`]: { ok: true, url: `https://cdn.test/${set.id}.m3u8`, expiresAt } }
  }

  // The site with the `rotation-de-sets` flag on.
  function mockSets({ onAir = airing(AURORE, 60), config = SETS_CONFIG }: { onAir?: Body | Promise<Body>; config?: Body | Promise<Body> } = {}) {
    mockFetch({ '/api/config': config, [SETS_URL]: onAir, ...setStream(AURORE), ...setStream(CYAN), ...VIDEO })
  }

  const bar = () => screen.getByRole('region', { name: 'lecteur' })
  const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

  // Plays the radio until its sound arrives.
  async function playing(id: string) {
    await startRadio()
    await waitFor(() => expect(audio()?.src).toBe(`https://cdn.test/${id}.m3u8`))
    fire('loadedmetadata')
    fire('playing')
  }

  it("shows the set on air: its performers, its takeover and its session's day in Québec", async () => {
    mockSets()
    renderSite()
    const shown = await screen.findByRole('region', { name: 'lecteur' })
    expect(shown).toHaveTextContent('Aurore / Brume')
    expect(shown).toHaveTextContent('HAUTE RIVE TAKEOVER')
    expect(shown).toHaveTextContent('rediffusion · 19 avril 2026')
    expect(screen.getByRole('button', { name: 'en ondes · aurore / brume' })).toBeEnabled()
    expect(requestsTo('GET', RADIO_URL)).toHaveLength(0)

    // A set of another kind of session has no event.
    cleanup()
    mockSets({ onAir: airing(CYAN, 60) })
    renderSite()
    expect(await screen.findByRole('region', { name: 'lecteur' })).toHaveTextContent('Cyan')
    expect(document.querySelector('.player-event')).not.toBeInTheDocument()
  })

  it('asks nothing until it knows whether the flag is on', async () => {
    const config = held()
    mockSets({ config: config.body })
    renderSite()
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(requestsTo('GET', SETS_URL)).toHaveLength(0)
    expect(requestsTo('GET', RADIO_URL)).toHaveLength(0)

    await config.answer(SETS_CONFIG)
    expect(await screen.findByRole('button', { name: 'en ondes · aurore / brume' })).toBeInTheDocument()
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
      '/api/config': SETS_CONFIG,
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
  // Has the tab be shown or hidden.
  function tabShown(state: DocumentVisibilityState) {
    const visibility = vi.spyOn(document, 'visibilityState', 'get')
    act(() => {
      visibility.mockReturnValue(state)
      document.dispatchEvent(new Event('visibilitychange'))
    })
  }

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

describe("the home page's video", () => {
  const video = () => screen.queryByTitle('Parking Radio YouTube')

  // The video's cover, once it shows, which plays the video when it's clicked.
  async function cover(container: HTMLElement) {
    await waitFor(() => expect(container.querySelector('.youtube-cover img')).toBeInTheDocument())
    return container.querySelector('.youtube-cover')!
  }

  it('pauses the radio when it plays', async () => {
    mockSite()
    const { container } = renderSite('/')
    await startRadio()
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/1.m3u8'))
    fire('playing')

    fireEvent.click(await cover(container))
    expect(video()).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'écouter la radio en ondes' })).toBeInTheDocument()
    expect(audio()!.src).toBe('https://cdn.test/1.m3u8')
  })

  it('stops when the radio plays', async () => {
    mockSite()
    const { container } = renderSite('/')
    fireEvent.click(await cover(container))
    expect(video()).toBeInTheDocument()

    await startRadio()
    expect(video()).not.toBeInTheDocument()
    expect(container.querySelector('.youtube-cover img')).toBeInTheDocument()
  })

  it("keeps the radio from starting while it waits for the server to say what's on air", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    // KRAKA ends in 2 seconds.
    mockSite({ radio: onAir(KRAKA, 60 * 60 - 2) })
    const { container } = renderSite('/')
    await screen.findByRole('region', { name: 'lecteur' })
    const videoCover = await cover(container)

    // Once KRAKA is over, but before the page has asked what's on air next, playing the radio asks the server first,
    // and playing the video in the meantime stops it.
    vi.setSystemTime(Date.now() + 5000)
    mockSite({ radio: onAir(NEBULO, 1) })
    fireEvent.click(screen.getByRole('button', { name: 'écouter la radio en ondes' }))
    fireEvent.click(videoCover)
    await act(() => vi.advanceTimersByTimeAsync(100))
    expect(requestsTo('GET', RADIO_URL)).toHaveLength(1)
    expect(play).not.toHaveBeenCalled()
    expect(video()).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'écouter la radio en ondes' })).toBeInTheDocument()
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
    mockFetch({ [RADIO_URL]: onAir(KRAKA, 60), ...streamOf(KRAKA), '/api/admin/me': UNAUTHORIZED })
    render(
      <MemoryRouter initialEntries={['/contribuer']}>
        <App />
        <ToAdmin />
      </MemoryRouter>,
    )
    await startRadio()
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/1.m3u8'))
    fire('playing')
    const playing = audio()
    const pause = vi.mocked(HTMLMediaElement.prototype.pause)
    pause.mockClear()

    fireEvent.click(screen.getByRole('button', { name: 'admin' }))
    await act(() => Promise.resolve())
    expect(screen.queryByTitle('Parking Radio Contribuer')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'archives' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'lecteur' })).toHaveTextContent('KRAKA')
    expect(screen.getByRole('button', { name: 'pause' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Connexion' })).not.toBeInTheDocument()

    await loaded({})
    expect(await screen.findByRole('heading', { name: 'Connexion' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'pause' })).toBeInTheDocument()
    expect(audio()).toBe(playing)
    expect(audio()!.src).toBe('https://cdn.test/1.m3u8')
    expect(play).toHaveBeenCalledOnce()
    expect(pause).not.toHaveBeenCalled()
  })
})

describe('the radio', () => {
  const current = { track: KRAKA, startedAt: '2026-10-12T20:00:00.000Z' }
  const at = (time: string) => Date.parse(`2026-10-12T${time}Z`)

  it('is at the time since its track started', () => {
    expect(positionAt(current, at('20:12:30'))).toBe(750)
    // A clock slightly behind the server's doesn't go below the start.
    expect(positionAt(current, at('19:59:59'))).toBe(0)
  })

  it('moves along when its track ends', () => {
    expect(untilEnd(current, at('20:59:00'))).toBe(60 * 1000)
    expect(untilEnd(current, at('21:30:00'))).toBe(0)
  })

  it('says when the set was recorded', () => {
    expect(rediffusion(KRAKA)).toBe('rediffusion · 19 avril 2026')
    expect(rediffusion({ ...KRAKA, date: null })).toBe('rediffusion')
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
