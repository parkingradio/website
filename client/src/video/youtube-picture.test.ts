import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import type { PictureHandle } from '../player/picture'
import type { OnAir } from '../player/radio'
import { FakePlayer, fakeYouTube } from './test-youtube'
import { PlayerState } from './youtube-api'
import type { YouTubeApi } from './youtube-api'
import { YouTubePicture } from './youtube-picture'

const NOW = Date.parse('2026-11-29T20:00:00Z')
const VOLUME = { level: 0.5, muted: false }

// AURORE's set, which went on air `secondsAgo` seconds ago, with its video, in which its track starts `offsetMs` in.
function aurore(secondsAgo: number, offsetMs = 4500, video = 'aurore-vid1'): OnAir {
  return {
    track: { id: 'aurore', artist: 'Aurore', event: null, date: '2026-04-19', durationMs: 60 * 60 * 1000, video: { id: video, offsetMs } },
    startedAt: new Date(NOW - secondsAgo * 1000).toISOString(),
  }
}

// What the picture tells the radio's player.
let handle: { [Event in keyof PictureHandle]: Mock<PictureHandle[Event]> }
let picture: YouTubePicture
let disconnect: (() => void) | undefined

// Stands in for IntersectionObserver, which jsdom doesn't have: `onScreen` says how much of the player is on screen, and
// `observedWith` is what the observer was made with.
let observed: ((ratio: number) => void) | null = null
let observedWith: IntersectionObserverInit | undefined
function onScreen(ratio: number) {
  act(() => observed!(ratio))
}

// Has the tab hidden, or shown again.
function hidden(hide: boolean) {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(hide)
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
}

// Lets the API load, and the player be ready.
const loaded = () => act(() => vi.advanceTimersByTimeAsync(0))
const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const player = () => FakePlayer.last!

// Plays the picture with `loadApi` loading YouTube's API, in place of the one connected before.
function connect(loadApi: () => Promise<YouTubeApi>) {
  disconnect?.()
  handle = { heard: vi.fn(), loading: vi.fn(), paused: vi.fn(), detach: vi.fn() }
  picture = new YouTubePicture(loadApi)
  const frame = document.createElement('div')
  const box = document.createElement('div')
  box.append(frame)
  document.body.append(box)
  disconnect = picture.connect(frame, box, handle)
}

// Shows `onAir`, once the player is ready.
async function show(onAir: OnAir) {
  act(() => picture.show(onAir, VOLUME))
  await loaded()
}

// Shows `onAir` until its video plays.
async function playing(onAir: OnAir) {
  await show(onAir)
  player().plays()
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(NOW)
  FakePlayer.players = []
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: { intersectionRatio: number }[]) => void, options?: IntersectionObserverInit) {
        observed = (intersectionRatio) => callback([{ intersectionRatio }])
        observedWith = options
      }
      observe() {}
      disconnect() {}
    },
  )
  connect(async () => fakeYouTube)
})

afterEach(() => {
  disconnect?.()
  disconnect = undefined
  vi.useRealTimers()
})

describe('the radio’s picture', () => {
  it('plays the video where the radio is, plus where the track starts in it, silently until it plays, then at the volume, as it is heard', async () => {
    await show(aurore(750))
    expect(FakePlayer.players).toHaveLength(1)
    expect(player().options).toMatchObject({
      host: 'https://www.youtube-nocookie.com',
      playerVars: { controls: 0, disablekb: 1, fs: 0, iv_load_policy: 3, playsinline: 1, rel: 0, origin: window.location.origin },
    })
    expect(player().calls).toEqual(['load aurore-vid1 at 754.5'])
    expect(player().volume).toBe(0)
    expect(picture.getView()).toEqual({ player: true, waiting: false })
    expect(handle.heard).not.toHaveBeenCalled()
    expect(picture.heardAt()).toBeNull()

    // Its sound comes up as it's heard, never muted, which would be the browser refusing to play it with its sound.
    handle.heard.mockImplementation(() => expect(player().volume).toBe(0))
    player().plays()
    expect(handle.heard).toHaveBeenCalledExactlyOnceWith(true)
    expect(player().volume).toBe(50)
    expect(player().muted).toBe(false)
    expect(handle.loading).toHaveBeenLastCalledWith(false)
    // Where its sound is in the track.
    expect(picture.heardAt()).toBe(750)
    player().report(PlayerState.BUFFERING)
    expect(picture.heardAt()).toBeNull()
  })

  it('is silent again once it stops playing, e.g. while it waits for the tab to be shown again, or for the next set', async () => {
    await playing(aurore(750))
    hidden(true)
    expect(player().volume).toBe(0)
    hidden(false)
    player().plays()
    expect(player().volume).toBe(50)

    const next: OnAir = { ...aurore(2, 0, 'cyan-video1'), track: { ...aurore(2, 0, 'cyan-video1').track, id: 'cyan' } }
    act(() => picture.show(next, VOLUME))
    expect(player().volume).toBe(0)
  })

  it('says when the video it is heard from waits for the network', async () => {
    await playing(aurore(750))
    player().report(PlayerState.BUFFERING)
    expect(handle.loading).toHaveBeenLastCalledWith(true)
    player().report(PlayerState.PLAYING)
    expect(handle.loading).toHaveBeenLastCalledWith(false)
  })

  it('doesn’t take a video that is still loading after 4 seconds as refused', async () => {
    await show(aurore(750))
    player().report(PlayerState.BUFFERING)
    await later(4000)
    expect(player().calls).toEqual(['load aurore-vid1 at 754.5'])
    expect(picture.getView()).toEqual({ player: true, waiting: false })
    player().report(PlayerState.PLAYING)
    expect(handle.heard).toHaveBeenLastCalledWith(true)
  })

  it('puts the video back where the radio is when it is more than 2 seconds away, at most every 10 seconds', async () => {
    await playing(aurore(750))
    // 754.5 seconds in when it loaded: 1.5 seconds behind, 3 seconds later.
    player().time = 756
    await later(3000)
    expect(player().calls).toEqual(['load aurore-vid1 at 754.5'])

    player().time = 750
    await later(1000)
    expect(player().calls.at(-1)).toBe('seek 758.5')
    player().time = 750
    await later(5000)
    expect(player().calls.at(-1)).toBe('seek 758.5')
    await later(5000)
    expect(player().calls.at(-1)).toBe('seek 768.5')
  })

  it('puts the video back where the radio is once it has waited for the network, not while it waits', async () => {
    await playing(aurore(750))
    player().report(PlayerState.BUFFERING)
    player().time = 750
    await later(3000)
    expect(player().calls).toEqual(['load aurore-vid1 at 754.5'])
    player().report(PlayerState.PLAYING)
    expect(player().calls.at(-1)).toBe('seek 757.5')
  })

  it('keeps the volume of the radio, as YouTube takes it, without muting it', async () => {
    await playing(aurore(750))
    act(() => picture.setVolume({ level: 0.2, muted: false }))
    expect(player().volume).toBe(20)
    act(() => picture.setVolume({ level: 0.2, muted: true }))
    expect(player().volume).toBe(0)
    act(() => picture.setVolume({ level: 0.8, muted: false }))
    // E.g. the visitor changed it with the keyboard.
    player().volume = 100
    await later(1000)
    expect(player().volume).toBe(80)
  })

  it('cuts to the next set’s video, in the same player, and only puts the video where the radio is when its offset changes', async () => {
    await playing(aurore(750))
    act(() => picture.show(aurore(750), VOLUME))
    expect(player().calls).toEqual(['load aurore-vid1 at 754.5'])

    act(() => picture.show(aurore(750, 9000), VOLUME))
    expect(player().calls.at(-1)).toBe('seek 759')
    expect(handle.heard).toHaveBeenCalledTimes(1)

    const next: OnAir = { ...aurore(2, 0, 'cyan-video1'), track: { ...aurore(2, 0, 'cyan-video1').track, id: 'cyan' } }
    act(() => picture.show(next, VOLUME))
    expect(player().calls.at(-1)).toBe('load cyan-video1 at 2')
    expect(FakePlayer.players).toHaveLength(1)
  })

  it('shows the set’s cover until its video starts, then plays it from its start', async () => {
    await show(aurore(1, -4500))
    expect(FakePlayer.players).toHaveLength(0)
    expect(picture.getView()).toEqual({ player: false, waiting: false })
    expect(handle.heard).toHaveBeenLastCalledWith(false)

    await later(3500)
    await loaded()
    expect(player().calls).toEqual(['load aurore-vid1 at 0'])
    expect(picture.getView()).toEqual({ player: true, waiting: false })
  })

  it('shows the set’s cover in place of the player once the video ends, or when YouTube can’t play it, and is no longer heard', async () => {
    await playing(aurore(750))
    player().report(PlayerState.ENDED)
    expect(picture.getView()).toEqual({ player: false, waiting: false })
    expect(handle.heard).toHaveBeenLastCalledWith(false)
    // E.g. the system's controls played it again, where it can't be seen.
    player().report(PlayerState.PLAYING)
    expect(player().calls.at(-1)).toBe('stop')

    act(() => picture.show(aurore(10, 0, 'other-vid01'), VOLUME))
    player().plays()
    player().fails()
    expect(picture.getView()).toEqual({ player: false, waiting: false })
    expect(handle.heard).toHaveBeenLastCalledWith(false)
  })

  it('shows the cover of a set without a video', async () => {
    const onAir = aurore(10)
    await show({ ...onAir, track: { ...onAir.track, video: null } })
    expect(FakePlayer.players).toHaveLength(0)
    expect(picture.getView()).toEqual({ player: false, waiting: false })
  })

  it('stops the radio when the video is paused once it plays, or another video plays in it, but not before it plays', async () => {
    await playing(aurore(750))
    player().report(PlayerState.PAUSED)
    expect(handle.paused).toHaveBeenCalledOnce()

    act(() => picture.hide())
    await playing(aurore(750))
    // E.g. one that YouTube suggested.
    player().video = 'suggested01'
    player().report(PlayerState.PLAYING)
    expect(handle.paused).toHaveBeenCalledTimes(2)
  })

  describe('when the browser doesn’t let it play with its sound', () => {
    // Where the radio is once it's refused, in its video.
    async function refused(refuse: () => unknown, at = 754.5) {
      await show(aurore(750))
      await refuse()
      expect(player().calls.at(-1)).toBe(`cue aurore-vid1 at ${at}`)
      expect(picture.getView()).toEqual({ player: true, waiting: true })
      expect(handle.heard).not.toHaveBeenCalledWith(true)
    }

    it('waits for a click in YouTube’s player, then plays where the radio is by then', async () => {
      await refused(() => player().blocked())
      // Showing the tab again doesn't start it, since the browser would refuse again.
      hidden(false)
      onScreen(1)
      expect(player().calls.at(-1)).toBe('cue aurore-vid1 at 754.5')

      await later(5000)
      // Where it was ready is 5 seconds behind by then: it's put where the radio is before its sound comes up.
      const volumes: string[] = []
      const setVolume = player().setVolume.bind(player())
      player().setVolume = (volume) => {
        volumes.push(`${volume} after ${player().calls.at(-1)}`)
        setVolume(volume)
      }
      player().plays()
      expect(handle.heard).toHaveBeenLastCalledWith(true)
      expect(player().calls.at(-1)).toBe('seek 759.5')
      expect(volumes).toEqual(['50 after seek 759.5'])
      expect(picture.getView()).toEqual({ player: true, waiting: false })
    })

    it('tells it from YouTube playing it without its sound, pausing it, or it not loading at all', async () => {
      await refused(() => {
        player().muted = true
        player().report(PlayerState.PLAYING)
      })
      act(() => picture.hide())
      await refused(() => player().report(PlayerState.PAUSED))
      act(() => picture.hide())
      await refused(() => later(4000), 758.5)
    })

    it('tries again with the next set’s video', async () => {
      await refused(() => player().blocked())
      const next = { ...aurore(2, 0, 'cyan-video1'), track: { ...aurore(2, 0, 'cyan-video1').track, id: 'cyan' } }
      act(() => picture.show(next, VOLUME))
      expect(player().calls.at(-1)).toBe('load cyan-video1 at 2')
    })
  })

  it('waits while less than half of the player is on screen, and plays once more than half of it is', async () => {
    onScreen(0.5)
    await show(aurore(750))
    expect(player().calls).toEqual(['cue aurore-vid1 at 754.5'])
    expect(picture.getView()).toEqual({ player: true, waiting: true })

    await later(1000)
    onScreen(0.55)
    expect(player().calls.at(-1)).toBe('load aurore-vid1 at 755.5')
    player().plays()

    // Once it plays, it goes on.
    onScreen(0)
    expect(player().calls.at(-1)).toBe('load aurore-vid1 at 755.5')
    expect(handle.heard).toHaveBeenLastCalledWith(true)
  })

  it('only counts the player as on screen where it isn’t under the navigation bar or the player’s bar', async () => {
    document.documentElement.style.setProperty('--navbar-height', '55px')
    document.documentElement.style.setProperty('--player-height', '78px')
    try {
      connect(async () => fakeYouTube)
      expect(observedWith?.rootMargin).toBe('-55px 0px -78px 0px')
    } finally {
      document.documentElement.style.removeProperty('--navbar-height')
      document.documentElement.style.removeProperty('--player-height')
    }
  })

  it('stops while the tab is hidden, ignoring the pauses of the browser, and plays again once it is shown', async () => {
    await playing(aurore(750))
    hidden(true)
    expect(player().calls.at(-1)).toBe('cue aurore-vid1 at 754.5')
    expect(handle.heard).toHaveBeenLastCalledWith(false)
    player().report(PlayerState.PAUSED)
    // E.g. the system's controls played it.
    player().report(PlayerState.PLAYING)
    expect(player().calls.at(-1)).toBe('cue aurore-vid1 at 754.5')
    expect(handle.paused).not.toHaveBeenCalled()

    await later(2000)
    hidden(false)
    expect(player().calls.at(-1)).toBe('load aurore-vid1 at 756.5')
    player().plays()
    expect(handle.heard).toHaveBeenLastCalledWith(true)
  })

  it('destroys the player once it’s hidden, and says nothing of it afterwards', async () => {
    await playing(aurore(750))
    const shown = player()
    handle.heard.mockClear()
    act(() => picture.hide())
    expect(shown.destroyed).toBe(true)
    expect(picture.getView()).toEqual({ player: false, waiting: false })
    expect(handle.heard).not.toHaveBeenCalled()

    // Shown again, in a new one.
    await show(aurore(750))
    expect(FakePlayer.players).toHaveLength(2)
  })

  describe('while YouTube’s API loads', () => {
    // The API, which loads once `api.loaded` is called.
    function slowApi() {
      let loaded!: () => void
      const api = new Promise<YouTubeApi>((resolve) => (loaded = () => resolve(fakeYouTube)))
      connect(() => api)
      return { loaded: () => act(async () => loaded()) }
    }

    it('makes no player once it is hidden, but a player once it is shown again', async () => {
      const api = slowApi()
      act(() => picture.show(aurore(750), VOLUME))
      act(() => picture.hide())
      await api.loaded()
      expect(FakePlayer.players).toHaveLength(0)

      await show(aurore(750))
      expect(player().calls).toEqual(['load aurore-vid1 at 754.5'])
    })

    it('makes no player once the page no longer shows it', async () => {
      const api = slowApi()
      act(() => picture.show(aurore(750), VOLUME))
      act(() => disconnect!())
      disconnect = undefined
      await api.loaded()
      expect(FakePlayer.players).toHaveLength(0)
      expect(handle.heard).not.toHaveBeenCalled()
    })

    it('shows the set’s cover when it doesn’t load within 4 seconds, e.g. because it is blocked, and plays once it loads', async () => {
      const api = slowApi()
      act(() => picture.show(aurore(750), VOLUME))
      expect(picture.getView()).toEqual({ player: true, waiting: false })
      await later(4000)
      expect(picture.getView()).toEqual({ player: false, waiting: false })
      expect(handle.heard).toHaveBeenLastCalledWith(false)

      await api.loaded()
      await loaded()
      expect(player().calls).toEqual(['load aurore-vid1 at 758.5'])
      expect(picture.getView()).toEqual({ player: true, waiting: false })
    })
  })
})
