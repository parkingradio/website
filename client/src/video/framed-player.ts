import { isSilent } from '../player/volume'
import type { Volume } from '../player/volume'
import { PlayerState } from './youtube-api'
import type { PlayerOptions, YouTubeApi, YouTubePlayer } from './youtube-api'

// How long a video that was asked to play has to play, whatever YouTube says of it meanwhile, before it counts as not
// played, e.g. because the browser refused to play it.
export const START_WITHIN_MS = 10 * 1000
// How long a video that plays has been paused before that counts as a pause. iOS pauses it itself a little before the
// page is hidden, e.g. as the phone locks, which isn't the visitor's pause.
const PAUSE_GRACE_MS = 1000
// How long after a stream plays the player that was let go of as the page was hidden is destroyed (see `release`).
const RELEASE_AFTER_MS = 500
// YouTube's player, without its cookies until the video plays.
const PLAYER_HOST = 'https://www.youtube-nocookie.com'

/**
 * One of YouTube's players at a time, in a frame of the page: making it, its volume, and letting go of it as the page is
 * hidden. What it plays, and when, is up to who has it: the radio's picture (YouTubePicture, in youtube-picture.ts), and the
 * videos of the sets from Archives (YouTubeArchiveVideo, in youtube-archive-video.ts).
 */
export class FramedPlayer {
  // Where YouTube's player goes, while the page has it.
  frame: HTMLElement | null = null
  player: YouTubePlayer | null = null
  // Whether the player is ready: until then, it can't be asked anything.
  ready = false
  // Whether the player has played a video: the system's controls can then show it, until the player is destroyed.
  hasPlayed = false
  // The volume the player is given (see `applyVolume`), and whether its video was asked to play with its sound, when it was
  // last asked to play (see `playsMuted`).
  volume: Volume = { level: 1, muted: false }
  private askedSound = false
  // The player that was let go of, stopped, until it's destroyed, and when it will be (see `release`).
  private released: YouTubePlayer | null = null
  private releaseTimer: ReturnType<typeof setTimeout> | undefined

  /** Makes the player in the frame, in place of what it holds. Nothing comes from it once it's let go of, or destroyed. */
  make(api: YouTubeApi, playerVars: PlayerOptions['playerVars'], events: PlayerOptions['events']) {
    const element = document.createElement('div')
    this.frame!.replaceChildren(element)
    const current = () => this.player === player
    const player: YouTubePlayer = new api.Player(element, {
      host: PLAYER_HOST,
      width: '100%',
      height: '100%',
      playerVars: { ...playerVars, origin: window.location.origin },
      events: {
        onReady: () => {
          if (!current()) return
          this.ready = true
          events.onReady()
        },
        onStateChange: (event) => {
          if (!current()) return
          if (event.data === PlayerState.PLAYING) this.hasPlayed = true
          events.onStateChange(event)
        },
        onError: (event) => current() && events.onError(event),
        onAutoplayBlocked: () => current() && events.onAutoplayBlocked(),
      },
    })
    this.player = player
  }

  /**
   * Gives the player the volume, as YouTube takes it, from 0 to 100, and whether it's muted: iOS ignores the volume a page
   * sets, but not muting, and browsers let a muted video play without a click.
   */
  applyVolume() {
    if (!this.player || !this.ready) return
    this.player.setVolume(Math.round(this.volume.level * 100))
    if (isSilent(this.volume)) this.player.mute()
    else this.player.unMute()
  }

  /** Whether the player has another video than `video`, e.g. one YouTube suggested, which the visitor played. */
  hasAnother(video: string | null): boolean {
    const playing = this.player?.getVideoData()?.video_id
    return !!playing && playing !== video
  }

  /** The video is asked to play, at the volume it has now. */
  askedToPlay() {
    this.askedSound = !isSilent(this.volume)
  }

  /**
   * Whether YouTube played the video without its sound, since the browser didn't let it play with it:
   * - only when it was asked to play with its sound, since YouTube can still say it's muted for a moment after the sound
   *   was turned on while it started muted, which the volume is applied again for;
   * - only while the sound is still on, since the visitor may have muted it while it started.
   * Sound that's turned off then on again while it starts with its sound can still be taken for a refusal.
   */
  playsMuted(): boolean {
    return this.askedSound && !isSilent(this.volume) && this.player!.isMuted()
  }

  /** Calls `paused` if the video, which YouTube says is paused, still is after PAUSE_GRACE_MS. */
  afterPause(paused: () => void): ReturnType<typeof setTimeout> {
    return setTimeout(() => {
      if (this.player?.getPlayerState() === PlayerState.PAUSED) paused()
    }, PAUSE_GRACE_MS)
  }

  /** Lets go of the player, once it's stopped, until it's destroyed (see `release`). */
  letGo() {
    this.destroyReleased()
    this.released = this.player
    this.player = null
    this.ready = false
    this.hasPlayed = false
  }

  /**
   * Destroys the player that was let go of, a little later. Destroying YouTube's player right as iOS stops its video, e.g.
   * as the phone locks, can keep a stream, played right after, from being heard: it's only destroyed once the stream
   * plays, or the page is shown again.
   */
  release() {
    if (!this.released) return
    clearTimeout(this.releaseTimer)
    this.releaseTimer = setTimeout(() => this.destroyReleased(), RELEASE_AFTER_MS)
  }

  destroyReleased() {
    clearTimeout(this.releaseTimer)
    if (!this.released) return
    this.released.destroy()
    this.released = null
    // Unless another player took its place.
    if (!this.player) this.frame?.replaceChildren()
  }

  /** Destroys the player, and the one that was let go of, if any. */
  destroy() {
    this.destroyReleased()
    this.player?.destroy()
    this.player = null
    this.ready = false
    this.hasPlayed = false
    this.frame?.replaceChildren()
  }
}
