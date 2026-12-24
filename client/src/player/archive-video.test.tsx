import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import { MemoryRouter } from 'react-router'
import type { Schema } from '../api/client'
import App from '../app'
import { CONFIG, OFF_AIR, ON_AIR_SET, PLAYER_ON_AIR_URL, held, mockFetch, recordedSet, requestsTo, withStatus } from '../test-utils'
import type { Body } from '../test-utils'
import { FakePlayer, fakeYouTube } from '../video/test-youtube'
import { PlayerState } from '../video/youtube-api'
import { stubMediaSession } from './test-player'
import { loadVolume, saveVolume } from './volume'

// The player playing a set from Archives with its video (see "The video of a set from Archives" in
// docs/design/client/player.md), from the covers of Archives and of the home page's ℗picks. Without its video, it's tested
// in archive.test.tsx, and YouTube's player on its own, in video/youtube-archive-video.test.ts.

const { loadYouTubeApi } = vi.hoisted(() => ({ loadYouTubeApi: vi.fn() }))
vi.mock('../video/youtube-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../video/youtube-api')>()),
  loadYouTubeApi,
}))

// Talia's track starts 4.5 seconds into her video, and Miro's video 10 seconds into his track. Écume's set has no video.
const TALIA = recordedSet('talia', ['Talia'], '2026-11-14T20:00:00-05:00', { youtubeVideoOffsetMs: 4500 })
const MIRO = recordedSet('miro', ['Miro'], '2026-11-14T20:00:00-05:00', { youtubeVideoOffsetMs: -10000 })
const ECUME = recordedSet('ecume', ['Écume'], '2026-11-02T20:00:00-05:00', { youtubeVideo: null, cover: null })
const AURORE: Schema<'PublicSet'> = {
  ...ON_AIR_SET,
  id: 'aurore',
  youtubeVideo: { id: 'aurore-vid1', url: 'https://www.youtube.com/watch?v=aurore-vid1' },
}
const LIVE: Schema<'LiveVideo'> = { id: 'liveVideo01', title: 'NUIT EN DIRECT', startedAt: '2026-12-01T02:04:00.000Z' }

const airing = (live: Schema<'LiveVideo'> | null = null) => ({
  ok: true,
  live,
  current: { set: AURORE, startedAt: new Date(Date.now() - 60 * 1000).toISOString(), durationMs: 60 * 60 * 1000 },
  upcoming: [],
})
const stream = (id: string) => ({ ok: true, url: `https://cdn.test/${id}.m3u8`, expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString() })
const NOT_PLAYABLE = () => withStatus(404, { ok: false, error: 'Not a public set that can be played' })
const UNAVAILABLE = () => withStatus(503, { ok: false, error: 'This set cannot be played right now' })

function mockSite(bodies: Record<string, Body | Promise<Body>> = {}) {
  mockFetch({
    '/api/config': { ...CONFIG, features: { 'nouvelles-archives': true, 'nouvel-accueil': true } },
    '/api/sets?recorded=true&cancelled=false': { ok: true, sets: [TALIA, MIRO, ECUME] },
    '/api/weekly-staff-picks': { ok: true, sets: [TALIA] },
    [PLAYER_ON_AIR_URL]: airing(),
    '/api/sets/aurore/stream': stream('aurore'),
    '/api/sets/talia/stream': stream('talia'),
    '/api/sets/miro/stream': stream('miro'),
    '/api/sets/ecume/stream': stream('ecume'),
    ...bodies,
  })
}

const renderSite = (path = '/archives') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  )

const TALIA_DAY = 'Talia, samedi 14 novembre 2026'
const bar = () => screen.getByRole('region', { name: 'lecteur' })
const playButton = () => within(bar()).getAllByRole('button')[0]
const direct = () => bar().querySelector<HTMLButtonElement>('.player-direct')!
const slider = () => within(bar()).getByRole('slider', { name: 'position' })
const failure = () => within(bar()).getByRole('status')
const times = () => [...bar().querySelectorAll('.player-time')].map((time) => time.textContent)
// The list's line of the set whose artist is `artist`, its cover and its ▶.
const line = (artist: string) => [...document.querySelectorAll<HTMLElement>('.month .set')].find((line) => line.querySelector('.artist')!.textContent === artist)!
const cover = (artist: string) => line(artist).querySelector<HTMLButtonElement>('.cover')!
const listPlay = (artist: string) => line(artist).querySelector<HTMLButtonElement>('.play')!
const videoWindow = () => screen.queryByRole('region', { name: 'vidéo du set' })
// The player of the sets' videos, rather than the radio's, which has none of YouTube's controls.
const setPlayers = () => FakePlayer.players.filter(({ options }) => !('controls' in options.playerVars))
const video = () => setPlayers().at(-1)!
const streamAsks = (id: string) => requestsTo('GET', `/api/sets/${id}/stream`).length

// Moves the bar's progress bar to `seconds`, and lets go of it.
function slideTo(seconds: number) {
  fireEvent.input(slider(), { target: { value: String(seconds) } })
  fireEvent.change(slider(), { target: { value: String(seconds) } })
}

// What the audio element says, as in archive.test.tsx.
let play: MockInstance<HTMLMediaElement['play']>
const audio = () => play.mock.contexts.at(-1) as HTMLMediaElement | undefined
let seekedTo: number | null
let now: number
let duration: number

function fire(type: string) {
  act(() => {
    audio()!.dispatchEvent(new Event(type))
  })
}

// Has the audio element play the stream of `id`, once it's there.
async function streamPlays(id: string) {
  await waitFor(() => expect(audio()?.src).toBe(`https://cdn.test/${id}.m3u8`))
  fire('durationchange')
  fire('loadedmetadata')
  fire('playing')
}

function hidden(hide: boolean) {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(hide)
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(hide ? 'hidden' : 'visible')
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
}

const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

// Shows Archives, with YouTube's API loaded.
async function showArchives() {
  renderSite()
  await waitFor(() => expect(line('Talia')).toBeDefined())
  await later(0)
}

// Opens the video of `artist`'s set from its cover, until YouTube's player has been given it.
async function open(artist: string) {
  fireEvent.click(cover(artist))
  await later(0)
}

// The same, until it plays, `lengthS` long.
async function playVideo(artist: string, lengthS = 3604.5) {
  await open(artist)
  video().duration = lengthS
  video().plays()
  await later(0)
}

// Has the video at `seconds`, which the page reads.
async function videoAt(seconds: number) {
  video().time = seconds
  await later(500)
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  loadYouTubeApi.mockReset().mockImplementation(async () => fakeYouTube)
  FakePlayer.players = []
  seekedTo = null
  now = 0
  duration = 3600
  localStorage.clear()
  vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('maybe')
  play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  vi.spyOn(HTMLMediaElement.prototype, 'currentTime', 'set').mockImplementation((time: number) => {
    seekedTo = time
  })
  vi.spyOn(HTMLMediaElement.prototype, 'currentTime', 'get').mockImplementation(() => now)
  vi.spyOn(HTMLMediaElement.prototype, 'duration', 'get').mockImplementation(() => duration)
  mockSite()
})
afterEach(() => {
  cleanup()
  Reflect.deleteProperty(navigator, 'mediaSession')
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('the cover of a set', () => {
  it('plays its video from its start, floating, in the click itself, and asks for its stream once it plays', async () => {
    await showArchives()
    expect(cover('Talia')).toHaveAccessibleName(`voir la vidéo : ${TALIA_DAY}`)
    fireEvent.click(cover('Talia'))
    // Made in the click, once the audio element was readied in it.
    expect(setPlayers()).toHaveLength(1)
    expect(HTMLMediaElement.prototype.load).toHaveBeenCalled()
    expect(videoWindow()).toBeInTheDocument()
    expect(videoWindow()!.querySelector('.youtube-frame')).toContainElement(video().element)
    expect(bar()).toHaveClass('archive', 'loading')
    expect(slider()).toBeDisabled()
    await later(0)
    expect(video().calls).toEqual(['load talia-video at 4.5'])
    expect(streamAsks('talia')).toBe(0)

    video().duration = 3604.5
    video().plays()
    expect(bar()).not.toHaveClass('loading')
    await waitFor(() => expect(streamAsks('talia')).toBe(1))
    expect(play).not.toHaveBeenCalled()
    expect(cover('Talia')).toHaveAccessibleName(`mettre la vidéo en pause : ${TALIA_DAY}`)
    expect(listPlay('Talia')).toHaveAccessibleName(`pause : ${TALIA_DAY}`)
    // Its position is the video's less its offset, and so is its length.
    await videoAt(124.5)
    expect(times()).toEqual(['2:00', '1:00:00'])
    expect(slider()).toBeEnabled()
  })

  it('starts a video that starts after its track at its own start, and a position before the track’s is its start', async () => {
    await showArchives()
    await playVideo('Miro', 3000)
    expect(video().calls).toEqual(['load miro-video at 0'])
    await videoAt(5)
    expect(times()).toEqual(['0:15', '50:10'])

    await playVideo('Talia')
    await videoAt(2)
    expect(times()[0]).toBe('0:00')
  })

  it('pauses the video while it plays, and plays it again, as ▶, the bar and the system’s controls do, which never open it', async () => {
    const { handlers, session } = stubMediaSession()
    await showArchives()
    await playVideo('Talia')
    fireEvent.click(cover('Talia'))
    expect(video().calls.at(-1)).toBe('pause')
    video().report(PlayerState.PAUSED)
    expect(videoWindow()).toBeInTheDocument()
    expect(cover('Talia')).toHaveAccessibleName(`voir la vidéo : ${TALIA_DAY}`)
    fireEvent.click(cover('Talia'))
    expect(video().calls.at(-1)).toBe('play')
    video().plays()

    fireEvent.click(listPlay('Talia'))
    expect(video().calls.at(-1)).toBe('pause')
    video().report(PlayerState.PAUSED)
    fireEvent.click(playButton())
    expect(video().calls.at(-1)).toBe('play')
    video().plays()
    act(() => handlers.pause!({ action: 'pause' }))
    expect(video().calls.at(-1)).toBe('pause')
    expect(session.playbackState).toBe('paused')
    expect(play).not.toHaveBeenCalled()
    expect(streamAsks('talia')).toBe(1)
  })

  it('turns the video on where the set is heard from SoundCloud, which stops', async () => {
    await showArchives()
    fireEvent.click(listPlay('Talia'))
    await streamPlays('talia')
    expect(setPlayers()).toHaveLength(0)
    now = 120
    fire('timeupdate')
    expect(cover('Talia')).toHaveAccessibleName(`voir la vidéo : ${TALIA_DAY}`)
    await open('Talia')
    expect(video().calls).toEqual(['load talia-video at 124.5'])
    expect(audio()!.hasAttribute('src')).toBe(false)
    expect(times()).toEqual(['2:00', '1:00:00'])
  })

  it('cuts from one set’s video to another’s, in the same player, whose window stays', async () => {
    await showArchives()
    await playVideo('Talia')
    await open('Miro')
    expect(setPlayers()).toHaveLength(1)
    expect(video().calls).toEqual(['load talia-video at 4.5', 'load miro-video at 0'])
    expect(videoWindow()).toBeInTheDocument()
    video().playsAnother()
    expect(bar().querySelector('.player-artist')).toHaveTextContent('Miro')
    expect(cover('Miro')).toHaveAccessibleName(/^mettre la vidéo en pause : Miro/)
    expect(cover('Talia')).toHaveAccessibleName(/^voir la vidéo/)

    // A set played without its video closes it.
    fireEvent.click(cover('Écume'))
    expect(videoWindow()).toBeNull()
    await streamPlays('ecume')
  })

  it('plays the set without its video until YouTube’s script has loaded, or while it’s blocked, and tries again', async () => {
    loadYouTubeApi.mockReset().mockRejectedValue(new Error('Blocked'))
    await showArchives()
    fireEvent.click(cover('Talia'))
    await streamPlays('talia')
    expect(videoWindow()).toBeNull()
    expect(playButton()).toHaveAccessibleName(`pause : ${TALIA_DAY}`)

    // Asked for its video again while it plays, it goes on meanwhile, then shows it once it can be.
    loadYouTubeApi.mockImplementation(async () => fakeYouTube)
    fireEvent.click(cover('Talia'))
    expect(playButton()).toHaveAccessibleName(`pause : ${TALIA_DAY}`)
    await later(0)
    await open('Talia')
    expect(videoWindow()).toBeInTheDocument()
  })

  it.each([
    ['the browser refuses to play it', () => video().refuses()],
    ['YouTube can’t play it', () => video().fails()],
    ['it doesn’t play within 10 seconds', () => later(10 * 1000)],
  ])('has the set go on from SoundCloud when %s, at the same position', async (_, refuse) => {
    await showArchives()
    fireEvent.click(listPlay('Talia'))
    await streamPlays('talia')
    now = 120
    fire('timeupdate')
    await open('Talia')
    seekedTo = null
    await refuse()
    expect(videoWindow()).toBeNull()
    await streamPlays('talia')
    expect(seekedTo).toBe(120)
    expect(playButton()).toHaveAccessibleName(`pause : ${TALIA_DAY}`)
    // The player is kept for the next click.
    await open('Talia')
    expect(setPlayers()).toHaveLength(1)
  })
})

describe('moving through the video', () => {
  it('follows the bar and YouTube’s controls, which the system’s controls are told of', async () => {
    const { session } = stubMediaSession()
    await showArchives()
    await playVideo('Talia')
    await videoAt(4.5)
    expect(session.positionState).toMatchObject({ duration: 3600, position: 0 })
    slideTo(600)
    expect(video().calls.at(-1)).toBe('seek 604.5')
    expect(times()[0]).toBe('10:00')
    expect(session.positionState).toMatchObject({ position: 600 })

    await videoAt(604.5)
    await videoAt(1804.5)
    expect(times()[0]).toBe('30:00')
    expect(session.positionState).toMatchObject({ position: 1800 })
  })

  it('stays paused when it’s paused in YouTube’s controls, and plays again from there', async () => {
    await showArchives()
    await playVideo('Talia')
    video().report(PlayerState.PAUSED)
    await later(1000)
    expect(playButton()).toHaveAccessibleName(`écouter : ${TALIA_DAY}`)
    video().plays()
    expect(playButton()).toHaveAccessibleName(`pause : ${TALIA_DAY}`)
  })

  it('takes the volume from YouTube’s controls, which the browser remembers, and gives it the bar’s', async () => {
    await showArchives()
    await playVideo('Talia')
    await later(500)
    video().volume = 40
    await later(500)
    expect(within(bar()).getByRole('slider', { name: 'volume' })).toHaveValue('0.4')
    expect(loadVolume()).toEqual({ level: 0.4, muted: false })
    fireEvent.click(within(bar()).getByRole('button', { name: 'couper le son' }))
    expect(video().muted).toBe(true)
  })
})

describe('the volume of a video that opens', () => {
  it('is the one the browser remembered', async () => {
    saveVolume({ level: 0.3, muted: false })
    await showArchives()
    await open('Talia')
    expect(video()).toMatchObject({ volume: 30, muted: false })
  })

  it('is the bar’s, changed while no video was open', async () => {
    await showArchives()
    await playVideo('Talia')
    fireEvent.click(within(videoWindow()!).getByRole('button', { name: 'fermer la vidéo' }))
    fireEvent.change(within(bar()).getByRole('slider', { name: 'volume' }), { target: { value: '0.2' } })
    await open('Talia')
    expect(video()).toMatchObject({ volume: 20, muted: false })
  })
})

describe('the ends of the track and of the video', () => {
  // Moves the video, or the audio, to near its end, once the length of the track is known.
  async function withBothLengths(videoS: number) {
    await showArchives()
    fireEvent.click(listPlay('Talia'))
    await streamPlays('talia')
    await playVideo('Talia', videoS)
  }

  it('goes on from SoundCloud once the video ends before the track, or is moved past its end, where the video no longer opens', async () => {
    await withBothLengths(3004.5)
    await videoAt(3000)
    video().report(PlayerState.ENDED)
    expect(videoWindow()).toBeNull()
    await streamPlays('talia')
    expect(seekedTo).toBe(3000)
    expect(times()).toEqual(['50:00', '1:00:00'])

    now = 3100
    fire('timeupdate')
    const calls = video().calls.length
    fireEvent.click(cover('Talia'))
    expect(video().calls).toHaveLength(calls)
    expect(playButton()).toHaveAccessibleName(`pause : ${TALIA_DAY}`)

    // Back before the video's end, it opens again, until the bar moves it past it.
    now = 100
    fire('timeupdate')
    await open('Talia')
    video().plays()
    slideTo(3200)
    expect(videoWindow()).toBeNull()
    await streamPlays('talia')
    expect(seekedTo).toBe(3200)
  })

  it('ends with the track when the video is longer, closing it, then plays from its start, without or with its video', async () => {
    await withBothLengths(4000)
    await videoAt(3700)
    expect(videoWindow()).toBeNull()
    expect(playButton()).toHaveAccessibleName(`écouter : ${TALIA_DAY}`)
    expect(times()).toEqual(['1:00:00', '1:00:00'])
    await open('Talia')
    expect(video().calls.at(-1)).toBe('load talia-video at 4.5')
    video().plays()
    await videoAt(3700)

    fireEvent.click(playButton())
    await streamPlays('talia')
    expect(seekedTo).toBe(0)
    expect(videoWindow()).toBeNull()
  })

  it('ends as the length of the track arrives, when the video went on past it', async () => {
    await showArchives()
    await playVideo('Talia', 4004.5)
    await videoAt(4000)
    video().report(PlayerState.ENDED)
    expect(times()).toEqual(['1:06:40', '1:06:40'])
    await waitFor(() => expect(audio()?.src).toBe('https://cdn.test/talia.m3u8'))
    fire('durationchange')
    expect(playButton()).toHaveAccessibleName(`écouter : ${TALIA_DAY}`)
    expect(times()).toEqual(['1:00:00', '1:00:00'])
    // It hadn't started, so that it doesn't start on its own.
    expect(audio()!.hasAttribute('src')).toBe(false)
  })
})

describe('closing the video', () => {
  it('pauses the set, which the bar then plays without its video, and the cover with it', async () => {
    await showArchives()
    await playVideo('Talia')
    await videoAt(124.5)
    fireEvent.click(within(videoWindow()!).getByRole('button', { name: 'fermer la vidéo' }))
    expect(videoWindow()).toBeNull()
    expect(playButton()).toHaveAccessibleName(`écouter : ${TALIA_DAY}`)
    expect(play).not.toHaveBeenCalled()

    fireEvent.click(playButton())
    await streamPlays('talia')
    expect(seekedTo).toBe(120)
    expect(streamAsks('talia')).toBe(1)
    expect(videoWindow()).toBeNull()
    await open('Talia')
    expect(videoWindow()).toBeInTheDocument()
    expect(setPlayers()).toHaveLength(1)
    expect(video().calls.at(-1)).toBe('load talia-video at 124.5')
  })

  it('happens when « ● direct » plays the radio, before it plays', async () => {
    await showArchives()
    await playVideo('Talia')
    fireEvent.click(direct())
    expect(videoWindow()).toBeNull()
    expect(video().calls.at(-1)).toMatch(/^cue talia-video/)
    expect(bar()).not.toHaveClass('archive')
    expect(audio()!.src).toBe('https://cdn.test/aurore.m3u8')
  })

  it('happens when the home page’s cover plays the radio from its picture, over which the video floats', async () => {
    renderSite('/')
    const pick = await screen.findByRole('button', { name: `voir la vidéo : ${TALIA_DAY}` })
    await later(0)
    fireEvent.click(pick)
    await later(0)
    video().plays()
    expect(videoWindow()).toBeInTheDocument()
    const radio = FakePlayer.players.find((player) => player !== video())!
    expect(radio.calls).toEqual([expect.stringMatching(/^cue aurore-vid1/)])
    fireEvent.click(await screen.findByRole('button', { name: "voir l'image" }))
    expect(videoWindow()).toBeNull()
    expect(video().calls.at(-1)).toMatch(/^cue talia-video/)
    expect(radio.calls.at(-1)).toBe('play')
    expect(bar()).not.toHaveClass('archive')
  })
})

describe('the page hidden', () => {
  it.each([
    ['plays', async () => playVideo('Talia')],
    ['starts', async () => open('Talia')],
  ])('has the set go on from SoundCloud where it was while the video %s, and doesn’t open it again once it’s shown', async (state, before) => {
    const { session } = stubMediaSession()
    await showArchives()
    await before()
    video().time = 124.5
    hidden(true)
    expect(videoWindow()).toBeNull()
    session.metadata = null
    await streamPlays('talia')
    expect(seekedTo).toBe(state === 'plays' ? 120 : 0)
    expect(session.metadata).toMatchObject({ title: 'Talia' })
    expect(streamAsks('talia')).toBe(1)
    expect(video().destroyed).toBe(false)
    await later(500)
    expect(video().destroyed).toBe(true)
    hidden(false)
    await later(0)
    expect(videoWindow()).toBeNull()
    expect(playButton()).toHaveAccessibleName(`pause : ${TALIA_DAY}`)
    await open('Talia')
    expect(setPlayers()).toHaveLength(2)
  })

  it('leaves a paused set paused, without its video', async () => {
    await showArchives()
    await playVideo('Talia')
    fireEvent.click(playButton())
    hidden(true)
    expect(videoWindow()).toBeNull()
    expect(video().destroyed).toBe(true)
    expect(playButton()).toHaveAccessibleName(`écouter : ${TALIA_DAY}`)
    await later(1000)
    expect(play).not.toHaveBeenCalled()
  })
})

describe('a track that can’t be played', () => {
  it('doesn’t keep its video from playing, from the bar and ▶ too, and is only said once the video closes', async () => {
    mockSite({ '/api/sets/talia/stream': NOT_PLAYABLE() })
    await showArchives()
    await playVideo('Talia', 3004.5)
    await waitFor(() => expect(streamAsks('talia')).toBe(1))
    await later(0)
    expect(failure()).toBeEmptyDOMElement()
    expect(playButton()).toBeEnabled()
    expect(listPlay('Talia')).toBeEnabled()

    fireEvent.click(within(videoWindow()!).getByRole('button', { name: 'fermer la vidéo' }))
    expect(failure()).toHaveTextContent('ce set ne peut pas être joué')
    expect(playButton()).toBeDisabled()
    expect(listPlay('Talia')).toBeDisabled()

    // The cover still plays it, until its end, which is its video's, then from its start.
    expect(cover('Talia')).toBeEnabled()
    await open('Talia')
    expect(failure()).toBeEmptyDOMElement()
    video().plays()
    video().report(PlayerState.ENDED)
    expect(failure()).toHaveTextContent('ce set ne peut pas être joué')
    expect(playButton()).toHaveAccessibleName(`écouter : ${TALIA_DAY}`)
    await open('Talia')
    expect(video().calls.at(-1)).toBe('load talia-video at 4.5')
    expect(streamAsks('talia')).toBe(1)
  })

  it('has the cover start the video over once the set has ended, though the video is longer than the track', async () => {
    await showArchives()
    fireEvent.click(listPlay('Talia'))
    await streamPlays('talia')
    // Its stream stops working, and the server then says that its track can't be played anymore.
    mockSite({ '/api/sets/talia/stream': NOT_PLAYABLE() })
    fire('error')
    await waitFor(() => expect(failure()).toHaveTextContent('ce set ne peut pas être joué'))

    await playVideo('Talia', 4004.5)
    await videoAt(3700)
    expect(videoWindow()).toBeNull()
    expect(playButton()).toHaveAccessibleName(`écouter : ${TALIA_DAY}`)
    await open('Talia')
    expect(video().calls.at(-1)).toBe('load talia-video at 4.5')
  })

  it('for now is only said once it’s needed, when it’s asked for again', async () => {
    mockSite({ '/api/sets/talia/stream': UNAVAILABLE() })
    await showArchives()
    await playVideo('Talia')
    await waitFor(() => expect(streamAsks('talia')).toBe(1))
    await later(0)
    expect(failure()).toBeEmptyDOMElement()
    hidden(true)
    await waitFor(() => expect(failure()).toHaveTextContent('ce set ne peut pas être joué pour le moment'))
    expect(streamAsks('talia')).toBe(2)
    expect(playButton()).toHaveAccessibleName(`écouter : ${TALIA_DAY}`)

    hidden(false)
    await open('Talia')
    expect(failure()).toBeEmptyDOMElement()

    // Once its video has ended, it plays from its start, rather than from the stream it still doesn't have.
    video().duration = 3004.5
    video().plays()
    video().report(PlayerState.ENDED)
    await waitFor(() => expect(failure()).toHaveTextContent('ce set ne peut pas être joué pour le moment'))
    await open('Talia')
    expect(video().calls.at(-1)).toBe('load talia-video at 4.5')
  })

  it('waits for a stream that was still being asked for as the page is hidden', async () => {
    const talia = held()
    mockSite({ '/api/sets/talia/stream': talia.body })
    await showArchives()
    await playVideo('Talia')
    hidden(true)
    await talia.answer(stream('talia'))
    await streamPlays('talia')
    expect(streamAsks('talia')).toBe(1)
  })
})

describe('the radio, while the video is open', () => {
  it('has lives start and end without the set changing, and « ● live » plays the live, closing the video', async () => {
    await showArchives()
    await playVideo('Talia')
    mockSite({ [PLAYER_ON_AIR_URL]: airing(LIVE) })
    await later(30 * 1000)
    await waitFor(() => expect(direct()).toHaveTextContent('live'))
    await waitFor(() => expect(direct()).toBeEnabled())
    expect(videoWindow()).toBeInTheDocument()
    expect(playButton()).toHaveAccessibleName(`pause : ${TALIA_DAY}`)

    mockSite({ [PLAYER_ON_AIR_URL]: OFF_AIR })
    await later(30 * 1000)
    await waitFor(() => expect(direct()).toHaveTextContent('hors ondes'))
    expect(videoWindow()).toBeInTheDocument()

    mockSite({ [PLAYER_ON_AIR_URL]: airing(LIVE) })
    await later(30 * 1000)
    await waitFor(() => expect(direct()).toBeEnabled())
    fireEvent.click(direct())
    expect(videoWindow()).toBeNull()
    expect(screen.getByRole('region', { name: 'image de la radio' })).toBeInTheDocument()
    expect(FakePlayer.players.find((player) => player !== video())!.calls.at(-1)).toBe('play')
  })

  it('brings the volume back when the set’s video replaces a live that started muted', async () => {
    mockSite({ [PLAYER_ON_AIR_URL]: airing(LIVE) })
    renderSite('/')
    await waitFor(() => expect(FakePlayer.last?.calls.at(-1)).toBe('load liveVideo01'))
    const radio = FakePlayer.last!
    radio.plays()
    expect(radio.muted).toBe(true)
    const pick = await screen.findByRole('button', { name: `voir la vidéo : ${TALIA_DAY}` })
    await later(0)
    fireEvent.click(pick)
    await later(0)
    expect(video().muted).toBe(false)
    expect(radio.calls.at(-1)).toBe('cue liveVideo01')
  })
})
