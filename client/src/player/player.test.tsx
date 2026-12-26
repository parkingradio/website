import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import { MemoryRouter, useNavigate } from 'react-router'
import type { Schema } from '../api/client'
import App from '../app'
import { CONFIG, OFF_AIR, ON_AIR_SET, PLAYER_ON_AIR_URL, UNAUTHORIZED, held, mockFetch, recordedSet, requestsTo, runningTimers, stubMatchMedia, tabShown } from '../test-utils'
import type { Body } from '../test-utils'
import { PlayerProvider } from './player'
import { usePlayer } from './player-context'
import { described, positionAt, untilEnd, videoPositionAt } from './radio'
import { loadVolume, saveVolume, toggledMute } from './volume'
import { FakePlayer, fakeYouTube } from '../video/test-youtube'
import { LIVE, NOT_PLAYABLE, UNAVAILABLE, bar, playButton, streamAsks } from './test-archive'
import { hlsInstances, settle, stubChrome, stubMediaSession } from './test-player'
import { PlayerState } from '../video/youtube-api'

vi.mock('hls.js/light', async () => ({ default: (await import('./test-player')).FakeHls }))

// The radio's picture plays through a stand-in for YouTube's player (see video/test-youtube.ts), whose API is loaded
// through `loadYouTubeApi`.
const { loadYouTubeApi } = vi.hoisted(() => ({ loadYouTubeApi: vi.fn() }))
vi.mock('../video/youtube-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../video/youtube-api')>()),
  loadYouTubeApi,
}))

// A takeover that started at 21 h in Québec on April 19, which was already April 20 in UTC.
const TAKEOVER: Schema<'PublicSet'>['session'] = {
  id: 'haute-rive',
  title: 'HAUTE RIVE TAKEOVER',
  start: '2026-04-20T01:00:00.000Z',
  takeover: { id: 'collective', name: 'Haute Rive' },
}
const AURORE: Schema<'PublicSet'> = {
  ...ON_AIR_SET,
  id: 'aurore',
  performers: [
    { id: 'a', name: 'Aurore' },
    { id: 'b', name: 'Brume' },
  ],
  session: TAKEOVER,
}
const CYAN: Schema<'PublicSet'> = { ...ON_AIR_SET, id: 'cyan', performers: [{ id: 'c', name: 'Cyan' }] }

const SERVER_FAILS = { ok: false, error: 'Boom' }
const IN_AN_HOUR = () => new Date(Date.now() + 60 * 60 * 1000).toISOString()

// What's on air: `set`, which started `secondsAgo` seconds ago, and lasts `durationMs`.
function airing(set: Schema<'PublicSet'>, secondsAgo: number, durationMs = 60 * 60 * 1000) {
  return { ok: true, current: { set, startedAt: new Date(Date.now() - secondsAgo * 1000).toISOString(), durationMs }, upcoming: [] }
}

function setStream(set: Schema<'PublicSet'>, expiresAt = IN_AN_HOUR(), format: Schema<'SetStream'>['format'] = 'aac') {
  return { [`/api/sets/${set.id}/stream`]: { ok: true, url: `https://cdn.test/${set.id}.m3u8`, format, expiresAt } }
}

// The site, with `onAir` on air, AURORE by default, which started a minute ago.
function mockSets({ onAir = airing(AURORE, 60) }: { onAir?: Body | Promise<Body> } = {}) {
  mockFetch({ [PLAYER_ON_AIR_URL]: onAir, ...setStream(AURORE), ...setStream(CYAN) })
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
  fireEvent.click(await screen.findByRole('button', { name: 'écouter la radio' }))
}

// Has the audio element the player plays through report `type`, e.g. that the set ended.
function fire(type: string) {
  act(() => {
    audio()!.dispatchEvent(new Event(type))
  })
}

// Waits for the audio element to be given the stream of the set `id`, and has it report that it's heard.
const streamLoads = (id: string) => waitFor(() => expect(audio()?.getAttribute('src')).toBe(`https://cdn.test/${id}.m3u8`))
function sounds() {
  fire('loadedmetadata')
  fire('playing')
}

// Plays the radio until its sound arrives.
async function playing(id: string) {
  await startRadio()
  await streamLoads(id)
  sounds()
}

const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

// Stands in for IntersectionObserver, which jsdom doesn't have: `visible` says how much of the box is on screen, and
// `observedWith` is what the observer was last made with.
function stubIntersectionObserver() {
  const observer: { visible: (ratio: number) => void; observedWith?: IntersectionObserverInit } = { visible: () => {} }
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: { intersectionRatio: number }[]) => void, options?: IntersectionObserverInit) {
        observer.visible = (intersectionRatio) => act(() => callback([{ intersectionRatio }]))
        observer.observedWith = options
      }
      observe() {}
      disconnect() {}
    },
  )
  return observer
}

// Checks that `seconds` is where AURORE is at: it started a minute ago, as `mockSets` has it by default.
function expectAMinuteIn(seconds: number | null) {
  expect(seconds).toBeGreaterThanOrEqual(60)
  expect(seconds).toBeLessThan(65)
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
  // Waits for the bar to show `text`: it's hidden until what's on air is known.
  const barShows = (text: string) => waitFor(() => within(bar()).getByText(text))

  // Waits for the bar to say the radio is off air: only "hors ondes", next to a play button that can't be pressed.
  async function expectOffAir() {
    await barShows('hors ondes')
    expect(within(bar()).getByRole('button', { name: 'écouter la radio' })).toBeDisabled()
    expect(bar().querySelector('.live-dot, .player-artist, .player-wave, .player-meta, .volume')).not.toBeInTheDocument()
  }

  it('shows the set on air at the bottom of the page: its performers, takeover and day in Québec', async () => {
    mockSets()
    renderSite()
    await barShows('Aurore / Brume')
    expect(bar().querySelector('.player-label')).toHaveTextContent('rediffusion')
    // Only a live has a dot.
    expect(bar().querySelector('.live-dot')).not.toBeInTheDocument()
    expect(bar()).toHaveTextContent('HAUTE RIVE TAKEOVER')
    expect(bar().querySelector('.player-meta')).toHaveTextContent(/^19 avril 2026$/)
    expect(within(bar()).getByRole('button', { name: 'écouter la radio' })).toBeEnabled()

    // A set of another kind of session has no event.
    cleanup()
    mockSets({ onAir: airing(CYAN, 60) })
    renderSite()
    await barShows('Cyan')
    expect(document.querySelector('.player-event')).not.toBeInTheDocument()
  })

  it("is there, empty and hidden from screen readers, until it knows what's on air", async () => {
    const { body, answer } = held()
    mockSets({ onAir: body })
    renderSite()
    await waitFor(() => expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(1))
    expect(screen.queryByRole('region', { name: 'lecteur' })).not.toBeInTheDocument()
    expect(document.querySelector('.player')).toBeEmptyDOMElement()

    await answer(OFF_AIR)
    await expectOffAir()
  })

  it("plays the radio even when the configuration can't be read", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockFetch({ '/api/config': { ok: false, error: 'Boom' }, [PLAYER_ON_AIR_URL]: airing(AURORE, 60) })
    renderSite()
    await barShows('Aurore / Brume')
    expect(within(bar()).getByRole('button', { name: 'écouter la radio' })).toBeEnabled()
  })

  it("says the radio is off air when what's on air can't be known", async () => {
    mockSets({ onAir: SERVER_FAILS })
    renderSite()
    await expectOffAir()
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
    expect(waveform()).toHaveClass('moving')

    // Pausing keeps the stream.
    fireEvent.click(screen.getByRole('button', { name: 'pause' }))
    expect(audio()!.src).toBe('https://cdn.test/aurore.m3u8')
    expect(waveform()).not.toHaveClass('moving')

    // Playing again half a minute later goes on with it, half a minute further.
    await act(() => vi.advanceTimersByTimeAsync(30 * 1000))
    fireEvent.click(screen.getByRole('button', { name: 'écouter la radio' }))
    expect(seekedTo).toBeGreaterThanOrEqual(90)
    expect(play).toHaveBeenCalledTimes(2)
    expect(requestsTo('GET', '/api/sets/aurore/stream')).toHaveLength(1)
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

    fireEvent.click(screen.getByRole('button', { name: 'écouter la radio' }))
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
    expect(requestsTo('GET', '/api/sets/aurore/stream')).toHaveLength(2)

    // Pausing keeps the stream.
    fireEvent.click(screen.getByRole('button', { name: 'pause' }))
    expect(hlsInstances[1].destroyed).toBe(false)
  })

  describe('a set in MP3', () => {
    // AURORE is on air, a minute in, and only in MP3, unless `onAir` says otherwise. CYAN is in AAC.
    const mockMp3 = (onAir = airing(AURORE, 60)) =>
      mockFetch({ [PLAYER_ON_AIR_URL]: onAir, ...setStream(AURORE, IN_AN_HOUR(), 'mp3'), ...setStream(CYAN) })
    // Presses play, and waits for the browser to be asked to play the stream itself.
    async function startMp3() {
      mockMp3()
      renderSite()
      await startRadio()
      await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/aurore.m3u8'))
    }

    it('goes on through hls.js, where the radio is at by then, when the browser fails to load it, like Chrome', async () => {
      const failToLoad = stubChrome()
      vi.useFakeTimers({ shouldAdvanceTime: true })
      await startMp3()
      expect(hlsInstances).toHaveLength(0)
      await later(10 * 1000)
      failToLoad(audio()!)

      await waitFor(() => expect(hlsInstances).toHaveLength(1))
      const [hls] = hlsInstances
      expect(hls.source).toBe('https://cdn.test/aurore.m3u8')
      expect(hls.media).toBe(audio())
      expect(hls.config.startPosition).toBeGreaterThanOrEqual(70)
      expect(hls.config.startPosition).toBeLessThan(75)
      expect(play).toHaveBeenCalledTimes(2)
      expect(streamAsks('aurore')).toBe(1)
      expect(screen.getByRole('button', { name: 'pause' })).toBeInTheDocument()

      // Once hls.js can't play it either, it's asked for again.
      fire('playing')
      act(() => hls.fail())
      await waitFor(() => expect(streamAsks('aurore')).toBe(2))
      expect(hls.destroyed).toBe(true)
      await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/aurore.m3u8'))
    })

    it('is played by a browser that loads it itself, like Safari, which asks for it again when it stops working', async () => {
      const failToLoad = stubChrome()
      await startMp3()
      fire('loadedmetadata')
      fire('playing')
      expectAMinuteIn(seekedTo)

      failToLoad(audio()!)
      await waitFor(() => expect(streamAsks('aurore')).toBe(2))
      await waitFor(() => expect(play).toHaveBeenCalledTimes(2))
      expect(hlsInstances).toHaveLength(0)
    })

    it('is asked for again when it fails without the MediaSource that hls.js needs, like on iPhones', async () => {
      vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockReturnValue(false)
      await startMp3()
      fire('error')
      await waitFor(() => expect(play).toHaveBeenCalledTimes(2))
      expect(streamAsks('aurore')).toBe(2)
      expect(hlsInstances).toHaveLength(0)
    })

    it('stays paused when it’s paused before hls.js takes over, and plays again', async () => {
      const failToLoad = stubChrome()
      await startMp3()
      failToLoad(audio()!)
      fireEvent.click(screen.getByRole('button', { name: 'pause' }))
      await settle()
      expect(hlsInstances).toHaveLength(0)
      expect(play).toHaveBeenCalledTimes(1)

      fireEvent.click(screen.getByRole('button', { name: 'écouter la radio' }))
      await waitFor(() => expect(play).toHaveBeenCalledTimes(2))
      failToLoad(audio()!)
      await waitFor(() => expect(hlsInstances).toHaveLength(1))
      expectAMinuteIn(hlsInstances[0].config.startPosition)
    })

    it('plays when it’s paused, then played again, before hls.js takes over', async () => {
      const failToLoad = stubChrome()
      await startMp3()
      failToLoad(audio()!)
      fireEvent.click(screen.getByRole('button', { name: 'pause' }))
      fireEvent.click(screen.getByRole('button', { name: 'écouter la radio' }))

      // The browser refused to play it, so it's asked for again.
      await waitFor(() => expect(streamAsks('aurore')).toBe(2))
      await waitFor(() => expect(play).toHaveBeenCalledTimes(3))
      failToLoad(audio()!)
      await waitFor(() => expect(hlsInstances).toHaveLength(1))
      expect(audio()!.paused).toBe(false)
      expect(screen.getByRole('button', { name: 'pause' })).toBeInTheDocument()
    })

    it('comes after one in AAC, and before another, which the browser plays itself', async () => {
      const failToLoad = stubChrome()
      vi.useFakeTimers({ shouldAdvanceTime: true })
      mockMp3(airing(CYAN, 60))
      renderSite()
      await playing('cyan')

      mockMp3(airing(AURORE, 0))
      await later(30 * 1000)
      await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/aurore.m3u8'))
      failToLoad(audio()!)
      await waitFor(() => expect(hlsInstances).toHaveLength(1))
      fire('playing')

      mockMp3(airing(CYAN, 0))
      await later(30 * 1000)
      await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/cyan.m3u8'))
      expect(hlsInstances).toHaveLength(1)
      expect(hlsInstances[0].destroyed).toBe(true)
    })
  })

  it('asks for a stream in AAC again when the browser fails to load it, without hls.js', async () => {
    const failToLoad = stubChrome()
    mockSets()
    renderSite()
    await startRadio()
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/aurore.m3u8'))
    failToLoad(audio()!)
    await waitFor(() => expect(play).toHaveBeenCalledTimes(2))
    expect(streamAsks('aurore')).toBe(2)
    expect(hlsInstances).toHaveLength(0)
  })

  it('asks for a stream again at once when it stops working, then waits when it fails again', async () => {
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
    await waitFor(() => expect(requestsTo('GET', '/api/sets/aurore/stream')).toHaveLength(1))
    await waitFor(() => expect(play).toHaveBeenCalledTimes(2))
    fire('loadedmetadata')
    expectAMinuteIn(seekedTo)

    // Once it failed again without playing in between, it isn't asked for again at once.
    fire('error')
    await settle()
    expect(audio()!.hasAttribute('src')).toBe(false)
    expect(requestsTo('GET', '/api/sets/aurore/stream')).toHaveLength(1)
    expect(play).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('button', { name: 'pause' })).toBeInTheDocument()
  })

  it('stops when the browser refuses to play while the page is visible', async () => {
    play.mockRejectedValue(new DOMException('Not allowed', 'NotAllowedError'))
    mockSets()
    renderSite()
    await startRadio()
    await waitFor(() => expect(play).toHaveBeenCalled())
    expect(await screen.findByRole('button', { name: 'écouter la radio' })).toBeInTheDocument()
  })

  it('pauses when something else pauses it, e.g. AirPods taken out, and plays again when the system plays it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    mockSets()
    renderSite()
    await startRadio()
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/aurore.m3u8'))
    fire('playing')

    fire('pause')
    expect(screen.getByRole('button', { name: 'écouter la radio' })).toBeInTheDocument()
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
      await barShows('Aurore / Brume')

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
      expect(screen.getByRole('button', { name: 'écouter la radio' })).toBeInTheDocument()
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
    expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(1)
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
    await expectOffAir()
    expect(audio()!.hasAttribute('src')).toBe(false)
  })

  it("goes on with what it last heard while the server can't be asked, until that set ends", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    // AURORE ends in a minute.
    mockSets({ onAir: airing(AURORE, 60, 2 * 60 * 1000) })
    renderSite()
    await barShows('Aurore / Brume')

    mockSets({ onAir: SERVER_FAILS })
    await later(30 * 1000)
    expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(1)
    expect(bar()).toHaveTextContent('Aurore / Brume')
    expect(within(bar()).getByRole('button', { name: 'écouter la radio' })).toBeEnabled()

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
    // The radio then waits, until the server says that it's off air.
    await barShows('la radio reprendra dès que possible')
    expect(screen.getByRole('button', { name: 'pause' })).toBeInTheDocument()
    mockSets({ onAir: OFF_AIR })
    await later(30 * 1000)
    await expectOffAir()
  })

  it('comes back on air within 30 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    mockSets({ onAir: OFF_AIR })
    renderSite()
    await expectOffAir()

    mockSets()
    await later(30 * 1000)
    await barShows('Aurore / Brume')
    expect(within(bar()).getByRole('button', { name: 'écouter la radio' })).toBeEnabled()
  })

  it("doesn't ask again and again when the browser's clock is ahead", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    // By the browser's clock, AURORE ended 5 seconds ago, but the server still has it on air.
    mockSets({ onAir: airing(AURORE, 60 * 60 + 5) })
    renderSite()
    await waitFor(() => expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(1))

    // Playing it asks the server first, but no sooner than 10 seconds after its last answer.
    await startRadio()
    await later(8 * 1000)
    expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(1)
    await later(3 * 1000)
    expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(2)
    await later(5 * 1000)
    expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(2)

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
    expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(1)
    await later(5 * 1000)
    expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(2)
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
    fireEvent.click(screen.getByRole('button', { name: 'écouter la radio' }))
    expect(audio()?.src).toBe('https://cdn.test/cyan.m3u8')
  })

  it("plays right away, even after a long while, with a stream it kept ready, and doesn't wait for the server", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    // The stream it gets first expires in a minute and a half.
    mockFetch({
      [PLAYER_ON_AIR_URL]: airing(AURORE, 60),
      ...setStream(AURORE, new Date(Date.now() + 90 * 1000).toISOString()),
    })
    renderSite()
    await barShows('Aurore / Brume')

    mockSets()
    await later(40 * 1000)
    const asked = requestsTo('GET', PLAYER_ON_AIR_URL).length
    fireEvent.click(screen.getByRole('button', { name: 'écouter la radio' }))
    expect(audio()?.src).toBe('https://cdn.test/aurore.m3u8')
    expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(asked)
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
    await waitFor(() => expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(1))

    shown('hidden')
    await later(90 * 1000)
    expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(1)
    shown('visible')
    await waitFor(() => expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(2))

    // Shown again within 30 seconds of its last answer, it doesn't.
    shown('hidden')
    await later(1000)
    shown('visible')
    await later(1000)
    expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(2)
  })
  it('asks once the tab is shown again when it was due to ask while it was hidden, e.g. once a set ended', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    // AURORE ends in 3 seconds.
    mockSets({ onAir: airing(AURORE, 60 * 60 - 3) })
    renderSite()
    await waitFor(() => expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(1))

    // It would ask 10 seconds after its answer, but the tab is hidden then.
    tabShown('hidden')
    mockSets({ onAir: airing(CYAN, 0) })
    await later(12 * 1000)
    expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(0)
    tabShown('visible')
    await waitFor(() => expect(bar()).toHaveTextContent('Cyan'))
    expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(1)

    // And goes on asking.
    await later(30 * 1000)
    expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(2)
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
      expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(2)

      // Paused from the lock screen, it stops asking, and played again from it, it plays what it knows right away, then
      // what the server says.
      act(() => handlers.pause!({ action: 'pause' }))
      mockSets({ onAir: airing(CYAN, 0) })
      await later(60 * 1000)
      expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(0)
      act(() => handlers.play!({ action: 'play' }))
      expect(play).toHaveBeenCalledTimes(2)
      expect(audio()?.src).toBe('https://cdn.test/aurore.m3u8')
      await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/cyan.m3u8'))
      expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(1)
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
    await barShows('Aurore / Brume')

    // The next request takes a while to be answered.
    const late = held()
    mockSets({ onAir: late.body })
    await later(11 * 1000)
    expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(1)

    // Playing asks again, since AURORE is over, and that's answered first.
    mockSets({ onAir: airing(CYAN, 0) })
    fireEvent.click(screen.getByRole('button', { name: 'écouter la radio' }))
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/cyan.m3u8'))

    await late.answer(airing(AURORE, 0))
    expect(audio()?.src).toBe('https://cdn.test/cyan.m3u8')
    expect(bar()).toHaveTextContent('Cyan')
  })

  it('keeps what changed of the set it plays when it plays it again, after a pause or once its stream stopped working', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const startedAt = new Date(Date.now() - 60 * 1000).toISOString()
    const answer = (set: Schema<'PublicSet'>) => ({ ok: true, current: { set, startedAt, durationMs: 60 * 60 * 1000 }, upcoming: [] })
    mockSets({ onAir: answer(AURORE) })
    renderSite()
    await playing('aurore')
    fireEvent.click(screen.getByRole('button', { name: 'pause' }))

    mockSets({ onAir: answer({ ...AURORE, performers: [{ id: 'a', name: 'Aurora' }] }) })
    await later(30 * 1000)
    await waitFor(() => expect(bar()).toHaveTextContent('Aurora'))
    fireEvent.click(screen.getByRole('button', { name: 'écouter la radio' }))
    expect(play).toHaveBeenCalledTimes(2)
    expect(bar()).toHaveTextContent('Aurora')

    // Its stream is asked for again, and picks up where the radio is at.
    fire('error')
    await waitFor(() => expect(requestsTo('GET', '/api/sets/aurore/stream')).toHaveLength(1))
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
    await waitFor(() => expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(1))

    unmount()
    await later(2 * 60 * 1000)
    expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(1)
  })
})

describe('while the radio waits', () => {
  const HOUR = 60 * 60 * 1000
  const status = () => within(bar()).getByRole('status')

  // The server, with `onAir` on air, which has to be the same from one time to the next for the same set to go on, and
  // these streams, or why they can't be had.
  const answer = (onAir: Body | Promise<Body>, ...streams: Record<string, Body | Promise<Body>>[]) => mockFetch(Object.assign({ [PLAYER_ON_AIR_URL]: onAir }, ...streams))
  const noStream = (set: Schema<'PublicSet'>, body = UNAVAILABLE()) => ({ [`/api/sets/${set.id}/stream`]: body })
  // Until the player next asks what's on air.
  const nextPoll = () => later(30 * 1000)
  // Lets what's under way happen, without going on to the next poll.
  const settleTimers = () => later(100)

  async function expectWaiting() {
    await waitFor(() => expect(status()).toHaveTextContent('la radio reprendra dès que possible'))
    expect(bar().querySelector('.player-meta')).toHaveTextContent(/^la radio reprendra dès que possible$/)
    expect(playButton()).toHaveAccessibleName('pause')
    expect(bar().querySelector('.player-wave')).not.toHaveClass('moving')
  }
  function expectHeard() {
    expect(status()).toBeEmptyDOMElement()
    expect(playButton()).toHaveAccessibleName('pause')
    expect(bar().querySelector('.player-wave')).toHaveClass('moving')
  }
  function expectStopped() {
    expect(playButton()).toHaveAccessibleName('écouter la radio')
    expect(screen.queryByText('la radio reprendra dès que possible')).not.toBeInTheDocument()
  }
  // Plays AURORE, which started a minute ago, and lasts `durationMs`, until it's heard. Returns what the server answers.
  async function playAurore(durationMs = 10 * HOUR) {
    const aurore = airing(AURORE, 60, durationMs)
    answer(aurore, setStream(AURORE))
    renderSite()
    await playing('aurore')
    expectHeard()
    return aurore
  }

  // Presses play on AURORE, whose stream can't be had. Returns what the server answers.
  async function waitForAurore(set = AURORE, path?: string) {
    const aurore = airing(set, 60, 10 * HOUR)
    answer(aurore, noStream(set))
    renderSite(path)
    await startRadio()
    await expectWaiting()
    return aurore
  }

  beforeEach(() => {
    FakePlayer.players = []
    vi.useFakeTimers({ shouldAdvanceTime: true })
  })

  it('says so once the next set’s stream can’t be had, and is heard again once it can, where the radio is by then', async () => {
    await playAurore()
    // Screen readers only read what changes in what was already there.
    const said = status()

    const cyan = airing(CYAN, 10)
    answer(cyan, noStream(CYAN))
    await nextPoll()
    await expectWaiting()
    expect(status()).toBe(said)
    expect(bar()).toHaveTextContent('Cyan')

    answer(cyan, setStream(CYAN))
    await nextPoll()
    await streamLoads('cyan')
    // It isn't heard yet.
    await expectWaiting()
    sounds()
    expect(seekedTo).toBeGreaterThanOrEqual(70)
    expect(seekedTo).toBeLessThan(80)
    expectHeard()
    expect(bar().querySelector('.player-meta')).toHaveTextContent(/^23 octobre 2026$/)
  })

  // Safari moves an element that's played again without waiting for its sound, and only says that it plays before it has.
  it('shows that it’s heard again after a pause, whether the browser says so before or after it has moved to where the radio is', async () => {
    const seeking = vi.spyOn(HTMLMediaElement.prototype, 'seeking', 'get').mockReturnValue(false)
    const paused = vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockReturnValue(false)
    const ready = vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(HTMLMediaElement.HAVE_ENOUGH_DATA)
    await playAurore()
    fireEvent.click(playButton())
    paused.mockReturnValue(true)
    fireEvent.click(playButton())
    // It hasn't started yet.
    fire('seeked')
    expect(bar()).toHaveClass('loading')
    paused.mockReturnValue(false)
    seeking.mockReturnValue(true)
    fire('playing')
    expect(bar()).toHaveClass('loading')
    seeking.mockReturnValue(false)
    // Without any sound yet.
    ready.mockReturnValue(HTMLMediaElement.HAVE_METADATA)
    fire('seeked')
    expect(bar()).toHaveClass('loading')
    ready.mockReturnValue(HTMLMediaElement.HAVE_ENOUGH_DATA)
    fire('seeked')
    expect(bar()).not.toHaveClass('loading')
    expectHeard()
  })

  it('doesn’t say anything while a stream only takes a while', async () => {
    const stream = held()
    answer(airing(AURORE, 60), { '/api/sets/aurore/stream': stream.body })
    renderSite()
    await startRadio()
    await later(5 * 1000)
    expect(bar()).toHaveClass('loading')
    expect(status()).toBeEmptyDOMElement()
  })

  it('goes through a set that can’t be played at all, trying once with each answer, and plays the next one', async () => {
    await playAurore()
    const cyan = airing(CYAN, 0)
    answer(cyan, noStream(CYAN, NOT_PLAYABLE()))
    for (let poll = 1; poll <= 10; poll++) {
      await nextPoll()
      await waitFor(() => expect(streamAsks('cyan')).toBe(poll))
    }
    expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(10)
    await expectWaiting()
    expect(play).toHaveBeenCalledOnce()

    answer(airing(AURORE, 0), setStream(AURORE))
    await nextPoll()
    await streamLoads('aurore')
    sounds()
    expectHeard()
  })

  it('is heard without another click after play was pressed without a stream, which readies the audio element', async () => {
    const aurore = airing(AURORE, 60)
    answer(aurore, noStream(AURORE))
    renderSite()
    await waitFor(() => expect(bar()).toHaveTextContent('Aurore / Brume'))
    await waitFor(() => expect(streamAsks('aurore')).toBe(1))
    expect(HTMLMediaElement.prototype.load).not.toHaveBeenCalled()
    fireEvent.click(playButton())
    expect(HTMLMediaElement.prototype.load).toHaveBeenCalledOnce()
    await expectWaiting()

    answer(aurore, setStream(AURORE))
    await nextPoll()
    await streamLoads('aurore')
    sounds()
    expectHeard()
  })

  it('plays once when a stream takes longer to arrive than the player takes to ask again', async () => {
    const aurore = await waitForAurore()
    const stream = held()
    answer(aurore, { '/api/sets/aurore/stream': stream.body })
    await later(75 * 1000)
    expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(2)
    expect(streamAsks('aurore')).toBe(1)
    await stream.answer(setStream(AURORE)['/api/sets/aurore/stream'])
    await streamLoads('aurore')
    expect(play).toHaveBeenCalledOnce()
  })

  it('tries a stream that fails to load once with each answer, asking for it again', async () => {
    const aurore = await playAurore()
    // Asked for again at once the first time only.
    fire('error')
    await streamLoads('aurore')
    fire('error')
    await expectWaiting()

    answer(aurore, setStream(AURORE))
    for (let poll = 1; poll <= 3; poll++) {
      await nextPoll()
      await streamLoads('aurore')
      fire('error')
      await settleTimers()
      expect(streamAsks('aurore')).toBe(poll)
      expect(play).toHaveBeenCalledTimes(2 + poll)
    }
    await expectWaiting()
  })

  it('still waits when the browser says that it plays as it moves to where the radio is, then fails', async () => {
    await playAurore()
    const seeking = vi.spyOn(HTMLMediaElement.prototype, 'seeking', 'get').mockReturnValue(true)
    fire('error')
    await streamLoads('aurore')
    sounds()
    await expectWaiting()
    fire('error')
    await settleTimers()
    expect(play).toHaveBeenCalledTimes(2)
    expect(streamAsks('aurore')).toBe(2)

    await nextPoll()
    await streamLoads('aurore')
    sounds()
    await expectWaiting()
    seeking.mockReturnValue(false)
    fire('playing')
    expectHeard()
  })

  it('asks again at once at most every 30 seconds for a stream that starts, then breaks, over and over', async () => {
    const aurore = await playAurore()
    answer(aurore, setStream(AURORE))
    fire('error')
    await streamLoads('aurore')
    fire('playing')
    expectHeard()

    fire('error')
    await settleTimers()
    await expectWaiting()
    expect(streamAsks('aurore')).toBe(1)

    await nextPoll()
    await streamLoads('aurore')
    fire('playing')
    expect(streamAsks('aurore')).toBe(2)
    await later(5 * 1000)
    fire('error')
    await streamLoads('aurore')
    expect(streamAsks('aurore')).toBe(3)
  })

  it.each([
    ['', 'maybe' as const],
    [' through hls.js', '' as const],
  ])('starts again a stream that is still loading at the next answer%s, without asking for it again', async (_, playsHls) => {
    vi.mocked(HTMLMediaElement.prototype.canPlayType).mockReturnValue(playsHls)
    const aurore = await waitForAurore()
    answer(aurore, setStream(AURORE))
    await nextPoll()
    await waitFor(() => expect(play).toHaveBeenCalledOnce())
    await nextPoll()
    await waitFor(() => expect(play).toHaveBeenCalledTimes(2))
    expect(hlsInstances.map(({ destroyed }) => destroyed)).toEqual(playsHls ? [] : [true, false])
    expect(streamAsks('aurore')).toBe(1)
    fire('playing')
    expectHeard()
    await nextPoll()
    expect(play).toHaveBeenCalledTimes(2)
  })

  // Has CYAN go on air while the page is hidden, where the browser refuses to play it.
  async function refusedWhileHidden() {
    await playAurore()
    tabShown('hidden')
    play.mockRejectedValue(new DOMException('Not allowed', 'NotAllowedError'))
    answer(airing(CYAN, 0), setStream(CYAN))
    await nextPoll()
    await expectWaiting()
    expect(audio()!.hasAttribute('src')).toBe(false)
  }

  it('waits when the browser refuses to play while the page is hidden, and tries again as soon as it’s shown', async () => {
    await refusedWhileHidden()
    play.mockResolvedValue()
    await later(1000)
    tabShown('visible')
    await waitFor(() => expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(2))
    await streamLoads('cyan')
    sounds()
    expectHeard()
    expect(streamAsks('cyan')).toBe(1)
  })

  it('stays paused when the browser says that it refused to play once the radio is paused', async () => {
    let refuse!: (error: Error) => void
    play.mockImplementation(() => new Promise((_, reject) => (refuse = reject)))
    const aurore = airing(AURORE, 60)
    answer(aurore, setStream(AURORE))
    renderSite()
    await startRadio()
    await streamLoads('aurore')
    fireEvent.click(playButton())
    tabShown('hidden')
    await act(async () => refuse(new DOMException('Not allowed', 'NotAllowedError')))
    await nextPoll()
    await nextPoll()
    expectStopped()
    expect(play).toHaveBeenCalledOnce()
  })

  it('stops when the browser still refuses to play once the page is shown', async () => {
    await refusedWhileHidden()
    tabShown('visible')
    await waitFor(expectStopped)
  })

  it('waits when a set ends while the server can’t be reached, and plays what’s on air once the server has moved along', async () => {
    // AURORE ends in a minute.
    const aurore = await playAurore(2 * 60 * 1000)
    answer(SERVER_FAILS)
    await later(60 * 1000)
    fire('ended')
    await later(15 * 1000)
    await expectWaiting()
    expect(bar()).toHaveTextContent('Aurore / Brume')

    // The server is back, but still has AURORE on air, which has ended.
    answer(aurore, setStream(AURORE))
    await nextPoll()
    await waitFor(() => expect(requestsTo('GET', PLAYER_ON_AIR_URL).length).toBeGreaterThan(0))
    await settleTimers()
    expect(play).toHaveBeenCalledOnce()
    await expectWaiting()

    answer(airing(CYAN, 0), setStream(CYAN))
    await nextPoll()
    await streamLoads('cyan')
    sounds()
    expectHeard()
  })

  it('doesn’t try again a set that has ended by the clock, which the server still has on air', async () => {
    const aurore = await waitForAurore()
    answer(aurore, setStream(AURORE))
    vi.setSystemTime(Date.now() + 3 * HOUR)
    aurore.current.durationMs = 2 * HOUR
    await nextPoll()
    await waitFor(() => expect(streamAsks('aurore')).toBe(1))
    await settleTimers()
    expect(play).not.toHaveBeenCalled()
    await expectWaiting()
  })

  it('says nothing over a set that’s still heard once it has ended by the clock, while the server can’t be reached', async () => {
    await playAurore(2 * 60 * 1000)
    answer(SERVER_FAILS)
    await later(90 * 1000)
    await waitFor(() => expect(requestsTo('GET', PLAYER_ON_AIR_URL).length).toBeGreaterThanOrEqual(3))
    await settleTimers()
    expectHeard()
  })

  it('says so when the browser never says that the set has ended, while the server can’t be reached', async () => {
    await playAurore(2 * 60 * 1000)
    answer(SERVER_FAILS)
    fire('waiting')
    await later(90 * 1000)
    await expectWaiting()
    answer(airing(CYAN, 0), setStream(CYAN))
    await nextPoll()
    await streamLoads('cyan')
    sounds()
    expectHeard()
  })

  it('stays stopped when play is pressed once the set has ended, and the server can’t be reached', async () => {
    answer(airing(AURORE, 60 * 60 + 5))
    renderSite()
    await waitFor(() => expect(playButton()).toHaveAccessibleName('écouter la radio'))
    expect(HTMLMediaElement.prototype.load).not.toHaveBeenCalled()
    // The audio element is readied all the same, since what's on air by then can be played.
    await startRadio()
    expect(HTMLMediaElement.prototype.load).toHaveBeenCalledOnce()
    answer(SERVER_FAILS)
    await later(11 * 1000)
    await waitFor(() => expect(bar()).toHaveTextContent('hors ondes'))
    expectStopped()
  })

  it('tries again even when the server can’t say what’s on air, until the set ends', async () => {
    await waitForAurore()
    answer(SERVER_FAILS, setStream(AURORE))
    await nextPoll()
    await streamLoads('aurore')
    sounds()
    expectHeard()
  })

  it('no longer waits once it’s paused, and ignores a stream that arrives afterwards', async () => {
    const aurore = await waitForAurore()
    const stream = held()
    answer(aurore, { '/api/sets/aurore/stream': stream.body })
    await nextPoll()
    await waitFor(() => expect(streamAsks('aurore')).toBe(1))
    fireEvent.click(playButton())
    expectStopped()
    await stream.answer(setStream(AURORE)['/api/sets/aurore/stream'])
    await nextPoll()
    await nextPoll()
    expectStopped()
    expect(play).not.toHaveBeenCalled()
  })

  it('cuts to a live that starts', async () => {
    const aurore = await waitForAurore()
    answer({ ...aurore, live: LIVE }, setStream(AURORE))
    await nextPoll()
    await waitFor(() => expect(FakePlayer.last?.calls).toEqual(['load liveVideo01']))
    FakePlayer.last!.plays()
    expectHeard()
    await nextPoll()
    expect(play).not.toHaveBeenCalled()
  })

  it('plays from the picture once its cover is clicked, which the next answers leave alone, and waits again if YouTube fails', async () => {
    const filmed = { ...AURORE, youtubeVideo: { id: 'aurore-vid1', url: 'https://www.youtube.com/watch?v=aurore-vid1' } }
    const aurore = await waitForAurore(filmed, '/')
    fireEvent.click(await screen.findByRole('button', { name: "voir l'image" }))
    expect(status()).toBeEmptyDOMElement()
    FakePlayer.last!.plays()
    expectHeard()
    answer(aurore, setStream(filmed))
    await nextPoll()
    await waitFor(() => expect(streamAsks('aurore')).toBe(1))
    expectHeard()
    expect(play).not.toHaveBeenCalled()

    // It's paused, and turned on again, but YouTube doesn't play it this time, nor SoundCloud.
    fireEvent.click(playButton())
    answer(aurore, noStream(filmed))
    vi.setSystemTime(Date.now() + 2 * HOUR)
    fireEvent.click(await screen.findByRole('button', { name: "voir l'image" }))
    FakePlayer.last!.refuses()
    await expectWaiting()
  })

  it('is over once a set from Archives is played, which the next answers leave alone', async () => {
    const talia = recordedSet('talia', ['Talia'], '2026-11-14T20:00:00-05:00')
    const archives = { '/api/config': { ...CONFIG, features: { 'nouvelles-archives': true } }, '/api/sets?recorded=true&cancelled=false': { ok: true, sets: [talia] } }
    const aurore = airing(AURORE, 60)
    answer(aurore, noStream(AURORE), setStream(talia), archives)
    renderSite('/archives')
    await startRadio()
    await expectWaiting()

    fireEvent.click(await screen.findByRole('button', { name: /^écouter : Talia,/ }))
    await streamLoads('talia')
    fire('playing')
    answer(aurore, setStream(AURORE), archives)
    await nextPoll()
    await waitFor(() => expect(streamAsks('aurore')).toBe(1))
    expect(audio()!.src).toBe('https://cdn.test/talia.m3u8')
    expect(play).toHaveBeenCalledOnce()
    expect(playButton()).toHaveAccessibleName(/^pause : Talia,/)
  })

  it('stops once it has waited for 4 hours, whatever the sets meanwhile, even as a live starts', async () => {
    await waitForAurore()
    const cyan = airing(CYAN, 0, 10 * HOUR)
    answer(cyan, noStream(CYAN))
    vi.setSystemTime(Date.now() + 3.9 * HOUR)
    await nextPoll()
    await waitFor(() => expect(bar()).toHaveTextContent('Cyan'))
    await expectWaiting()

    vi.setSystemTime(Date.now() + 0.1 * HOUR)
    answer({ ...cyan, live: LIVE }, setStream(CYAN))
    await nextPoll()
    await waitFor(() => expect(bar()).toHaveTextContent('NUIT EN DIRECT'))
    expectStopped()
    expect(FakePlayer.last?.calls ?? []).not.toContain('load liveVideo01')
  })

  it('stops as soon as the page is shown again after 4 hours, before a stream that was loading can be heard', async () => {
    const aurore = await waitForAurore()
    answer(aurore, setStream(AURORE))
    await nextPoll()
    await streamLoads('aurore')
    tabShown('hidden')
    vi.setSystemTime(Date.now() + 8 * HOUR)
    tabShown('visible')
    expect(audio()!.hasAttribute('src')).toBe(false)
    expectStopped()
  })

  it.each([
    ['before the server says what’s next', false],
    ['while the next set’s stream is asked for', true],
  ])('stops 4 hours after a set ended when the phone suspended the page %s, although nothing had failed', async (_, answered) => {
    await playAurore(2 * 60 * 1000)
    const [next, stream] = [held(), held()]
    const cyan = airing(CYAN, -60, 10 * HOUR)
    answer(answered ? cyan : next.body, { '/api/sets/cyan/stream': stream.body })
    await later(60 * 1000)
    fire('ended')
    await later(11 * 1000)
    if (answered) await waitFor(() => expect(streamAsks('cyan')).toBe(1))
    expect(bar()).toHaveClass('loading')
    expect(status()).toBeEmptyDOMElement()

    tabShown('hidden')
    vi.setSystemTime(Date.now() + 8 * HOUR)
    tabShown('visible')
    expectStopped()
    await next.answer(cyan)
    await stream.answer(setStream(CYAN)['/api/sets/cyan/stream'])
    await nextPoll()
    expectStopped()
    expect(play).toHaveBeenCalledOnce()
  })

  it('counts the 4 hours again once it has been heard', async () => {
    const aurore = await waitForAurore()
    vi.setSystemTime(Date.now() + 3 * HOUR)
    answer(aurore, setStream(AURORE))
    await nextPoll()
    await streamLoads('aurore')
    sounds()
    expectHeard()

    answer(aurore, noStream(AURORE))
    fire('error')
    await expectWaiting()
    vi.setSystemTime(Date.now() + 3 * HOUR)
    await nextPoll()
    await waitFor(() => expect(streamAsks('aurore')).toBe(2))
    await expectWaiting()
  })
})

describe("the radio's picture", () => {
  // AURORE, filmed: its track starts 4.5 seconds into its video.
  const FILMED: Schema<'PublicSet'> = {
    ...AURORE,
    youtubeVideo: { id: 'aurore-vid1', url: 'https://www.youtube.com/watch?v=aurore-vid1' },
    youtubeVideoOffsetMs: 4500,
    cover: 'https://i.ytimg.com/vi/aurore-vid1/maxresdefault.jpg',
  }
  const CYAN_FILMED: Schema<'PublicSet'> = {
    ...CYAN,
    youtubeVideo: { id: 'cyan-video1', url: 'https://www.youtube.com/watch?v=cyan-video1' },
    cover: 'https://i.ytimg.com/vi/cyan-video1/maxresdefault.jpg',
  }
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
    mockFetch({ [PLAYER_ON_AIR_URL]: onAir, ...setStream(FILMED), ...setStream(CYAN_FILMED) })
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
    mockFetch({ [PLAYER_ON_AIR_URL]: airing(FILMED, 60), ...setStream(FILMED) })
    const site = renderSite('/')
    // YouTube's player is made with the home page, laid over the box, unseen, with the video cued where the radio is.
    await waitFor(() => expect(site.container.querySelector('.youtube-cover img')).toHaveAttribute('src', 'https://i.ytimg.com/vi/aurore-vid1/maxresdefault.jpg'))
    await screen.findByRole('button', { name: "voir l'image" })
    expect(FakePlayer.players).toHaveLength(1)
    expect(player().calls).toHaveLength(1)
    const [, cued] = /^cue aurore-vid1 at ([\d.]+)$/.exec(player().calls[0])!
    expectAMinuteIn(Number(cued) - 4.5)
    expect(shownPicture()).toHaveClass('docked', 'idle')
    expect(screen.getByRole('button', { name: 'écouter la radio' })).toBeInTheDocument()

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

  it("shows the set's cover as the server gives it, rather than making it from its video", async () => {
    await home(airing({ ...FILMED, cover: 'https://covers.test/aurore.jpg' }, 60))
    expect(document.querySelector('.youtube-cover img')).toHaveAttribute('src', 'https://covers.test/aurore.jpg')
  })

  it('shows only the box for a set without a cover, which still turns the picture on', async () => {
    await home(airing({ ...FILMED, cover: null }, 60))
    expect(document.querySelector('.youtube-cover img')).not.toBeInTheDocument()
    showPicture()
    expect(shownPicture()).not.toHaveClass('idle')
  })

  it('stops the radio with the floating picture’s « × », which plays from its stream again, with the cover in the box', async () => {
    await home()
    heard()
    stopFromFloating()
    expect(playButton()).toHaveAccessibleName('écouter la radio')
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
    expect(playButton()).toHaveAccessibleName('écouter la radio')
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
    await waitFor(() => expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(2))
    expect(player().calls.filter((call) => call.startsWith('load'))).toEqual([])
    expect(play).not.toHaveBeenCalled()

    mockFetch({ [PLAYER_ON_AIR_URL]: airing(CYAN_FILMED, 1), ...setStream(FILMED), ...setStream(CYAN_FILMED) })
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

    mockFetch({ [PLAYER_ON_AIR_URL]: airing(CYAN_FILMED, 1), ...setStream(FILMED), ...setStream(CYAN_FILMED) })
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
    mockFetch({ [PLAYER_ON_AIR_URL]: airing(CYAN, 1), ...setStream(FILMED), ...setStream(CYAN) })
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
    mockFetch({ [PLAYER_ON_AIR_URL]: SERVER_FAILS, ...setStream(FILMED) })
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
    // It's destroyed a moment after, which isn't waited for.
    await runningTimers(() => {
      fire('playing')
      expect(first.destroyed).toBe(false)
    })
    expect(first.destroyed).toBe(true)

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
      session.metadata = { title: 'Aurore — live', artist: 'Parking Radio' }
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
    mockFetch({ [PLAYER_ON_AIR_URL]: airing(FILMED, 60, 30 * 1000), ...setStream(FILMED) })
    const site = renderSite('/')
    await waitFor(() => expect(site.container.querySelector('.youtube-cover img')).toBeInTheDocument())
    await waitFor(() => expect(player()?.calls).toHaveLength(1))
    expect(cover()).not.toBeInTheDocument()
  })

  it('makes YouTube’s player once the home page shows, not before, and keeps it from then on', async () => {
    mockFetch({ [PLAYER_ON_AIR_URL]: airing(FILMED, 60), ...setStream(FILMED) })
    renderSite('/contribuer')
    await startRadio()
    await settle()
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
    mockFetch({ [PLAYER_ON_AIR_URL]: airing(FILMED, 60), ...setStream(FILMED) })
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
    await settle()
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
    let observer: ReturnType<typeof stubIntersectionObserver>
    const visible = (ratio: number) => observer.visible(ratio)
    beforeEach(() => {
      observer = stubIntersectionObserver()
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
        expect(observer.observedWith?.rootMargin).toBe('-55px 0px -78px 0px')

        // E.g. once the screen is short enough that the navigation bar scrolls away.
        document.documentElement.style.setProperty('--navbar-cover', '0px')
        act(() => {
          window.dispatchEvent(new Event('resize'))
        })
        expect(observer.observedWith?.rootMargin).toBe('-0px 0px -78px 0px')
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

    mockFetch({ [PLAYER_ON_AIR_URL]: airing(CYAN_FILMED, 1), ...setStream(FILMED), ...setStream(CYAN_FILMED) })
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

    mockFetch({ [PLAYER_ON_AIR_URL]: airing(CYAN_FILMED, 1), ...setStream(FILMED), ...setStream(CYAN_FILMED) })
    await later(30 * 1000)
    await waitFor(() => expect(player().calls.at(-1)).toMatch(/^load cyan-video1 at /))
    expect(floating()).toBeInTheDocument()
  })

  it('stops floating once the radio goes off air', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await home()
    heard()
    leaveHome()

    mockFetch({ [PLAYER_ON_AIR_URL]: OFF_AIR })
    await later(30 * 1000)
    await within(bar()).findByText('hors ondes')
    expect(floating()).not.toBeInTheDocument()
    expect(player().calls.at(-1)).toMatch(/^cue aurore-vid1 at /)
  })

  it('floats on the admin pages too', async () => {
    function ToAdmin() {
      const navigate = useNavigate()
      return <button onClick={() => navigate('/admin')}>admin</button>
    }
    mockFetch({ [PLAYER_ON_AIR_URL]: airing(FILMED, 60), ...setStream(FILMED), '/api/admin/me': UNAUTHORIZED })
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
    await waitFor(() => expect(document.querySelector('.youtube-player')).toHaveTextContent('hors ondes'))
    expect(cover()).not.toBeInTheDocument()
  })
})

describe('during a live', () => {
  // The channel's live, which started at 21 h 04 in Québec on November 30.
  const LIVE: Schema<'LiveVideo'> = { id: 'liveVideo01', title: 'NUIT EN DIRECT', startedAt: '2026-12-01T02:04:00.000Z' }
  const FILMED: Schema<'PublicSet'> = {
    ...AURORE,
    youtubeVideo: { id: 'aurore-vid1', url: 'https://www.youtube.com/watch?v=aurore-vid1' },
    youtubeVideoOffsetMs: 4500,
    cover: 'https://i.ytimg.com/vi/aurore-vid1/maxresdefault.jpg',
  }
  const player = () => FakePlayer.last!
  const bar = () => screen.getByRole('region', { name: 'lecteur' })
  const playButton = () => within(bar()).getAllByRole('button')[0]
  const floating = () => screen.queryByRole('region', { name: 'image de la radio' })
  const shownPicture = () => document.querySelector('.picture')!
  const streamPlays = () => audio()?.getAttribute('src') === 'https://cdn.test/aurore.m3u8'
  // What's on air: `live`, if any, over the rotation, which has `set` on air, which started a minute ago.
  const onAir = (live: Schema<'LiveVideo'> | null, set = AURORE) => ({ ...airing(set, 60), live })
  const answer = (live: Schema<'LiveVideo'> | null, set = AURORE) => mockFetch({ [PLAYER_ON_AIR_URL]: onAir(live, set), ...setStream(AURORE), ...setStream(FILMED) })
  // Has the visitor ask for less motion.
  const reduceMotion = () => stubMatchMedia((query) => query === '(prefers-reduced-motion: reduce)')

  beforeEach(() => {
    FakePlayer.players = []
  })

  it('shows the live in the bar, which plays it from YouTube’s player, from any page, once the live is ready in it', async () => {
    answer(LIVE)
    renderSite()
    await waitFor(() => expect(bar().querySelector('.player-label')).toHaveTextContent('live'))
    expect(bar().querySelector('.player-label .live-dot')).toHaveAttribute('aria-hidden', 'true')
    expect(bar().querySelector('.player-artist')).toHaveTextContent('NUIT EN DIRECT')
    expect(bar().querySelector('.player-meta')).toHaveTextContent('depuis 21 h 04')
    expect(bar().querySelector('.player-event')).not.toBeInTheDocument()

    // YouTube's player is made on this page too, unseen where the picture floats, and is cued with the live, at its live
    // point. The bar's button can only be pressed once it's ready.
    await waitFor(() => expect(playButton()).toBeEnabled())
    expect(FakePlayer.players).toHaveLength(1)
    expect(player().calls).toEqual(['cue liveVideo01'])
    expect(shownPicture()).toHaveClass('floating', 'idle')
    expect(floating()).not.toBeInTheDocument()

    // The click plays it before anything else happens, without a stream.
    fireEvent.click(playButton())
    expect(player().calls.at(-1)).toBe('play')
    expect(floating()).toBeInTheDocument()
    expect(playButton()).toHaveAccessibleName('pause')
    player().plays()
    expect(bar()).not.toHaveClass('loading')
    expect(play).not.toHaveBeenCalled()

    // Pausing it stops it, and has it ready again at its live point.
    fireEvent.click(playButton())
    expect(player().calls.at(-1)).toBe('cue liveVideo01')
    expect(floating()).not.toBeInTheDocument()
    await waitFor(() => expect(playButton()).toBeEnabled())
    expect(playButton()).toHaveAccessibleName('écouter la radio')
    expect(play).not.toHaveBeenCalled()
  })

  it('can’t be played while YouTube’s player can’t be loaded, e.g. because it’s blocked', async () => {
    loadYouTubeApi.mockRejectedValue(new Error('YouTube could not be loaded'))
    answer(LIVE)
    renderSite()
    await waitFor(() => expect(bar()).toHaveTextContent('NUIT EN DIRECT'))
    await waitFor(() => expect(loadYouTubeApi).toHaveBeenCalled())
    expect(playButton()).toBeDisabled()
  })

  it('shows the live’s cover on the home page, which plays it', async () => {
    reduceMotion()
    answer(LIVE, FILMED)
    const site = renderSite('/')
    const cover = await screen.findByRole('button', { name: "voir l'image" })
    expect(site.container.querySelector('.youtube-cover img')).toHaveAttribute('src', 'https://i.ytimg.com/vi/liveVideo01/hqdefault_live.jpg')
    fireEvent.click(cover)
    expect(player().calls).toEqual(['cue liveVideo01', 'play'])
    expect(shownPicture()).toHaveClass('docked')
  })

  it('takes over SoundCloud without a click once YouTube’s player shows, and stops the radio when YouTube refuses', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    answer(null)
    renderSite()
    await startRadio()
    await waitFor(() => expect(streamPlays()).toBe(true))
    fire('playing')

    answer(LIVE)
    await later(30 * 1000)
    await waitFor(() => expect(player()?.calls).toEqual(['load liveVideo01']))
    expect(audio()!.hasAttribute('src')).toBe(false)
    expect(floating()).toBeInTheDocument()
    expect(bar()).toHaveClass('loading')
    expect(playButton()).toHaveAccessibleName('pause')

    player().refuses()
    expect(playButton()).toHaveAccessibleName('écouter la radio')
    expect(floating()).not.toBeInTheDocument()
    expect(player().calls.at(-1)).toBe('cue liveVideo01')
    expect(play).toHaveBeenCalledOnce()
  })

  it('takes over as soon as play is pressed, while the stream loads', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    answer(null)
    renderSite()
    await startRadio()
    await waitFor(() => expect(streamPlays()).toBe(true))
    answer(LIVE)
    await later(30 * 1000)
    await waitFor(() => expect(player()?.calls).toEqual(['load liveVideo01']))
    player().plays()
    expect(audio()!.hasAttribute('src')).toBe(false)
    expect(bar()).not.toHaveClass('loading')
  })

  it('cuts from the set’s video to the live, and to the next live, without a click, and back to the set’s once it ends', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    answer(null, FILMED)
    renderSite('/')
    fireEvent.click(await screen.findByRole('button', { name: "voir l'image" }))
    player().plays()

    answer(LIVE, FILMED)
    await later(30 * 1000)
    await waitFor(() => expect(player().calls.at(-1)).toBe('load liveVideo01'))
    player().plays()
    answer({ ...LIVE, id: 'liveVideo02', title: 'AUTRE DIRECT' }, FILMED)
    await later(30 * 1000)
    await waitFor(() => expect(player().calls.at(-1)).toBe('load liveVideo02'))
    expect(bar()).toHaveTextContent('AUTRE DIRECT')
    player().plays()

    answer(null, FILMED)
    await later(30 * 1000)
    await waitFor(() => expect(player().calls.at(-1)).toMatch(/^load aurore-vid1 at /))
    expect(bar().querySelector('.player-label')).toHaveTextContent('rediffusion')
    expect(FakePlayer.players).toHaveLength(1)
    expect(play).not.toHaveBeenCalled()
  })

  it('stops once the live ends while it plays and the rotation is off air', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    answer(LIVE)
    renderSite()
    await waitFor(() => expect(playButton()).toBeEnabled())
    fireEvent.click(playButton())
    player().plays()
    mockFetch({ [PLAYER_ON_AIR_URL]: OFF_AIR })
    await later(30 * 1000)
    await waitFor(() => expect(bar()).toHaveTextContent('hors ondes'))
    expect(playButton()).toBeDisabled()
    expect(floating()).not.toBeInTheDocument()
  })

  it('goes on from the set’s stream once the live ends while the page is hidden', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    reduceMotion()
    answer(LIVE, FILMED)
    renderSite('/')
    await waitFor(() => expect(playButton()).toBeEnabled())
    fireEvent.click(playButton())
    player().plays()
    tabShown('hidden')
    answer(null, FILMED)
    await later(30 * 1000)
    await waitFor(() => expect(streamPlays()).toBe(true))
    expect(player().calls.filter((call) => call.startsWith('load'))).toEqual([])
    expect(playButton()).toHaveAccessibleName('pause')
  })

  it('stops once the live ends while it plays, when the set on air has ended by the clock, until the server moves along', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    answer(LIVE)
    renderSite()
    await waitFor(() => expect(playButton()).toBeEnabled())
    fireEvent.click(playButton())
    player().plays()
    // It started an hour and a minute ago, and lasted an hour.
    mockFetch({ [PLAYER_ON_AIR_URL]: { ...airing(AURORE, 61 * 60), live: null } })
    await later(30 * 1000)
    await waitFor(() => expect(playButton()).toHaveAccessibleName('écouter la radio'))
    expect(floating()).not.toBeInTheDocument()
  })

  it('drops the stream of a paused set once a live starts, and stays paused', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    answer(null)
    renderSite()
    await startRadio()
    await waitFor(() => expect(streamPlays()).toBe(true))
    fire('playing')
    fireEvent.click(playButton())
    expect(audio()!.hasAttribute('src')).toBe(true)

    answer(LIVE)
    await later(30 * 1000)
    await waitFor(() => expect(bar()).toHaveTextContent('NUIT EN DIRECT'))
    expect(audio()!.hasAttribute('src')).toBe(false)
    expect(playButton()).toHaveAccessibleName('écouter la radio')
    expect(player()?.calls ?? []).not.toContain('load liveVideo01')
  })

  it('goes on playing the live while the page is hidden', async () => {
    answer(LIVE)
    renderSite()
    await waitFor(() => expect(playButton()).toBeEnabled())
    fireEvent.click(playButton())
    player().plays()
    tabShown('hidden')
    expect(playButton()).toHaveAccessibleName('pause')
    expect(player().destroyed).toBe(false)
    expect(player().calls.at(-1)).toBe('play')
    expect(play).not.toHaveBeenCalled()
  })

  it('stops once the live’s video ends, and asks the server what’s on air, no sooner than 10 seconds after its last answer', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    answer(LIVE)
    renderSite()
    await waitFor(() => expect(playButton()).toBeEnabled())
    fireEvent.click(playButton())
    player().plays()
    player().report(PlayerState.ENDED)
    expect(playButton()).toHaveAccessibleName('écouter la radio')
    expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(1)
    await later(10 * 1000)
    await waitFor(() => expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(2))
  })

  it('goes on with the live while the server can’t be asked', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    answer(LIVE)
    renderSite()
    await waitFor(() => expect(playButton()).toBeEnabled())
    fireEvent.click(playButton())
    player().plays()
    mockFetch({ [PLAYER_ON_AIR_URL]: SERVER_FAILS })
    await later(60 * 1000)
    await waitFor(() => expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(2))
    expect(playButton()).toHaveAccessibleName('pause')
    expect(bar()).toHaveTextContent('NUIT EN DIRECT')
  })

  describe('as the home page loads', () => {
    const slider = () => within(bar()).getByRole('slider', { name: 'volume' })
    const loads = () => player().calls.filter((call) => call.startsWith('load'))
    // By the footer's link, which is there before the configuration, unlike the navigation bar's.
    const leaveHome = () => fireEvent.click(screen.getByRole('link', { name: 'confidentialité' }))
    // Once the navigation bar shows, with the configuration.
    const goHome = async () => fireEvent.click((await screen.findAllByRole('link', { name: 'parking.radio' }))[0])

    // Loads the home page during LIVE, until the live has started, muted.
    async function startsMuted(set = AURORE) {
      answer(LIVE, set)
      renderSite('/')
      await waitFor(() => expect(player()?.calls).toEqual(['cue liveVideo01', 'load liveVideo01']))
    }

    it('starts the live on its own, muted, docked in the box, without changing the volume the browser remembers', async () => {
      saveVolume({ level: 0.4, muted: false })
      await startsMuted()
      expect(player().muted).toBe(true)
      expect(shownPicture()).toHaveClass('docked')
      expect(shownPicture()).not.toHaveClass('idle')
      expect(floating()).not.toBeInTheDocument()
      expect(playButton()).toHaveAccessibleName('pause')
      expect(bar()).toHaveClass('loading')
      expect(within(bar()).getByRole('button', { name: 'remettre le son' })).toBeInTheDocument()
      expect(slider()).toHaveValue('0')

      player().plays()
      expect(bar()).not.toHaveClass('loading')
      expect(loadVolume()).toEqual({ level: 0.4, muted: false })
      expect(play).not.toHaveBeenCalled()
    })

    it('starts the live muted once under React’s strict mode', async () => {
      answer(LIVE)
      render(
        <StrictMode>
          <MemoryRouter initialEntries={['/']}>
            <App />
          </MemoryRouter>
        </StrictMode>,
      )
      await waitFor(() => expect(player()?.calls).toEqual(['cue liveVideo01', 'load liveVideo01']))
      expect(FakePlayer.players).toHaveLength(1)
      expect(player().muted).toBe(true)
    })

    // The home page's box only shows once the page knows whether the `nouvel-accueil` flag is on: until then, the live
    // waits, ready where it would float.
    async function loadsBeforeItsBox() {
      const config = held()
      mockFetch({ '/api/config': config.body, [PLAYER_ON_AIR_URL]: onAir(LIVE), ...setStream(AURORE) })
      renderSite('/')
      await waitFor(() => expect(playButton()).toBeEnabled())
      await settle()
      expect(player().calls).toEqual(['cue liveVideo01'])
      return () => config.answer({ ...CONFIG, features: { 'nouvel-accueil': true } })
    }

    it('starts the live muted, docked, once the box shows', async () => {
      const showBox = await loadsBeforeItsBox()
      await showBox()
      await waitFor(() => expect(player().calls).toEqual(['cue liveVideo01', 'load liveVideo01']))
      expect(player().muted).toBe(true)
      expect(shownPicture()).toHaveClass('docked')
      expect(floating()).not.toBeInTheDocument()
    })

    it('doesn’t start the live when the visitor left the page before the box showed', async () => {
      const showBox = await loadsBeforeItsBox()
      leaveHome()
      await showBox()
      await goHome()
      await screen.findByRole('button', { name: "voir l'image" })
      await settle()
      expect(player().calls).toEqual(['cue liveVideo01'])
      expect(playButton()).toHaveAccessibleName('écouter la radio')
    })

    const speaker = () => fireEvent.click(within(bar()).getByRole('button', { name: 'remettre le son' }))
    // Has the browser unable to remember anything, e.g. in a private window.
    const storageUnavailable = () => {
      for (const method of ['getItem', 'setItem'] as const) {
        vi.spyOn(Storage.prototype, method).mockImplementation(() => {
          throw new Error('denied')
        })
      }
    }

    it.each([
      ['speaker', () => saveVolume({ level: 0.4, muted: false }), speaker, 0.4],
      ['slider', () => saveVolume({ level: 0.4, muted: false }), () => fireEvent.change(slider(), { target: { value: '0.7' } }), 0.7],
      ['speaker, with a volume muted before the visit', () => saveVolume({ level: 0.4, muted: true }), speaker, 0.4],
      ['speaker, when the browser can’t remember it', storageUnavailable, speaker, 1],
    ])('turns the sound on from the bar’s %s, which the browser remembers', async (_, store, turnOn, level) => {
      store()
      await startsMuted()
      player().plays()
      turnOn()
      expect(player().muted).toBe(false)
      expect(player().volume).toBe(level * 100)
      expect(slider()).toHaveValue(String(level))
      expect(loadVolume()).toEqual({ level, muted: false })
      // In answer to the tap, so that the set's stream can play once the live ends, without one, which iPhones require.
      expect(HTMLMediaElement.prototype.load).toHaveBeenCalled()
      expect(playButton()).toHaveAccessibleName('pause')
    })

    it.each([
      ['', () => saveVolume({ level: 0.4, muted: false }), 0.4],
      [', when the browser can’t remember it', storageUnavailable, 1],
    ])('has the radio back at its volume once it’s paused, and plays it again with its sound%s', async (_, store, level) => {
      store()
      await startsMuted()
      player().plays()
      fireEvent.click(playButton())
      expect(playButton()).toHaveAccessibleName('écouter la radio')
      expect(slider()).toHaveValue(String(level))
      expect(within(bar()).getByRole('button', { name: 'couper le son' })).toBeInTheDocument()

      await waitFor(() => expect(playButton()).toBeEnabled())
      fireEvent.click(playButton())
      expect(player().calls.at(-1)).toBe('play')
      expect(player().muted).toBe(false)
      expect(player().volume).toBe(level * 100)
    })

    it.each([
      ['', { level: 0.4, muted: false }, '0.4'],
      [', with a volume muted before the visit', { level: 0.4, muted: true }, '0'],
    ])('stays muted as it cuts to another live, and stops once the live ends, rather than going on with the set, muted%s', async (_, volume, slid) => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      saveVolume(volume)
      await startsMuted(FILMED)
      player().plays()

      answer({ ...LIVE, id: 'liveVideo02', title: 'AUTRE DIRECT' }, FILMED)
      await later(30 * 1000)
      await waitFor(() => expect(loads().at(-1)).toBe('load liveVideo02'))
      expect(player().muted).toBe(true)
      player().plays()

      answer(null, FILMED)
      await later(30 * 1000)
      await waitFor(() => expect(bar().querySelector('.player-label')).toHaveTextContent('rediffusion'))
      expect(playButton()).toHaveAccessibleName('écouter la radio')
      expect(slider()).toHaveValue(slid)
      expect(loadVolume()).toEqual(volume)
      expect(await screen.findByRole('button', { name: "voir l'image" })).toBeInTheDocument()
      expect(loads()).toEqual(['load liveVideo01', 'load liveVideo02'])
      expect(play).not.toHaveBeenCalled()
    })

    it('gives the volume back once a set from Archives is played instead', async () => {
      saveVolume({ level: 0.4, muted: false })
      mockFetch({
        '/api/config': { ...CONFIG, features: { 'nouvelles-archives': true } },
        [PLAYER_ON_AIR_URL]: onAir(LIVE),
        ...setStream(AURORE),
        ...setStream(CYAN),
        '/api/sets?recorded=true&cancelled=false': { ok: true, sets: [CYAN] },
      })
      renderSite('/')
      await waitFor(() => expect(player()?.calls).toEqual(['cue liveVideo01', 'load liveVideo01']))
      player().plays()
      fireEvent.click(screen.getAllByRole('link', { name: 'archives' })[0])
      fireEvent.click(await screen.findByRole('button', { name: /^écouter : Cyan,/ }))
      await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/cyan.m3u8'))
      expect(audio()!.muted).toBe(false)
      expect(audio()!.volume).toBe(0.4)
      expect(slider()).toHaveValue('0.4')
      // The live stopped as the set started, and is ready again at its live point.
      expect(player().calls.at(-1)).toBe('cue liveVideo01')
    })

    it('goes on with the set’s stream once the live ends, without a click, when its sound was turned on', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      await startsMuted()
      player().plays()
      speaker()
      answer(null)
      await later(30 * 1000)
      await waitFor(() => expect(streamPlays()).toBe(true))
      expect(audio()!.muted).toBe(false)
      expect(playButton()).toHaveAccessibleName('pause')
      expect(bar().querySelector('.player-label')).toHaveTextContent('rediffusion')
    })

    it('stops the radio when the browser doesn’t let the live play even muted, with the live’s cover back in the box', async () => {
      await startsMuted()
      player().refuses()
      expect(playButton()).toHaveAccessibleName('écouter la radio')
      expect(player().calls.at(-1)).toBe('cue liveVideo01')
      expect(await screen.findByRole('button', { name: "voir l'image" })).toBeInTheDocument()
      expect(within(bar()).getByRole('button', { name: 'couper le son' })).toBeInTheDocument()
      // Nor does it start muted again.
      await settle()
      expect(loads()).toEqual(['load liveVideo01'])
    })

    it.each<[string, () => Promise<void>]>([
      [
        'another page was loaded',
        async () => {
          answer(LIVE)
          renderSite('/contribuer')
          await waitFor(() => expect(playButton()).toBeEnabled())
          await goHome()
        },
      ],
      [
        'the visitor left the page before the server said what’s on air',
        async () => {
          const { body, answer: respond } = held()
          mockFetch({ [PLAYER_ON_AIR_URL]: body, ...setStream(AURORE) })
          renderSite('/')
          leaveHome()
          await goHome()
          await respond(onAir(LIVE))
        },
      ],
      [
        'the live started after the page loaded',
        async () => {
          vi.useFakeTimers({ shouldAdvanceTime: true })
          answer(null)
          renderSite('/')
          await waitFor(() => expect(bar()).toHaveTextContent('Aurore / Brume'))
          answer(LIVE)
          await later(30 * 1000)
        },
      ],
      [
        'the visitor asked for less motion',
        async () => {
          reduceMotion()
          answer(LIVE)
          renderSite('/')
        },
      ],
    ])('doesn’t start the live when %s', async (_, load) => {
      await load()
      // Once the live's cover can start it.
      await screen.findByRole('button', { name: "voir l'image" })
      await settle()
      expect(player().calls).toEqual(['cue liveVideo01'])
      expect(playButton()).toHaveAccessibleName('écouter la radio')
    })

    describe('while less than half of the box is on screen', () => {
      let observer: ReturnType<typeof stubIntersectionObserver>
      const visible = (ratio: number) => observer.visible(ratio)
      beforeEach(() => {
        observer = stubIntersectionObserver()
      })

      // Loads the home page during LIVE, with less than half of the box on screen, until the live is ready.
      async function scrolledAway(bodies: Record<string, Body> = {}) {
        const live = held()
        mockFetch({ [PLAYER_ON_AIR_URL]: live.body, ...setStream(AURORE), ...bodies })
        renderSite('/')
        // Once the box shows, which waits for the configuration (see `loadsBeforeItsBox`).
        await waitFor(() => expect(document.querySelector('.youtube-player')).toBeInTheDocument())
        visible(0.4)
        await live.answer(onAir(LIVE))
        await waitFor(() => expect(playButton()).toBeEnabled())
        await settle()
        expect(player().calls).toEqual(['cue liveVideo01'])
      }

      it('doesn’t start the live until more than half of it is, then starts it docked', async () => {
        await scrolledAway()
        visible(0.6)
        await waitFor(() => expect(player().calls).toEqual(['cue liveVideo01', 'load liveVideo01']))
        expect(player().muted).toBe(true)
        expect(shownPicture()).toHaveClass('docked')
        expect(floating()).not.toBeInTheDocument()
      })

      it('doesn’t start the live once the visitor has played the radio meanwhile', async () => {
        await scrolledAway()
        fireEvent.click(playButton())
        fireEvent.click(playButton())
        await waitFor(() => expect(playButton()).toBeEnabled())
        visible(0.6)
        await settle()
        expect(player().calls).toEqual(['cue liveVideo01', 'play', 'cue liveVideo01'])
        expect(playButton()).toHaveAccessibleName('écouter la radio')
      })

      it('doesn’t start the live once the visitor has played one of the home page’s ℗picks meanwhile', async () => {
        await scrolledAway({
          '/api/config': { ...CONFIG, features: { 'nouvel-accueil': true } },
          '/api/weekly-staff-picks': { ok: true, sets: [CYAN] },
          ...setStream(CYAN),
        })
        fireEvent.click(await screen.findByRole('button', { name: /^écouter : Cyan,/ }))
        await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/cyan.m3u8'))
        visible(0.6)
        await settle()
        expect(loads()).toEqual([])
        expect(playButton()).toHaveAccessibleName(/^pause : Cyan,/)
      })
    })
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
    mockFetch({ [PLAYER_ON_AIR_URL]: airing(AURORE, 60), ...setStream(AURORE), '/api/admin/me': UNAUTHORIZED })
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
  const track = { id: 'aurore', artist: 'Aurore / Brume', event: 'HAUTE RIVE TAKEOVER', date: '2026-04-19', durationMs: 60 * 60 * 1000, video: null, cover: null }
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

  it('says when the set was recorded, as a rediffusion', () => {
    expect(described(current)).toEqual({ id: 'aurore', label: 'rediffusion', name: 'Aurore / Brume', event: 'HAUTE RIVE TAKEOVER', meta: '19 avril 2026' })
  })

  it('says since when the live is on air, in Québec time', () => {
    const live = { kind: 'live' as const, id: 'liveVideo01', title: 'NUIT EN DIRECT', startedAt: '2026-10-13T01:04:00.000Z' }
    // With non-breaking spaces, as French typography has it.
    expect(described(live)).toEqual({ id: 'liveVideo01', label: 'live', name: 'NUIT EN DIRECT', event: null, meta: 'depuis 21\u00a0h\u00a004' })
    expect(described({ ...live, startedAt: '2026-10-12T13:00:00.000Z' }).meta).toBe('depuis 9\u00a0h')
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

describe('the rotation it keeps', () => {
  const LIVE: Schema<'LiveVideo'> = { id: 'liveVideo01', title: 'NUIT EN DIRECT', startedAt: '2026-12-01T02:04:00.000Z' }
  // AURORE on air, which started `secondsAgo` seconds ago and lasts an hour, then CYAN, then AURORE again, within the next
  // 24 hours, as the server gives them.
  function rotation(secondsAgo: number, live: Schema<'LiveVideo'> | null = null) {
    const startedAt = Date.now() - secondsAgo * 1000
    const at = (hours: number) => new Date(startedAt + hours * 60 * 60 * 1000).toISOString()
    return {
      ...airing(AURORE, secondsAgo),
      live,
      upcoming: [
        { set: CYAN, startsAt: at(1), durationMs: 60 * 60 * 1000 },
        { set: AURORE, startsAt: at(2), durationMs: 60 * 60 * 1000 },
      ],
    }
  }

  // What the player keeps of the rotation: each set's artist, and when it goes on air.
  function Kept() {
    const { rotation } = usePlayer()
    return (
      <ol aria-label="rotation">
        {rotation.map(({ track, startedAt }) => (
          <li key={startedAt} data-start={startedAt}>
            {track.artist}
          </li>
        ))}
      </ol>
    )
  }
  const keptItems = () => within(screen.getByRole('list', { name: 'rotation' })).queryAllByRole('listitem')
  const kept = () => keptItems().map((item) => item.textContent)

  function renderKept() {
    render(
      <StrictMode>
        <PlayerProvider>
          <Kept />
        </PlayerProvider>
      </StrictMode>,
    )
  }

  it('asks for the sets that go on air within the next 24 hours, and keeps them in order from the set on air', async () => {
    const answer = rotation(60)
    mockFetch({ [PLAYER_ON_AIR_URL]: answer })
    renderKept()

    await waitFor(() => expect(kept()).toEqual(['Aurore / Brume', 'Cyan', 'Aurore / Brume']))
    expect(keptItems().map((item) => item.dataset.start)).toEqual([answer.current.startedAt, ...answer.upcoming.map(({ startsAt }) => startsAt)])
  })

  it('moves along as sets end, asking shortly after', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    // AURORE ends in 5 seconds.
    mockFetch({ [PLAYER_ON_AIR_URL]: rotation(60 * 60 - 5) })
    renderKept()
    await waitFor(() => expect(kept()).toEqual(['Aurore / Brume', 'Cyan', 'Aurore / Brume']))

    mockFetch({ [PLAYER_ON_AIR_URL]: { ...rotation(0), current: { set: CYAN, startedAt: new Date(Date.now() + 5000).toISOString(), durationMs: 60 * 60 * 1000 } } })
    await later(5 * 1000)
    expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(0)
    await later(5 * 1000)
    await waitFor(() => expect(kept()).toEqual(['Cyan', 'Cyan', 'Aurore / Brume']))
  })

  it('keeps it during a live, since it goes on underneath, and moves along as its sets end then too', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    mockFetch({ [PLAYER_ON_AIR_URL]: rotation(60 * 60 - 15, LIVE) })
    renderKept()
    await waitFor(() => expect(kept()).toEqual(['Aurore / Brume', 'Cyan', 'Aurore / Brume']))

    mockFetch({ [PLAYER_ON_AIR_URL]: { ...rotation(0, LIVE), current: { set: CYAN, startedAt: new Date(Date.now() + 15 * 1000).toISOString(), durationMs: 60 * 60 * 1000 } } })
    // Shortly after AURORE ends, rather than 30 seconds after the last answer.
    await later(17 * 1000)
    await waitFor(() => expect(kept()).toEqual(['Cyan', 'Cyan', 'Aurore / Brume']))
    expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(1)
  })

  it("keeps what it last heard while the server can't be asked, until the set on air ends, and is then empty", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    // AURORE ends in 45 seconds.
    mockFetch({ [PLAYER_ON_AIR_URL]: rotation(60 * 60 - 45) })
    renderKept()
    await waitFor(() => expect(kept()).toEqual(['Aurore / Brume', 'Cyan', 'Aurore / Brume']))

    mockFetch({ [PLAYER_ON_AIR_URL]: SERVER_FAILS })
    await later(30 * 1000)
    expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(1)
    expect(kept()).toEqual(['Aurore / Brume', 'Cyan', 'Aurore / Brume'])
    await later(30 * 1000)
    await waitFor(() => expect(kept()).toEqual([]))
  })

  it('is empty while the rotation is off air, during a live too', async () => {
    mockFetch({ [PLAYER_ON_AIR_URL]: { ...OFF_AIR, live: LIVE } })
    renderKept()
    await waitFor(() => expect(requestsTo('GET', PLAYER_ON_AIR_URL)).not.toHaveLength(0))
    await settle()
    expect(kept()).toEqual([])
  })
})
