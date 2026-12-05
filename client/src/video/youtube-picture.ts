import type { PictureHandle, PictureSource } from '../player/picture'
import { isLive, sameLive, sameSet, untilEnd, videoOf, videoPositionAt } from '../player/radio'
import type { Programme } from '../player/radio'
import { isSilent } from '../player/volume'
import type { Volume } from '../player/volume'
import { PlayerState, loadYouTubeApi } from './youtube-api'
import type { YouTubeApi, YouTubePlayer } from './youtube-api'

// How far from where the radio is the video can be, in seconds, before it's put back there, and how often it is at most,
// so that its sound doesn't keep jumping (see "The radio's picture" in docs/design/client/home.md).
const MAX_DRIFT_S = 2
const MIN_CORRECTION_INTERVAL_MS = 10 * 1000
const CHECK_EVERY_MS = 1000
// How long a video that was asked to play has to play, whatever YouTube says of it meanwhile, before it counts as not
// played, e.g. because the browser refused to play it.
const START_WITHIN_MS = 10 * 1000
// How long the video that's heard has been paused before that stops the radio. iOS pauses it itself a little before the
// page is hidden, e.g. as the phone locks, which turns the picture off instead (see `onVisibilityChange`).
const PAUSE_GRACE_MS = 1000
// How long after the radio's stream plays the player the picture let go of as the page was hidden is destroyed (see
// `release`).
const RELEASE_AFTER_MS = 500
// YouTube's player, without its cookies until the video plays.
const PLAYER_HOST = 'https://www.youtube-nocookie.com'

// What the page shows of the picture: YouTube's player, or else the set's cover, and the video that a click on the cover
// can start at once, if any (see `ready`).
export type PictureView = { player: boolean; readyVideo: string | null }

// What the picture does:
// - idle: it's off, with the video of the set the page shows cued, ready to be started by a click on the cover;
// - starting: it was asked to play, at the radio's volume;
// - playing: it plays, at the radio's volume, and the radio is heard from it;
// - away: it's on, but its video has nothing to show at this point of the set, e.g. once it has ended: the set's cover
//   shows, and the radio is heard from its stream, until it can show again.
type Mode = 'idle' | 'starting' | 'playing' | 'away'

// Whether `a` and `b` show the same thing: the same set from the same start, with the same video at the same offset, or
// the same live.
function sameShowing(a: Programme, b: Programme): boolean {
  if (isLive(a) || isLive(b)) return sameLive(a, b)
  const [x, y] = [a.track.video, b.track.video]
  return sameSet(a, b) && x?.id === y?.id && x?.offsetMs === y?.offsetMs
}

// Whether `shown`'s video has something to show at `now`: a live's always does, and a set's from where it starts until
// the set ends.
function showsAt(shown: Programme, now: number): boolean {
  if (isLive(shown)) return true
  const position = videoPositionAt(shown, now)
  return position !== null && position >= 0 && untilEnd(shown, now) > 0
}

/**
 * The radio's picture, through YouTube's player (see "The radio's picture" in docs/design/client/home.md): it plays the
 * video of the set the radio plays, where the radio is, or the live, with its sound, from which the radio is heard while
 * it's on (see PictureSource in player/picture.ts). The player is made once the home page shows, or a live is on the
 * radio, with the video cued, so that a click on the cover starts it at once, as iPhones require, and is only made again
 * once the page has been hidden. It knows nothing of React: PictureProvider (picture-provider.tsx) and RadioPicture
 * (radio-picture.tsx) show its view.
 */
export class YouTubePicture implements PictureSource {
  private mode: Mode = 'idle'
  private view: PictureView = { player: false, readyVideo: null }
  private readonly listeners = new Set<() => void>()
  private handle: PictureHandle | null = null
  private frame: HTMLElement | null = null

  // The set or the live the picture shows, or is cued with while it's off, at which volume, and whether its video was
  // asked to play with its sound, when it was last asked to play (see `starting`).
  private onAir: Programme | null = null
  private volume: Volume = { level: 1, muted: false }
  private askedSound = false

  private player: YouTubePlayer | null = null
  // Whether the player is ready, whether it's being made, whether it has played since, and whether YouTube's API
  // couldn't be loaded, e.g. because an ad blocker blocks it, which is only tried again once the page is shown again.
  private playerReady = false
  private creating = false
  private played = false
  private unavailable = false
  // The video the player was last given, whether YouTube says it's cued, and the last video that YouTube couldn't play,
  // e.g. because it was deleted.
  private video: string | null = null
  private cued = false
  private failed: string | null = null
  // The player that the picture let go of, stopped, as the page was hidden while it was on, until it's destroyed, and
  // when it will be (see `release`).
  private released: YouTubePlayer | null = null
  private releaseTimer: ReturnType<typeof setTimeout> | undefined
  // What the mode waits for, if anything (see `setMode`), and the checks of the video while it plays.
  private timer: ReturnType<typeof setTimeout> | undefined
  // The video that `start` asked for, which only begins once YouTube's player shows.
  private beginning: ReturnType<typeof setTimeout> | undefined
  private checks: ReturnType<typeof setInterval> | undefined
  private lastCorrection = -Infinity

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
   * Plays the picture in `frame`, where YouTube's player goes, from now on, and tells `handle` what happens to it. Returns
   * a function that stops it.
   */
  connect(frame: HTMLElement, handle: PictureHandle): () => void {
    this.frame = frame
    this.handle = handle
    document.addEventListener('visibilitychange', this.onVisibilityChange)
    return () => {
      document.removeEventListener('visibilitychange', this.onVisibilityChange)
      this.handle = null
      handle.detach()
      this.setMode('idle')
      this.destroyReleased()
      this.destroyPlayer()
      this.frame = null
    }
  }

  /**
   * Gets `onAir`'s video ready where the radio is, while the picture is off, so that a click on the cover can start it at
   * once, making YouTube's player if it isn't made yet. It's the set or the live the page shows, or null when there's none.
   */
  cue(onAir: Programme | null) {
    if (this.mode !== 'idle') return
    this.onAir = onAir
    this.prepare()
  }

  // What the view says a click on the cover can start, which is only ever a video while the picture is off, as long as
  // a set's is still so by the clock, which the view only follows through timers, e.g. late after the computer slept.
  ready(shown: Programme): boolean {
    const video = videoOf(shown)
    return video !== null && this.view.readyVideo === video && showsAt(shown, Date.now())
  }

  play(shown: Programme, volume: Volume) {
    this.onAir = shown
    this.volume = volume
    const video = this.toLoad()
    if (this.player && video) {
      this.applyVolume()
      // A video that's cued starts where it's put, without loading again, and a live at its live point.
      if (video.startSeconds !== undefined) this.player.seekTo(video.startSeconds, true)
      this.player.playVideo()
    }
    this.starting()
  }

  start(shown: Programme, volume: Volume) {
    this.onAir = shown
    this.volume = volume
    this.starting()
    // YouTube's player shows from now on: its video begins once the page has drawn it, or once it's made (see `onReady`).
    if (this.player) this.beginning = setTimeout(() => this.begin())
    else if (!this.unavailable) this.createPlayer()
  }

  show(shown: Programme, volume: Volume) {
    this.volume = volume
    if (this.mode === 'idle') return
    const previous = this.onAir
    this.onAir = shown
    if (previous && sameShowing(previous, shown)) return
    // E.g. the set that goes on air as a live ends while the page is hidden.
    if (document.hidden && !this.playsHidden()) return this.offWhileHidden()
    // The same video at another offset only has to be put where the radio is.
    if (this.mode === 'playing' && sameSet(previous, shown) && videoOf(shown) === this.video) return this.correct(true)
    this.begin()
  }

  hide() {
    if (this.mode === 'idle') return
    this.setMode('idle')
    this.stopVideo()
    this.prepare()
  }

  setVolume(volume: Volume) {
    this.volume = volume
    this.applyVolume()
  }

  // Destroying YouTube's player right as iOS stops its video, e.g. as the phone locks, can keep the radio's stream,
  // played right after, from being heard: the player it let go of is only destroyed once the stream plays, or the page is
  // shown again.
  release() {
    if (!this.released) return
    clearTimeout(this.releaseTimer)
    this.releaseTimer = setTimeout(() => this.destroyReleased(), RELEASE_AFTER_MS)
  }

  // A set's video's position, where the radio is, in seconds, which is before its start when it's negative, or null when
  // the set has no video, or for a live.
  private position(): number | null {
    return this.onAir && !isLive(this.onAir) ? videoPositionAt(this.onAir, Date.now()) : null
  }

  // What YouTube's player is given to load or cue the video, if there's one: a set's where the radio is, and a live's
  // without a start, which plays at its live point.
  private toLoad(): { videoId: string; startSeconds?: number } | null {
    const videoId = this.onAir && videoOf(this.onAir)
    if (!videoId) return null
    const position = this.position()
    return position === null ? { videoId } : { videoId, startSeconds: Math.max(0, position) }
  }

  // Cues the video of the set, or of the live, while the picture is off, unless the player already has it, and says
  // whether a click on the cover can start it: once YouTube says it's cued, for a set from the video's start until the set
  // ends, and unless YouTube couldn't play it.
  private prepare() {
    clearTimeout(this.timer)
    const onAir = this.onAir
    const video = onAir && videoOf(onAir)
    if (!video || !this.frame) return this.setView({ ...this.view, readyVideo: null })
    if (!this.player) {
      if (!this.unavailable) this.createPlayer()
      return
    }
    if (!this.playerReady) return
    if (video !== this.video) {
      this.failed = null
      this.stopVideo()
    }
    const now = Date.now()
    this.setView({ ...this.view, readyVideo: this.cued && video !== this.failed && showsAt(onAir, now) ? video : null })
    if (isLive(onAir)) return
    const position = this.position()!
    const changes = position < 0 ? -position * 1000 : untilEnd(onAir, now)
    if (changes > 0) this.timer = setTimeout(() => this.prepare(), changes)
  }

  private createPlayer() {
    if (this.creating) return
    this.creating = true
    this.loadApi().then(
      (api) => {
        this.creating = false
        // Not once the page no longer shows the picture, nor while it's hidden, unless it plays on (see `playsHidden`): it's
        // made once it's shown again.
        if (!this.frame || this.player || (document.hidden && !this.playsHidden())) return
        const element = document.createElement('div')
        this.frame.replaceChildren(element)
        // Nothing comes from a player that was destroyed.
        const current = () => this.player === player
        const player: YouTubePlayer = new api.Player(element, {
          host: PLAYER_HOST,
          width: '100%',
          height: '100%',
          // A stream, not a video: without YouTube's controls, its keyboard shortcuts and its fullscreen button, playing in
          // the page on iPhones, with only the channel's videos suggested.
          playerVars: { controls: 0, disablekb: 1, fs: 0, iv_load_policy: 3, playsinline: 1, rel: 0, origin: window.location.origin },
          events: {
            onReady: () => {
              if (!current()) return
              this.playerReady = true
              this.applyVolume()
              if (this.mode === 'idle') this.prepare()
              // What `start` asked for, which waited for the player.
              else if (this.mode === 'starting') this.begin()
            },
            onStateChange: ({ data }) => current() && this.onStateChange(data),
            // E.g. the video was deleted, made private, or can't be embedded.
            onError: () => current() && this.onError(),
            onAutoplayBlocked: () => current() && this.fail(),
          },
        })
        this.player = player
      },
      () => {
        this.creating = false
        this.unavailable = true
      },
    )
  }

  // Lets go of the player, stopped, until it's destroyed (see `release`). A new one is made once the page is shown again.
  private letGo() {
    this.destroyReleased()
    this.stopVideo()
    this.released = this.player
    this.player = null
    this.forgetPlayer()
  }

  private destroyReleased() {
    clearTimeout(this.releaseTimer)
    if (!this.released) return
    this.released.destroy()
    this.released = null
    // Unless another player took its place.
    if (!this.player) this.frame?.replaceChildren()
  }

  private destroyPlayer() {
    this.player?.destroy()
    this.player = null
    this.frame?.replaceChildren()
    this.forgetPlayer()
  }

  private forgetPlayer() {
    this.playerReady = false
    this.played = false
    this.video = null
    this.cued = false
    this.setView({ ...this.view, readyVideo: null })
  }

  // Has START_WITHIN_MS for the video it was asked to play to play, at the volume it has then.
  private starting() {
    this.askedSound = !isSilent(this.volume)
    this.setMode('starting')
    this.handle?.loading(true)
    this.timer = setTimeout(() => this.fail(), START_WITHIN_MS)
  }

  // Shows the video where the radio is, or the live at its live point, or else the set's cover until it can, e.g. from the
  // video's start.
  private begin() {
    const video = this.toLoad()
    const position = this.position()
    if (!video || (position !== null && position < 0)) return this.away(position === null ? null : -position * 1000)
    // Without a click, which YouTube allows once the visitor has started the video: the radio is heard from it as soon as
    // it's asked to play, and its stream stops.
    this.handle?.heard(true)
    // Once YouTube's player is ready, while it's still being made (see `start`).
    if (!this.player || !this.playerReady) return this.starting()
    this.video = video.videoId
    this.cued = false
    this.applyVolume()
    this.player.loadVideoById(video)
    this.starting()
  }

  // The video has nothing to show at this point of the set: the set's cover shows in place of the player, and the radio is
  // heard from its stream, until the video starts, `startsIn` milliseconds from now, or the picture shows another one.
  private away(startsIn: number | null) {
    this.setMode('away')
    this.stopVideo()
    if (startsIn !== null) this.timer = setTimeout(() => this.begin(), startsIn)
    this.handle?.heard(false)
  }

  // YouTube didn't play the video: the picture turns off, and the radio is heard from its stream.
  private fail() {
    if (this.mode === 'idle') return
    this.hide()
    this.handle?.off()
  }

  private onError() {
    this.failed = this.video
    if (this.mode === 'idle') this.prepare()
    else this.fail()
  }

  private onStateChange(state: number) {
    const player = this.player!
    if (state === PlayerState.PLAYING) {
      this.played = true
      // E.g. the system's controls played it while the picture is off, or while the set's cover shows.
      if (this.mode === 'idle' || this.mode === 'away') return this.stopVideo()
      // The visitor played another video, e.g. one YouTube suggested: they've taken the player over.
      const playing = player.getVideoData()?.video_id
      if (playing && playing !== this.video) return this.handle?.paused()
      if (this.mode === 'playing') {
        this.handle?.loading(false)
        // Once it has waited for the network, which put it behind.
        return this.correct(false)
      }
      // YouTube played it without its sound, since the browser didn't let it play with it:
      // - only when it was asked to play with its sound, since YouTube can still say it's muted for a moment after the
      //   sound was turned on while it started muted, which the volume is applied again for;
      // - only while the sound is still on, since the visitor may have muted it while it started.
      // Sound that's turned off then on again while it starts with its sound can still be taken for a refusal.
      if (this.askedSound && !isSilent(this.volume) && player.isMuted()) return this.fail()
      this.setMode('playing')
      this.applyVolume()
      this.handle?.loading(false)
      this.checks = setInterval(() => this.check(), CHECK_EVERY_MS)
      // Where it started can be a little behind, e.g. once it took a while to load.
      this.correct(true)
    } else if (state === PlayerState.BUFFERING) {
      if (this.mode === 'playing') this.handle?.loading(true)
    } else if (state === PlayerState.PAUSED) {
      // Before it plays, YouTube pauses it on its way to playing it. While the page is hidden, it's the browser's pause,
      // which turns the picture off (see `onVisibilityChange`), unless it plays on (see `playsHidden`).
      if (this.mode !== 'playing' || (document.hidden && !this.playsHidden())) return
      clearTimeout(this.timer)
      this.timer = setTimeout(() => {
        if (this.player?.getPlayerState() === PlayerState.PAUSED) this.handle?.paused()
      }, PAUSE_GRACE_MS)
    } else if (state === PlayerState.ENDED) {
      if (this.mode !== 'starting' && this.mode !== 'playing') return
      // A live's video ends with the live, which stops the radio, as a pause does.
      if (isLive(this.onAir)) this.handle?.paused()
      else this.away(null)
    } else if (state === PlayerState.CUED) {
      // Not for a video it was given before the one it has now.
      const cued = player.getVideoData()?.video_id
      if (cued !== undefined && cued !== this.video) return
      this.cued = true
      if (this.mode === 'idle') this.prepare()
    }
  }

  // YouTube doesn't let a video play where it can't be seen: once the page is hidden, the picture turns off. The player is
  // destroyed then, if it has played, so that the system's controls, e.g. on the lock screen, show the radio again rather
  // than the video, once the radio's stream plays if the picture was on (see `release`), and made again once the page is
  // shown.
  private onVisibilityChange = () => {
    if (!document.hidden) {
      this.unavailable = false
      this.destroyReleased()
      if (this.mode === 'idle' && !this.player) this.prepare()
      return
    }
    if (this.playsHidden()) return
    if (this.mode !== 'idle') return this.offWhileHidden()
    if (!this.played) return
    this.setMode('idle')
    this.destroyPlayer()
  }

  // Turns the picture off while the page is hidden, letting go of its player, and the radio goes on from its stream.
  private offWhileHidden() {
    this.setMode('idle')
    this.letGo()
    this.handle?.off()
  }

  // During a live, the page goes on playing it while it's hidden, e.g. once the phone locks, and starts it then too,
  // rather than turning the picture off as it does for a set's video (see "The live" in docs/design/client/player.md):
  // only the browser pausing it, or refusing to play it, stops the radio.
  private playsHidden(): boolean {
    return this.mode !== 'idle' && isLive(this.onAir)
  }

  // Stops the video, if it plays, by cueing the set's video where the radio is, or the live's, which leaves no paused
  // video that the system's controls could play again, and has a live start again at its live point.
  private stopVideo() {
    if (!this.player || !this.playerReady) return
    const video = this.toLoad()
    if (!video) return this.player.stopVideo()
    this.video = video.videoId
    this.cued = false
    this.player.cueVideoById(video)
  }

  // Puts a set's video back where the radio is when it's more than MAX_DRIFT_S away, unless it was put back less than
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

  // Keeps the video where the radio is, unless it's waiting for the network.
  private check() {
    if (this.player?.getPlayerState() === PlayerState.PLAYING) this.correct(false)
  }

  // The volume, as YouTube takes it, from 0 to 100, and whether it's muted: iOS ignores the volume a page sets, but not
  // muting, and browsers let a muted video play without a click.
  private applyVolume() {
    if (!this.player || !this.playerReady) return
    this.player.setVolume(Math.round(this.volume.level * 100))
    if (isSilent(this.volume)) this.player.mute()
    else this.player.unMute()
  }

  // What the picture does from now on, which drops what it waited for before.
  private setMode(mode: Mode) {
    clearTimeout(this.timer)
    clearTimeout(this.beginning)
    clearInterval(this.checks)
    this.mode = mode
    this.setView({ player: mode === 'starting' || mode === 'playing', readyVideo: mode === 'idle' ? this.view.readyVideo : null })
  }

  private setView(view: PictureView) {
    if (view.player === this.view.player && view.readyVideo === this.view.readyVideo) return
    this.view = view
    for (const listener of this.listeners) listener()
  }
}
