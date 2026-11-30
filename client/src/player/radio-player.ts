import { api } from '../api/client'
import type { Schema } from '../api/client'
import { playStream, preloadHls, resumeStream } from './hls'
import { onAirSet, positionAt, sameSet, untilEnd } from './radio'
import type { OnAir, RadioState } from './radio'
import type { PictureHandle, PictureSource } from './picture'
import { isSilent, loadVolume, saveVolume, toggledMute } from './volume'
import type { Volume } from './volume'

// What's on air next is asked for a little after the set on air ends, so that the server has moved along by then.
const NEXT_TRACK_DELAY_MS = 1000
// What's on air is asked for this often, so that a change gets to the page within that time, but never sooner than
// MIN_ASK_MS after the last answer, so that a browser whose clock is ahead doesn't ask again and again.
const ASK_EVERY_MS = 30 * 1000
const MIN_ASK_MS = 10 * 1000
// A stream's URL is only used while it has at least this long before it expires, since its HLS playlist has to be loaded
// by then (see `GET /api/radio/sets/:id/stream` in docs/design/server/radio.md). It's longer than ASK_EVERY_MS, so that
// the stream of the set on air, which is asked for with each answer, is always ready.
const STREAM_MIN_REMAINING_MS = 60 * 1000
// How many times in a row a stream that stops working is asked for again, e.g. because its URL expired, before the
// player gives up and stops.
const MAX_STREAM_RETRIES = 2
// How far from where the radio is the stream can be once it's heard again after the radio's picture, in seconds, before
// it's put back there (see "Sound and picture" in docs/design/client/player.md).
const STREAM_DRIFT_S = 2
// While the radio is heard from its picture, its silent stream follows the video's sound, so that it picks up from the
// same point once it's heard again: it's checked this often, and put where the video's sound is, which isn't heard, the
// first FOLLOW_CLOSE_SEEKS times when it's more than FOLLOW_CLOSE_S away, in seconds, then when it's more than
// FOLLOW_TOLERANCE_S away, but at most every FOLLOW_SEEK_EVERY_MS (see `followPicture`). Its speed is left alone, since
// Safari doesn't play its streams evenly once it's changed.
const FOLLOW_EVERY_MS = 1000
const FOLLOW_CLOSE_S = 0.05
const FOLLOW_CLOSE_SEEKS = 2
const FOLLOW_TOLERANCE_S = 0.3
const FOLLOW_SEEK_EVERY_MS = 5000
// The longest a seek is taken to take, which the stream is put that much further for (see `followPicture`).
const MAX_SEEK_S = 1

// Where to stream a set from, until `expiresAt`.
type Stream = Schema<'SetStream'>

// What the server says is on air: a set, or null when the radio is off air. Not ok when it can't say.
type OnAirAnswer = { ok: true; onAir: OnAir | null } | { ok: false }

async function askOnAir(): Promise<OnAirAnswer> {
  const result = await api.GET('/api/on-air', { params: { query: { upcoming: '0' } } })
  return result.ok ? { ok: true, onAir: result.current && onAirSet(result.current) } : { ok: false }
}

// Null when it can't be had.
async function askStream(id: string): Promise<Stream | null> {
  const result = await api.GET('/api/radio/sets/{id}/stream', { params: { path: { id } } })
  return result.ok ? result : null
}

export type PlayerState = {
  radio: RadioState
  // What's playing, or null when nothing is. It can differ from what's on air for a moment, e.g. while the server hasn't
  // moved along yet once the set that's playing ends.
  playing: OnAir | null
  // Whether what's playing is waiting for its sound to arrive.
  loading: boolean
  volume: Volume
  // Whether the radio's picture is on, which it only is while the radio plays, or is about to, also while no page shows
  // it, until one does again, and whether the radio is heard from it rather than from its stream, which then plays
  // silently (see "Sound and picture" in docs/design/client/player.md).
  picture: boolean
  pictureHeard: boolean
}

/**
 * Plays the radio, "en ondes": what's on air, from where it's at, like every other listener (see
 * docs/design/client/player.md). It knows nothing of React: PlayerProvider (player.tsx) shows its
 * state, which it hands out through `subscribe` and `getState`, and calls its methods.
 */
export class RadioPlayer {
  private state: PlayerState = { radio: { kind: 'loading' }, playing: null, loading: false, volume: loadVolume(), picture: false, pictureHeard: false }
  private readonly listeners = new Set<() => void>()

  // Goes up each time the visitor plays, pauses or stops the radio: what was under way for an earlier time is dropped,
  // so that e.g. pausing and playing again while the player waits for the server doesn't start two streams.
  private run = 0
  // Stops the stream that's playing, or paused, if any.
  private stopStream: (() => void) | null = null
  // The track that's paused, if any. Its stream stays loaded, so that the system can play it again, e.g. when AirPods
  // are put back in (see `play`).
  private paused: OnAir | null = null
  private retries = 0
  private refreshTimer: ReturnType<typeof setTimeout> | undefined
  private connected = false
  // How many times the server was asked, so that only the last answer counts, when it last answered, whether it was due
  // to be asked while the tab was hidden (see `askLater`), and the set whose stream ended while the server still said it
  // was on air, if any, which isn't played again.
  private asks = 0
  private answeredAt = -Infinity
  private due = false
  private ended: OnAir | null = null

  // Stream URLs, by set id, and the requests for them under way. A stream is asked for as soon as its track is on
  // air, so that pressing play can start it right away, which some browsers require (see `playStream`).
  private readonly streams = new Map<string, Stream>()
  private readonly pendingStreams = new Map<string, Promise<Stream | null>>()

  private readonly audio: HTMLAudioElement
  // Whether the browser honours the volume a page sets, which iOS doesn't (see `applyVolume`).
  private readonly volumeWorks: boolean
  // The system's media controls (e.g. media keys, AirPods, the lock screen), where the browser has them, and the artist
  // they show.
  private readonly mediaSession = 'mediaSession' in navigator ? navigator.mediaSession : null
  private mediaSessionArtist: string | null = null
  // The radio's picture, while a page shows it (see `attachPicture`), and whether the stream waits for its sound, or for
  // the server to say what's on air next, which is what's loading while the radio is heard from it (see `streamWaits`).
  private pictureSource: PictureSource | null = null
  private streamWaiting = false
  // Has the stream follow the video's sound while the radio is heard from it (see `followPicture`): how many times it was
  // put there since, when it last was, and how long that took, in seconds.
  private following: ReturnType<typeof setInterval> | undefined
  private followSeeks = 0
  private followedAt = -Infinity
  private seekTakes = 0

  constructor(audio: HTMLAudioElement = new Audio()) {
    this.audio = audio
    audio.preload = 'none'
    // iOS leaves the volume at 1, whatever the page sets.
    audio.volume = 0.5
    this.volumeWorks = audio.volume === 0.5
    audio.addEventListener('playing', () => {
      this.retries = 0
      this.streamWaits(false)
    })
    audio.addEventListener('waiting', () => this.streamWaits(true))
    audio.addEventListener('ended', this.onEnded)
    // Something other than the player paused it, e.g. AirPods taken out. The player's own pauses and stops have nothing
    // playing, or no stream, by then, and a pause left over from a stream that was replaced arrives once the new one plays.
    // While the radio is heard from its picture, the stream is silent, and is played again once it's heard (see
    // `pictureNotHeard`).
    audio.addEventListener('pause', () => {
      if (this.state.playing && this.stopStream && audio.paused && !audio.ended && !this.state.pictureHeard) this.pause()
    })
    // The system played it again itself, e.g. once a phone call ended. The player's own plays have nothing paused by then.
    audio.addEventListener('play', () => {
      if (this.paused && !audio.paused) this.play()
    })
    this.applyVolume()
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getState = (): PlayerState => this.state

  /** Starts following what's on air. Returns a function that stops following it, and stops playing. */
  connect = (): (() => void) => {
    this.connected = true
    void this.loadRadio()
    preloadHls()
    document.addEventListener('visibilitychange', this.onVisible)
    this.mediaSession?.setActionHandler('play', this.play)
    this.mediaSession?.setActionHandler('pause', this.pause)
    return () => {
      this.connected = false
      clearTimeout(this.refreshTimer)
      document.removeEventListener('visibilitychange', this.onVisible)
      this.mediaSession?.setActionHandler('play', null)
      this.mediaSession?.setActionHandler('pause', null)
      this.stop()
    }
  }

  /** Plays the radio, where it's at, or pauses it. */
  toggleRadio = () => {
    if (this.state.playing) this.pause()
    else this.play()
  }

  /**
   * Pauses the radio, e.g. when something else on the page starts playing, and keeps its stream, so that the system can
   * play it again (see `paused`). While there's no stream yet, e.g. while it's asked for, it's stopped instead, and so is
   * a radio that's waiting for the server to say what to play.
   */
  pause = () => {
    if (!this.state.playing && !this.state.loading) return
    if (!this.state.playing || !this.stopStream) return this.stop()
    this.run += 1
    this.paused = this.state.playing
    this.update({ playing: null, loading: false })
    this.audio.pause()
    // The picture is only on while the radio plays, or is about to.
    this.pictureOff()
  }

  setLevel = (level: number) => this.setVolume({ level, muted: false })

  toggleMute = () => this.setVolume(toggledMute(this.state.volume))

  /**
   * Shows the radio's picture through `source`, a YouTube player a page shows, until the returned handle's `detach` is
   * called, e.g. when the page goes away: the radio is then heard from its stream, and the picture stays on, to be shown
   * by the next source attached, if the radio still plays by then. The source tells the player what happens to the
   * picture through the handle (see "Sound and picture" in docs/design/client/player.md). Only one source is attached at
   * a time: a page attaches its own once the one before it was detached.
   */
  attachPicture = (source: PictureSource): PictureHandle => {
    this.pictureSource = source
    const attached = () => this.pictureSource === source
    // Once the page has connected the source to what it shows.
    queueMicrotask(() => {
      const { picture, playing } = this.state
      if (attached() && picture && playing && !this.ended) source.show(playing, this.state.volume)
    })
    return {
      heard: (heard) => {
        if (!attached() || !this.state.picture || heard === this.state.pictureHeard) return
        if (heard) this.pictureHeard()
        else this.pictureNotHeard()
      },
      loading: (loading) => {
        if (attached() && this.state.pictureHeard) this.update({ loading })
      },
      // The video was paused otherwise than by the player, e.g. by a click on YouTube's player: the radio stops.
      paused: () => {
        if (attached() && this.state.picture) this.pause()
      },
      detach: () => {
        if (!attached()) return
        // Its video stops before the stream is heard again.
        source.hide()
        this.pictureSource = null
        if (this.state.pictureHeard) this.pictureNotHeard()
      },
    }
  }

  /** Turns the radio's picture on, playing the radio if it's stopped, while a page shows it. */
  showPicture = () => {
    if (!this.pictureSource || this.state.picture) return
    if (!this.state.playing && !this.state.loading) this.play()
    // The radio may have stopped right away, e.g. if the browser refused to play it.
    if (!this.state.playing && !this.state.loading) return
    this.update({ picture: true })
    // Between sets, it shows the next one once it plays (see `update`).
    if (this.state.playing && !this.ended) this.pictureSource.show(this.state.playing, this.state.volume)
  }

  // The radio is heard from its picture from now on: its stream is silent (see `applyVolume`).
  private pictureHeard() {
    this.update({ pictureHeard: true, loading: false })
    this.applyVolume()
    clearInterval(this.following)
    this.followSeeks = 0
    this.followedAt = -Infinity
    this.following = setInterval(this.followPicture, FOLLOW_EVERY_MS)
  }

  // Puts the silent stream where the video's sound is, while the video plays, which isn't heard: a little further, by as
  // long as the last time took, since it doesn't play while it's put there.
  private followPicture = () => {
    const { audio } = this
    const at = this.stopStream && !audio.paused && !audio.seeking ? this.pictureSource?.heardAt() : null
    if (at === null || at === undefined) return
    const ahead = audio.currentTime - at
    const tolerance = this.followSeeks < FOLLOW_CLOSE_SEEKS ? FOLLOW_CLOSE_S : FOLLOW_TOLERANCE_S
    const now = Date.now()
    if (Math.abs(ahead) <= tolerance || now - this.followedAt < FOLLOW_SEEK_EVERY_MS) return
    this.followSeeks += 1
    this.followedAt = now
    const to = at + this.seekTakes
    const seeked = () => {
      this.seekTakes = Math.min(MAX_SEEK_S, (Date.now() - now) / 1000)
    }
    audio.addEventListener('seeked', seeked, { once: true })
    audio.currentTime = to
  }

  // The radio is heard from its stream again, from where the radio is, and plays it again if it had to stop meanwhile,
  // unless the set has ended, and the player waits for the server to say what's on air next (see `playNext`).
  private pictureNotHeard() {
    clearInterval(this.following)
    this.update({ pictureHeard: false, loading: this.state.playing ? this.streamWaiting : this.state.loading })
    this.applyVolume()
    const { playing } = this.state
    if (!playing || this.ended) return
    if (!this.stopStream || this.audio.paused) return this.restart(playing)
    const position = positionAt(playing, Date.now())
    if (Math.abs(this.audio.currentTime - position) > STREAM_DRIFT_S) this.audio.currentTime = position
  }

  // Turns the picture off, which stops its video at once, so that the stream can be heard right away.
  private pictureOff() {
    if (!this.state.picture) return
    this.pictureSource?.hide()
    const heard = this.state.pictureHeard
    this.update({ picture: false })
    if (heard) this.pictureNotHeard()
  }

  // Whether the stream waits, for its sound or for what's on air next, along with `changes`. It's what's loading, unless
  // the radio is heard from its picture: what's loading is then the picture's (see `attachPicture`).
  private streamWaits(waiting: boolean, changes: Partial<PlayerState> = {}) {
    this.streamWaiting = waiting
    this.update(this.state.pictureHeard ? changes : { ...changes, loading: waiting })
  }

  private update(changes: Partial<PlayerState>) {
    const keys = Object.keys(changes) as (keyof PlayerState)[]
    const before = this.state
    if (!keys.every((key) => Object.is(changes[key], this.state[key]))) {
      this.state = { ...this.state, ...changes }
      for (const listener of this.listeners) listener()
    }
    // What's paused isn't part of the state, so this is done either way.
    this.showInMediaSession()
    // The picture shows what plays, e.g. the next set once the radio cuts to it, or the same set with another video.
    const { picture, playing } = this.state
    if (picture && playing && playing !== before.playing) this.pictureSource?.show(playing, this.state.volume)
  }

  // Shows what plays, or is paused, in the system's media controls.
  private showInMediaSession() {
    const session = this.mediaSession
    if (!session) return
    const { playing } = this.state
    const artist = (playing ?? this.paused)?.track.artist ?? null
    if (artist !== this.mediaSessionArtist) {
      this.mediaSessionArtist = artist
      session.metadata = artist !== null ? new MediaMetadata({ title: artist, artist: 'parking.radio · en ondes' }) : null
    }
    session.playbackState = playing ? 'playing' : this.paused ? 'paused' : 'none'
  }

  private setVolume(volume: Volume) {
    this.update({ volume })
    this.applyVolume()
    this.pictureSource?.setVolume(volume)
    saveVolume(volume)
  }

  // The stream is silent while the radio is heard from its picture: at volume 0, where the browser honours it, rather
  // than muted, since a browser may stop rendering a muted element's sound (as Safari seems to), which then takes a
  // moment to be heard again once unmuted.
  private applyVolume() {
    const { volume, pictureHeard } = this.state
    this.audio.volume = pictureHeard && this.volumeWorks ? 0 : volume.level
    this.audio.muted = isSilent(volume) || (pictureHeard && !this.volumeWorks)
  }

  // Asks the server what's on air, and plays what it says (see `follow`), then asks again later (see `askLater`).
  private loadRadio = async () => {
    clearTimeout(this.refreshTimer)
    this.due = false
    const asked = ++this.asks
    const answer = await askOnAir()
    // An answer to an earlier request than the last one is out of date.
    if (this.connected && asked === this.asks) this.follow(answer)
  }

  // What's on air takes over right away: the radio, if it plays or is about to, cuts to it. When the server can't say,
  // the radio goes on with what it last said until that set ends by the browser's clock.
  private follow(answer: OnAirAnswer) {
    const now = Date.now()
    this.answeredAt = now
    const { radio, playing, loading } = this.state
    const known = radio.kind === 'on-air' && untilEnd(radio.onAir, now) > 0 ? radio.onAir : null
    const onAir = answer.ok ? answer.onAir : known
    this.update({ radio: onAir ? { kind: 'on-air', onAir } : { kind: 'off-air' } })
    this.askLater()
    if (!onAir) {
      // Unless the server can't say, and a set still plays, e.g. because the browser's clock is behind.
      if (answer.ok || !(playing && this.stopStream)) this.stop()
      return
    }
    // Kept ready, so that pressing play can start it right away, which some browsers require (see `playStream`).
    void this.fetchStream(onAir.track.id)
    // Paused or stopped: playing again plays what's on air by then.
    if (!playing && !loading) return
    if (sameSet(playing, onAir)) {
      // What's shown of it is updated, e.g. a performer's new name, and its sound goes on, unless it has ended.
      if (!this.ended) this.update({ playing: onAir })
      return
    }
    // The server hasn't moved along yet: it's asked again later.
    if (sameSet(this.ended, onAir) || untilEnd(onAir, now) === 0) return
    this.restart(onAir)
  }

  // Plays `onAir` from where the radio is, in place of what plays, and of what was under way to play it.
  private restart(onAir: OnAir) {
    this.run += 1
    this.retries = 0
    this.stopPlaying()
    this.playOnAir(onAir)
  }

  // Asks the server what's on air every ASK_EVERY_MS, and shortly after the set on air ends, or `soon` (in milliseconds),
  // but never sooner than MIN_ASK_MS after its last answer. While the tab is hidden and the radio doesn't play, it waits
  // until the tab is shown again, or the radio is played.
  private askLater(soon = Infinity) {
    clearTimeout(this.refreshTimer)
    const now = Date.now()
    const { radio } = this.state
    const ends = radio.kind === 'on-air' ? untilEnd(radio.onAir, now) + NEXT_TRACK_DELAY_MS : Infinity
    const delay = Math.max(Math.min(ASK_EVERY_MS, ends, soon), this.answeredAt + MIN_ASK_MS - now)
    this.refreshTimer = setTimeout(() => {
      const idle = !this.state.playing && !this.state.loading
      if (document.visibilityState === 'visible' || !idle) void this.loadRadio()
      else this.due = true
    }, delay)
  }

  // Timers can be held back in a tab that's in the background, and one that's held back runs once the tab is shown, so
  // coming back to it only catches up with one that was due while it was hidden.
  private onVisible = () => {
    if (document.visibilityState === 'visible' && this.due) void this.loadRadio()
  }

  private readyStream(trackId: string): Stream | null {
    const stream = this.streams.get(trackId)
    return stream && Date.parse(stream.expiresAt) - Date.now() > STREAM_MIN_REMAINING_MS ? stream : null
  }

  private fetchStream(trackId: string, fresh = false): Promise<Stream | null> {
    if (!fresh) {
      const ready = this.readyStream(trackId)
      if (ready) return Promise.resolve(ready)
      const pending = this.pendingStreams.get(trackId)
      if (pending) return pending
    }
    const request = askStream(trackId).then((stream) => {
      // A fresh request may have been sent in the meantime: only the last one counts.
      if (this.pendingStreams.get(trackId) !== request) return stream
      this.pendingStreams.delete(trackId)
      if (stream) this.streams.set(trackId, stream)
      return stream
    })
    this.pendingStreams.set(trackId, request)
    return request
  }

  // Plays the radio, where it's at by then. The paused track picks up where the radio is at in it, if it's still on air.
  private play = () => {
    if (this.state.playing) return
    this.run += 1
    const { paused } = this
    this.paused = null
    const { radio } = this.state
    // What the page knows may be out of date, e.g. after the computer slept: the server is then asked again first.
    if (radio.kind === 'on-air' && untilEnd(radio.onAir, Date.now()) > 0) {
      const { onAir } = radio
      // The server is asked too when it was due to be while the tab was hidden: what it says then takes over (see
      // `follow`).
      if (this.due) void this.loadRadio()
      if (this.stopStream && sameSet(paused, onAir)) return this.resume(onAir)
      this.stopPlaying()
      return this.playOnAir(onAir)
    }
    this.stopPlaying()
    // The paused track only counts as the one that ended if it did: the page may only think the radio is off air.
    this.playNext(paused && untilEnd(paused, Date.now()) === 0 ? paused : null)
  }

  // Plays the paused track again, as it's on air now. An element the system already played again only has to catch up
  // with the radio.
  private resume(onAir: OnAir) {
    this.streamWaits(this.audio.paused, { playing: onAir })
    resumeStream(this.audio, positionAt(onAir, Date.now()), this.stop)
  }

  private stop = () => {
    this.run += 1
    this.retries = 0
    this.paused = null
    this.ended = null
    this.stopPlaying()
    this.update({ playing: null, loading: false })
    this.pictureOff()
  }

  private stopPlaying() {
    this.stopStream?.()
    this.stopStream = null
  }

  // Plays what's on air next, once the server says what it is: it's asked as it would be anyway, and its answer plays it
  // (see `follow`). `ended` is the track that was playing, or paused, if any.
  private playNext(ended: OnAir | null) {
    this.ended = ended
    this.streamWaits(true)
    this.askLater(0)
  }

  // Plays `onAir`'s track, once its stream is known.
  private playOnAir(onAir: OnAir) {
    this.ended = null
    const ready = this.readyStream(onAir.track.id)
    if (ready) return this.playFrom(onAir, ready)
    this.streamWaits(true, { playing: onAir })
    this.playWhenFetched(onAir, false)
  }

  // Plays `onAir`'s track once its stream has been asked for (again, if `fresh`), unless the radio was played or stopped,
  // or another track started playing, in the meantime.
  private playWhenFetched(onAir: OnAir, fresh: boolean) {
    const run = this.run
    void this.fetchStream(onAir.track.id, fresh).then((stream) => {
      if (run !== this.run || !sameSet(this.state.playing, onAir)) return
      if (stream) this.playFrom(onAir, stream)
      // A stream that was asked for again counts as another try.
      else if (fresh) this.recover(onAir)
      else this.streamFailed()
    })
  }

  // The stream can't be played. That stops the radio, unless it's heard from its picture: it's then dropped, and asked for
  // again once it's to be heard (see `pictureNotHeard`).
  private streamFailed = () => {
    if (!this.state.pictureHeard) return this.stop()
    this.retries = 0
    this.stopPlaying()
  }

  // Plays `onAir`'s track from `stream`, from where the radio is at in it by the time the stream has loaded.
  private playFrom(onAir: OnAir, stream: Stream) {
    this.stopPlaying()
    // As it's shown now, e.g. with a performer's new name, when it's asked for again.
    const { playing } = this.state
    this.streamWaits(true, { playing: playing && sameSet(playing, onAir) ? playing : onAir })
    this.stopStream = playStream(this.audio, stream.url, () => positionAt(onAir, Date.now()), {
      // The stream is dropped right away, so that it isn't paused, or played again, while it doesn't work.
      onError: () => {
        this.stopPlaying()
        this.recover(onAir)
      },
      onBlocked: this.streamFailed,
    })
  }

  // A stream that stopped working is asked for again, and picks up where the radio is at by then.
  private recover(onAir: OnAir) {
    if (!sameSet(this.state.playing, onAir)) return
    if (this.retries >= MAX_STREAM_RETRIES) return this.streamFailed()
    this.retries += 1
    this.playWhenFetched(onAir, true)
  }

  // A track that ends is followed by whatever is on air by then.
  private onEnded = () => {
    if (!this.state.playing) return
    this.stopPlaying()
    this.playNext(this.state.playing)
  }
}
