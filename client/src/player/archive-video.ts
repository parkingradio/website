import type { Volume } from './volume'

// The videos of the sets from Archives: a YouTube player that every page shares, apart from the radio's picture's (see
// picture.ts), from which the set the player holds is heard, with its own sound, while its video is open, rather than
// from its stream (see "The video of a set from Archives" in docs/design/client/player.md). ArchivePlayback decides when
// it's open, and the source plays it, and says what happens to it through the events it's given. Its times are the
// video's, in seconds, not the set's.
export type ArchiveVideoSource = {
  // Makes YouTube's player, unseen, once what it takes from YouTube has loaded, unless it's there already, so that a video
  // can be opened at once.
  prepare(): void
  // Whether there's a player to open a video in. It may not be ready yet: the video then only starts once it is, which the
  // browser can refuse.
  ready(): boolean
  // Opens `video`, by its id, in place of the one that's open, if any, and plays it from `seconds`, right away. Nothing
  // more comes from the one it replaces.
  open(video: string, seconds: number, events: ArchiveVideoEvents): void
  play(): void
  // Pauses the video, or closes it if it hasn't played yet, which `closed` then says.
  pause(): void
  seek(seconds: number): void
  // Stops the video, and stops showing it. Nothing more comes from it.
  close(): void
  setVolume(volume: Volume): void
  // The set is heard from its stream: what was kept of a video that closed as the page was hidden can go.
  release(): void
}

// What happens to the video that's open, other than what it's asked.
export type ArchiveVideoEvents = {
  // It plays, once it was asked to, or has waited for the network, or as the visitor played it in YouTube's controls.
  playing(): void
  // It waits for the network.
  waiting(): void
  // The visitor paused it, or played another video in its place.
  paused(): void
  // Where it is, about twice a second, playing or paused, since the visitor can move it, and its length, once it's known.
  moved(seconds: number, lengthS: number | null): void
  // The visitor changed the volume in YouTube's controls.
  volume(volume: Volume): void
  // It closed on its own: it ended, YouTube doesn't play it, the page is hidden, or it was paused before it had played.
  closed(): void
}
