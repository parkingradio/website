// The videos that the stand-in for YouTube lists as the channel's, besides the lives it simulates (see
// youtube-stand-in.ts), most of which the seed gives its sets (see e2e/seed-data.ts): a sample of Parking Radio's
// public videos, real ones, so that the site can play them, and show their thumbnails, all of them lives that have
// ended, each with its id, its title, when it was published, and when its live started, as YouTube gives them, but for
// those whose titles and dates are made up (see below). On its own, so that the seed can import it, without what the
// stand-in imports.

export type StandInVideo = { id: string; title: string; publishedAt: string; liveStartedAt: string }

const video = (id: string, title: string, publishedAt: string, liveStartedAt: string): StandInVideo => ({ id, title, publishedAt, liveStartedAt })

export const STAND_IN_VIDEOS: readonly StandInVideo[] = [
  // Those of the seed's older sets, which it has only on YouTube: real videos, for their thumbnails, but whose titles and
  // dates are made up, after the seed's made-up artists and sessions, so that no real name is added.
  video('rTcM458fOx8', 'ORAGE | parking.radio | 2026.07.01', '2026-07-02T09:41:07Z', '2026-07-02T00:03:12Z'),
  video('YdPqIKpH5-E', 'CASSIS NOIR | parking.radio | 2026.07.01', '2026-07-02T10:26:44Z', '2026-07-02T01:02:39Z'),
  video('Rpm1O04Sy7M', 'TROPIQUE | parking.radio | 2026.07.01', '2026-07-02T11:15:20Z', '2026-07-02T02:04:51Z'),
  video('7nF2PsY40FY', 'SILEX | parking.radio | 2026.07.31', '2026-08-01T09:12:33Z', '2026-08-01T00:02:18Z'),
  video('DlUUM_EEfQY', 'NADIA BELLE-ÎLE | parking.radio | 2026.07.31', '2026-08-01T10:05:49Z', '2026-08-01T01:03:27Z'),
  video('6_w1nA3WKmY', 'FERRAILLE | parking.radio | 2026.07.31', '2026-08-01T11:31:02Z', '2026-08-01T02:01:56Z'),
  video('c36Vyuu9-vs', 'VOLTIGE | parking.radio | 2026.08.30', '2026-08-31T08:57:16Z', '2026-08-31T00:04:05Z'),
  video('xVLcZLWPhB0', 'OPHÉLIE ROSS | parking.radio | 2026.08.30', '2026-08-31T10:18:38Z', '2026-08-31T01:02:47Z'),
  video('124UES66Qf0', 'K-RHUM | parking.radio | 2026.08.30', '2026-08-31T11:02:11Z', '2026-08-31T02:03:30Z'),
  video('_W2IQQBrfpk', 'GRILLAGE | SAUT DE CLÔTURE TAKEOVER @ parking.radio | 2026.09.14', '2026-09-15T09:33:58Z', '2026-09-15T00:01:44Z'),
  video('eitgsdY51jI', 'PIED-DE-BICHE | SAUT DE CLÔTURE TAKEOVER @ parking.radio | 2026.09.14', '2026-09-15T10:47:25Z', '2026-09-15T01:02:09Z'),
  video('IMIVOLH6FYE', 'GRILLAGE / PIED-DE-BICHE | SAUT DE CLÔTURE TAKEOVER @ parking.radio | 2026.09.14', '2026-09-15T11:54:03Z', '2026-09-15T02:03:36Z'),
  video('xtcSKJvnbDQ', 'ARGILE | parking.radio | 2026.10.13', '2026-10-14T09:08:21Z', '2026-10-14T00:02:55Z'),
  video('2Lcd64A7zQY', 'BASILE OSTIGUY | parking.radio | 2026.10.13', '2026-10-14T10:22:47Z', '2026-10-14T01:04:13Z'),
  video('s-TFQqGOvKM', 'LUMEN 9 | parking.radio | 2026.10.13', '2026-10-14T11:40:30Z', '2026-10-14T02:01:22Z'),
  // The others, as YouTube gives them, first those of the seed's other sets.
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
  video('V6ydTaH4Uls', 'MAYB | parking.radio | 2026.12.07', '2026-12-08T06:14:45Z', '2026-12-07T17:01:45Z'),
  // Those the seed gives no set, so that some aren't linked to one.
  video('4wHLawQNVys', 'SCHUMPF | parking.radio | 2026.12.07', '2026-12-08T07:51:19Z', '2026-12-07T18:13:48Z'),
  video('iUgTQWKWo_8', 'ALEX MORIN | parking.radio | 2026.12.07', '2026-12-08T08:20:34Z', '2026-12-07T19:13:58Z'),
  video('ssDxPTmNWIw', 'CECH | parking.radio | 2026.12.10', '2026-12-11T08:03:34Z', '2026-12-10T18:32:22Z'),
]
