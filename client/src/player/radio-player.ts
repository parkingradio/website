import { api } from '../api/client'
import { ArchivePlayback } from './archive-playback'
import type { ArchiveHost, ArchiveState, ArchivedSet, FetchedStream, Stream } from './archive-playback'
import type { ArchiveVideoSource } from './archive-video'
import { playStream, preloadHls, resumeStream } from './hls'
import { described, isLive, onAirLive, onAirRotation, positionAt, sameLive, sameSet, untilEnd } from './radio'
import type { Live, OnAir, Programme, RadioState } from './radio'
import type { PictureHandle, PictureSource } from './picture'
import { isSilent, loadVolume, saveVolume, toggledMute } from './volume'
import type { Volume } from './volume'

// What's on air next is asked for a little after the set on air ends, so that the server has moved along by then.
const NEXT_TRACK_DELAY_MS = 1000
// What's on air is asked for this often, so that a change gets to the page within that time, but never sooner than
// MIN_ASK_MS after the last answer, so that a browser whose clock is ahead doesn't ask again and again.
const ASK_EVERY_MS = 30 * 1000
const MIN_ASK_MS = 10 * 1000
// What comes next on the rotation is asked for this many hours ahead (see "Asking what's on air" in
// docs/design/client/player.md).
const UPCOMING_HOURS = 24
// A stream's URL is only used while it has at least this long before it expires, since its HLS playlist has to be loaded
// by then (see `GET /api/sets/:id/stream` in docs/design/server/events.md). It's longer than ASK_EVERY_MS, so that
// the stream of the set on air, which is asked for with each answer, is always ready.
const STREAM_MIN_REMAINING_MS = 60 * 1000
// A stream that stops working is only asked for again right away this often, so that one that keeps starting, then
// failing, isn't asked for again and again.
const RETRY_AT_ONCE_EVERY_MS = 30 * 1000
// How long the radio plays without being heard before it stops (see "Waiting" in docs/design/client/player.md).
const MAX_SILENCE_MS = 4 * 60 * 60 * 1000

// What the server says is on air: the live, if any, and the rotation from its set on air, which goes on during a live, with
// what comes next within UPCOMING_HOURS, empty when it's off air. Not ok when it can't say.
type OnAirAnswer = { ok: true; live: Live | null; rotation: OnAir[] } | { ok: false }

async function askOnAir(): Promise<OnAirAnswer> {
  const result = await api.GET('/api/on-air', { params: { query: { hours: UPCOMING_HOURS } } })
  return result.ok ? { ok: true, live: result.live && onAirLive(result.live), rotation: onAirRotation(result) } : { ok: false }
}

// Or why it can't be had: the server says the set can't be played at all, with 404, or else it can't right now.
async function askStream(id: string): Promise<FetchedStream> {
  const result = await api.GET('/api/sets/{id}/stream', { params: { path: { id } } })
  return result.ok ? result : 'status' in result && result.status === 404 ? 'unplayable' : 'unavailable'
}

export type PlayerState = {
  radio: RadioState
  // The rotation, as the server last said, from its set on air, even during a live, since it goes on underneath, then
  // what comes next within the next UPCOMING_HOURS, or empty when it's off air, or until the server has said. While
  // `radio` is on air, its set is the first of these.
  rotation: OnAir[]
  // What's playing, a set or the live, or null when nothing is. It can differ from what's on air for a moment, e.g. while
  // the server hasn't moved along yet once the set that's playing ends.
  playing: Programme | null
  // Whether what's playing is loading its sound.
  loading: boolean
  // Whether the radio waits: it plays a set that can't be heard, since something failed, and tries again each time it asks
  // what's on air (see "Waiting" in docs/design/client/player.md).
  waiting: boolean
  volume: Volume
  // Whether the radio's picture is on, which it only is while the radio plays, or is about to, and whether the radio is
  // heard from it, in which case its stream doesn't play (see "Invariants" in docs/design/client/player.md).
  picture: boolean
  pictureHeard: boolean
  // The set from Archives the player holds, in place of the radio, if any (see `playArchive`), and the sets the server
  // said can't be played at all, which can't be played again until the page is reloaded.
  archive: ArchiveState | null
  unplayable: ReadonlySet<string>
}

/** What the player shows: what's playing, or else what's on air. Null while the radio is off air and nothing plays. */
export function shown({ playing, radio }: PlayerState): Programme | null {
  return playing ?? (radio.kind === 'on-air' ? radio.onAir : radio.kind === 'live' ? radio.live : null)
}

/**
 * Plays the radio: what's on air, from where it's at, like every other listener, or the live, from the radio's picture
 * (see docs/design/client/player.md). It knows nothing of React: PlayerProvider (player.tsx) shows its
 * state, which it hands out through `subscribe` and `getState`, and calls its methods.
 */
export class RadioPlayer {
  private state: PlayerState = {
    radio: { kind: 'loading' },
    rotation: [],
    playing: null,
    loading: false,
    waiting: false,
    volume: loadVolume(),
    picture: false,
    pictureHeard: false,
    archive: null,
    unplayable: new Set(),
  }
  private readonly listeners = new Set<() => void>()

  // The set from Archives the player holds, if any, which plays on the same audio element as the radio. While it's held,
  // the radio is stopped: nothing plays (`playing` is null, and `loading` false), the picture is off, nothing is paused,
  // and the radio has no stream, so that what the audio element says is left to the set (see the listeners below), and
  // the radio's own stops, e.g. as the server says it's off air, don't touch it. Only playing the radio drops it (see
  // `dropArchive`). Its position, which changes much more often than the rest, is given apart (see `subscribePosition`).
  private archive: ArchivePlayback | null = null
  private readonly positionListeners = new Set<() => void>()

  // Goes up each time the visitor plays, pauses or stops the radio: what was under way for an earlier time is dropped,
  // so that e.g. pausing and playing again while the player waits for the server doesn't start two streams.
  private run = 0
  // Stops the stream that's playing, or paused, if any.
  private stopStream: (() => void) | null = null
  // The track that's paused, if any. Its stream stays loaded, so that the system can play it again, e.g. when AirPods
  // are put back in (see `play`).
  private paused: OnAir | null = null
  // When a stream that stopped working was last asked for again right away (see RETRY_AT_ONCE_EVERY_MS).
  private retriedAt = -Infinity
  // Since when the radio plays without being heard, whether it waits or only loads its sound, or null while it's heard,
  // doesn't play, or plays from its picture (see MAX_SILENCE_MS).
  private silentSince: number | null = null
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
  private readonly pendingStreams = new Map<string, Promise<FetchedStream>>()

  private readonly audio: HTMLAudioElement
  // The system's media controls (e.g. media keys, AirPods, the lock screen), where the browser has them, and the name
  // they show: the set's artist, or the live's title.
  private readonly mediaSession = 'mediaSession' in navigator ? navigator.mediaSession : null
  private mediaSessionName: string | null = null
  // The radio's picture, once it's attached (see `attachPicture`).
  private pictureSource: PictureSource | null = null
  // What plays the videos of the sets from Archives, once it's attached (see `attachArchiveVideo`).
  private archiveVideoSource: ArchiveVideoSource | null = null
  // The live that the home page can start muted as it loads (see `startMuted`): the one on air in the server's first
  // answer, or null when there was none, or once it can no longer start so. Undefined until that answer.
  private mutedStartLive: Live | null | undefined = undefined
  // While the live that started muted plays without the sound having been turned on since, the volume it had before,
  // which the browser still remembers.
  private unmutedVolume: Volume | null = null

  constructor(audio: HTMLAudioElement = new Audio()) {
    this.audio = audio
    audio.preload = 'none'
    // Browsers can say that it plays as it moves to where the radio is: Chrome does before it has any sound, and says so
    // again once it has, while Safari, once it's played again after a pause, then only says that it has moved.
    audio.addEventListener('playing', () => {
      if (!audio.seeking) this.heard()
    })
    audio.addEventListener('seeked', () => {
      if (!audio.paused && audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) this.heard()
    })
    audio.addEventListener('waiting', () => {
      if (this.stopStream) this.update({ loading: true })
    })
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

  // The radio's stream is heard. Only the one that plays counts, not one that was stopped, e.g. as the radio's picture took
  // over.
  private heard() {
    if (!this.stopStream) return
    this.update({ loading: false })
    // The browser may have given the system's controls to YouTube's player while the radio was heard from its picture:
    // they're taken back.
    this.showInMediaSession(true)
    this.pictureSource?.release()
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
    this.mediaSession?.setActionHandler('play', this.systemPlay)
    this.mediaSession?.setActionHandler('pause', this.systemPause)
    return () => {
      this.connected = false
      clearTimeout(this.refreshTimer)
      document.removeEventListener('visibilitychange', this.onVisible)
      this.dropArchive()
      this.mediaSession?.setActionHandler('play', null)
      this.mediaSession?.setActionHandler('pause', null)
      this.stop()
    }
  }

  // The system's controls play and pause the set from Archives while the player holds one, and otherwise the radio.
  private systemPlay = () => {
    if (this.archive) this.archive.play()
    else this.play()
  }

  private systemPause = () => {
    if (this.archive) this.archive.pause()
    else this.pause()
  }

  /**
   * Plays `set` from Archives on its own, from its start, in place of the radio, which stops, or of the set from Archives
   * the player held, or plays or pauses it if it's the one the player holds (see "A set from Archives" in
   * docs/design/client/player.md). It's called in answer to a click, which the audio element is readied in, since the set's
   * stream is only asked for then.
   */
  playArchive = (set: ArchivedSet) => {
    if (this.archive?.set.id === set.id) this.archive.toggle()
    else this.holdArchive(set, false).play()
  }

  /**
   * Plays `set` from Archives with its video, which opens, from its start, or from its position if it's the one the player
   * holds, or plays or pauses it if its video is already open (see "The video of a set from Archives" in
   * docs/design/client/player.md). It's called in answer to a click, which iPhones require to start the video.
   */
  playArchiveVideo = (set: ArchivedSet) => {
    const archive = this.archive?.set.id === set.id ? this.archive : this.holdArchive(set, true)
    archive.toggleVideo()
  }

  /** Closes the video of the set from Archives the player holds, which is paused. */
  closeArchiveVideo = () => this.archive?.closeVideo()

  /** Has YouTube's player ready for the videos of the sets from Archives, once a page shows sets that have one. */
  prepareArchiveVideos = () => this.archiveVideoSource?.prepare()

  /**
   * Plays the videos of the sets from Archives through `source`, the YouTube player that every page shares, until the
   * returned function is called, e.g. when the site goes away.
   */
  attachArchiveVideo = (source: ArchiveVideoSource): (() => void) => {
    this.archiveVideoSource = source
    source.setVolume(this.state.volume)
    return () => {
      this.archiveVideoSource = null
    }
  }

  // Holds `set` from Archives in place of what the player played. If its video is about to open (`withVideo`), it opens in
  // place of the one that's open, if any.
  private holdArchive(set: ArchivedSet, withVideo: boolean): ArchivePlayback {
    this.mutedStartLive = null
    this.stop()
    this.archive?.drop(withVideo)
    const failure = this.state.unplayable.has(set.id) ? 'unplayable' : null
    const archive = new ArchivePlayback(set, this.archiveHost(), failure)
    this.archive = archive
    this.setSeekHandlers(true)
    this.archiveChanged()
    this.showInMediaSession(true)
    return archive
  }

  /** Plays or pauses the set from Archives the player holds. */
  toggleArchive = () => this.archive?.toggle()

  /** Moves the set from Archives the player holds to `seconds` from its start. */
  seek = (seconds: number) => {
    this.archive?.seek(seconds)
    this.showPosition()
  }

  /** Where the set from Archives the player holds is, in seconds from its start, and a way to follow it. */
  getPosition = (): number => this.archive?.getPosition() ?? 0

  subscribePosition = (listener: () => void): (() => void) => {
    this.positionListeners.add(listener)
    return () => this.positionListeners.delete(listener)
  }

  private archiveHost(): ArchiveHost {
    return {
      audio: this.audio,
      videoSource: () => this.archiveVideoSource,
      fetchStream: async (id, fresh) => {
        const stream = await this.fetchStream(id, fresh)
        if (stream === 'unplayable') this.update({ unplayable: new Set([...this.state.unplayable, id]) })
        return stream
      },
      changed: () => this.archiveChanged(),
      moved: () => {
        for (const listener of this.positionListeners) listener()
      },
      // As once the radio's stream plays, after its picture.
      heard: () => {
        this.showInMediaSession(true)
        this.archiveVideoSource?.release()
      },
      volumeChanged: (volume) => this.changeVolume(volume),
    }
  }

  // What the player shows of the set from Archives it holds changed, e.g. it ended, or it can't be played.
  private archiveChanged() {
    this.update({ archive: this.archive?.state ?? null })
    this.showPosition()
  }

  // The radio is played: the set from Archives the player held, if any, is dropped.
  private dropArchive() {
    const { archive } = this
    if (!archive) return
    this.archive = null
    archive.drop()
    this.setSeekHandlers(false)
    this.mediaSession?.setPositionState?.()
    this.update({ archive: null })
  }

  // The system's controls move through the set from Archives the player holds, where they can, and not through the radio.
  private setSeekHandlers(on: boolean) {
    const session = this.mediaSession
    if (!session) return
    const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
      ['seekto', ({ seekTime }) => seekTime !== undefined && this.seek(seekTime)],
      ['seekbackward', ({ seekOffset }) => this.seek(this.getPosition() - (seekOffset ?? 10))],
      ['seekforward', ({ seekOffset }) => this.seek(this.getPosition() + (seekOffset ?? 10))],
    ]
    for (const [action, handler] of handlers) {
      try {
        session.setActionHandler(action, on ? handler : null)
      } catch {
        // A browser that doesn't have this action.
      }
    }
  }

  // Shows where the set from Archives is in the system's controls, where they can, once its length is known: as it
  // changes, or it's moved, since they follow it on their own while it plays.
  private showPosition() {
    const duration = this.state.archive?.durationS
    if (!duration || !this.mediaSession?.setPositionState) return
    this.mediaSession.setPositionState({ duration, position: Math.min(this.getPosition(), duration), playbackRate: 1 })
  }

  /** Plays the radio, where it's at, or pauses it. */
  toggleRadio = () => {
    if (this.state.playing) this.pause()
    else this.play()
  }

  /**
   * Pauses the radio, e.g. when something else on the page starts playing, and keeps its stream, so that the system can
   * play it again (see `paused`). While there's no stream, e.g. while it's asked for, or while the radio is heard from
   * its picture, it's stopped instead, and so is a radio that's waiting for the server to say what to play.
   */
  pause = () => {
    const { playing } = this.state
    if (!playing && !this.state.loading) return
    if (!playing || isLive(playing) || !this.stopStream) return this.stop()
    this.run += 1
    this.paused = playing
    this.update({ playing: null, loading: false })
    this.audio.pause()
    // The picture is only on while the radio plays, or is about to.
    this.stopPicture()
  }

  setLevel = (level: number) => this.changeVolume({ level, muted: false })

  toggleMute = () => this.changeVolume(toggledMute(this.state.volume))

  /**
   * Starts the live on its own, muted, as the home page loads during it, from the picture, which shows first, as when a
   * live takes over without a click (see "Stopped or paused" in docs/design/client/player.md). It does nothing unless the
   * live is the one on air in the server's first answer, and still is, nothing plays, and the live is ready in YouTube's
   * player (see `PictureSource.ready`). Once it has started, it never starts so again, nor once the visitor has played
   * the radio, or left the page (see `forgoMutedStart`).
   */
  startMuted = () => {
    const source = this.pictureSource
    const live = this.mutedStartLive
    const { radio, playing, loading, volume } = this.state
    if (!source || !live || this.archive || playing || loading || radio.kind !== 'live' || !sameLive(radio.live, live) || !source.ready(radio.live)) return
    this.mutedStartLive = null
    this.unmutedVolume = volume
    this.setVolume({ ...volume, muted: true })
    this.run += 1
    this.startLive(source, radio.live)
  }

  /** The live can no longer start muted as the home page loads, e.g. once the visitor has gone to another page. */
  forgoMutedStart = () => {
    this.mutedStartLive = null
  }

  /**
   * Shows the radio's picture through `source`, the YouTube player that every page shares, until the returned handle's
   * `detach` is called, e.g. when the site goes away, which turns it off. The source tells the player what happens to the
   * picture through the handle (see "Transitions" in docs/design/client/player.md).
   */
  attachPicture = (source: PictureSource): PictureHandle => {
    this.pictureSource = source
    const attached = () => this.pictureSource === source
    return {
      heard: (heard) => {
        if (!attached() || !this.state.picture || heard === this.state.pictureHeard) return
        if (heard) this.pictureHeard()
        else this.streamHeard()
      },
      loading: (loading) => {
        if (attached() && this.state.pictureHeard) this.update({ loading })
      },
      paused: () => {
        if (!attached() || !this.state.picture) return
        const live = isLive(this.state.playing)
        this.pause()
        // The live's video may have stopped because the live ended, which the server says.
        if (live) this.askLater(0)
      },
      off: () => {
        if (attached()) this.pictureOff()
      },
      detach: () => {
        if (!attached()) return
        this.pictureOff()
        this.pictureSource = null
      },
    }
  }

  /**
   * Turns the radio's picture on, in answer to a click on its cover, and plays the radio from its video, where the radio
   * is, in place of its stream. Everything that starts the video is done right away, before anything else can run, since
   * iPhones only start a video with its sound in answer to a click. It does nothing unless the video can start at once
   * (see `PictureSource.ready`), e.g. once its set has ended by the clock. A set whose stream ended before that plays
   * on from its video.
   */
  showPicture = () => {
    this.mutedStartLive = null
    const source = this.pictureSource
    const onAir = shown(this.state)
    if (!source || this.state.picture || !onAir || !source.ready(onAir)) return
    this.dropArchive()
    this.run += 1
    this.paused = null
    this.ended = null
    // Its stream can be played later, e.g. once the page is hidden (see `pictureOff`).
    this.readyAudio()
    source.play(onAir, this.state.volume)
    this.update({ picture: true, pictureHeard: true, playing: onAir, loading: true })
    if (this.due) void this.loadRadio()
  }

  // The radio is heard from its picture from now on, rather than from its stream, which stops.
  private pictureHeard() {
    this.run += 1
    this.stopPlaying()
    this.update({ pictureHeard: true, loading: true })
  }

  // The radio is heard from its stream again, from where the radio is, unless the set has ended: it then waits for the
  // server to say what's on air next (see `playNext`). A live, which has no stream, stops.
  private streamHeard() {
    this.update({ pictureHeard: false })
    const { playing } = this.state
    if (!playing) return
    if (isLive(playing)) return this.stop()
    if (this.ended || untilEnd(playing, Date.now()) === 0) return this.playNext(this.ended ?? playing)
    this.restart(playing)
  }

  // The picture turned itself off: the radio goes on from its stream.
  private pictureOff() {
    if (!this.state.picture) return
    const heard = this.state.pictureHeard
    this.update({ picture: false })
    if (heard) this.streamHeard()
  }

  // Turns the radio's picture off as the radio is paused or stopped, which stops its video at once.
  private stopPicture() {
    this.pictureSource?.release()
    if (!this.state.picture) return
    this.pictureSource?.hide()
    this.update({ picture: false, pictureHeard: false })
  }

  private update(changes: Partial<PlayerState>) {
    const keys = Object.keys(changes) as (keyof PlayerState)[]
    const before = this.state
    if (!keys.every((key) => Object.is(changes[key], this.state[key]))) {
      const state = { ...this.state, ...changes }
      const silent = state.loading && !state.pictureHeard
      // Only a set that plays from its stream is waited for, until it's heard.
      if (!silent || !state.playing) state.waiting = false
      this.silentSince = silent ? (this.silentSince ?? Date.now()) : null
      this.state = state
      for (const listener of this.listeners) listener()
    }
    // What's paused isn't part of the state, so this is done either way.
    this.showInMediaSession()
    // The picture shows what plays, e.g. the next set once the radio cuts to it, or the same set with another video.
    const { picture, playing } = this.state
    if (picture && playing && playing !== before.playing) this.pictureSource?.show(playing, this.state.volume)
  }

  // Shows what plays, or is paused, in the system's media controls, again if `again`, even when they already show it.
  private showInMediaSession(again = false) {
    const session = this.mediaSession
    if (!session) return
    const { playing, archive } = this.state
    const shown = playing ?? this.paused
    const { name, label } = archive ? { name: archive.set.artist, label: 'archives' } : shown ? described(shown) : { name: null, label: null }
    if (again || name !== this.mediaSessionName) {
      this.mediaSessionName = name
      session.metadata = name !== null ? new MediaMetadata({ title: name, artist: `parking.radio · ${label}` }) : null
    }
    if (archive) session.playbackState = archive.playing ? 'playing' : 'paused'
    else session.playbackState = playing ? 'playing' : this.paused ? 'paused' : 'none'
  }

  // The visitor sets the volume, which the browser remembers, and which turns on the sound of a live that started muted.
  // The set's stream can be played without a click once that live ends.
  private changeVolume(volume: Volume) {
    if (this.unmutedVolume) {
      this.unmutedVolume = null
      this.readyAudio()
    }
    this.setVolume(volume)
    saveVolume(volume)
  }

  // The live that started muted is stopped, which pausing it does, before its sound was turned on: the radio is back at
  // the volume it had before.
  private endMutedStart() {
    const volume = this.unmutedVolume
    if (!volume) return
    this.unmutedVolume = null
    this.setVolume(volume)
  }

  private setVolume(volume: Volume) {
    this.update({ volume })
    this.applyVolume()
    this.pictureSource?.setVolume(volume)
    this.archiveVideoSource?.setVolume(volume)
  }

  private applyVolume() {
    const { volume } = this.state
    this.audio.volume = volume.level
    this.audio.muted = isSilent(volume)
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

  // What's on air takes over right away: the radio, if it plays or is about to, cuts to it. During a live, it's the live
  // (see `followLive`). When the server can't say, the radio goes on with what it last said: the live, or the set until
  // it ends by the browser's clock.
  private follow(answer: OnAirAnswer) {
    this.stopIfSilentTooLong()
    const now = Date.now()
    this.answeredAt = now
    const { radio, playing, loading } = this.state
    const live = answer.ok ? answer.live : radio.kind === 'live' ? radio.live : null
    if (answer.ok && this.mutedStartLive === undefined) this.mutedStartLive = live
    // Without an answer, the rotation goes on as it was last heard until its set on air ends.
    const { rotation: heard } = this.state
    const rotation = answer.ok ? answer.rotation : heard.length > 0 && untilEnd(heard[0], now) > 0 ? heard : []
    if (live) return this.followLive(live, rotation)
    const onAir = rotation[0] ?? null
    this.update({ radio: onAir ? { kind: 'on-air', onAir } : { kind: 'off-air' }, rotation })
    this.askLater()
    if (!onAir) {
      if (answer.ok || !playing) this.stop()
      // The server can't say: the set can still be heard, e.g. because the browser's clock is behind, and otherwise, what
      // comes next is waited for.
      else if (loading) this.wait()
      return
    }
    // Kept ready, so that pressing play can start it right away, which some browsers require (see `playStream`).
    void this.fetchStream(onAir.track.id)
    // Paused or stopped: playing again plays what's on air by then.
    if (!playing && !loading) return
    if (sameSet(playing, onAir)) {
      // What's shown of it is updated, e.g. a performer's new name, and its sound goes on, or is tried again while the
      // radio waits, unless it has ended.
      if (this.ended) return
      this.update({ playing: onAir })
      if (this.state.waiting && untilEnd(onAir, now) > 0) this.restart(onAir)
      return
    }
    // The server hasn't moved along yet: it's asked again later. A live that ended doesn't go on meanwhile.
    if (sameSet(this.ended, onAir) || untilEnd(onAir, now) === 0) {
      if (isLive(playing)) this.stop()
      return
    }
    // A live that started muted stops once it ends, rather than going on with the set on air, muted.
    if (isLive(playing) && this.unmutedVolume) return this.stop()
    this.restart(onAir)
  }

  // The live takes over the radio: if it plays, or is about to, from its stream or its picture, it cuts to the live,
  // without a click (see "Transitions" in docs/design/client/player.md).
  private followLive(live: Live, rotation: OnAir[]) {
    this.update({ radio: { kind: 'live', live }, rotation })
    this.askLater()
    const { playing, loading } = this.state
    // Paused, its stream is dropped, so that the system's controls can't play the rotation again.
    if (!playing && !loading) {
      if (this.paused) this.stop()
      return
    }
    // What's shown of it is updated, e.g. its new title.
    if (sameLive(playing, live)) return this.update({ playing: live })
    this.run += 1
    this.paused = null
    this.ended = null
    this.stopPlaying()
    const source = this.pictureSource
    if (!source) return this.stop()
    // The picture cuts to it (see `update`), from its stream too, while the set's video has nothing to show.
    if (this.state.picture) return this.update({ playing: live, loading: true })
    this.startLive(source, live)
  }

  // Turns the picture on to start `live` without a click: YouTube's player shows first, then plays it.
  private startLive(source: PictureSource, live: Live) {
    source.start(live, this.state.volume)
    this.update({ picture: true, pictureHeard: true, playing: live, loading: true })
  }

  // Plays `onAir` from where the radio is, in place of what plays, and of what was under way to play it.
  private restart(onAir: OnAir) {
    this.run += 1
    this.stopPlaying()
    this.playOnAir(onAir)
  }

  // The radio can't be heard for now: it waits, and tries again with each of the server's answers (see `follow`).
  private wait() {
    this.update({ loading: true, waiting: true })
  }

  private stopIfSilentTooLong() {
    if (this.silentSince !== null && Date.now() - this.silentSince >= MAX_SILENCE_MS) this.stop()
  }

  // Asks the server what's on air every ASK_EVERY_MS, and shortly after the rotation's set on air ends, even during a
  // live, or `soon` (in milliseconds), but never sooner than MIN_ASK_MS after its last answer. While the tab is hidden and
  // the radio doesn't play, it waits until the tab is shown again, or the radio is played.
  private askLater(soon = Infinity) {
    clearTimeout(this.refreshTimer)
    const now = Date.now()
    const [onAir] = this.state.rotation
    const ends = onAir ? untilEnd(onAir, now) + NEXT_TRACK_DELAY_MS : Infinity
    const delay = Math.max(Math.min(ASK_EVERY_MS, ends, soon), this.answeredAt + MIN_ASK_MS - now)
    this.refreshTimer = setTimeout(() => {
      const idle = !this.state.playing && !this.state.loading
      if (document.visibilityState === 'visible' || !idle) void this.loadRadio()
      else this.due = true
    }, delay)
  }

  // Timers can be held back in a tab that's in the background, and one that's held back runs once the tab is shown, so
  // coming back to it only catches up with one that was due while it was hidden, or tries again while the radio waits.
  private onVisible = () => {
    if (document.visibilityState !== 'visible') return
    // Before the server answers, since a stream that was loading as the page was suspended could play by then.
    this.stopIfSilentTooLong()
    if (this.due || this.state.waiting) void this.loadRadio()
  }

  private readyStream(trackId: string): Stream | null {
    const stream = this.streams.get(trackId)
    return stream && Date.parse(stream.expiresAt) - Date.now() > STREAM_MIN_REMAINING_MS ? stream : null
  }

  private fetchStream(trackId: string, fresh = false): Promise<FetchedStream> {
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
      if (typeof stream === 'object') this.streams.set(trackId, stream)
      return stream
    })
    this.pendingStreams.set(trackId, request)
    return request
  }

  /**
   * Plays the radio, where it's at by then, in place of the set from Archives the player held, if any. The paused track
   * picks up where the radio is at in it, if it's still on air.
   */
  play = () => {
    if (this.state.playing) return
    // The live is only heard from the radio's picture, which starts at once, as the cover does.
    if (this.state.radio.kind === 'live') return this.showPicture()
    this.dropArchive()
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
      this.readyAudio()
      return this.playOnAir(onAir)
    }
    this.readyAudio()
    // The paused track only counts as the one that ended if it did: the page may only think the radio is off air.
    this.playNext(paused && untilEnd(paused, Date.now()) === 0 ? paused : null)
  }

  // Plays the paused track again, as it's on air now. An element the system already played again only has to catch up
  // with the radio.
  private resume(onAir: OnAir) {
    this.update({ playing: onAir, loading: this.audio.paused })
    resumeStream(this.audio, positionAt(onAir, Date.now()), this.refused)
  }

  private stop = () => {
    this.run += 1
    this.paused = null
    this.ended = null
    this.stopPlaying()
    this.update({ playing: null, loading: false })
    this.stopPicture()
    this.endMutedStart()
  }

  private stopPlaying() {
    this.stopStream?.()
    this.stopStream = null
  }

  // Loads the audio element in answer to a click, even when it has nothing to play, in place of the stream it had, if any,
  // so that a stream can be played later without one, which iPhones require.
  private readyAudio() {
    if (this.stopStream) this.stopPlaying()
    else this.audio.load()
  }

  // Plays what's on air next, once the server says what it is: it's asked as it would be anyway, and its answer plays it
  // (see `follow`). `ended` is the track that was playing, or paused, if any.
  private playNext(ended: OnAir | null) {
    this.ended = ended
    this.update({ loading: true })
    this.askLater(0)
  }

  // Plays `onAir`'s track, once its stream is known, unless its picture, which is on, plays it (see `update`), or the radio
  // is played or stopped, or another track starts playing, in the meantime. Nothing else plays by then.
  private playOnAir(onAir: OnAir) {
    this.ended = null
    // Showing it can have its picture play it, or have its stream played already, when its picture has nothing to show
    // (see `streamHeard`).
    const run = this.run
    this.update({ playing: onAir, loading: true })
    if (this.state.pictureHeard || run !== this.run) return
    const ready = this.readyStream(onAir.track.id)
    if (ready) return this.playFrom(onAir, ready)
    void this.fetchStream(onAir.track.id).then((stream) => {
      if (run !== this.run) return
      if (typeof stream === 'object') this.playFrom(onAir, stream)
      else this.wait()
    })
  }

  // Plays `onAir`'s track from `stream`, from where the radio is at in it by the time the stream has loaded.
  private playFrom(onAir: OnAir, stream: Stream) {
    this.stopStream = playStream(this.audio, stream, () => positionAt(onAir, Date.now()), {
      onError: () => this.failed(onAir),
      onBlocked: this.refused,
    })
  }

  // The stream of `onAir`'s track stopped working, or couldn't be loaded. It's dropped right away, so that it isn't paused,
  // or played again, while it doesn't work, and the radio waits: the stream is asked for again at once, since its URL may
  // only have expired, unless the radio waited already, or that was done lately, and otherwise with the server's next
  // answer (see `wait`).
  private failed(onAir: OnAir) {
    this.stopPlaying()
    this.streams.delete(onAir.track.id)
    const { playing, waiting } = this.state
    // Paused, it's only asked for again once it's played.
    if (!playing || isLive(playing)) return
    this.wait()
    const now = Date.now()
    if (waiting || now - this.retriedAt < RETRY_AT_ONCE_EVERY_MS) return
    this.retriedAt = now
    this.restart(playing)
  }

  // The browser refused to play the stream, e.g. because it wasn't in answer to a click: the radio stops, or waits while
  // the page is hidden, since the browser can let it play once it's shown. A pause or a stop can come before it says so.
  private refused = () => {
    if (!this.state.playing || !this.stopStream) return
    if (document.visibilityState === 'visible') return this.stop()
    this.stopPlaying()
    this.wait()
  }

  // A track that ends is followed by whatever is on air by then.
  private onEnded = () => {
    const { playing } = this.state
    if (!playing || isLive(playing) || !this.stopStream) return
    this.stopPlaying()
    this.playNext(playing)
  }
}
