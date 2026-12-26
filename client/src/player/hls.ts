import type { Schema } from '../api/client'

// Sets are streamed as HLS playlists on SoundCloud's CDN (see `GET /api/sets/:id/stream`). Safari, and recent
// versions of Chrome, play HLS themselves, but Chrome not in MP3, which some sets are only in. Other browsers, like
// Firefox, go through hls.js, and so does Chrome for MP3. It's only loaded when it's needed.

// The light build is enough: it leaves out subtitles, alternate audio tracks and DRM, which the streams don't use.
type HlsModule = typeof import('hls.js/light')

let hlsModule: Promise<HlsModule> | null = null

/** Whether this browser plays HLS itself. */
export function playsHlsNatively(): boolean {
  return document.createElement('audio').canPlayType('application/vnd.apple.mpegurl') !== ''
}

/** Loads hls.js ahead of time, when this browser needs it, so that pressing play doesn't wait for it. */
export function preloadHls() {
  if (!playsHlsNatively()) loadHls().catch(() => {})
}

function loadHls(): Promise<HlsModule> {
  hlsModule ??= import('hls.js/light').catch((error: unknown) => {
    hlsModule = null
    throw error
  })
  return hlsModule
}

type Callbacks = {
  // The stream can't be played, or not anymore, e.g. because its URL expired: a new one has to be asked for. It's reported
  // by the audio element where the browser plays it itself, and by hls.js otherwise.
  onError: () => void
  // The browser refused to start playing, e.g. because it wasn't in answer to a click.
  onBlocked: () => void
}

/**
 * Plays a set's stream in `audio`, from `position()` seconds into it. Returns a function that stops it.
 *
 * Where the browser plays HLS itself, playing starts right away, so that a browser that only lets a page play sound in
 * answer to a click (like Safari) still counts it as one, and `position` is only called once the playlist has loaded, so
 * that the time that took doesn't put the radio behind. hls.js is given the position before it loads the playlist.
 *
 * A browser can't be asked whether it plays HLS in MP3: Chrome says it probably does. So a stream in MP3 that fails before
 * it has loaded goes on through hls.js, whatever the reason, since the browser gives the same error once the URL has
 * expired. iPhones don't have the MediaSource it needs, and play MP3 themselves.
 */
export function playStream(audio: HTMLAudioElement, { url, format }: Schema<'SetStream'>, position: () => number, callbacks: Callbacks): () => void {
  if (!playsHlsNatively()) return playThroughHls(audio, url, position, callbacks)

  let loaded = false
  let stop = () => stopAudio(audio)
  const onLoaded = () => {
    loaded = true
    audio.currentTime = position()
  }
  const onError = () => {
    if (loaded || format !== 'mp3' || !('MediaSource' in window)) return callbacks.onError()
    // `onLoaded` stays, since the position may change until hls.js has loaded the stream, e.g. as a set is moved.
    audio.removeEventListener('error', onError)
    stop = playThroughHls(audio, url, position, callbacks, true)
  }
  const stopListening = () => {
    audio.removeEventListener('loadedmetadata', onLoaded)
    audio.removeEventListener('error', onError)
  }
  audio.addEventListener('loadedmetadata', onLoaded, { once: true })
  audio.addEventListener('error', onError)
  audio.src = url
  play(audio, callbacks.onBlocked)
  return () => {
    stopListening()
    stop()
  }
}

// `takingOver` says that `audio` was already asked to play the stream, which the browser failed to load.
function playThroughHls(audio: HTMLAudioElement, url: string, position: () => number, callbacks: Callbacks, takingOver = false): () => void {
  let stopped = false
  let hls: InstanceType<HlsModule['default']> | null = null
  loadHls()
    .then(({ default: Hls }) => {
      if (stopped) return
      // It was paused meanwhile, so its stream is dropped, and loaded again once it's played. It isn't kept without
      // playing: if the visitor has pressed play again since, the browser refused to, having failed to load it, and it
      // would never start.
      if (takingOver && audio.paused) return callbacks.onError()
      hls = new Hls({ startPosition: position() })
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal) callbacks.onError()
      })
      hls.loadSource(url)
      hls.attachMedia(audio)
      play(audio, callbacks.onBlocked)
    })
    .catch(() => {
      if (!stopped) callbacks.onError()
    })
  return () => {
    stopped = true
    hls?.destroy()
    stopAudio(audio)
  }
}

/** Plays `audio` again after it was paused while playing a stream, from `position` seconds into the stream. */
export function resumeStream(audio: HTMLAudioElement, position: number, onBlocked: () => void) {
  audio.currentTime = position
  play(audio, onBlocked)
}

function play(audio: HTMLAudioElement, onBlocked: () => void) {
  audio.play().catch((error: unknown) => {
    if (error instanceof DOMException && error.name === 'NotAllowedError') onBlocked()
  })
}

function stopAudio(audio: HTMLAudioElement) {
  audio.pause()
  audio.removeAttribute('src')
  // Drops what the element had loaded, so that it doesn't keep downloading the stream.
  audio.load()
}
