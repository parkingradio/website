import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import type { PictureHandle } from '../player/picture'
import type { Live, OnAir, Programme } from '../player/radio'
import { FakePlayer, fakeYouTube } from './test-youtube'
import { PlayerState } from './youtube-api'
import type { PlayerOptions, YouTubeApi } from './youtube-api'
import { YouTubePicture } from './youtube-picture'

const NOW = Date.parse('2026-11-29T20:00:00Z')
const VOLUME = { level: 0.5, muted: false }
const MUTED = { level: 0.5, muted: true }
const HOUR_MS = 60 * 60 * 1000

// A set of an hour, which went on air `secondsAgo` seconds ago, with its video, in which its track starts `offsetMs` in.
function filmed(id: string, secondsAgo: number, offsetMs: number, video: string | null): OnAir {
  return {
    track: { id, artist: id, event: null, date: '2026-04-19', durationMs: HOUR_MS, video: video === null ? null : { id: video, offsetMs }, cover: null },
    startedAt: new Date(NOW - secondsAgo * 1000).toISOString(),
  }
}
const aurore = (secondsAgo: number, offsetMs = 4500, video = 'aurore-vid1') => filmed('aurore', secondsAgo, offsetMs, video)
const cyan = (secondsAgo: number, offsetMs = 0) => filmed('cyan', secondsAgo, offsetMs, 'cyan-video1')
// The channel's live, which started an hour ago.
const live = (id = 'liveVideo01'): Live => ({ kind: 'live', id, title: 'NUIT EN DIRECT', startedAt: new Date(NOW - HOUR_MS).toISOString() })

// What the picture tells the radio's player.
let handle: { [Event in keyof PictureHandle]: Mock<PictureHandle[Event]> }
let picture: YouTubePicture
let disconnect: (() => void) | undefined

// Has the page hidden, or shown again.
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
// What the player was asked since it was asked to play.
const sincePlay = () => player().calls.slice(player().calls.lastIndexOf('play') + 1)

const newHandle = () => ({ heard: vi.fn(), loading: vi.fn(), paused: vi.fn(), off: vi.fn(), detach: vi.fn() })

// Plays the picture with `loadApi` loading YouTube's API, in place of the one connected before.
function connect(loadApi: () => Promise<YouTubeApi>) {
  disconnect?.()
  handle = newHandle()
  picture = new YouTubePicture(loadApi)
  const frame = document.createElement('div')
  document.body.append(frame)
  disconnect = picture.connect(frame, handle)
}

// Cues `onAir`, once the player is ready, as the page does once its home page shows it.
async function cued(onAir: Programme) {
  act(() => picture.cue(onAir))
  await loaded()
}

// Plays `onAir`, as a click on the cover does, once it's cued.
async function started(onAir: Programme) {
  await cued(onAir)
  expect(picture.ready(onAir)).toBe(true)
  act(() => picture.play(onAir, VOLUME))
}

// Plays `onAir` until its video plays.
async function playing(onAir: Programme) {
  await started(onAir)
  player().plays()
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(NOW)
  FakePlayer.players = []
  connect(async () => fakeYouTube)
})

afterEach(() => {
  disconnect?.()
  disconnect = undefined
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the radio’s picture, while it’s off', () => {
  it('makes one player once it’s asked to cue a video, and cues it where the radio is, plus where the track starts in it', async () => {
    act(() => picture.cue(aurore(750)))
    expect(picture.getView()).toEqual({ player: false, readyVideo: null })
    await loaded()
    expect(FakePlayer.players).toHaveLength(1)
    expect(player().options).toMatchObject({
      host: 'https://www.youtube-nocookie.com',
      playerVars: { controls: 0, disablekb: 1, fs: 0, iv_load_policy: 3, playsinline: 1, rel: 0, origin: window.location.origin },
    })
    expect(player().calls).toEqual(['cue aurore-vid1 at 754.5'])
    expect(picture.getView()).toEqual({ player: false, readyVideo: 'aurore-vid1' })
    expect(picture.ready(aurore(750))).toBe(true)
    expect(picture.ready(cyan(2))).toBe(false)

    // The same video isn't cued again, e.g. with each answer of the server, but another one is, in the same player.
    await later(1000)
    act(() => picture.cue(aurore(751)))
    expect(player().calls).toEqual(['cue aurore-vid1 at 754.5'])
    // Only once YouTube says it's cued.
    act(() => picture.cue(cyan(2)))
    expect(player().calls.at(-1)).toBe('cue cyan-video1 at 3')
    expect(picture.getView()).toEqual({ player: false, readyVideo: null })
    expect(picture.ready(cyan(2))).toBe(false)
    await loaded()
    expect(picture.getView()).toEqual({ player: false, readyVideo: 'cyan-video1' })
    expect(FakePlayer.players).toHaveLength(1)

    act(() => picture.cue(null))
    expect(picture.getView()).toEqual({ player: false, readyVideo: null })
    expect(player().destroyed).toBe(false)
  })

  it('is only ready once YouTube’s player is', async () => {
    // A player that only gets ready once `getReady` is called.
    let getReady = () => {}
    class SlowPlayer extends FakePlayer {
      constructor(element: HTMLElement, options: PlayerOptions) {
        super(element, { ...options, events: { ...options.events, onReady: () => {} } })
        getReady = () => act(() => options.events.onReady())
      }
    }
    connect(async () => ({ Player: SlowPlayer }))
    await cued(aurore(750))
    expect(FakePlayer.players).toHaveLength(1)
    expect(player().calls).toEqual([])
    expect(picture.getView().readyVideo).toBeNull()
    expect(picture.ready(aurore(750))).toBe(false)
    getReady()
    expect(player().calls).toEqual(['cue aurore-vid1 at 754.5'])
    await loaded()
    expect(picture.getView().readyVideo).toBe('aurore-vid1')
  })

  it('is only ready from the video’s start, when it’s later, until the set ends', async () => {
    // The video starts 4.5 seconds after the track, which started a second ago.
    await cued(aurore(1, -4500))
    expect(player().calls).toEqual(['cue aurore-vid1 at 0'])
    expect(picture.getView().readyVideo).toBeNull()
    expect(picture.ready(aurore(1, -4500))).toBe(false)
    await later(3500)
    expect(picture.getView().readyVideo).toBe('aurore-vid1')

    // Two seconds before the set ends, 3.5 seconds later.
    act(() => picture.cue(cyan(HOUR_MS / 1000 - 5.5)))
    await loaded()
    expect(picture.getView().readyVideo).toBe('cyan-video1')
    // Not even when the timer is late, e.g. after the computer slept.
    vi.setSystemTime(Date.now() + 2000)
    expect(picture.ready(cyan(HOUR_MS / 1000 - 5.5))).toBe(false)
    await later(2000)
    expect(picture.getView().readyVideo).toBeNull()
  })

  it('is never ready with a video YouTube can’t play, e.g. one that was deleted, until it’s given another one', async () => {
    await cued(aurore(750))
    player().fails()
    expect(picture.getView().readyVideo).toBeNull()
    act(() => picture.cue(aurore(751)))
    expect(picture.getView().readyVideo).toBeNull()
    await cued(cyan(2))
    expect(picture.getView().readyVideo).toBe('cyan-video1')
  })

  it('makes no player for a set without a video', async () => {
    await cued(filmed('aurore', 10, 0, null))
    expect(FakePlayer.players).toHaveLength(0)
    expect(picture.getView()).toEqual({ player: false, readyVideo: null })
  })

  it('stops the video when something else plays it, e.g. the system’s controls', async () => {
    await cued(aurore(750))
    await later(1000)
    player().report(PlayerState.PLAYING)
    expect(player().calls.at(-1)).toBe('cue aurore-vid1 at 755.5')
    expect(handle.paused).not.toHaveBeenCalled()
  })

  it('keeps its player while the page is hidden, unless it has played, so that the system’s controls don’t show its video', async () => {
    await cued(aurore(750))
    hidden(true)
    hidden(false)
    expect(FakePlayer.players).toHaveLength(1)
    expect(player().destroyed).toBe(false)

    await playing(aurore(750))
    act(() => picture.hide())
    hidden(true)
    expect(player().destroyed).toBe(true)
    expect(picture.getView()).toEqual({ player: false, readyVideo: null })
    expect(handle.off).not.toHaveBeenCalled()
    hidden(false)
    await loaded()
    expect(FakePlayer.players).toHaveLength(2)
    expect(player().calls).toEqual(['cue aurore-vid1 at 754.5'])
    expect(picture.getView().readyVideo).toBe('aurore-vid1')
  })

  describe('while YouTube’s API loads', () => {
    // The API, which loads once `api.loaded` is called.
    function slowApi() {
      let loaded!: () => void
      const api = new Promise<YouTubeApi>((resolve) => (loaded = () => resolve(fakeYouTube)))
      connect(() => api)
      return { loaded: () => act(async () => loaded()) }
    }

    it('makes no player once the page no longer shows it', async () => {
      const api = slowApi()
      act(() => picture.cue(aurore(750)))
      act(() => disconnect!())
      disconnect = undefined
      await api.loaded()
      expect(FakePlayer.players).toHaveLength(0)
      expect(handle.detach).toHaveBeenCalledOnce()
    })

    it('makes no player while the page is hidden, but once it’s shown again', async () => {
      const api = slowApi()
      act(() => picture.cue(aurore(750)))
      hidden(true)
      await api.loaded()
      expect(FakePlayer.players).toHaveLength(0)
      hidden(false)
      await loaded()
      expect(FakePlayer.players).toHaveLength(1)
      expect(picture.getView().readyVideo).toBe('aurore-vid1')
    })
  })

  it('has one live player once it’s connected, disconnected and connected again, as React’s strict mode does', async () => {
    const frame = document.createElement('div')
    const reconnect = async (loadFirst: boolean) => {
      FakePlayer.players = []
      const picture = new YouTubePicture(async () => fakeYouTube)
      const first = picture.connect(frame, newHandle())
      act(() => picture.cue(aurore(750)))
      if (loadFirst) await loaded()
      act(() => first())
      const second = picture.connect(frame, newHandle())
      act(() => picture.cue(aurore(750)))
      await loaded()
      expect(FakePlayer.players.filter((player) => !player.destroyed)).toHaveLength(1)
      expect(picture.getView().readyVideo).toBe('aurore-vid1')
      act(() => second())
    }
    await reconnect(false)
    await reconnect(true)
  })

  it('tries YouTube’s API again once the page is shown again, when it couldn’t be loaded, e.g. because it’s blocked', async () => {
    const loadApi = vi.fn(() => Promise.reject(new Error('Blocked')))
    connect(loadApi)
    await cued(aurore(750))
    await cued(cyan(2))
    expect(loadApi).toHaveBeenCalledOnce()
    expect(picture.getView().readyVideo).toBeNull()
    hidden(true)
    hidden(false)
    expect(loadApi).toHaveBeenCalledTimes(2)
  })
})

describe('the radio’s picture, while it’s on', () => {
  it('plays the video at once, where the radio is, at the radio’s volume, as a click on the cover asks it to', async () => {
    await cued(aurore(750))
    await later(2000)
    act(() => picture.play(aurore(750), VOLUME))
    expect(sincePlay()).toEqual([])
    expect(player().calls.slice(-2)).toEqual(['seek 756.5', 'play'])
    expect(player().volume).toBe(50)
    expect(picture.getView()).toEqual({ player: true, readyVideo: null })
    expect(picture.ready(aurore(750))).toBe(false)
    expect(handle.heard).not.toHaveBeenCalled()

    // It's put nowhere else once it plays where it was asked to, and is never muted, which would be the browser refusing
    // to play it with its sound.
    player().plays()
    expect(player().calls.at(-1)).toBe('play')
    expect(player().muted).toBe(false)
    expect(handle.loading).toHaveBeenLastCalledWith(false)
    expect(handle.off).not.toHaveBeenCalled()
  })

  it('says when the video it is heard from waits for the network', async () => {
    await playing(aurore(750))
    player().report(PlayerState.BUFFERING)
    expect(handle.loading).toHaveBeenLastCalledWith(true)
    player().report(PlayerState.PLAYING)
    expect(handle.loading).toHaveBeenLastCalledWith(false)
  })

  it('doesn’t take what YouTube reports on its way to playing, pauses included, as a refusal', async () => {
    await started(aurore(750))
    for (const state of [PlayerState.UNSTARTED, PlayerState.BUFFERING, PlayerState.PAUSED, PlayerState.UNSTARTED, PlayerState.CUED]) player().report(state)
    await later(9000)
    player().report(PlayerState.PLAYING)
    await later(5000)
    expect(handle.off).not.toHaveBeenCalled()
    expect(handle.paused).not.toHaveBeenCalled()
    expect(picture.getView().player).toBe(true)
  })

  it('turns off when the video doesn’t play within 10 seconds, whatever YouTube says of it meanwhile', async () => {
    for (const state of [PlayerState.UNSTARTED, PlayerState.CUED, PlayerState.BUFFERING]) {
      vi.setSystemTime(NOW)
      connect(async () => fakeYouTube)
      await started(aurore(750))
      player().report(state)
      await later(9999)
      expect(handle.off).not.toHaveBeenCalled()
      await later(1)
      expect(handle.off).toHaveBeenCalledOnce()
      // Cued where the radio is, rather than paused, which the system's controls could play again, and ready again.
      expect(player().calls.at(-1)).toBe('cue aurore-vid1 at 764.5')
      expect(picture.getView()).toEqual({ player: false, readyVideo: 'aurore-vid1' })
    }
  })

  it('turns off when the browser doesn’t let the video play with its sound, or YouTube can’t play it', async () => {
    await started(aurore(750))
    player().refuses()
    expect(handle.off).toHaveBeenCalledOnce()
    expect(player().calls.at(-1)).toBe('cue aurore-vid1 at 754.5')
    await loaded()
    expect(picture.getView()).toEqual({ player: false, readyVideo: 'aurore-vid1' })

    // YouTube played it without its sound.
    act(() => picture.play(aurore(750), VOLUME))
    player().muted = true
    player().report(PlayerState.PLAYING)
    expect(handle.off).toHaveBeenCalledTimes(2)
    expect(player().calls.at(-1)).toBe('cue aurore-vid1 at 754.5')
    player().muted = false

    // It can't be played, e.g. since it was deleted: the cover is no longer a button.
    act(() => picture.play(aurore(750), VOLUME))
    player().fails()
    expect(handle.off).toHaveBeenCalledTimes(3)
    expect(picture.getView()).toEqual({ player: false, readyVideo: null })
  })

  it('puts the video back where the radio is when it is more than 2 seconds away, at most every 10 seconds', async () => {
    await playing(aurore(750))
    // 754.5 seconds in when it started: 1.5 seconds behind, 3 seconds later.
    player().time = 756
    await later(3000)
    expect(sincePlay()).toEqual([])

    player().time = 750
    await later(1000)
    expect(sincePlay()).toEqual(['seek 758.5'])
    player().time = 750
    await later(5000)
    expect(sincePlay()).toEqual(['seek 758.5'])
    await later(5000)
    expect(sincePlay()).toEqual(['seek 758.5', 'seek 768.5'])
  })

  it('puts the video back where the radio is once it has waited for the network, not while it waits', async () => {
    await playing(aurore(750))
    player().report(PlayerState.BUFFERING)
    player().time = 750
    await later(3000)
    expect(sincePlay()).toEqual([])
    player().report(PlayerState.PLAYING)
    expect(sincePlay()).toEqual(['seek 757.5'])
  })

  it('keeps the volume of the radio, as YouTube takes it, and mutes it as the radio is', async () => {
    await playing(aurore(750))
    act(() => picture.setVolume({ level: 0.2, muted: false }))
    expect(player().volume).toBe(20)
    expect(player().muted).toBe(false)
    act(() => picture.setVolume({ level: 0.2, muted: true }))
    expect(player().muted).toBe(true)
    act(() => picture.setVolume({ level: 0, muted: false }))
    expect(player().muted).toBe(true)
    act(() => picture.setVolume({ level: 0.2, muted: false }))
    expect(player().volume).toBe(20)
    expect(player().muted).toBe(false)
  })

  it('doesn’t take the video playing muted as a refusal once the sound was turned off while it started', async () => {
    await started(aurore(750))
    act(() => picture.setVolume(MUTED))
    player().plays()
    expect(handle.off).not.toHaveBeenCalled()
    expect(picture.getView().player).toBe(true)
  })

  it('cuts to the next set’s video in the same player, without a click, and only puts the video where the radio is when its offset changes', async () => {
    await playing(aurore(750))
    act(() => picture.show(aurore(750), VOLUME))
    expect(sincePlay()).toEqual([])
    act(() => picture.show(aurore(750, 9000), VOLUME))
    expect(sincePlay()).toEqual(['seek 759'])
    expect(handle.heard).not.toHaveBeenCalled()

    // The radio is heard from it as it's asked to play, which takes over from the radio's stream.
    handle.heard.mockImplementation(() => expect(player().calls.at(-1)).toBe('seek 759'))
    act(() => picture.show(cyan(2), VOLUME))
    expect(handle.heard).toHaveBeenCalledExactlyOnceWith(true)
    expect(player().calls.at(-1)).toBe('load cyan-video1 at 2')
    expect(handle.loading).toHaveBeenLastCalledWith(true)
    expect(FakePlayer.players).toHaveLength(1)
    expect(picture.getView().player).toBe(true)
    player().playsAnother()
    expect(handle.loading).toHaveBeenLastCalledWith(false)
    expect(handle.paused).not.toHaveBeenCalled()
    expect(handle.off).not.toHaveBeenCalled()
  })

  it('shows the set’s cover once the video ends, while the radio is heard from its stream, until the next set’s video', async () => {
    await playing(aurore(750))
    player().report(PlayerState.ENDED)
    expect(picture.getView()).toEqual({ player: false, readyVideo: null })
    expect(handle.heard).toHaveBeenLastCalledWith(false)
    expect(player().calls.at(-1)).toBe('cue aurore-vid1 at 754.5')
    // E.g. the system's controls played it again, while the set's cover shows.
    await later(1000)
    player().report(PlayerState.PLAYING)
    expect(player().calls.at(-1)).toBe('cue aurore-vid1 at 755.5')
    // Nor does it turn off when it doesn't play within 10 seconds, which it isn't asked to.
    await later(10 * 1000)
    expect(handle.off).not.toHaveBeenCalled()

    act(() => picture.show(cyan(-9), VOLUME))
    expect(handle.heard).toHaveBeenLastCalledWith(true)
    expect(player().calls.at(-1)).toBe('load cyan-video1 at 2')
    expect(picture.getView().player).toBe(true)
  })

  it('shows the set’s cover until the video starts, when it’s after the track, then plays it from its start, without a click', async () => {
    await playing(aurore(750))
    act(() => picture.show(cyan(1, -4500), VOLUME))
    expect(picture.getView().player).toBe(false)
    expect(handle.heard).toHaveBeenLastCalledWith(false)
    await later(3499)
    expect(handle.heard).toHaveBeenCalledOnce()
    await later(1)
    expect(handle.heard).toHaveBeenLastCalledWith(true)
    expect(player().calls.at(-1)).toBe('load cyan-video1 at 0')
    expect(picture.getView().player).toBe(true)
  })

  it('shows nothing of a set without a video, while the radio is heard from its stream', async () => {
    await playing(aurore(750))
    act(() => picture.show(filmed('cyan', 1, 0, null), VOLUME))
    expect(player().calls.at(-1)).toBe('stop')
    expect(picture.getView().player).toBe(false)
    expect(handle.heard).toHaveBeenLastCalledWith(false)
  })

  it('stops the radio when the video is paused for a second once it plays, or another video plays in it', async () => {
    await playing(aurore(750))
    player().report(PlayerState.PAUSED)
    await later(999)
    expect(handle.paused).not.toHaveBeenCalled()
    await later(1)
    expect(handle.paused).toHaveBeenCalledOnce()

    // Not when it plays again within that second.
    act(() => picture.hide())
    await playing(aurore(750))
    player().report(PlayerState.PAUSED)
    player().report(PlayerState.PLAYING)
    await later(1000)
    expect(handle.paused).toHaveBeenCalledOnce()

    // E.g. one that YouTube suggested.
    player().video = 'suggested01'
    player().report(PlayerState.PLAYING)
    expect(handle.paused).toHaveBeenCalledTimes(2)
  })

  it('doesn’t stop the radio for a pause just before the next set’s video starts', async () => {
    await playing(aurore(750))
    player().report(PlayerState.PAUSED)
    act(() => picture.show(cyan(2), VOLUME))
    await later(2000)
    expect(handle.paused).not.toHaveBeenCalled()
    expect(player().calls.at(-1)).toBe('load cyan-video1 at 2')
  })

  it('destroys the player it let go of as the page was hidden once the page is shown again, if the stream hasn’t played', async () => {
    await playing(aurore(750))
    const first = player()
    hidden(true)
    act(() => picture.release())
    expect(first.destroyed).toBe(false)
    hidden(false)
    expect(first.destroyed).toBe(true)
    await loaded()
    expect(FakePlayer.players).toHaveLength(2)
    // Nothing more of the first one.
    await later(1000)
    expect(player().destroyed).toBe(false)
    expect(player().element.isConnected).toBe(true)
  })

  it('destroys the player it let go of as the page was hidden once the page no longer shows it', async () => {
    await playing(aurore(750))
    const first = player()
    hidden(true)
    act(() => disconnect!())
    disconnect = undefined
    expect(first.destroyed).toBe(true)
  })

  it('turns off once the page is hidden while the video starts', async () => {
    await started(aurore(750))
    const first = player()
    hidden(true)
    expect(handle.off).toHaveBeenCalledOnce()
    expect(first.calls.at(-1)).toBe('cue aurore-vid1 at 754.5')
    // Nor does it turn off again once it would have had to play.
    await later(10 * 1000)
    expect(handle.off).toHaveBeenCalledOnce()
  })

  it('can’t be started while another video is being cued, e.g. once another set went on air', async () => {
    await cued(aurore(750))
    act(() => picture.cue(cyan(2)))
    expect(picture.ready(cyan(2))).toBe(false)
    expect(picture.ready(aurore(750))).toBe(false)
    await loaded()
    expect(picture.ready(cyan(2))).toBe(true)
  })

  it('stops at once once it’s turned off, cued where the radio is, in the same player, and says nothing of it', async () => {
    await playing(aurore(750))
    await later(1000)
    act(() => picture.hide())
    expect(player().calls.at(-1)).toBe('cue aurore-vid1 at 755.5')
    expect(player().destroyed).toBe(false)
    await loaded()
    expect(picture.getView()).toEqual({ player: false, readyVideo: 'aurore-vid1' })
    player().report(PlayerState.PAUSED)
    await later(2000)
    expect(handle.heard).not.toHaveBeenCalled()
    expect(handle.paused).not.toHaveBeenCalled()
    expect(handle.off).not.toHaveBeenCalled()
  })

  it('turns off once the page is hidden, though the browser paused the video just before, and is ready in a new player once it’s shown', async () => {
    await playing(aurore(750))
    const first = player()
    // As iOS does as the phone locks.
    player().report(PlayerState.PAUSED)
    await later(100)
    hidden(true)
    expect(handle.off).toHaveBeenCalledOnce()
    // Stopped, but only destroyed once the radio's stream plays.
    expect(first.calls.at(-1)).toBe('cue aurore-vid1 at 754.6')
    expect(first.destroyed).toBe(false)
    expect(picture.getView()).toEqual({ player: false, readyVideo: null })
    await later(2000)
    expect(handle.paused).not.toHaveBeenCalled()
    expect(first.destroyed).toBe(false)
    act(() => picture.release())
    await later(499)
    expect(first.destroyed).toBe(false)
    await later(1)
    expect(first.destroyed).toBe(true)
    expect(first.element.isConnected).toBe(false)

    // Nothing plays once it's shown again.
    hidden(false)
    await loaded()
    expect(FakePlayer.players).toHaveLength(2)
    expect(player().calls).toEqual(['cue aurore-vid1 at 757.1'])
    expect(picture.getView()).toEqual({ player: false, readyVideo: 'aurore-vid1' })
    expect(handle.heard).not.toHaveBeenCalled()
  })
})

describe('the radio’s picture, during a live', () => {
  it('cues the live without a time, to play at its live point, and is ready once it’s cued, whatever the clock says', async () => {
    await cued(live())
    expect(player().calls).toEqual(['cue liveVideo01'])
    expect(picture.getView()).toEqual({ player: false, readyVideo: 'liveVideo01' })
    await later(2 * HOUR_MS)
    expect(picture.ready(live())).toBe(true)
    expect(picture.ready(live('liveVideo02'))).toBe(false)

    // A click plays it where it's cued, without putting it anywhere, then or later.
    act(() => picture.play(live(), VOLUME))
    expect(player().calls.slice(-1)).toEqual(['play'])
    player().plays()
    player().time = 12
    await later(20_000)
    expect(sincePlay()).toEqual([])
  })

  it('starts the live without a click once YouTube’s player shows, loading it at its live point', async () => {
    await cued(aurore(750))
    act(() => picture.start(live(), VOLUME))
    expect(picture.getView()).toEqual({ player: true, readyVideo: null })
    expect(handle.loading).toHaveBeenLastCalledWith(true)
    // Not before the page has drawn YouTube's player.
    expect(player().calls).toEqual(['cue aurore-vid1 at 754.5'])
    await later(0)
    expect(player().calls.at(-1)).toBe('load liveVideo01')
    expect(handle.heard).toHaveBeenLastCalledWith(true)
    player().plays()
    expect(handle.loading).toHaveBeenLastCalledWith(false)
    expect(handle.off).not.toHaveBeenCalled()
  })

  it('starts the live muted, which isn’t a refusal, and turns its sound on once it’s asked to', async () => {
    await cued(live())
    act(() => picture.start(live(), MUTED))
    await later(0)
    expect(player().calls.at(-1)).toBe('load liveVideo01')
    expect(player().muted).toBe(true)
    player().plays()
    expect(handle.off).not.toHaveBeenCalled()
    expect(handle.loading).toHaveBeenLastCalledWith(false)
    act(() => picture.setVolume(VOLUME))
    expect(player().muted).toBe(false)
    expect(player().volume).toBe(50)
  })

  it('turns the sound on when it’s asked to while the muted live starts, though YouTube still says it’s muted once it plays', async () => {
    await cued(live())
    act(() => picture.start(live(), MUTED))
    await later(0)
    act(() => picture.setVolume(VOLUME))
    expect(player().muted).toBe(false)
    // What YouTube says lags behind what it was asked.
    player().muted = true
    player().plays()
    expect(handle.off).not.toHaveBeenCalled()
    expect(player().muted).toBe(false)
  })

  it('makes YouTube’s player to start the live, when there’s none, and starts it once it’s ready', async () => {
    act(() => picture.start(live(), VOLUME))
    expect(picture.getView()).toEqual({ player: true, readyVideo: null })
    await loaded()
    expect(FakePlayer.players).toHaveLength(1)
    expect(player().calls).toEqual(['load liveVideo01'])
  })

  it('turns off when the browser doesn’t let the live start without a click, or it doesn’t play within 10 seconds', async () => {
    act(() => picture.start(live(), VOLUME))
    await loaded()
    player().refuses()
    expect(handle.off).toHaveBeenCalledOnce()
    // Ready again for a click, at its live point.
    expect(player().calls.at(-1)).toBe('cue liveVideo01')

    act(() => picture.start(live(), VOLUME))
    await later(10_000)
    expect(handle.off).toHaveBeenCalledTimes(2)
  })

  it('cuts from a set’s video to the live, and from a live to another, without a click', async () => {
    await playing(aurore(750))
    act(() => picture.show(live(), VOLUME))
    expect(player().calls.at(-1)).toBe('load liveVideo01')
    player().plays()
    const calls = player().calls.length
    act(() => picture.show(live(), VOLUME))
    expect(player().calls).toHaveLength(calls)
    act(() => picture.show(live('liveVideo02'), VOLUME))
    expect(player().calls.at(-1)).toBe('load liveVideo02')
  })

  it('stops the radio once the live’s video ends, as a pause does, rather than showing its cover', async () => {
    await playing(live())
    player().report(PlayerState.ENDED)
    expect(handle.paused).toHaveBeenCalledOnce()
    expect(handle.heard).not.toHaveBeenCalledWith(false)
  })

  it('goes on playing the live while the page is hidden, unless the browser pauses it, which stops the radio', async () => {
    await playing(live())
    hidden(true)
    expect(handle.off).not.toHaveBeenCalled()
    expect(player().destroyed).toBe(false)
    expect(picture.getView().player).toBe(true)
    expect(player().calls.at(-1)).toBe('play')

    player().report(PlayerState.PAUSED)
    await later(1000)
    expect(handle.paused).toHaveBeenCalledOnce()
    expect(handle.off).not.toHaveBeenCalled()
  })

  it('starts a live while the page is hidden, making YouTube’s player then if there’s none', async () => {
    hidden(true)
    act(() => picture.start(live(), VOLUME))
    await loaded()
    expect(FakePlayer.players).toHaveLength(1)
    expect(player().calls).toEqual(['load liveVideo01'])
  })

  it('turns off when the set that goes on air once the live ends is to show while the page is hidden', async () => {
    await playing(live())
    hidden(true)
    act(() => picture.show(aurore(750), VOLUME))
    expect(handle.off).toHaveBeenCalledOnce()
    expect(picture.getView().player).toBe(false)
    // Stopped, cued with the set's video, and only destroyed once the radio's stream plays (see `release`).
    expect(player().calls.at(-1)).toBe('cue aurore-vid1 at 754.5')
    expect(player().calls).not.toContain('load aurore-vid1 at 754.5')
    act(() => picture.release())
    await later(500)
    expect(player().destroyed).toBe(true)
  })
})
