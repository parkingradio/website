import { playStream, preloadHls, resumeStream } from './hls'
import { positionAt, sameSet, untilEnd } from './radio'
import type { OnAir, RadioState } from './radio'
import type { OnAirAnswer, RadioSource, Stream } from './sources'
import { isSilent, loadVolume, saveVolume, toggledMute } from './volume'
import type { Volume } from './volume'

// While the radio is off air, the playlist is asked for again this often, so that it comes back on its own.
const OFF_AIR_RETRY_MS = 60 * 1000
// What's on air next is asked for a little after the track on air ends, so that the server has moved along by then.
const NEXT_TRACK_DELAY_MS = 1000
// The rotation of sets is asked for this often, so that a change gets to the page within that time, but never sooner
// than MIN_ASK_MS after the last answer, so that a browser whose clock is ahead doesn't ask again and again.
const ASK_EVERY_MS = 30 * 1000
const MIN_ASK_MS = 10 * 1000
// A stream's URL is only used while it has at least this long before it expires, since its playlist has to be loaded
// by then (see `GET /api/radio/tracks/:id/stream` in docs/design/server/radio.md). It's longer than ASK_EVERY_MS, so
// that the stream of the set on air of the rotation of sets, which is asked for with each answer, is always ready.
const STREAM_MIN_REMAINING_MS = 60 * 1000
// How many times in a row a stream that stops working is asked for again, e.g. because its URL expired, before the
// player gives up and stops.
const MAX_STREAM_RETRIES = 2

export type PlayerState = {
  radio: RadioState
  // What's playing, or null when nothing is. It can differ from what's on air: on the playlist, a track that's playing
  // goes on until it ends, even if what's on air changed in the meantime (see docs/design/server/radio.md).
  playing: OnAir | null
  // Whether what's playing is waiting for its sound to arrive.
  loading: boolean
  volume: Volume
}

/**
 * Plays the radio, "en ondes": what's on air, from where it's at, like every other listener, on the playlist or the
 * rotation of sets (see docs/design/client/player.md). It knows nothing of React: PlayerProvider (player.tsx) shows its
 * state, which it hands out through `subscribe` and `getState`, and calls its methods.
 */
export class RadioPlayer {
  private state: PlayerState = { radio: { kind: 'loading' }, playing: null, loading: false, volume: loadVolume() }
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
  private source: RadioSource | null = null
  // On the rotation of sets: how many times the server was asked, so that only the last answer counts, when it last
  // answered, whether it was due to be asked while the tab was hidden (see `askLater`), and the set whose stream ended
  // while the server still said it was on air, if any, which isn't played again.
  private asks = 0
  private answeredAt = -Infinity
  private due = false
  private ended: OnAir | null = null

  // Stream URLs, by set id, and the requests for them under way. A stream is asked for as soon as its track is on
  // air, so that pressing play can start it right away, which some browsers require (see `playStream`).
  private readonly streams = new Map<string, Stream>()
  private readonly pendingStreams = new Map<string, Promise<Stream | null>>()

  private readonly audio: HTMLAudioElement
  // The system's media controls (e.g. media keys, AirPods, the lock screen), where the browser has them, and the artist
  // they show.
  private readonly mediaSession = 'mediaSession' in navigator ? navigator.mediaSession : null
  private mediaSessionArtist: string | null = null

  constructor(audio: HTMLAudioElement = new Audio()) {
    this.audio = audio
    audio.preload = 'none'
    audio.addEventListener('playing', () => {
      this.retries = 0
      this.update({ loading: false })
    })
    audio.addEventListener('waiting', () => this.update({ loading: true }))
    audio.addEventListener('ended', this.onEnded)
    // Something other than the player paused it, e.g. AirPods taken out. The player's own pauses and stops have nothing
    // playing, or no stream, by then, and a pause left over from a stream that was replaced arrives once the new one plays.
    audio.addEventListener('pause', () => {
      if (this.state.playing && this.stopStream && audio.paused && !audio.ended) this.pause()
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

  /** Starts following what's on air on `source`. Returns a function that stops following it, and stops playing. */
  connect = (source: RadioSource): (() => void) => {
    this.connected = true
    this.source = source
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
  }

  setLevel = (level: number) => this.setVolume({ level, muted: false })

  toggleMute = () => this.setVolume(toggledMute(this.state.volume))

  private update(changes: Partial<PlayerState>) {
    const keys = Object.keys(changes) as (keyof PlayerState)[]
    if (!keys.every((key) => Object.is(changes[key], this.state[key]))) {
      this.state = { ...this.state, ...changes }
      for (const listener of this.listeners) listener()
    }
    // What's paused isn't part of the state, so this is done either way.
    this.showInMediaSession()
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
    saveVolume(volume)
  }

  private applyVolume() {
    this.audio.volume = this.state.volume.level
    this.audio.muted = isSilent(this.state.volume)
  }

  // Asks the server what's on air, and asks again when that set ends, or, on the rotation of sets, regularly. Resolves to
  // what's on air on the playlist, or null when it's off air. On the rotation of sets, `follow` plays what it says, and it
  // resolves to null.
  private loadRadio = async (): Promise<OnAir | null> => {
    clearTimeout(this.refreshTimer)
    this.due = false
    const source = this.source!
    const asked = ++this.asks
    const answer = await source.onAir()
    if (!this.connected) return null
    if (source.follows) {
      // An answer to an earlier request than the last one is out of date.
      if (asked === this.asks) this.follow(answer)
      return null
    }
    // Another request may have been answered in the meantime: only the last one keeps a timer.
    clearTimeout(this.refreshTimer)
    // The playlist is never off air when the server can say what's on air.
    if (!answer.ok || !answer.onAir) {
      this.update({ radio: { kind: 'off-air' } })
      this.refreshTimer = setTimeout(this.loadRadio, OFF_AIR_RETRY_MS)
      return null
    }
    const { onAir } = answer
    this.update({ radio: { kind: 'on-air', onAir } })
    void this.fetchStream(onAir.track.id)
    this.refreshTimer = setTimeout(this.loadRadio, untilEnd(onAir, Date.now()) + NEXT_TRACK_DELAY_MS)
    return onAir
  }

  // On the rotation of sets, what's on air takes over right away: the radio, if it plays or is about to, cuts to it.
  // When the server can't say, the radio goes on with what it last said until that set ends by the browser's clock.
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
    this.run += 1
    this.retries = 0
    this.stopPlaying()
    this.playOnAir(onAir)
  }

  // On the rotation of sets, asks the server what's on air every ASK_EVERY_MS, and shortly after the set on air ends, or
  // `soon` (in milliseconds), but never sooner than MIN_ASK_MS after its last answer. While the tab is hidden and the
  // radio doesn't play, it waits until the tab is shown again, or the radio is played.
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

  // Timers can be held back in a tab that's in the background, so coming back to it catches up. On the rotation of sets,
  // a timer that's held back runs once the tab is shown, so only one that was due while it was hidden is caught up with.
  private onVisible = () => {
    if (document.visibilityState !== 'visible') return
    const { radio } = this.state
    const stale = this.source?.follows ? this.due : radio.kind !== 'on-air' || untilEnd(radio.onAir, Date.now()) === 0
    if (stale) void this.loadRadio()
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
    const request = this.source!.stream(trackId).then((stream) => {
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
      // On the rotation of sets, the server is asked too when it was due to be while the tab was hidden: what it says
      // then takes over (see `follow`).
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
    this.update({ playing: onAir, loading: this.audio.paused })
    resumeStream(this.audio, positionAt(onAir, Date.now()), this.stop)
  }

  private stop = () => {
    this.run += 1
    this.retries = 0
    this.paused = null
    this.ended = null
    this.stopPlaying()
    this.update({ playing: null, loading: false })
  }

  private stopPlaying() {
    this.stopStream?.()
    this.stopStream = null
  }

  // Plays what's on air next, once the server says what it is. `ended` is the track that was playing, or paused, if any.
  // On the rotation of sets, the server is asked as it would be anyway, and its answer plays it (see `follow`).
  private playNext(ended: OnAir | null) {
    if (!this.source!.follows) return this.playWhatsOnAir(ended)
    this.ended = ended
    this.update({ loading: true })
    this.askLater(0)
  }

  // Asks the server what's on air on the playlist, then plays it. `ended` is the track that was playing, or paused, if
  // any.
  private playWhatsOnAir = (ended: OnAir | null) => {
    const run = this.run
    this.update({ loading: true })
    void this.loadRadio().then((onAir) => {
      if (run !== this.run) return
      if (!onAir) return this.stop()
      // The server may not have moved along yet, e.g. when the stream ended a little early: it's asked again once the
      // track that just ended is over.
      if (sameSet(onAir, ended)) {
        setTimeout(() => {
          if (run === this.run) this.playWhatsOnAir(ended)
        }, untilEnd(onAir, Date.now()) + NEXT_TRACK_DELAY_MS)
        return
      }
      this.playOnAir(onAir)
    })
  }

  // Plays `onAir`'s track, once its stream is known.
  private playOnAir(onAir: OnAir) {
    this.ended = null
    const ready = this.readyStream(onAir.track.id)
    if (ready) return this.playFrom(onAir, ready)
    this.update({ playing: onAir, loading: true })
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
      else this.stop()
    })
  }

  // Plays `onAir`'s track from `stream`, from where the radio is at in it by the time the stream has loaded.
  private playFrom(onAir: OnAir, stream: Stream) {
    this.stopPlaying()
    // As it's shown now, e.g. with a performer's new name, when it's asked for again.
    const { playing } = this.state
    this.update({ playing: playing && sameSet(playing, onAir) ? playing : onAir, loading: true })
    this.stopStream = playStream(this.audio, stream.url, () => positionAt(onAir, Date.now()), {
      // The stream is dropped right away, so that it isn't paused, or played again, while it doesn't work.
      onError: () => {
        this.stopPlaying()
        this.recover(onAir)
      },
      onBlocked: this.stop,
    })
  }

  // A stream that stopped working is asked for again, and picks up where the radio is at by then.
  private recover(onAir: OnAir) {
    if (!sameSet(this.state.playing, onAir)) return
    if (this.retries >= MAX_STREAM_RETRIES) return this.stop()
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
