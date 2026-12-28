import type { ArchiveVideoEvents, ArchiveVideoSource } from '../player/archive-video'
import { isSilent } from '../player/volume'
import type { Volume } from '../player/volume'
import { FramedPlayer, START_WITHIN_MS } from './framed-player'
import { PlayerState, loadYouTubeApi } from './youtube-api'
import type { YouTubeApi, YouTubePlayer } from './youtube-api'

// How often where the video is, and its volume, are read: YouTube says nothing of the visitor moving a paused video, nor
// of the volume.
const READ_EVERY_MS = 500
// What YouTube says of where the video is can be from before it was last moved: until it's this close to where it was
// moved to, in seconds, it's ignored, for this long at most, e.g. in case it couldn't be moved there.
const MOVED_WITHIN_S = 2
const MOVED_WITHIN_MS = 3000

// What the video does:
// - closed: it isn't shown, and the player, if there's one, waits unseen;
// - starting: it was asked to play;
// - playing: it plays, or waits for the network;
// - paused: by the page, or the visitor.
type Mode = 'closed' | 'starting' | 'playing' | 'paused'

/**
 * The videos of the sets from Archives, through a YouTube player of their own (see ArchiveVideoSource in
 * player/archive-video.ts). The player is made ahead of time, unseen, so that the click that opens a video starts it at
 * once, as iPhones require, and is only made again once the page has been hidden, if it was used by then. It knows nothing
 * of React: ArchiveVideoWindow (archive-video-window.tsx) shows its window.
 */
export class YouTubeArchiveVideo implements ArchiveVideoSource {
  private mode: Mode = 'closed'
  private readonly listeners = new Set<() => void>()
  private events: ArchiveVideoEvents | null = null

  private readonly loadApi: () => Promise<YouTubeApi>
  private api: YouTubeApi | null = null
  private readonly framed = new FramedPlayer()

  // The video that's open, where it is, or starts, and whether the player has it, which it doesn't until it's ready, nor
  // once the visitor played another one in it.
  private video = ''
  private seconds = 0
  private loaded = false
  // Whether it has played since it was opened: until then, YouTube says it's paused, e.g. as it stops the video before it.
  private played = false
  // Whether it was paused by the page, and YouTube hasn't said so yet: it can still say that it plays.
  private pausing = false
  // Where the page moved it, until YouTube says it's there, and until when that's waited for.
  private movedTo: { seconds: number; until: number } | null = null

  // Whether YouTube has said the volume that the page last gave it: what it says before that is out of date.
  private volumeKnown = false

  // What the mode waits for: the video to play, or a pause to last (see `setMode`), and the readings while it's open.
  private startTimer: ReturnType<typeof setTimeout> | undefined
  private pauseTimer: ReturnType<typeof setTimeout> | undefined
  private readings: ReturnType<typeof setInterval> | undefined

  constructor(loadApi: () => Promise<YouTubeApi> = loadYouTubeApi) {
    this.loadApi = loadApi
  }

  private get player(): YouTubePlayer | null {
    return this.framed.player
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Whether its window shows. */
  getShown = (): boolean => this.mode !== 'closed'

  /** Plays the videos in `frame`, where YouTube's player goes, from now on. Returns a function that stops it. */
  connect(frame: HTMLElement): () => void {
    this.framed.frame = frame
    document.addEventListener('visibilitychange', this.onVisibilityChange)
    return () => {
      document.removeEventListener('visibilitychange', this.onVisibilityChange)
      this.closeOnItsOwn()
      this.framed.destroy()
      this.framed.frame = null
    }
  }

  prepare() {
    if (this.api) return this.makePlayer()
    this.loadApi().then(
      (api) => {
        this.api = api
        this.makePlayer()
      },
      // E.g. an ad blocker blocks it: it's tried again the next time.
      () => {},
    )
  }

  ready(): boolean {
    return this.player !== null
  }

  open(video: string, seconds: number, events: ArchiveVideoEvents) {
    this.video = video
    this.seconds = seconds
    this.events = events
    this.loaded = false
    this.played = false
    this.start()
    clearInterval(this.readings)
    this.readings = setInterval(() => this.read(), READ_EVERY_MS)
    this.load()
  }

  play() {
    this.start()
    if (this.loaded) this.player!.playVideo()
    else this.load()
  }

  pause() {
    // YouTube doesn't pause a video that hasn't played.
    if (!this.played) return this.closeOnItsOwn()
    this.setMode('paused')
    if (!this.loaded) return
    this.pausing = this.player!.getPlayerState() !== PlayerState.PAUSED
    this.player!.pauseVideo()
  }

  seek(seconds: number) {
    this.seconds = seconds
    if (!this.loaded) return
    this.movedTo = { seconds, until: Date.now() + MOVED_WITHIN_MS }
    this.player!.seekTo(seconds, true)
  }

  close() {
    if (this.mode === 'closed') return
    this.setMode('closed')
    clearInterval(this.readings)
    this.events = null
    this.stopVideo()
  }

  setVolume(volume: Volume) {
    // Not what was just read from the player.
    const { volume: before } = this.framed
    if (volume.level === before.level && volume.muted === before.muted) return
    this.framed.volume = volume
    // A closed video is given it once it's loaded.
    if (this.mode !== 'closed') this.applyVolume()
  }

  release() {
    this.framed.release()
  }

  // Makes the player, once YouTube's API has loaded, unless there's one. Not once the page no longer has its window, nor
  // while it's hidden: it's made once it's shown again.
  private makePlayer() {
    if (!this.api || !this.framed.frame || this.player || document.hidden) return
    // With YouTube's own controls, playing in the page on iPhones, with only the channel's videos suggested.
    this.framed.make(this.api, { iv_load_policy: 3, playsinline: 1, rel: 0 }, {
      // What `open` asked for before the player was ready, unless it was closed meanwhile.
      onReady: () => this.mode === 'starting' && this.load(),
      onStateChange: ({ data }) => this.onStateChange(data),
      // E.g. the video was deleted, made private, or can't be embedded.
      onError: () => this.loaded && this.closeOnItsOwn(),
      onAutoplayBlocked: () => this.mode === 'starting' && this.closeOnItsOwn(),
    })
  }

  // Has START_WITHIN_MS for the video to play.
  private start() {
    this.setMode('starting')
    this.pausing = false
    this.framed.askedToPlay()
    this.startTimer = setTimeout(() => this.closeOnItsOwn(), START_WITHIN_MS)
  }

  // Has the player play the video from where it is, or once it's ready (see `makePlayer`).
  private load() {
    if (!this.framed.ready) return
    this.loaded = true
    this.played = false
    this.movedTo = null
    this.applyVolume()
    this.player!.loadVideoById({ videoId: this.video, startSeconds: this.seconds })
  }

  // Stops the video by cueing it, which leaves no paused video that the system's controls could play again.
  private stopVideo() {
    this.loaded = false
    if (this.framed.ready) this.player!.cueVideoById({ videoId: this.video, startSeconds: this.seconds })
  }

  private closeOnItsOwn() {
    const { events } = this
    this.close()
    events?.closed()
  }

  private onStateChange(state: number) {
    if (state === PlayerState.PLAYING) {
      // E.g. the system's controls played it.
      if (this.mode === 'closed') return this.stopVideo()
      // The visitor played another video, e.g. one YouTube suggested: the set's is loaded again once it's played.
      if (this.framed.hasAnother(this.video)) {
        this.loaded = false
        this.setMode('paused')
        return this.events?.paused()
      }
      if (this.pausing) return
      // Once it has played, the visitor can have muted it, in YouTube's controls.
      if (!this.played && this.framed.playsMuted()) return this.closeOnItsOwn()
      this.loaded = true
      this.played = true
      this.setMode('playing')
      this.events?.playing()
    } else if (state === PlayerState.BUFFERING) {
      if (this.mode === 'playing') this.events?.waiting()
    } else if (state === PlayerState.PAUSED) {
      this.pausing = false
      if (!this.loaded || !this.played || this.mode === 'paused') return
      clearTimeout(this.pauseTimer)
      this.pauseTimer = this.framed.afterPause(() => {
        this.setMode('paused')
        this.events?.paused()
      })
    } else if (state === PlayerState.CUED) {
      this.pausing = false
      // YouTube can cue a video only after it was asked to play one right after, and can even say that it plays meanwhile: it
      // then has to be asked again.
      if (this.mode === 'playing') this.start()
      if (this.mode === 'starting') this.load()
    } else if (state === PlayerState.ENDED) {
      if (!this.loaded) return
      // Where it ended, unless it was opened past its end.
      const lengthS = this.player!.getDuration()
      if (this.played && lengthS > 0) this.events?.moved(lengthS, lengthS)
      this.closeOnItsOwn()
    }
  }

  // YouTube doesn't let a video play where it can't be seen: once the page is hidden, it closes. The player is destroyed
  // then, if it has played, or its first video was starting, so that the system's controls, e.g. on the lock screen, show
  // the set rather than the video. If the video was starting or playing, a pause that hasn't lasted included, since iOS
  // pauses it itself just before, that's once the set's stream plays (see `release`). Another one is made once the page is
  // shown.
  private onVisibilityChange = () => {
    if (!document.hidden) {
      this.framed.destroyReleased()
      return this.makePlayer()
    }
    this.read()
    const playing = this.mode === 'starting' || this.mode === 'playing'
    this.closeOnItsOwn()
    if (playing) this.framed.letGo()
    else if (this.framed.hasPlayed) this.framed.destroy()
  }

  // Reads the volume, then where the video is, and not where another one is. Only once it has played: a browser can mute it
  // to let it start, which isn't the visitor's choice.
  private read() {
    if (this.mode === 'closed' || !this.played) return
    this.readVolume()
    if (!this.loaded || this.framed.hasAnother(this.video)) return
    const seconds = this.player!.getCurrentTime()
    if (this.movedTo && Math.abs(seconds - this.movedTo.seconds) > MOVED_WITHIN_S && Date.now() < this.movedTo.until) return
    this.movedTo = null
    this.seconds = seconds
    this.events?.moved(seconds, this.player!.getDuration() || null)
  }

  private readVolume() {
    const { volume } = this.framed
    const said = { level: this.player!.getVolume() / 100, muted: this.player!.isMuted() }
    const same = Math.round(said.level * 100) === Math.round(volume.level * 100) && isSilent(said) === isSilent(volume)
    if (same) this.volumeKnown = true
    else if (this.volumeKnown) {
      this.framed.volume = said
      this.events?.volume(said)
    }
  }

  private applyVolume() {
    this.volumeKnown = false
    this.framed.applyVolume()
  }

  // What the video does from now on, which drops what it waited for before.
  private setMode(mode: Mode) {
    clearTimeout(this.startTimer)
    clearTimeout(this.pauseTimer)
    this.mode = mode
    for (const listener of this.listeners) listener()
  }
}
