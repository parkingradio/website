import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import type { ArchiveVideoEvents } from '../player/archive-video'
import { FakePlayer, fakeYouTube } from './test-youtube'
import { PlayerState } from './youtube-api'
import { YouTubeArchiveVideo } from './youtube-archive-video'

// The player of the videos of the sets from Archives, on its own (see "The video of a set from Archives" in
// docs/design/client/player.md). What the set does of it is tested in player/archive-video.test.tsx.

const HALF = { level: 0.5, muted: false }

type Events = { [Event in keyof ArchiveVideoEvents]: Mock<ArchiveVideoEvents[Event]> }
const newEvents = (): Events => ({ playing: vi.fn(), waiting: vi.fn(), paused: vi.fn(), moved: vi.fn(), volume: vi.fn(), closed: vi.fn() })

let source: YouTubeArchiveVideo
let events: Events
let frame: HTMLElement
let disconnect: () => void

const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const player = () => FakePlayer.last!

function hidden(hide: boolean) {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(hide)
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
}

// Opens A's video 60 seconds in, once YouTube's API has loaded, and lets its player be ready.
async function opened() {
  source.prepare()
  await later(0)
  source.open('A', 60, events)
  await later(0)
}

// The same, until it plays, an hour long.
async function playing() {
  await opened()
  player().duration = 3600
  player().plays()
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  FakePlayer.players = []
  source = new YouTubeArchiveVideo(async () => fakeYouTube)
  source.setVolume(HALF)
  events = newEvents()
  frame = document.createElement('div')
  disconnect = source.connect(() => frame)
})

afterEach(() => {
  disconnect()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('opening a video', () => {
  it('makes a player in the click itself, with YouTube’s controls, once its API has loaded, and plays it once it’s ready', async () => {
    expect(source.ready()).toBe(false)
    source.prepare()
    await later(0)
    expect(source.ready()).toBe(true)
    expect(FakePlayer.players).toHaveLength(0)
    expect(source.getShown()).toBeNull()

    source.open('A', 60, events)
    expect(FakePlayer.players).toHaveLength(1)
    expect(source.getShown()).toBe(true)
    expect(player().options.playerVars).toEqual({ iv_load_policy: 3, playsinline: 1, rel: 0, origin: window.location.origin })
    await later(0)
    expect(player().calls).toEqual(['load A at 60'])
    expect(player()).toMatchObject({ volume: 50, muted: false })
    player().plays()
    expect(events.playing).toHaveBeenCalledOnce()
  })

  it('tries YouTube’s API again each time it’s asked to, once it couldn’t be loaded', async () => {
    const loadApi = vi.fn().mockRejectedValueOnce(new Error('Blocked')).mockResolvedValue(fakeYouTube)
    const blocked = new YouTubeArchiveVideo(loadApi)
    const stop = blocked.connect(() => frame)
    blocked.prepare()
    await later(0)
    expect(blocked.ready()).toBe(false)
    blocked.prepare()
    await later(0)
    expect(blocked.ready()).toBe(true)
    blocked.prepare()
    expect(loadApi).toHaveBeenCalledTimes(2)
    stop()
  })

  it.each([
    ['the browser refuses to play it', () => player().refuses()],
    ['YouTube can’t play it', () => player().fails()],
    [
      'it plays without its sound',
      () => {
        player().muted = true
        player().plays()
      },
    ],
  ])('closes when %s, keeping its player for the next click', async (_, refuse) => {
    await opened()
    refuse()
    expect(events.closed).toHaveBeenCalledOnce()
    expect(events.playing).not.toHaveBeenCalled()
    expect(source.getShown()).toBe(false)
    expect(player().calls.at(-1)).toBe('cue A at 60')

    source.open('A', 70, events)
    expect(FakePlayer.players).toHaveLength(1)
    expect(player().calls.at(-1)).toBe('load A at 70')
  })

  it('closes when it doesn’t play within 10 seconds, whatever YouTube says meanwhile', async () => {
    await opened()
    player().report(PlayerState.BUFFERING)
    player().report(PlayerState.PAUSED)
    await later(9900)
    expect(events.paused).not.toHaveBeenCalled()
    expect(events.closed).not.toHaveBeenCalled()
    await later(100)
    expect(events.closed).toHaveBeenCalledOnce()
  })

  it('plays another in the same player, whose pauses until it plays aren’t the visitor’s', async () => {
    await playing()
    const other = newEvents()
    source.open('B', 0, other)
    expect(player().calls).toEqual(['load A at 60', 'load B at 0'])
    // Where A was isn't where B is.
    player().time = 100
    await later(500)
    for (const state of [PlayerState.PAUSED, PlayerState.UNSTARTED, PlayerState.BUFFERING]) player().report(state)
    await later(1500)
    expect(other.paused).not.toHaveBeenCalled()
    expect(other.moved).not.toHaveBeenCalled()
    player().report(PlayerState.PLAYING)
    expect(other.playing).toHaveBeenCalledOnce()
    await later(500)
    expect(other.moved).toHaveBeenLastCalledWith(100, 3600)
    expect(events.moved).not.toHaveBeenCalled()
  })
})

describe('pausing and playing', () => {
  it('cues a video that was paused before its player was ready, rather than playing it, until it’s played', async () => {
    source.prepare()
    await later(0)
    source.open('A', 60, events)
    source.pause()
    source.seek(90)
    await later(0)
    expect(player().calls).toEqual(['cue A at 90'])
    await later(20 * 1000)
    expect(events.closed).not.toHaveBeenCalled()
    expect(source.getShown()).toBe(true)
    source.play()
    expect(player().calls.at(-1)).toBe('load A at 90')
  })

  it('cues a video that’s paused before it plays, which YouTube’s ▶ then plays, though YouTube can say it plays until it’s cued', async () => {
    await opened()
    source.pause()
    expect(player().calls).toEqual(['load A at 60', 'cue A at 60'])
    player().report(PlayerState.PLAYING)
    expect(events.playing).not.toHaveBeenCalled()
    await later(20 * 1000)
    expect(events.closed).not.toHaveBeenCalled()
    expect(source.getShown()).toBe(true)
    // Moved meanwhile, it's cued there.
    source.seek(90)
    expect(player().calls.at(-1)).toBe('cue A at 90')
    await later(0)

    // Muted then played by the visitor in YouTube's controls, which isn't the browser's refusal.
    player().muted = true
    player().plays()
    expect(events.playing).toHaveBeenCalledOnce()
    expect(events.closed).not.toHaveBeenCalled()
  })

  it('loads again a video that YouTube cues once it was asked to play it, as it can when that’s right after a pause', async () => {
    await opened()
    source.pause()
    source.play()
    player().report(PlayerState.CUED)
    expect(player().calls).toEqual(['load A at 60', 'cue A at 60', 'load A at 60', 'load A at 60'])
    player().plays()
    expect(events.playing).toHaveBeenCalledOnce()
  })

  it('loads it again too when YouTube says it plays just before it cues it, and closes it if it then doesn’t play', async () => {
    await opened()
    source.pause()
    source.play()
    for (const state of [PlayerState.PLAYING, PlayerState.PAUSED, PlayerState.UNSTARTED, PlayerState.BUFFERING, PlayerState.CUED]) player().report(state)
    expect(player().calls).toEqual(['load A at 60', 'cue A at 60', 'load A at 60', 'load A at 60'])
    await later(9900)
    expect(events.paused).not.toHaveBeenCalled()
    expect(events.closed).not.toHaveBeenCalled()
    await later(100)
    expect(events.closed).toHaveBeenCalledOnce()
  })

  it('cues a video that’s paused before it plays in a new player, once another one played', async () => {
    await playing()
    source.close()
    hidden(true)
    hidden(false)
    source.open('B', 0, events)
    source.pause()
    await later(0)
    expect(player().calls).toEqual(['cue B at 0'])
  })

  it('goes on when it’s paused then played at once', async () => {
    await playing()
    source.pause()
    source.play()
    expect(player().calls.slice(-2)).toEqual(['pause', 'play'])
    for (const state of [PlayerState.PAUSED, PlayerState.BUFFERING, PlayerState.PLAYING]) player().report(state)
    await later(20 * 1000)
    expect(events.paused).not.toHaveBeenCalled()
    expect(events.closed).not.toHaveBeenCalled()
  })

  it('says it was paused in YouTube’s controls once that has lasted a second, and that it plays again', async () => {
    await playing()
    player().report(PlayerState.PAUSED)
    await later(900)
    expect(events.paused).not.toHaveBeenCalled()
    await later(100)
    expect(events.paused).toHaveBeenCalledOnce()
    player().plays()
    expect(events.playing).toHaveBeenCalledTimes(2)

    // Paused by the page while YouTube already has it paused, it can still be played there.
    player().report(PlayerState.PAUSED)
    source.pause()
    player().plays()
    expect(events.playing).toHaveBeenCalledTimes(3)
  })

  it('is paused by another video played in it, whose position is ignored, and is loaded again once it’s played', async () => {
    await playing()
    player().time = 100
    await later(500)
    player().video = 'suggested'
    player().time = 5
    player().plays()
    expect(events.paused).toHaveBeenCalledOnce()
    await later(500)
    expect(events.moved).toHaveBeenLastCalledWith(100, 3600)
    source.play()
    expect(player().calls.at(-1)).toBe('load A at 100')
  })

  it('says when it waits for the network', async () => {
    await playing()
    player().report(PlayerState.BUFFERING)
    expect(events.waiting).toHaveBeenCalledOnce()
  })
})

describe('its position', () => {
  it('is read twice a second, with its length once it’s known, paused too, since the visitor can move it then', async () => {
    await opened()
    await later(500)
    expect(events.moved).not.toHaveBeenCalled()
    player().plays()
    player().time = 61
    await later(500)
    expect(events.moved).toHaveBeenLastCalledWith(61, null)
    player().duration = 3600
    source.pause()
    player().report(PlayerState.PAUSED)
    player().time = 900
    await later(500)
    expect(events.moved).toHaveBeenLastCalledWith(900, 3600)
  })

  it('isn’t what YouTube says until it’s where the page moved it, or 3 seconds later', async () => {
    await playing()
    source.seek(600)
    expect(player().calls.at(-1)).toBe('seek 600')
    player().time = 61
    await later(2500)
    expect(events.moved).not.toHaveBeenCalled()
    player().time = 600.4
    await later(500)
    expect(events.moved).toHaveBeenLastCalledWith(600.4, 3600)

    source.seek(3590)
    player().time = 610
    await later(3000)
    expect(events.moved).toHaveBeenLastCalledWith(610, 3600)
  })

  it('is its end once it ends, and it closes', async () => {
    await playing()
    player().report(PlayerState.ENDED)
    expect(events.moved).toHaveBeenLastCalledWith(3600, 3600)
    expect(events.closed).toHaveBeenCalledOnce()
    expect(source.getShown()).toBe(false)
  })

  it('stays where it was opened when that’s past its end', async () => {
    await opened()
    player().duration = 50
    player().report(PlayerState.ENDED)
    expect(events.moved).not.toHaveBeenCalled()
    expect(events.closed).toHaveBeenCalledOnce()
  })
})

describe('its volume', () => {
  it('follows the page’s, and says when the visitor changes it in YouTube’s controls, but not what YouTube says late', async () => {
    await playing()
    await later(500)
    source.setVolume({ level: 0.8, muted: false })
    expect(player().volume).toBe(80)
    player().volume = 50
    await later(1000)
    expect(events.volume).not.toHaveBeenCalled()
    player().volume = 80
    await later(500)
    player().volume = 30
    await later(500)
    expect(events.volume.mock.calls).toEqual([[{ level: 0.3, muted: false }]])

    // Down to nothing, which YouTube may not call muted, it's said once.
    player().volume = 0
    await later(1500)
    expect(events.volume.mock.calls.slice(1)).toEqual([[{ level: 0, muted: false }]])
  })

  it('is the one the page gave while no video was open, once one is', async () => {
    await playing()
    source.close()
    source.setVolume({ level: 0.2, muted: false })
    source.open('B', 0, events)
    expect(player()).toMatchObject({ volume: 20, muted: false })
  })

  it('isn’t read until the video plays: a browser that mutes it to let it start isn’t the visitor', async () => {
    await opened()
    await later(500)
    player().muted = true
    await later(500)
    expect(events.volume).not.toHaveBeenCalled()
    player().plays()
    expect(events.closed).toHaveBeenCalledOnce()
    expect(events.volume).not.toHaveBeenCalled()
  })

  it('says when the visitor mutes it, while it’s paused too', async () => {
    await playing()
    source.pause()
    player().report(PlayerState.PAUSED)
    await later(500)
    player().muted = true
    await later(500)
    expect(events.volume.mock.calls).toEqual([[{ level: 0.5, muted: true }]])
    // Told so, the page gives it back, which doesn't change the player's.
    const setVolume = vi.spyOn(player(), 'setVolume')
    source.setVolume({ level: 0.5, muted: true })
    expect(setVolume).not.toHaveBeenCalled()
  })
})

describe('closing', () => {
  it('keeps the player, unseen, with nothing playing, and says nothing more', async () => {
    await playing()
    source.close()
    expect(source.getShown()).toBe(false)
    expect(player().calls.at(-1)).toBe('cue A at 60')
    player().report(PlayerState.PAUSED)
    await later(20 * 1000)
    for (const event of ['paused', 'closed', 'moved'] as const) expect(events[event]).not.toHaveBeenCalled()
    // E.g. the system's controls play it.
    const calls = player().calls.length
    player().report(PlayerState.PLAYING)
    expect(player().calls.slice(calls)).toEqual(['cue A at 60'])
    expect(events.playing).toHaveBeenCalledOnce()
  })

  it.each([
    ['plays', async () => playing()],
    ['starts', async () => opened()],
    [
      'was just paused, as iOS does as the phone locks',
      async () => {
        await playing()
        player().report(PlayerState.PAUSED)
        await later(150)
      },
    ],
  ])('as the page is hidden while it %s, destroys the player only once the stream has played for half a second', async (_, before) => {
    await before()
    player().time = 75
    const first = player()
    hidden(true)
    expect(events.closed).toHaveBeenCalledOnce()
    expect(events.paused).not.toHaveBeenCalled()
    await later(2000)
    expect(first.destroyed).toBe(false)
    source.release()
    await later(499)
    expect(first.destroyed).toBe(false)
    await later(1)
    expect(first.destroyed).toBe(true)

    // Coming back makes no other one, until the next click.
    hidden(false)
    await later(0)
    expect(FakePlayer.players).toHaveLength(1)
    source.open('A', 80, events)
    expect(FakePlayer.players).toHaveLength(2)
  })

  it('reads where the video is as the page is hidden', async () => {
    await playing()
    player().time = 75
    hidden(true)
    expect(events.moved).toHaveBeenLastCalledWith(75, 3600)
  })

  it('destroys the player it let go of once the page is shown again, if the stream hasn’t played', async () => {
    await playing()
    hidden(true)
    hidden(false)
    expect(player().destroyed).toBe(true)
  })

  it('destroys the player at once as the page is hidden while it’s paused, or closed', async () => {
    await playing()
    source.pause()
    hidden(true)
    expect(player().destroyed).toBe(true)
    expect(events.closed).toHaveBeenCalledOnce()

    hidden(false)
    source.open('A', 80, events)
    await later(0)
    source.close()
    hidden(true)
    expect(FakePlayer.players.map(({ destroyed }) => destroyed)).toEqual([true, true])
    expect(events.closed).toHaveBeenCalledOnce()
  })
})
