// The play and pause icons of the player's bar, and of the sets that Archives and ℗picks play, and the one that plays a
// set's video, which CSS sizes. Each has a key, so that one replaces the other rather than being changed into it: Safari on
// iPhones otherwise leaves the play icon under the pause icon, once that blinks.

export const PLAY_ICON = (
  <svg key="play" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M7 4v16l13-8z" fill="currentColor" />
  </svg>
)

export const PAUSE_ICON = (
  <svg key="pause" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M6 4h4v16H6zM14 4h4v16h-4z" fill="currentColor" />
  </svg>
)

export const VIDEO_ICON = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M2 4h20v16H2z" fill="none" stroke="currentColor" strokeWidth="2" />
    <path d="M9.5 8v8l6.5-4z" fill="currentColor" />
  </svg>
)
