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
 * player/archive-video.ts). The player is made in the click that opens the first video, as iPhones require, and kept for
 * the next ones, until the page is hidden. It knows nothing of React: ArchiveVideoWindow (archive-video-window.tsx) shows
 * its window.
 */
export class YouTubeArchiveVideo implements ArchiveVideoSource {
  private mode: Mode = 'closed'
  // Whether its window shows, or null until a video is first opened.
  private shown: boolean | null = null
  private readonly listeners = new Set<() => void>()
  private events: ArchiveVideoEvents | null = null
  private getFrame: (() => HTMLElement) | null = null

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
  // Whether it was paused by the page, or cued in its place, and YouTube hasn't said so yet: it can still say that it
  // plays.
  private pausing = false
  // Where the page moved it, until YouTube says it's there, and until when that's waited for.
  private movedTo: { seconds: number; until: number } | null = null

  private volume: Volume = { level: 1, muted: false }
  private askedSound = false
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

  getShown = (): boolean | null => this.shown

  /**
   * Plays the videos in the frame that `getFrame` gives, right as one opens, once their window shows. Returns a function
   * that stops it.
   */
  connect(getFrame: () => HTMLElement): () => void {
    this.getFrame = getFrame
    document.addEventListener('visibilitychange', this.onVisibilityChange)
    return () => {
      document.removeEventListener('visibilitychange', this.onVisibilityChange)
      this.closeOnItsOwn()
      this.framed.destroyReleased()
      this.framed.destroy()
      this.getFrame = null
    }
  }

  prepare() {
    if (this.api) return
    this.loadApi().then(
      (api) => {
        this.api = api
      },
      // E.g. an ad blocker blocks it: it's tried again the next time.
      () => {},
    )
  }

  ready(): boolean {
    return this.api !== null && this.getFrame !== null
  }

  open(video: string, seconds: number, events: ArchiveVideoEvents) {
    this.video = video
    this.seconds = seconds
    this.events = events
    this.loaded = false
    this.played = false
    this.start()
    this.setShown(true)
    this.framed.frame = this.getFrame!()
    clearInterval(this.readings)
    this.readings = setInterval(() => this.read(), READ_EVERY_MS)
    if (this.player) this.load()
    else this.makePlayer()
  }

  play() {
    this.start()
    if (this.loaded) this.player!.playVideo()
    else this.load()
  }

  pause() {
    this.setMode('paused')
    if (!this.played) return this.cuePaused()
    if (!this.loaded) return
    this.pausing = this.player!.getPlayerState() !== PlayerState.PAUSED
    this.player!.pauseVideo()
  }

  seek(seconds: number) {
    this.seconds = seconds
    if (this.mode === 'paused' && !this.played) return this.cuePaused()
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
    this.setShown(false)
  }

  setVolume(volume: Volume) {
    // Not what was just read from the player.
    if (volume.level === this.volume.level && volume.muted === this.volume.muted) return
    this.volume = volume
    // A closed video is given it once it's loaded.
    if (this.mode !== 'closed') this.applyVolume()
  }

  release() {
    this.framed.release()
  }

  private makePlayer() {
    // With YouTube's own controls, playing in the page on iPhones, with only the channel's videos suggested.
    this.framed.make(this.api!, { iv_load_policy: 3, playsinline: 1, rel: 0 }, {
      onReady: () => {
        this.applyVolume()
        // What `open` asked for, unless it was paused meanwhile.
        if (this.mode === 'starting') this.load()
        else if (this.mode === 'paused') this.cuePaused()
      },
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
    this.askedSound = !isSilent(this.volume)
    this.startTimer = setTimeout(() => this.closeOnItsOwn(), START_WITHIN_MS)
  }

  // Has the player play the video from where it is, once it's ready.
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

  // Cues the video where it is, once the player is ready, when it's paused before it has played, which YouTube doesn't do
  // then: it shows the video's thumbnail, and its own ▶, which plays it from there.
  private cuePaused() {
    this.pausing = this.framed.ready
    this.stopVideo()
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
      // Unless it's the visitor who played it, in YouTube's controls, where they can have muted it.
      if (this.mode === 'starting' && !this.played && this.framed.playsMuted(this.askedSound, this.volume)) return this.closeOnItsOwn()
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
  // then, so that the system's controls, e.g. on the lock screen, show the set rather than the video, once the set's
  // stream plays if the video played (see `release`), a pause that hasn't lasted included, since iOS pauses it itself
  // just before. The next click makes another one.
  private onVisibilityChange = () => {
    if (!document.hidden) return this.framed.destroyReleased()
    this.read()
    const played = this.mode === 'starting' || this.mode === 'playing'
    this.closeOnItsOwn()
    if (played) this.framed.letGo()
    else this.framed.destroy()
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
    const said = { level: this.player!.getVolume() / 100, muted: this.player!.isMuted() }
    const same = Math.round(said.level * 100) === Math.round(this.volume.level * 100) && isSilent(said) === isSilent(this.volume)
    if (same) this.volumeKnown = true
    else if (this.volumeKnown) {
      this.volume = said
      this.events?.volume(said)
    }
  }

  private applyVolume() {
    this.volumeKnown = false
    this.framed.applyVolume(this.volume)
  }

  // What the video does from now on, which drops what it waited for before.
  private setMode(mode: Mode) {
    clearTimeout(this.startTimer)
    clearTimeout(this.pauseTimer)
    this.mode = mode
  }

  private setShown(shown: boolean) {
    if (shown === this.shown) return
    this.shown = shown
    for (const listener of this.listeners) listener()
  }
}
