import type { PictureHandle, PictureSource } from '../player/picture'
import { sameSet, videoPositionAt } from '../player/radio'
import type { OnAir } from '../player/radio'
import { isSilent } from '../player/volume'
import type { Volume } from '../player/volume'
import { PlayerState, loadYouTubeApi } from './youtube-api'
import type { YouTubeApi, YouTubePlayer } from './youtube-api'

// How far from where the radio is the video can be, in seconds, before it's put back there, and how often it is at most,
// so that its sound doesn't keep jumping (see "The radio's picture" in docs/design/client/home.md).
const MAX_DRIFT_S = 2
const MIN_CORRECTION_INTERVAL_MS = 10 * 1000
const CHECK_EVERY_MS = 1000
// How long a video that was asked to play has to start, or at least to load, before it counts as refused by the browser,
// and how long YouTube's player has to get ready before it counts as unavailable, e.g. because an ad blocker blocks it.
const BLOCKED_AFTER_MS = 4 * 1000
// YouTube's player, without its cookies until the video plays.
const PLAYER_HOST = 'https://www.youtube-nocookie.com'
// More than half of the player has to be on screen for the page to start a video, as YouTube's terms say.
const ON_SCREEN_RATIO = 0.5

// What the navigation bar and the player's bar cover of the screen, at its top and at its bottom, as an
// IntersectionObserver's `rootMargin`: what's under them isn't on screen (see --navbar-height in layout.css and
// --player-height in player/player.css).
function clearOfBars(): string {
  const style = getComputedStyle(document.documentElement)
  const height = (name: string) => style.getPropertyValue(name).trim() || '0px'
  return `-${height('--navbar-height')} 0px -${height('--player-height')} 0px`
}

// What the page shows of the picture: YouTube's player, or else the set's cover, and whether it says that the video waits
// for a click in YouTube's player.
type PictureView = { player: boolean; waiting: boolean }

// What the picture does:
// - off: nothing, the picture is off;
// - cover: it shows the set's cover, since its video has nothing to show at this point of the set, or can't be played;
// - starting: the video was asked to play, with its sound, and the radio is heard from its stream meanwhile;
// - playing: it plays, with its sound, and the radio is heard from it;
// - waiting: it's ready at the radio's position, but doesn't play, e.g. until it's clicked, since the browser didn't let
//   the page start it with its sound (`blocked`), or while it can't be seen.
type Mode = 'off' | 'cover' | 'starting' | 'playing' | 'waiting'

// Whether `a` and `b` show the same thing: the same set from the same start, with the same video at the same offset.
function sameShowing(a: OnAir, b: OnAir): boolean {
  const [x, y] = [a.track.video, b.track.video]
  return sameSet(a, b) && x?.id === y?.id && x?.offsetMs === y?.offsetMs
}

/**
 * The radio's picture, through YouTube's player (see "The radio's picture" in docs/design/client/home.md): it plays the
 * video of the set the radio plays, where the radio is, with its sound, and tells the radio's player when it's heard,
 * since its stream then has to be silent (see PictureSource in player/picture.ts). The player is only made while the
 * picture is on, and the picture shows nothing over it (see RadioPicture). It knows nothing of React: RadioPicture
 * (radio-picture.tsx) shows its view.
 */
export class YouTubePicture implements PictureSource {
  private mode: Mode = 'off'
  private view: PictureView = { player: false, waiting: false }
  private readonly listeners = new Set<() => void>()
  private handle: PictureHandle | null = null
  private frame: HTMLElement | null = null

  // What the picture shows, at which volume.
  private onAir: OnAir | null = null
  private volume: Volume = { level: 1, muted: false }

  private player: YouTubePlayer | null = null
  private ready = false
  private creating = false
  // The video the player was last given.
  private loaded: string | null = null
  // Goes up each time the picture starts something else, so that timers set for what it did before are dropped.
  private generation = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private checks: ReturnType<typeof setInterval> | undefined
  private lastCorrection = -Infinity
  private blocked = false
  // Whether more than half of the player is on screen. Without a way to tell, it's taken to be.
  private onScreen = true

  private readonly loadApi: () => Promise<YouTubeApi>

  constructor(loadApi: () => Promise<YouTubeApi> = loadYouTubeApi) {
    this.loadApi = loadApi
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getView = (): PictureView => this.view

  /**
   * Plays the picture in `frame`, where YouTube's player goes, whose box is `box`, from now on, and tells `handle` what
   * happens to it. Returns a function that stops it.
   */
  connect(frame: HTMLElement, box: HTMLElement, handle: PictureHandle): () => void {
    this.frame = frame
    this.handle = handle
    // Loaded ahead of time, so that turning the picture on doesn't wait for it.
    this.loadApi().catch(() => {})
    document.addEventListener('visibilitychange', this.onVisibilityChange)
    const observer =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(
            (entries) => {
              this.onScreen = entries.at(-1)!.intersectionRatio > ON_SCREEN_RATIO
              this.retry()
            },
            { rootMargin: clearOfBars(), threshold: [ON_SCREEN_RATIO, ON_SCREEN_RATIO + 0.05] },
          )
    observer?.observe(box)
    return () => {
      observer?.disconnect()
      document.removeEventListener('visibilitychange', this.onVisibilityChange)
      handle.detach()
      this.hide()
      this.handle = null
      this.frame = null
    }
  }

  show(onAir: OnAir, volume: Volume) {
    this.volume = volume
    const previous = this.onAir
    this.onAir = onAir
    if (this.mode !== 'off' && previous && sameShowing(previous, onAir)) return
    // The same video at another offset only has to be put where the radio is.
    if (this.mode === 'playing' && sameSet(previous, onAir) && onAir.track.video?.id === this.loaded) {
      return this.correct(true)
    }
    this.begin()
  }

  hide() {
    this.generation += 1
    this.stopTimers()
    this.setMode('off')
    this.onAir = null
    // Destroying the player stops its sound at once, and no event comes from it afterwards.
    this.player?.destroy()
    this.player = null
    this.ready = false
    this.loaded = null
    this.frame?.replaceChildren()
  }

  setVolume(volume: Volume) {
    this.volume = volume
    this.applyVolume()
  }

  heardAt(): number | null {
    const video = this.onAir?.track.video
    if (this.mode !== 'playing' || !video || this.player?.getPlayerState() !== PlayerState.PLAYING) return null
    return this.player.getCurrentTime() - video.offsetMs / 1000
  }

  // The video's position, where the radio is, in seconds, which is before its start when it's negative, or null when the
  // set has no video.
  private position(): number | null {
    return this.onAir && videoPositionAt(this.onAir, Date.now())
  }

  // Shows the video where the radio is: from now on, or from when the video starts, or else the set's cover.
  private begin() {
    this.generation += 1
    this.stopTimers()
    this.blocked = false
    const position = this.position()
    if (position === null) return this.cover()
    if (position < 0) {
      this.cover()
      const generation = this.generation
      this.timer = setTimeout(() => generation === this.generation && this.begin(), -position * 1000)
      return
    }
    this.setMode('starting')
    this.start()
  }

  // Plays the video where the radio is, with its sound, once the player is ready, if it can be started now, or else gets
  // it ready there.
  private start() {
    if (!this.player || !this.ready) return this.whenReady()
    const position = this.position()
    if (position === null || position < 0) return this.begin()
    if (document.hidden || !this.onScreen) return this.wait()
    this.setMode('starting')
    const videoId = this.onAir!.track.video!.id
    this.loaded = videoId
    this.player.loadVideoById({ videoId, startSeconds: position })
    const generation = this.generation
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      const state = this.player?.getPlayerState()
      if (generation === this.generation && this.mode === 'starting' && state !== PlayerState.PLAYING && state !== PlayerState.BUFFERING) this.refused()
    }, BLOCKED_AFTER_MS)
  }

  // Makes YouTube's player, unless it's already made, and starts the video once it's ready (see `onReady`). A player that
  // doesn't get ready within BLOCKED_AFTER_MS, e.g. because an ad blocker blocks YouTube, is taken as unavailable, as
  // when the API can't be loaded: the set's cover shows instead, and the radio is heard from its stream.
  private whenReady() {
    if (!this.player) this.createPlayer()
    const generation = this.generation
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      if (generation === this.generation && !this.ready && this.mode === 'starting') this.cover()
    }, BLOCKED_AFTER_MS)
  }

  private createPlayer() {
    if (this.creating) return
    this.creating = true
    this.loadApi().then(
      (api) => {
        this.creating = false
        if (this.mode === 'off' || !this.frame) return
        const element = document.createElement('div')
        this.frame.replaceChildren(element)
        this.player = new api.Player(element, {
          host: PLAYER_HOST,
          width: '100%',
          height: '100%',
          // A stream, not a video: without YouTube's controls, its keyboard shortcuts and its fullscreen button, playing in
          // the page on iPhones, with only the channel's videos suggested.
          playerVars: { controls: 0, disablekb: 1, fs: 0, iv_load_policy: 3, playsinline: 1, rel: 0, origin: window.location.origin },
          events: {
            // Also when the set's cover shows meanwhile, since the player took too long to get ready (see `whenReady`).
            onReady: () => {
              this.ready = true
              this.applyVolume()
              if (this.mode !== 'off') this.begin()
            },
            onStateChange: ({ data }) => this.onStateChange(data),
            // E.g. the video was deleted, made private, or can't be embedded.
            onError: () => this.mode !== 'off' && this.cover(),
            onAutoplayBlocked: () => this.refused(),
          },
        })
      },
      () => {
        this.creating = false
        if (this.mode !== 'off') this.cover()
      },
    )
  }

  private onStateChange(state: number) {
    const player = this.player
    if (this.mode === 'off' || !player) return
    switch (state) {
      case PlayerState.PLAYING:
        // The video can't play where it isn't shown: e.g. the system's controls played it again.
        if (this.mode === 'cover') return this.stopVideo()
        if (document.hidden) return this.wait()
        // The visitor played another video, e.g. one YouTube suggested: they've taken the player over.
        if (player.getVideoData().video_id !== this.loaded) return this.handle?.paused()
        // YouTube played it without its sound, since the browser didn't let it play with it.
        if (player.isMuted()) return this.refused()
        if (this.mode !== 'playing') {
          this.setMode('playing')
          clearTimeout(this.timer)
          // Where it started can be stale, e.g. that of a video that was ready while it waited for a click: it's put
          // where the radio is before it's heard, unless that's before the video's start, which shows the cover again.
          const generation = this.generation
          this.correct(true)
          if (generation !== this.generation) return
          // Its sound, at volume 0 until now (see `youtubeVolume`), comes up as the stream goes silent.
          this.handle?.heard(true)
          this.applyVolume()
          this.handle?.loading(false)
          this.checks = setInterval(() => this.check(), CHECK_EVERY_MS)
        } else {
          this.handle?.loading(false)
          // Once it has waited for the network, which put it behind.
          this.correct(false)
        }
        return
      case PlayerState.BUFFERING:
        // Also when it starts while it's heard, e.g. the next set's video.
        if (this.mode === 'playing' || this.mode === 'starting') this.handle?.loading(true)
        return
      case PlayerState.PAUSED:
        // Browsers pause videos in hidden tabs on their own.
        if (document.hidden) return
        if (this.mode === 'playing') return this.handle?.paused()
        // Before it played, a pause is the browser refusing to play it.
        if (this.mode === 'starting') return this.refused()
        return
      case PlayerState.ENDED:
        return this.cover()
    }
  }

  // The browser didn't let the page play the video with its sound: it waits for a click in YouTube's player, until
  // something else is shown.
  private refused() {
    if (this.mode === 'off' || this.mode === 'cover') return
    this.blocked = true
    this.wait()
  }

  // Gets the video ready where the radio is, without playing it, which stops it if it plays, and has the radio heard from
  // its stream meanwhile.
  private wait() {
    const position = this.position()
    if (!this.player || !this.ready || position === null || position < 0) return
    this.stopChecks()
    this.setMode('waiting')
    const videoId = this.onAir!.track.video!.id
    this.loaded = videoId
    this.player.cueVideoById({ videoId, startSeconds: position })
    this.handle?.heard(false)
  }

  // Starts the video again where it waits only for the page, e.g. once the tab is shown again.
  private retry() {
    if (this.mode === 'waiting' && !this.blocked && !document.hidden && this.onScreen) this.start()
  }

  private onVisibilityChange = () => {
    if (!document.hidden) return this.retry()
    // YouTube doesn't let a video play where it can't be seen.
    if (this.mode === 'playing' || this.mode === 'starting') this.wait()
  }

  // Shows the set's cover in place of the player, which stops, and has the radio heard from its stream.
  private cover() {
    this.stopChecks()
    this.setMode('cover')
    this.stopVideo()
    this.handle?.heard(false)
  }

  private stopVideo() {
    if (!this.ready) return
    const state = this.player?.getPlayerState()
    if (state === PlayerState.PLAYING || state === PlayerState.BUFFERING) this.player!.stopVideo()
  }

  // Puts the video back where the radio is when it's more than MAX_DRIFT_S away, unless it was put back less than
  // MIN_CORRECTION_INTERVAL_MS ago and it isn't `now`.
  private correct(now: boolean) {
    const position = this.position()
    if (!this.player || this.mode !== 'playing' || position === null) return
    if (position < 0) return this.begin()
    if (Math.abs(this.player.getCurrentTime() - position) <= MAX_DRIFT_S) return
    const time = Date.now()
    if (!now && time - this.lastCorrection < MIN_CORRECTION_INTERVAL_MS) return
    this.lastCorrection = time
    this.player.seekTo(position, true)
  }

  // Keeps the video where the radio is, unless it's waiting for the network, and at the player's volume.
  private check() {
    if (this.player?.getPlayerState() !== PlayerState.BUFFERING) this.correct(false)
    if (this.player && this.player.getVolume() !== this.youtubeVolume()) this.applyVolume()
  }

  // The volume, as YouTube takes it, from 0 to 100: 0 until the video plays, so that it isn't heard before the stream is
  // silent (see `onStateChange`). Muting is left to the browser, so that a muted player always means that the browser
  // didn't let it play with its sound.
  private youtubeVolume(): number {
    return this.mode !== 'playing' || isSilent(this.volume) ? 0 : Math.round(this.volume.level * 100)
  }

  private applyVolume() {
    if (this.ready) this.player?.setVolume(this.youtubeVolume())
  }

  private stopTimers() {
    clearTimeout(this.timer)
    this.stopChecks()
  }

  private stopChecks() {
    clearInterval(this.checks)
    this.checks = undefined
  }

  // What the picture does from now on, and so what the page shows of it. The video's sound goes down as soon as it stops
  // playing (see `youtubeVolume`).
  private setMode(mode: Mode) {
    const wasPlaying = this.mode === 'playing'
    this.mode = mode
    if (wasPlaying && mode !== 'playing') this.applyVolume()
    const view = { player: mode === 'starting' || mode === 'playing' || mode === 'waiting', waiting: mode === 'waiting' }
    if (view.player === this.view.player && view.waiting === this.view.waiting) return
    this.view = view
    for (const listener of this.listeners) listener()
  }
}
