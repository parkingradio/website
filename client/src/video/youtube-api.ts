// YouTube's IFrame Player API, which the radio's picture, and the videos of the sets from Archives, play through (see "The
// radio's picture" in docs/design/client/home.md, and "The video of a set from Archives" in
// docs/design/client/player.md). https://developers.google.com/youtube/iframe_api_reference
const SCRIPT_URL = 'https://www.youtube.com/iframe_api'

// The player's states, as `onStateChange` gives them.
export const PlayerState = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 } as const

// The parts of a player that the site uses.
export type YouTubePlayer = {
  // Without `startSeconds`, a live plays at its live point.
  loadVideoById(options: { videoId: string; startSeconds?: number }): void
  cueVideoById(options: { videoId: string; startSeconds?: number }): void
  playVideo(): void
  pauseVideo(): void
  stopVideo(): void
  seekTo(seconds: number, allowSeekAhead: boolean): void
  setVolume(volume: number): void
  getVolume(): number
  mute(): void
  unMute(): void
  isMuted(): boolean
  getCurrentTime(): number
  // 0 until the video has loaded.
  getDuration(): number
  getPlayerState(): number
  // Undefined for a moment once it's given another video.
  getVideoData(): { video_id?: string } | undefined
  destroy(): void
}

export type PlayerOptions = {
  host: string
  width: string
  height: string
  playerVars: Record<string, string | number>
  events: {
    onReady(): void
    onStateChange(event: { data: number }): void
    onError(event: { data: number }): void
    onAutoplayBlocked(): void
  }
}

// What the API's script defines.
export type YouTubeApi = { Player: new (element: HTMLElement, options: PlayerOptions) => YouTubePlayer }

declare global {
  interface Window {
    YT?: YouTubeApi
    onYouTubeIframeAPIReady?: () => void
  }
}

let loading: Promise<YouTubeApi> | null = null

/** The API, once its script has loaded, which it starts doing the first time it's asked for. */
export function loadYouTubeApi(): Promise<YouTubeApi> {
  loading ??= new Promise((resolve, reject) => {
    // The script calls `onYouTubeIframeAPIReady` once the API can be used, which isn't when the script itself has loaded.
    const previous = window.onYouTubeIframeAPIReady
    window.onYouTubeIframeAPIReady = () => {
      previous?.()
      resolve(window.YT!)
    }
    const script = document.createElement('script')
    script.src = SCRIPT_URL
    script.async = true
    script.onerror = () => {
      // Tried again the next time it's asked for.
      loading = null
      window.onYouTubeIframeAPIReady = previous
      reject(new Error('YouTube could not be loaded'))
    }
    document.head.append(script)
  })
  return loading
}
