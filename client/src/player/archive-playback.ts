import type { Schema } from '../api/client'
import { formatLongQuebecDay } from '../quebec-time'
import { playStream, resumeStream } from './hls'
import { MAX_STREAM_RETRIES, setArtist } from './radio'

// A set of Archives, as the player plays and shows it, on its own, from its start (see "A set from Archives" in
// docs/design/client/player.md): who played it, its session's title, whatever the session, and start, its cover, and the
// link to its track on SoundCloud, or null when it's private.
export type ArchivedSet = { id: string; artist: string; session: string; start: string; cover: string | null; url: string | null }

/** What screen readers name a link or a button of a set, e.g. "soundcloud : MIRO VELANE, samedi 26 septembre 2026". */
export const setLabel = (what: string, artist: string, start: string) => `${what} : ${artist}, ${formatLongQuebecDay(start)}`

/** A public set, as `GET /api/sets` gives it, as the player plays and shows it from Archives. */
export function archivedSet(set: Schema<'PublicSet'>): ArchivedSet {
  const { session } = set
  return { id: set.id, artist: setArtist(set), session: session.title, start: session.start, cover: set.cover, url: set.soundcloudTrack?.url ?? null }
}

// Why a set can't be played: the server says it can't be at all, or it can't right now, e.g. past SoundCloud's daily
// limit, or when the server can't be reached (see `GET /api/sets/:id/stream` in docs/design/server/events.md).
export type ArchiveFailure = 'unplayable' | 'unavailable'

// Where to stream a set from, until `expiresAt`, or why it can't be.
export type Stream = Schema<'SetStream'>
export type FetchedStream = Stream | ArchiveFailure

// What the player shows of the set it holds: whether it plays, or is about to, whether it waits for its sound, its
// length, in seconds, once its stream has said it, and why it can't be played, if it couldn't be.
export type ArchiveState = { set: ArchivedSet; playing: boolean; loading: boolean; durationS: number | null; failure: ArchiveFailure | null }

// What the playback needs of the player that holds it.
export type ArchiveHost = {
  // The audio element that every playback shares with the radio.
  audio: HTMLAudioElement
  // Asks for the set's stream, again rather than a stream already had if `fresh`.
  fetchStream(id: string, fresh: boolean): Promise<FetchedStream>
  // What the player shows of the set changed, or its position did, which happens much more often.
  changed(): void
  moved(): void
}

/**
 * Plays a set of Archives on its own, from its start, on the audio element it shares with the radio, until `drop` is
 * called: its position, which pausing keeps, and which it's moved to, its length, and what happens to its stream, which
 * is only asked for once it's played (see "A set from Archives" in docs/design/client/player.md). The player that holds
 * it (RadioPlayer, in radio-player.ts) only decides when it holds one, and shows it.
 */
export class ArchivePlayback {
  readonly set: ArchivedSet
  private readonly host: ArchiveHost
  private readonly audio: HTMLAudioElement

  private playing = false
  private loading = false
  private durationS: number | null = null
  private failure: ArchiveFailure | null
  // Where the set is, in seconds from its start, which the audio element only says once its stream plays from there.
  private position = 0
  private positioned = false

  // The stream the audio element has, which a pause keeps, with the function that stops it, if any.
  private current: { stream: Stream; stop: () => void } | null = null
  // Goes up each time the set is played, paused or dropped, so that what was under way for an earlier time is dropped,
  // e.g. a stream that arrives once the set was paused. The radio has its own, which doesn't touch this one.
  private run = 0
  private retries = 0
  // Whether the last stream stopped working, so that the next one is asked for again, rather than taken from those the
  // player keeps, which would give it back.
  private broken = false

  constructor(set: ArchivedSet, host: ArchiveHost, failure: ArchiveFailure | null = null) {
    this.set = set
    this.host = host
    this.audio = host.audio
    this.failure = failure
    for (const [type, listener] of this.listeners) this.audio.addEventListener(type, listener)
  }

  get state(): ArchiveState {
    return { set: this.set, playing: this.playing, loading: this.loading, durationS: this.durationS, failure: this.failure }
  }

  getPosition = (): number => this.position

  toggle() {
    if (this.playing) this.pause()
    else this.play()
  }

  /**
   * Plays the set from its position, or from its start once it has ended: from the stream the audio element has, while
   * it's still good, and otherwise from a new one, once it's asked for. The element is readied right away, in answer to
   * the click, so that it can play once the stream arrives, which iPhones require.
   */
  play() {
    if (this.playing || this.failure === 'unplayable') return
    this.run += 1
    if (this.durationS !== null && this.position >= this.durationS) this.position = 0
    this.failure = null
    this.playing = true
    this.loading = true
    if (this.streamGood) {
      this.host.changed()
      resumeStream(this.audio, this.position, this.blocked)
      return
    }
    this.dropStream()
    this.audio.load()
    this.host.changed()
    this.playWhenFetched(this.broken)
  }

  /**
   * Pauses the set at its position, keeping its stream, so that the system's controls can play it again, unless it hasn't
   * started playing from there yet: it's dropped then, since it would start on its own once it has loaded.
   */
  pause() {
    if (!this.playing) return
    if (this.positioned) this.audio.pause()
    else this.dropStream()
    this.halt()
  }

  /** Moves the set to `seconds` from its start, playing or paused as it was. */
  seek(seconds: number) {
    this.position = Math.min(Math.max(0, seconds), this.durationS ?? Infinity)
    // Only a stream that has loaded can be moved, and while the set is paused, only while it's still good: otherwise, the
    // set plays from a new one at its position (see `play`). One that's loading starts from there anyway.
    const loaded = this.positioned || (this.current !== null && this.audio.readyState >= HTMLMediaElement.HAVE_METADATA)
    if (loaded && (this.playing || this.streamGood)) this.audio.currentTime = this.position
    this.host.moved()
  }

  /** The player no longer holds the set: its stream stops, and nothing of it happens anymore. */
  drop() {
    this.run += 1
    this.playing = false
    this.loading = false
    this.dropStream()
    for (const [type, listener] of this.listeners) this.audio.removeEventListener(type, listener)
  }

  // Whether the audio element has a stream of the set whose address hasn't expired.
  private get streamGood(): boolean {
    return this.current !== null && Date.parse(this.current.stream.expiresAt) > Date.now()
  }

  // The set stops playing, or waiting to, e.g. once it's paused, it has ended, or it can't be played, as `failure` says.
  private halt(failure = this.failure) {
    this.run += 1
    this.playing = false
    this.loading = false
    this.failure = failure
    this.host.changed()
  }

  // Plays the set from its stream once it's asked for (again, if `fresh`), unless it was paused or dropped meanwhile.
  private playWhenFetched(fresh: boolean) {
    const run = this.run
    void this.host.fetchStream(this.set.id, fresh).then((stream) => {
      if (run !== this.run) return
      if (typeof stream !== 'object') return this.halt(stream)
      this.broken = false
      this.dropStream()
      const stop = playStream(this.audio, stream.url, () => this.position, { onError: this.failed, onBlocked: this.blocked })
      this.current = { stream, stop }
    })
  }

  // Stops the stream, if any, once its position is kept, since stopping it has the audio element go back to its start.
  private dropStream() {
    const { current } = this
    this.current = null
    this.positioned = false
    current?.stop()
  }

  // The stream stopped working: while the set plays, it's asked for again, and plays on from the set's position, until
  // that keeps failing, and the set is paused there. A paused set only drops it: playing it asks for a new one.
  private failed = () => {
    this.dropStream()
    this.broken = true
    if (!this.playing) return
    if (this.retries < MAX_STREAM_RETRIES) {
      this.retries += 1
      this.loading = true
      this.host.changed()
      this.playWhenFetched(true)
      return
    }
    this.retries = 0
    this.halt('unavailable')
  }

  // The browser refused to play: the set is paused, its stream kept, so that the next click plays it without asking for
  // it again.
  private blocked = () => {
    if (!this.playing) return
    this.audio.pause()
    this.halt()
  }

  // What the audio element says, which only counts while it has the set's stream: stopping it, e.g. as the radio takes
  // over, has it go back to its start, and say so, once the stream is no longer the set's.
  private readonly listeners: [string, () => void][] = Object.entries({
    playing: () => {
      this.positioned = true
      this.retries = 0
      if (this.playing && this.loading) {
        this.loading = false
        this.host.changed()
      }
    },
    waiting: () => {
      if (!this.playing || this.loading) return
      this.loading = true
      this.host.changed()
    },
    timeupdate: () => {
      if (!this.positioned) return
      this.position = this.audio.currentTime
      this.host.moved()
    },
    durationchange: () => {
      const { duration } = this.audio
      if (!Number.isFinite(duration) || duration === this.durationS) return
      this.durationS = duration
      this.host.changed()
    },
    ended: () => {
      this.position = this.durationS ?? this.audio.currentTime
      this.halt()
      this.host.moved()
    },
    // Something other than the player paused it, e.g. AirPods taken out. The set's own pauses have it paused by then.
    pause: () => {
      if (this.playing && this.audio.paused && !this.audio.ended) this.pause()
    },
    // The system played it again itself, e.g. once a phone call ended. The set's own plays have it playing by then.
    play: () => {
      if (this.playing || this.audio.paused) return
      this.run += 1
      this.playing = true
      this.host.changed()
    },
  }).map(([type, listener]) => [type, () => this.current && listener()])
}

// A position in a set, in whole seconds, as hours, minutes and seconds.
function hms(seconds: number): [number, number, number] {
  const whole = Math.max(0, Math.floor(seconds))
  return [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60]
}

const twoDigits = (n: number) => String(n).padStart(2, '0')

/** A position in a set, or its length, in seconds, as the player shows it, e.g. "4:05" or "1:02:50". */
export function formatPosition(seconds: number): string {
  const [h, m, s] = hms(seconds)
  return h > 0 ? `${h}:${twoDigits(m)}:${twoDigits(s)}` : `${m}:${twoDigits(s)}`
}

/** A position in a set, as screen readers read it, e.g. "4 min 05 s" or "1 h 02 min 50 s". */
export function spokenPosition(seconds: number): string {
  const [h, m, s] = hms(seconds)
  return h > 0 ? `${h} h ${twoDigits(m)} min ${twoDigits(s)} s` : `${m} min ${twoDigits(s)} s`
}
