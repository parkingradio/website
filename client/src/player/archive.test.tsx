import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import { CONFIG, OFF_AIR, PLAYER_ON_AIR_URL, held, mockFetch, recordedSet, requestsTo } from '../test-utils'
import type { Body } from '../test-utils'
import { FakePlayer, fakeYouTube, radioPlayers } from '../video/test-youtube'
import { LIVE, NOT_PLAYABLE, UNAVAILABLE, airing, bar, failure, inBar, playButton, radioButton, renderSite, slideTo, slider, stream, streamAsks } from './test-archive'
import { hlsInstances, settle, stubChrome, stubMediaSession } from './test-player'
import { formatPosition, spokenPosition } from './archive-playback'

// The player playing a set from Archives on its own (see "A set from Archives" in docs/design/client/player.md), from the
// Archives page, on top of the radio, whose own tests are in player.test.tsx, and without its video, whose tests are in
// archive-video.test.tsx.

vi.mock('hls.js/light', async () => ({ default: (await import('./test-player')).FakeHls }))

const { loadYouTubeApi } = vi.hoisted(() => ({ loadYouTubeApi: vi.fn() }))
vi.mock('../video/youtube-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../video/youtube-api')>()),
  loadYouTubeApi,
}))

const TAKEOVER = { id: 'haute-rive', title: 'HAUTE RIVE TAKEOVER', start: '2026-11-14T20:00:00-05:00', takeover: { id: 'haute-rive', name: 'Haute Rive' } }
// Talia's set, with a cover, and Écume's, without one.
const TALIA = recordedSet('talia', ['Talia'], TAKEOVER.start, { session: TAKEOVER })
const ECUME = recordedSet('ecume', ['Écume'], '2026-11-02T20:00:00-05:00', { cover: null })

// The player of the radio's picture.
const radio = () => radioPlayers().at(-1)!

// The site, with Archives' new page and its sets, the radio on air, and the streams of all the sets, unless `bodies`
// says otherwise.
function mockSite(bodies: Record<string, Body | Promise<Body>> = {}) {
  mockFetch({
    '/api/config': { ...CONFIG, features: { 'nouvelles-archives': true } },
    '/api/sets?recorded=true&cancelled=false': { ok: true, sets: [TALIA, ECUME] },
    [PLAYER_ON_AIR_URL]: airing(),
    '/api/sets/aurore/stream': stream('aurore'),
    '/api/sets/talia/stream': stream('talia'),
    '/api/sets/ecume/stream': stream('ecume'),
    ...bodies,
  })
}

// What the bar's play button is named while it holds Talia's set, which pauses or plays it.
const PAUSE = 'pause : Talia, samedi 14 novembre 2026'
const PLAY = 'écouter : Talia, samedi 14 novembre 2026'

// The red dot, which the bar's button that plays the radio only has during a live.
const dot = () => bar().querySelector('.live-dot')

// Archives' page, rather than the bar, which names its play button as Archives' are.
const archives = () => within(document.querySelector<HTMLElement>('.archives')!)

// jsdom doesn't play media: the audio element the player plays through is the one it last asked to play, where it was
// asked to seek is recorded, and it says it's at `now`, and lasts `duration`.
let play: MockInstance<HTMLMediaElement['play']>
const audio = () => play.mock.contexts.at(-1) as HTMLMediaElement
let seekedTo: number | null
let now: number
let duration: number

// Has the audio element report `type`, e.g. that the set ended.
function fire(type: string) {
  act(() => {
    audio().dispatchEvent(new Event(type))
  })
}

// Has the audio element say it's at `seconds`, as it does while it plays.
function at(seconds: number) {
  now = seconds
  fire('timeupdate')
}

// Presses Talia's ▶ on Archives, and has her stream play once it's there, from its start, as long as it lasts.
async function playTalia() {
  fireEvent.click(await screen.findByRole('button', { name: 'écouter : Talia, samedi 14 novembre 2026' }))
  await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/talia.m3u8'))
  fire('loadedmetadata')
  fire('durationchange')
  fire('playing')
}

beforeEach(() => {
  loadYouTubeApi.mockReset().mockImplementation(async () => fakeYouTube)
  FakePlayer.players = []
  hlsInstances.length = 0
  seekedTo = null
  now = 0
  duration = 3000
  localStorage.clear()
  vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('maybe')
  play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'currentTime', 'set').mockImplementation((time: number) => {
    seekedTo = time
  })
  vi.spyOn(HTMLMediaElement.prototype, 'currentTime', 'get').mockImplementation(() => now)
  vi.spyOn(HTMLMediaElement.prototype, 'duration', 'get').mockImplementation(() => duration)
})
afterEach(() => {
  cleanup()
  Reflect.deleteProperty(navigator, 'mediaSession')
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('a set from Archives', () => {
  it('plays from its start, once its stream is asked for, and shows it in the bar, with its progress', async () => {
    mockSite()
    renderSite()
    fireEvent.click(await screen.findByRole('button', { name: 'écouter : Talia, samedi 14 novembre 2026' }))
    // The element is readied in answer to the click, before the stream arrives.
    expect(HTMLMediaElement.prototype.load).toHaveBeenCalled()
    expect(bar()).toHaveClass('archive', 'loading')
    expect(playButton()).toHaveAccessibleName(PAUSE)
    // Its length isn't known until its stream says it, and the progress bar can't be moved until then.
    expect(slider()).toBeDisabled()

    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/talia.m3u8'))
    fire('loadedmetadata')
    expect(seekedTo).toBe(0)
    fire('durationchange')
    fire('playing')
    expect(bar()).not.toHaveClass('loading')
    expect(streamAsks('talia')).toBe(1)

    expect(bar().querySelector('.player-cover img')).toHaveAttribute('src', TALIA.cover)
    expect(bar().querySelector('.player-event')).toHaveTextContent('archives')
    expect(bar().querySelector('.player-artist')).toHaveTextContent('Talia')
    expect(bar().querySelector('.player-session')).toHaveTextContent('HAUTE RIVE TAKEOVER · 14 novembre 2026')
    expect(bar().querySelector('.player-wave')).toBeNull()
    const soundcloud = inBar().getByRole('link', { name: 'soundcloud : Talia, samedi 14 novembre 2026' })
    expect(soundcloud).toHaveAttribute('href', TALIA.soundcloudTrack!.url)
    expect(soundcloud).toHaveAttribute('target', '_blank')
    expect(inBar().getByRole('slider', { name: 'volume' })).toBeInTheDocument()
    expect(radioButton()).toHaveTextContent('écouter la radio')
    expect(radioButton()).toHaveAccessibleName('écouter la radio')
    expect(dot()).toBeNull()
    expect(failure()).toBeEmptyDOMElement()

    at(754.4)
    expect(slider()).toBeEnabled()
    expect(slider()).toHaveAttribute('aria-valuetext', '12 min 34 s sur 50 min 00 s')
    expect([...bar().querySelectorAll('.player-time')].map((time) => time.textContent)).toEqual(['12:34', '50:00'])
  })

  it('shows its placeholder without a cover', async () => {
    mockSite()
    renderSite()
    fireEvent.click(await screen.findByRole('button', { name: /^écouter : Écume,/ }))
    await waitFor(() => expect(bar()).toHaveClass('archive'))
    expect(bar().querySelector('.player-cover .cover-placeholder')).toBeInTheDocument()
  })

  it('pauses at its position, keeping its stream, and plays on from there', async () => {
    mockSite()
    renderSite()
    await playTalia()
    at(120)
    fireEvent.click(playButton())
    expect(playButton()).toHaveAccessibleName(PLAY)
    expect(audio().src).toBe('https://cdn.test/talia.m3u8')

    fireEvent.click(playButton())
    expect(seekedTo).toBe(120)
    expect(play).toHaveBeenCalledTimes(2)
    expect(streamAsks('talia')).toBe(1)
    expect(playButton()).toHaveAccessibleName(PAUSE)
  })

  it('moves by 10 seconds from where it is with the arrow keys, and where it was dragged to once let go of', async () => {
    mockSite()
    renderSite()
    await playTalia()
    at(23)
    expect(slider()).toHaveValue('23')
    fireEvent.keyDown(slider(), { key: 'ArrowRight' })
    expect(seekedTo).toBe(33)
    fireEvent.keyDown(slider(), { key: 'ArrowLeft' })
    expect(seekedTo).toBe(23)

    // Let go of without a change event, as when it's let go of where it was taken, with a finger.
    fireEvent.input(slider(), { target: { value: '700' } })
    fireEvent.pointerUp(slider())
    expect(seekedTo).toBe(700)
    at(701)
    expect(bar().querySelector('.player-time')).toHaveTextContent('11:41')
  })

  it('moves through it, playing or paused, as the progress bar is let go of', async () => {
    mockSite()
    renderSite()
    await playTalia()
    at(30)
    // While it's dragged, the bar shows where to, but the set only moves once it's let go of.
    fireEvent.input(slider(), { target: { value: '600' } })
    expect(seekedTo).toBe(0)
    expect(bar().querySelector('.player-time')).toHaveTextContent('10:00')
    fireEvent.change(slider(), { target: { value: '600' } })
    expect(seekedTo).toBe(600)

    // Paused, it stays paused there.
    fireEvent.click(playButton())
    slideTo(1200)
    expect(seekedTo).toBe(1200)
    expect(play).toHaveBeenCalledTimes(1)
    expect(playButton()).toHaveAccessibleName(PLAY)
  })

  it('is paused at its end, with nothing after it, and plays again from its start', async () => {
    mockSite()
    renderSite()
    await playTalia()
    at(2999)
    const asks = requestsTo('GET', PLAYER_ON_AIR_URL).length
    fire('ended')
    expect(playButton()).toHaveAccessibleName(PLAY)
    expect(bar()).toHaveClass('archive')
    expect(bar().querySelector('.player-time')).toHaveTextContent('50:00')
    expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(asks)

    fireEvent.click(playButton())
    expect(seekedTo).toBe(0)
    expect(streamAsks('talia')).toBe(1)
  })

  it('is played and paused from Archives, from the bar, and on any page', async () => {
    mockSite()
    renderSite()
    await playTalia()
    const talia = archives().getByRole('button', { name: PAUSE })
    fireEvent.click(talia)
    expect(playButton()).toHaveAccessibleName(PLAY)
    expect(talia).toHaveAccessibleName('écouter : Talia, samedi 14 novembre 2026')
    fireEvent.click(playButton())
    expect(talia).toHaveAccessibleName('pause : Talia, samedi 14 novembre 2026')

    // On another page, the bar still holds it.
    fireEvent.click(screen.getByRole('link', { name: 'contribuer' }))
    await waitFor(() => expect(document.querySelector('.archives')).toBeNull())
    expect(bar()).toHaveClass('archive')
    fireEvent.click(playButton())
    expect(playButton()).toHaveAccessibleName(PLAY)
  })

  it('goes back to the radio with « écouter la radio », where the radio is at', async () => {
    const { handlers, session } = stubMediaSession()
    mockSite()
    renderSite()
    await playTalia()
    expect(handlers.seekto).toBeTruthy()
    fireEvent.click(radioButton())
    expect(bar()).not.toHaveClass('archive')
    // The radio's stream was got ahead of time, and plays right away, in answer to the click.
    expect(audio().src).toBe('https://cdn.test/aurore.m3u8')
    fire('loadedmetadata')
    expect(seekedTo).toBeGreaterThanOrEqual(60)
    // Archives no longer shows it as held.
    expect(archives().getByRole('button', { name: PLAY }).closest('.set')!.querySelector('.equalizer')).toBeNull()
    // The system's controls no longer move through anything.
    expect(handlers.seekto).toBeNull()
    expect(session.positionState).toBeUndefined()
  })

  it('goes on as the radio changes, a live or the radio going off air included, which « écouter la radio » follows', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    mockSite({ [PLAYER_ON_AIR_URL]: airing(LIVE) })
    renderSite()
    await playTalia()
    // YouTube's player is made for the live, which « ● live » plays once it's ready, as the bar's play button does.
    expect(radioButton()).toHaveTextContent('live')
    expect(radioButton()).toHaveAccessibleName('live : écouter le live')
    expect(dot()).toBeInTheDocument()
    await waitFor(() => expect(radioButton()).toBeEnabled())
    expect(radio().calls).toEqual(['cue liveVideo01'])

    mockSite({ [PLAYER_ON_AIR_URL]: OFF_AIR })
    await act(() => vi.advanceTimersByTimeAsync(30 * 1000))
    await waitFor(() => expect(radioButton()).toHaveTextContent('hors ondes'))
    expect(radioButton()).toBeDisabled()
    expect(radioButton()).toHaveAccessibleName('hors ondes')
    expect(dot()).toBeNull()
    expect(playButton()).toHaveAccessibleName(PAUSE)
    expect(audio().src).toBe('https://cdn.test/talia.m3u8')

    mockSite({ [PLAYER_ON_AIR_URL]: airing(LIVE) })
    await act(() => vi.advanceTimersByTimeAsync(30 * 1000))
    await waitFor(() => expect(radioButton()).toHaveTextContent('live'))
    await waitFor(() => expect(radioButton()).toBeEnabled())
    expect(audio().src).toBe('https://cdn.test/talia.m3u8')
    fireEvent.click(radioButton())
    expect(radio().calls.at(-1)).toBe('play')
    expect(bar()).not.toHaveClass('archive')
    expect(playButton()).toHaveAccessibleName('pause')
  })

  it('can’t go back to the radio until the page knows what’s on air', async () => {
    const onAir = held()
    mockSite({ [PLAYER_ON_AIR_URL]: onAir.body })
    renderSite()
    await playTalia()
    expect(radioButton()).toHaveAccessibleName('écouter la radio')
    expect(radioButton()).toBeDisabled()
    expect(dot()).toBeNull()
    await onAir.answer(airing())
    expect(radioButton()).toHaveAccessibleName('écouter la radio')
    expect(radioButton()).toBeEnabled()
  })

  it('plays on once the server says the radio is off air while its stream is asked for', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const talia = held()
    mockSite({ '/api/sets/talia/stream': talia.body })
    renderSite()
    fireEvent.click(await screen.findByRole('button', { name: 'écouter : Talia, samedi 14 novembre 2026' }))
    mockSite({ [PLAYER_ON_AIR_URL]: OFF_AIR, '/api/sets/talia/stream': talia.body })
    await act(() => vi.advanceTimersByTimeAsync(30 * 1000))
    await waitFor(() => expect(radioButton()).toHaveTextContent('hors ondes'))
    await talia.answer(stream('talia'))
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/talia.m3u8'))
    expect(playButton()).toHaveAccessibleName(PAUSE)
  })

  it('doesn’t ask what’s on air while the tab is hidden, as when the radio doesn’t play', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    mockSite()
    renderSite()
    await playTalia()
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    const asks = requestsTo('GET', PLAYER_ON_AIR_URL).length
    await act(() => vi.advanceTimersByTimeAsync(2 * 60 * 1000))
    expect(requestsTo('GET', PLAYER_ON_AIR_URL)).toHaveLength(asks)
    expect(playButton()).toHaveAccessibleName(PAUSE)
  })

  it('can no longer be played once the server says it can’t be, until the page is reloaded', async () => {
    mockSite({ '/api/sets/talia/stream': NOT_PLAYABLE() })
    renderSite()
    fireEvent.click(await screen.findByRole('button', { name: 'écouter : Talia, samedi 14 novembre 2026' }))
    await waitFor(() => expect(failure()).toHaveTextContent('ce set ne peut pas être joué'))
    expect(failure()).not.toHaveTextContent('pour le moment')
    expect(playButton()).toBeDisabled()
    expect(bar().querySelector('.player-progress')).toBeNull()
    expect(archives().getByRole('button', { name: PLAY })).toBeDisabled()

    // Played again after another set, it isn't asked for again.
    fireEvent.click(screen.getByRole('button', { name: /^écouter : Écume,/ }))
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/ecume.m3u8'))
    expect(failure()).toBeEmptyDOMElement()
    expect(streamAsks('talia')).toBe(1)
  })

  it('can’t be played for now when the server says so, and is asked for again when played again', async () => {
    mockSite({ '/api/sets/talia/stream': UNAVAILABLE() })
    renderSite()
    fireEvent.click(await screen.findByRole('button', { name: 'écouter : Talia, samedi 14 novembre 2026' }))
    await waitFor(() => expect(failure()).toHaveTextContent('ce set ne peut pas être joué pour le moment'))
    expect(playButton()).toHaveAccessibleName(PLAY)
    expect(playButton()).toBeEnabled()

    mockSite()
    fireEvent.click(playButton())
    expect(failure()).toBeEmptyDOMElement()
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/talia.m3u8'))
    expect(streamAsks('talia')).toBe(1)
  })

  it('asks for its stream again when it stops working, and goes on from where it was, until it keeps failing', async () => {
    mockSite()
    renderSite()
    await playTalia()
    at(300)
    mockSite()
    fire('error')
    // The bar waits for the new stream meanwhile.
    expect(bar()).toHaveClass('loading')
    await waitFor(() => expect(streamAsks('talia')).toBe(1))
    await waitFor(() => expect(play).toHaveBeenCalledTimes(2))
    // Dropping the stream that failed had the element go back to its start, which it says before the new one plays.
    at(0)
    fire('loadedmetadata')
    expect(seekedTo).toBe(300)

    fire('error')
    await waitFor(() => expect(play).toHaveBeenCalledTimes(3))
    fire('error')
    await waitFor(() => expect(failure()).toHaveTextContent('ce set ne peut pas être joué pour le moment'))
    expect(playButton()).toHaveAccessibleName(PLAY)
    expect(audio().hasAttribute('src')).toBe(false)

    // Played again, it starts from a new stream, asked for again rather than the one that failed, at its position.
    mockSite()
    fireEvent.click(playButton())
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/talia.m3u8'))
    expect(streamAsks('talia')).toBe(1)
    fire('loadedmetadata')
    expect(seekedTo).toBe(300)
  })

  it('only drops a stream that stops working while it’s paused, and moves without playing until played', async () => {
    mockSite()
    renderSite()
    await playTalia()
    at(300)
    fireEvent.click(playButton())
    fire('error')
    expect(audio().hasAttribute('src')).toBe(false)
    seekedTo = null
    slideTo(900)
    expect(seekedTo).toBeNull()
    // Nothing is asked for, nor played, meanwhile.
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)))
    expect(play).toHaveBeenCalledTimes(1)
    expect(requestsTo('GET', '/api/sets/talia/stream')).toHaveLength(1)
    expect(playButton()).toHaveAccessibleName(PLAY)

    // Played again, it asks for its stream again, rather than playing the one that failed.
    mockSite()
    fireEvent.click(playButton())
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/talia.m3u8'))
    expect(streamAsks('talia')).toBe(1)
    fire('loadedmetadata')
    expect(seekedTo).toBe(900)
  })

  it('drops a stream that hasn’t started playing yet when it’s paused, so that it doesn’t start on its own', async () => {
    mockSite()
    renderSite()
    fireEvent.click(await screen.findByRole('button', { name: PLAY }))
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/talia.m3u8'))
    fireEvent.click(playButton())
    expect(audio().hasAttribute('src')).toBe(false)
    expect(playButton()).toHaveAccessibleName(PLAY)

    // Played again, it plays from the stream the player kept, which still works.
    fireEvent.click(playButton())
    await waitFor(() => expect(play).toHaveBeenCalledTimes(2))
    expect(audio().src).toBe('https://cdn.test/talia.m3u8')
    expect(streamAsks('talia')).toBe(1)
  })

  it('moves to where it was taken while its stream loads, once its length is known', async () => {
    mockSite()
    renderSite()
    fireEvent.click(await screen.findByRole('button', { name: PLAY }))
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/talia.m3u8'))
    vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(HTMLMediaElement.HAVE_METADATA)
    fire('loadedmetadata')
    fire('durationchange')
    slideTo(600)
    expect(seekedTo).toBe(600)
  })

  it('plays again from a new stream, at its position, once its stream’s address has expired', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    mockSite({ '/api/sets/talia/stream': stream('talia', new Date(Date.now() + 10 * 60 * 1000).toISOString()) })
    renderSite()
    await playTalia()
    at(200)
    fireEvent.click(playButton())
    await act(() => vi.advanceTimersByTimeAsync(20 * 60 * 1000))

    mockSite({ '/api/sets/talia/stream': stream('talia') })
    fireEvent.click(playButton())
    await waitFor(() => expect(streamAsks('talia')).toBe(1))
    await waitFor(() => expect(play).toHaveBeenCalledTimes(2))
    fire('loadedmetadata')
    expect(seekedTo).toBe(200)
  })

  it('is paused when the browser refuses to play it, and plays from the same stream on the next click', async () => {
    play.mockRejectedValueOnce(new DOMException('Not allowed', 'NotAllowedError'))
    mockSite()
    renderSite()
    fireEvent.click(await screen.findByRole('button', { name: 'écouter : Talia, samedi 14 novembre 2026' }))
    await waitFor(() => expect(playButton()).toHaveAccessibleName(PLAY))
    expect(audio().src).toBe('https://cdn.test/talia.m3u8')

    fireEvent.click(playButton())
    expect(play).toHaveBeenCalledTimes(2)
    expect(streamAsks('talia')).toBe(1)
    expect(playButton()).toHaveAccessibleName(PAUSE)
  })

  it('pauses when something else pauses it, e.g. AirPods taken out, and plays again when the system plays it', async () => {
    mockSite()
    renderSite()
    await playTalia()
    at(100)
    fire('pause')
    expect(playButton()).toHaveAccessibleName(PLAY)
    expect(audio().src).toBe('https://cdn.test/talia.m3u8')

    vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockReturnValue(false)
    fire('play')
    expect(playButton()).toHaveAccessibleName(PAUSE)
    expect(play).toHaveBeenCalledTimes(1)
  })

  it('is played, paused and moved through from the system’s controls, which show it, whatever the radio does', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { session, handlers } = stubMediaSession()
    mockSite()
    renderSite()
    await playTalia()
    expect(session.metadata).toMatchObject({ title: 'Talia', artist: 'parking.radio · archives' })
    expect(session.playbackState).toBe('playing')
    expect(session.positionState).toEqual({ duration: 3000, position: 0, playbackRate: 1 })
    at(100)

    // What's on air comes and goes without changing what they show.
    await act(() => vi.advanceTimersByTimeAsync(30 * 1000))
    await waitFor(() => expect(requestsTo('GET', PLAYER_ON_AIR_URL).length).toBeGreaterThan(1))
    expect(session.metadata).toMatchObject({ title: 'Talia' })
    expect(session.playbackState).toBe('playing')

    // They follow its position on their own while it plays, and are told it once it's paused, or moved.
    act(() => handlers.pause!({ action: 'pause' }))
    expect(session.playbackState).toBe('paused')
    expect(session.positionState).toEqual({ duration: 3000, position: 100, playbackRate: 1 })
    expect(playButton()).toHaveAccessibleName(PLAY)
    act(() => handlers.seekto!({ action: 'seekto', seekTime: 500 }))
    expect(seekedTo).toBe(500)
    expect(session.positionState).toEqual({ duration: 3000, position: 500, playbackRate: 1 })
    act(() => handlers.seekforward!({ action: 'seekforward' }))
    expect(seekedTo).toBe(510)
    act(() => handlers.play!({ action: 'play' }))
    expect(session.playbackState).toBe('playing')
    expect(audio().src).toBe('https://cdn.test/talia.m3u8')
  })

  it('plays through hls.js where the browser doesn’t play HLS itself, from its position', async () => {
    vi.mocked(HTMLMediaElement.prototype.canPlayType).mockReturnValue('')
    mockSite()
    renderSite()
    fireEvent.click(await screen.findByRole('button', { name: 'écouter : Talia, samedi 14 novembre 2026' }))
    await waitFor(() => expect(hlsInstances.find((hls) => hls.source === 'https://cdn.test/talia.m3u8')).toBeDefined())
    const hls = hlsInstances.at(-1)!
    expect(hls.config.startPosition).toBe(0)
    fire('durationchange')
    fire('playing')
    at(400)
    act(() => hls.fail())
    await waitFor(() => expect(hlsInstances.at(-1)).not.toBe(hls))
    expect(hls.destroyed).toBe(true)
    expect(hlsInstances.at(-1)!.config.startPosition).toBe(400)
  })

  it('goes on through hls.js, from its position, when the browser fails to load it in MP3, like Chrome, unless it’s paused first', async () => {
    const failToLoad = stubChrome()
    mockSite({ '/api/sets/talia/stream': { ...stream('talia'), format: 'mp3' } })
    renderSite()
    fireEvent.click(await screen.findByRole('button', { name: PLAY }))
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/talia.m3u8'))
    failToLoad(audio())
    await waitFor(() => expect(hlsInstances).toHaveLength(1))
    expect(hlsInstances[0].source).toBe('https://cdn.test/talia.m3u8')
    fire('durationchange')
    fire('playing')
    at(400)

    // It stops working, and is then paused as the browser fails to load it again.
    act(() => hlsInstances[0].fail())
    await waitFor(() => expect(audio().src).toBe('https://cdn.test/talia.m3u8'))
    failToLoad(audio())
    fireEvent.click(playButton())
    await settle()
    expect(hlsInstances).toHaveLength(1)
    expect(playButton()).toHaveAccessibleName(PLAY)

    fireEvent.click(playButton())
    await waitFor(() => expect(audio().src).toBe('https://cdn.test/talia.m3u8'))
    failToLoad(audio())
    await waitFor(() => expect(hlsInstances).toHaveLength(2))
    expect(hlsInstances[1].config.startPosition).toBe(400)

    // The element's errors are hls.js's to handle from then on.
    fire('error')
    await settle()
    expect(hlsInstances).toHaveLength(2)

    // Moved while hls.js loads it, it goes on from there.
    slideTo(900)
    fire('loadedmetadata')
    expect(seekedTo).toBe(900)
  })

  it('leaves the radio alone when it’s played before hls.js takes over', async () => {
    const failToLoad = stubChrome()
    mockSite({ '/api/sets/talia/stream': { ...stream('talia'), format: 'mp3' } })
    renderSite()
    fireEvent.click(await screen.findByRole('button', { name: PLAY }))
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/talia.m3u8'))
    failToLoad(audio())
    fireEvent.click(radioButton())
    await settle()
    expect(audio().src).toBe('https://cdn.test/aurore.m3u8')
    expect(hlsInstances).toHaveLength(0)
  })

  it('is dropped once the home page’s cover plays the radio from its picture', async () => {
    mockSite()
    renderSite()
    await playTalia()
    fireEvent.click(screen.getAllByRole('link', { name: 'parking.radio' })[0])
    fireEvent.click(await screen.findByRole('button', { name: "voir l'image" }))
    expect(radio().calls.at(-1)).toBe('play')
    expect(bar()).not.toHaveClass('archive')
    expect(audio().hasAttribute('src')).toBe(false)
  })

  it('stops the radio, its picture included, when it’s played, and isn’t what the picture shows', async () => {
    mockSite()
    renderSite()
    fireEvent.click(await screen.findByRole('button', { name: 'écouter la radio' }))
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/aurore.m3u8'))
    fire('playing')
    await playTalia()
    expect(audio().src).toBe('https://cdn.test/talia.m3u8')
    expect(playButton()).toHaveAccessibleName(PAUSE)
    expect(radioPlayers()).toHaveLength(0)
  })

  it('turns the radio’s picture off when it’s played from the home page', async () => {
    mockSite({
      '/api/config': { ...CONFIG, features: { 'nouvel-accueil': true } },
      '/api/weekly-staff-picks': { ok: true, sets: [{ ...TALIA, youtubeVideo: null }] },
    })
    renderSite('/')
    fireEvent.click(await screen.findByRole('button', { name: "voir l'image" }))
    radio().plays()
    expect(screen.queryByRole('button', { name: "voir l'image" })).toBeNull()

    await playTalia()
    expect(playButton()).toHaveAccessibleName(PAUSE)
    expect(radio().calls.at(-1)).toMatch(/^cue aurore-vid1/)
    expect(await screen.findByRole('button', { name: "voir l'image" })).toBeInTheDocument()
  })
})

describe('positions', () => {
  it('are written in minutes and seconds, with the hours from an hour on', () => {
    expect([0, 5.9, 245, 3599, 3770].map(formatPosition)).toEqual(['0:00', '0:05', '4:05', '59:59', '1:02:50'])
  })

  it('are read in words by screen readers', () => {
    expect([245, 3770].map(spokenPosition)).toEqual(['4 min 05 s', '1 h 02 min 50 s'])
  })
})
