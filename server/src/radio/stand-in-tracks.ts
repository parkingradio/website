// The tracks that the stand-in for SoundCloud knows as they are on SoundCloud (see soundcloud-stand-in.ts), and lists as
// Parking Radio's, most of which the seed gives its sets (see e2e/seed-data.ts), so that the admin pages show what they'd
// show for real tracks, and their links lead to them: a sample of Parking Radio's public tracks, each with its link, as
// sets keep it ("https://soundcloud.com/<account>/<track>", see "Links" in docs/design/server/sessions.md), and SoundCloud's
// id for it, its title, when it was uploaded, and its length, in milliseconds, as SoundCloud gives them. On its own, so
// that both can import it, without what the stand-in imports.

// What the name of a track ends with when the stand-in only lets a preview of it be played, e.g. for a set of the rotation
// that's skipped.
export const PREVIEW_SUFFIX = '-preview'

export type StandInTrack = { link: string; id: string; title: string; createdAt: string; durationMs: number }

const track = (name: string, id: string, title: string, createdAt: string, durationMs: number): StandInTrack => ({
  link: `https://soundcloud.com/parkingdotradio/${name}`,
  id,
  title,
  createdAt,
  durationMs,
})

// One of them, which was renamed once a set was given it, as it was on SoundCloud, with the link it had before, which the
// seed gives a set (see soundcloud-stand-in.ts).
export const RENAMED_STAND_IN_TRACK = {
  ...track('relikist', '2408709060', 'RELIKIST | parking.radio | 2026.09.27', '2026-09-27T18:12:46Z', 3_748_970),
  formerLink: 'https://soundcloud.com/parkingdotradio/jrom',
}

export const STAND_IN_TRACKS: readonly StandInTrack[] = [
  track('jeysyano', '2400743229', 'JEY SYANO | parking.radio | 2026.09.13', '2026-09-15T00:11:53Z', 3_286_174),
  track('lexferenda', '2400743424', 'LEX FERENDA | parking.radio | 2026.09.13', '2026-09-15T00:12:29Z', 3_639_646),
  track('softwarewolfe', '2400744318', 'SOFTWAREWOLFE | FENCE HOP TAKEOVER @ parking.radio | 2026.09.13', '2026-09-15T00:15:36Z', 4_230_598),
  RENAMED_STAND_IN_TRACK,
  track('deneb', '2416098978', 'DENEB | parking.radio | 2026.10.09', '2026-10-09T16:10:28Z', 3_885_528),
  track('boomy', '2416126665', 'BOOMY | parking.radio | 2026.10.09', '2026-10-09T17:20:56Z', 3_723_587),
  track('crissemarqueur', '2416195722', 'CRISSEMARQUEUR | parking.radio | 2026.10.09', '2026-10-09T19:45:09Z', 4_030_403),
  track('esile', '2421013821', 'ESILE | parking.radio | 2026.10.17', '2026-10-17T17:57:21Z', 3_569_902),
  track('chloelallouz', '2421043488', 'CHLOE LALLOUZ | parking.radio | 2026.10.17', '2026-10-17T19:16:02Z', 3_431_683),
  track('simulat3dhuman', '2421071514', 'SIMULAT3DHUMAN | parking.radio | 2026.10.17', '2026-10-17T20:25:14Z', 3_852_718),
  track('omizs', '2421498267', 'OMIZS | parking.radio | 2026.10.18', '2026-10-18T18:50:08Z', 3_395_416),
  track('palmeer', '2421524850', 'PALMEER | parking.radio | 2026.10.18', '2026-10-18T19:55:01Z', 3_589_272),
  track('chvck', '2421553863', 'CHVCK | parking.radio | 2026.10.18', '2026-10-18T21:00:41Z', 3_677_102),
  track('queeniejr-20261029', '2428830156', 'QUEENIE JR | PUNKDT TAKEOVER @ parking.radio | 2026.10.29', '2026-10-29T19:24:33Z', 3_723_800),
  track('vayia', '2428868787', 'VAYIA | PUNKDT TAKEOVER @ parking.radio | 2026.10.29', '2026-10-29T20:33:15Z', 3_776_792),
  track('mizen', '2428908216', 'MIZEN | PUNKDT TAKEOVER @ parking.radio | 2026.10.29', '2026-10-29T21:39:06Z', 3_773_891),
  // Those the seed gives no set, so that some aren't linked to one.
  track('mayb', '2451855138', 'MAYB | parking.radio | 2026.12.07', '2026-12-07T18:03:22Z', 3_639_299),
  track('schumpf', '2451902376', 'SCHUMPF | parking.radio | 2026.12.07', '2026-12-07T19:05:50Z', 3_075_246),
  track('alexmorin', '2451936153', 'ALEX MORIN | parking.radio | 2026.12.07', '2026-12-07T20:15:18Z', 3_621_827),
  track('cech', '2454521721', 'CECH | parking.radio | 2026.12.10', '2026-12-10T19:51:18Z', 4_659_630),
]
