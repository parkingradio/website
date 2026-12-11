// The videos that the stand-in for YouTube lists as the channel's, besides the lives it simulates (see
// youtube-stand-in.ts), most of which the seed gives its sets (see e2e/seed-data.ts): a sample of Parking Radio's
// public videos, real ones, so that the site can play them, all of them lives that have ended, each with its id, its
// title, when it was published, and when its live started, as YouTube gives them. On its own, so that the seed can
// import it, without what the stand-in imports.

export type StandInVideo = { id: string; title: string; publishedAt: string; liveStartedAt: string }

const video = (id: string, title: string, publishedAt: string, liveStartedAt: string): StandInVideo => ({ id, title, publishedAt, liveStartedAt })

export const STAND_IN_VIDEOS: readonly StandInVideo[] = [
  video('ktTsEHfsQdA', 'JEY SYANO | parking.radio | 2026.09.13', '2026-09-14T06:12:18Z', '2026-09-13T17:04:48Z'),
  video('00hn04sElAs', 'LEX FERENDA | parking.radio | 2026.09.13', '2026-09-14T07:14:35Z', '2026-09-13T18:01:38Z'),
  video('1HUqys2m2fU', 'SOFTWAREWOLFE | FENCE HOP TAKEOVER @ parking.radio | 2026.09.13', '2026-09-14T11:37:22Z', '2026-09-13T21:32:31Z'),
  video('JZSPYmZZ_1U', 'DENEB | parking.radio | 2026.10.09', '2026-10-10T06:12:56Z', '2026-10-09T15:04:31Z'),
  video('I40svMNkmdM', 'BOOMY | parking.radio | 2026.10.09', '2026-10-10T05:41:13Z', '2026-10-09T16:17:40Z'),
  video('6Cyve922ib4', 'CRISSEMARQUEUR | parking.radio | 2026.10.09', '2026-10-10T07:58:02Z', '2026-10-09T18:36:39Z'),
  video('ZRyaKC8S4aI', 'ESILE | parking.radio | 2026.10.17', '2026-10-18T06:01:52Z', '2026-10-17T16:56:41Z'),
  video('imjJl6feoM0', 'CHLOE LALLOUZ | parking.radio | 2026.10.17', '2026-10-18T07:55:12Z', '2026-10-17T18:17:44Z'),
  video('fKOHZ10XrIQ', 'SIMULAT3DHUMAN | parking.radio | 2026.10.17', '2026-10-18T09:20:25Z', '2026-10-17T19:19:47Z'),
  video('iyiDOPQH6AA', 'OMIZS | parking.radio | 2026.10.18', '2026-10-19T07:29:45Z', '2026-10-18T17:52:26Z'),
  video('PmFA8bW89W8', 'PALMEER | parking.radio | 2026.10.18', '2026-10-19T08:08:58Z', '2026-10-18T18:53:54Z'),
  video('SnMkR1Rwz7o', 'CHVCK | parking.radio | 2026.10.18', '2026-10-19T10:08:03Z', '2026-10-18T19:58:06Z'),
  video('kLcswPJayeo', 'QUEENIE JR | PUNKDT TAKEOVER @ parking.radio | 2026.10.29', '2026-10-30T07:28:58Z', '2026-10-29T18:21:13Z'),
  video('9LRBWCfX5iY', 'VAYIA | PUNKDT TAKEOVER @ parking.radio | 2026.10.29', '2026-10-30T08:59:50Z', '2026-10-29T19:29:05Z'),
  video('IT57ovDzKzo', 'MIZEN | PUNKDT TAKEOVER @ parking.radio | 2026.10.29', '2026-10-30T09:49:31Z', '2026-10-29T20:34:50Z'),
  // Those the seed gives no set, so that some aren't linked to one.
  video('V6ydTaH4Uls', 'MAYB | parking.radio | 2026.12.07', '2026-12-08T06:14:45Z', '2026-12-07T17:01:45Z'),
  video('4wHLawQNVys', 'SCHUMPF | parking.radio | 2026.12.07', '2026-12-08T07:51:19Z', '2026-12-07T18:13:48Z'),
  video('iUgTQWKWo_8', 'ALEX MORIN | parking.radio | 2026.12.07', '2026-12-08T08:20:34Z', '2026-12-07T19:13:58Z'),
  video('ssDxPTmNWIw', 'CECH | parking.radio | 2026.12.10', '2026-12-11T08:03:34Z', '2026-12-10T18:32:22Z'),
]
