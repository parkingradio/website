import type { OnAir } from './radio'
import type { Volume } from './volume'

// The radio's picture: a YouTube player that a page shows, the home page's for now, through which the radio is heard
// with its picture, from its own video, while it's on (see "Sound and picture" in docs/design/client/player.md). The
// player decides when it's on, and what it shows; the source plays it, and says what happens to it through the handle
// it's given (see `attachPicture` in radio-player.ts).
export type PictureSource = {
  // Shows `onAir`'s video, from where the radio is, with its sound at `volume`, or follows what changed of it, e.g.
  // another set, or the same set with another video or offset.
  show(onAir: OnAir, volume: Volume): void
  // Stops the video at once, without reporting anything of it, e.g. once the picture is turned off, or the page goes
  // away.
  hide(): void
  // Where the video's sound is while it plays, in seconds into the set's track, or else null.
  heardAt(): number | null
  setVolume(volume: Volume): void
}

export type PictureHandle = {
  // Whether the radio is heard from the video: it plays with its sound, or it doesn't, e.g. while it waits for a click,
  // or once it has ended, and the radio's stream is heard instead.
  heard(heard: boolean): void
  // Whether the video, while it's heard, waits for the network.
  loading(loading: boolean): void
  // The video was paused otherwise than by the page, e.g. by a click on YouTube's player, which stops the radio.
  paused(): void
  // The page no longer shows the picture: the radio is heard from its stream, and the picture stays on, if it was,
  // until a page shows it again.
  detach(): void
}
