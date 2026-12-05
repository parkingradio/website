import type { Programme } from './radio'
import type { Volume } from './volume'

// The radio's picture: a YouTube player that every page shares, from whose video the radio is heard, with its own sound,
// while it's on, rather than from its stream (see "Sound and picture" in docs/design/client/player.md). The player
// decides when it's on, and what it shows; the source plays it, and says what happens to it through the handle it's
// given (see `attachPicture` in radio-player.ts).
// It shows a set's video, where the radio is, or the live's, at its live point.
export type PictureSource = {
  // Whether `shown`'s video can be started at once, in answer to a click, as iPhones require: it's ready in the player,
  // and, for a set, has something to show at this point of the set.
  ready(shown: Programme): boolean
  // Starts `shown`'s video, with its sound at `volume`, right away: in answer to the click, which the picture is then on
  // from.
  play(shown: Programme, volume: Volume): void
  // Starts `shown`'s video, at `volume`, without a click, e.g. as a live takes over the radio, or muted as the home page
  // loads during a live: YouTube's player shows first, then plays it as soon as it can, which the browser can refuse. The
  // picture is then on.
  start(shown: Programme, volume: Volume): void
  // Follows what changed of what the picture shows while it's on, e.g. another set, the same set with another video or
  // offset, or the live.
  show(shown: Programme, volume: Volume): void
  // Stops the video at once, without reporting anything of it, once the picture is turned off.
  hide(): void
  setVolume(volume: Volume): void
  // The radio is heard from its stream, or not at all: what the picture kept of its video once it turned itself off (see
  // `PictureHandle.off`) can go.
  release(): void
}

export type PictureHandle = {
  // Whether the radio is heard from the video: it's about to play, or it has nothing to show at this point of the set,
  // e.g. once it has ended, while the picture stays on, and the radio is heard from its stream meanwhile.
  heard(heard: boolean): void
  // Whether the video, while it's heard, waits for the network.
  loading(loading: boolean): void
  // The video was paused otherwise than by the page, e.g. by a click on YouTube's player, or another video played in it,
  // or the live's video ended, which stops the radio.
  paused(): void
  // The picture turned itself off, e.g. once the page is hidden, or when YouTube doesn't play its video: the radio goes
  // on from its stream.
  off(): void
  // The picture is no longer shown, e.g. once the site goes away: it's off, as with `off`.
  detach(): void
}
