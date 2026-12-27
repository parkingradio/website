import { act } from '@testing-library/react'
import { PlayerState } from './youtube-api'
import type { PlayerOptions, YouTubeApi, YouTubePlayer } from './youtube-api'

// A stand-in for YouTube's IFrame Player API, for the tests of the radio's picture, and of the videos of the sets from
// Archives, which each have a player of their own: the players it makes are kept in `players`, newest last, and record
// what they're asked to do, which tests report YouTube's answers to. The browser tests have their own, in a script (see
// `stubYouTube` in e2e/tests/fixtures.ts).
const at = (startSeconds: number | undefined) => (startSeconds === undefined ? '' : ` at ${startSeconds}`)

export class FakePlayer implements YouTubePlayer {
  static players: FakePlayer[] = []

  readonly options: PlayerOptions
  readonly element: HTMLElement
  video: string | null = null
  time = 0
  // How long its video is, once it has loaded, for the tests that need it.
  duration = 0
  state: number = PlayerState.UNSTARTED
  volume = 100
  muted = false
  destroyed = false
  // What it was asked to do, e.g. "cue aurore-vid1 at 754.5", "seek 760", "play", "load …", "stop" or "destroy". A live's
  // video is loaded or cued without a time, e.g. "load liveVideo01".
  readonly calls: string[] = []

  constructor(element: HTMLElement, options: PlayerOptions) {
    this.element = element
    this.options = options
    FakePlayer.players.push(this)
    // Ready once the page has made it, as YouTube's player is once its iframe has loaded.
    queueMicrotask(() => options.events.onReady())
  }

  static get last(): FakePlayer | undefined {
    return FakePlayer.players.at(-1)
  }

  loadVideoById({ videoId, startSeconds }: { videoId: string; startSeconds?: number }) {
    this.video = videoId
    this.time = startSeconds ?? 0
    this.state = PlayerState.UNSTARTED
    this.calls.push(`load ${videoId}${at(startSeconds)}`)
  }

  // Cued once the page has asked, as YouTube's is once its iframe answers, unless it was given another video meanwhile.
  cueVideoById({ videoId, startSeconds }: { videoId: string; startSeconds?: number }) {
    this.video = videoId
    this.time = startSeconds ?? 0
    this.state = PlayerState.UNSTARTED
    this.calls.push(`cue ${videoId}${at(startSeconds)}`)
    const calls = this.calls.length
    queueMicrotask(() => {
      if (this.calls.length === calls && !this.destroyed) this.report(PlayerState.CUED)
    })
  }

  // It reports nothing on its own: tests report what YouTube would, e.g. that it `plays()`.
  playVideo() {
    this.calls.push('play')
  }

  pauseVideo() {
    this.calls.push('pause')
  }

  // As YouTube's does, it leaves the video cued at its start.
  stopVideo() {
    this.state = PlayerState.CUED
    this.time = 0
    this.calls.push('stop')
  }

  seekTo(seconds: number) {
    this.time = seconds
    this.calls.push(`seek ${seconds}`)
  }

  setVolume(volume: number) {
    this.volume = volume
  }

  mute() {
    this.muted = true
  }

  unMute() {
    this.muted = false
  }

  isMuted = () => this.muted
  getVolume = () => this.volume
  getCurrentTime = () => this.time
  getDuration = () => this.duration
  getPlayerState = () => this.state
  getVideoData = () => ({ video_id: this.video ?? undefined })

  destroy() {
    this.destroyed = true
    this.calls.push('destroy')
  }

  // Reports that it's in `state`, as YouTube does.
  report(state: number) {
    act(() => {
      this.state = state
      this.options.events.onStateChange({ data: state })
    })
  }

  // Reports that its video plays, once it has loaded.
  plays() {
    this.report(PlayerState.BUFFERING)
    this.report(PlayerState.PLAYING)
  }

  // Reports what YouTube reports on its way to playing another video, without a click, in a player that played one:
  // pauses, which aren't the visitor's, before it plays.
  playsAnother() {
    for (const state of [PlayerState.PAUSED, PlayerState.UNSTARTED, PlayerState.BUFFERING, PlayerState.UNSTARTED, PlayerState.BUFFERING]) this.report(state)
    this.report(PlayerState.PLAYING)
  }

  // Reports that the browser didn't let it play with its sound.
  refuses() {
    act(() => this.options.events.onAutoplayBlocked())
  }

  // Reports that its video can't be played, e.g. because it was deleted.
  fails() {
    act(() => this.options.events.onError({ data: 100 }))
  }
}

export const fakeYouTube: YouTubeApi = { Player: FakePlayer }

// The API, for `loadApi` to give, which only loads once `loaded` is called.
export function slowYouTube() {
  let resolve!: (api: YouTubeApi) => void
  const api = new Promise<YouTubeApi>((resolved) => (resolve = resolved))
  return { loadApi: () => api, loaded: () => act(async () => resolve(fakeYouTube)) }
}

// The players of the radio's picture, which show none of YouTube's controls, and those of the sets' videos.
const isRadios = ({ options }: FakePlayer) => 'controls' in options.playerVars
export const radioPlayers = () => FakePlayer.players.filter(isRadios)
export const setPlayers = () => FakePlayer.players.filter((player) => !isRadios(player))
