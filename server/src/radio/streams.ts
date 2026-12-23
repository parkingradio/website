import type { FastifyBaseLogger } from 'fastify'
import { cached } from '../core/cache.js'
import { soundCloudFailure } from './soundcloud-app.js'
import type { HlsStream, SoundCloudClient } from './soundcloud.js'

// Where to stream the tracks of the public sets from, those of the radio's rotation included (see "Streams" in
// docs/design/server/radio.md, and `GET /api/sets/:id/stream` in rotation-routes.ts).

// A track's stream URL is shared by the listeners who start it around the same time, which in a radio is
// most of them. A URL's playlist has to be loaded before it expires, about 2 minutes later than the
// length of the track, while the audio the playlist lists is available for 2 hours longer than that.
// Reusing a URL only while it's recent leaves plenty of that time to play the track through.
const STREAM_URL_MAX_AGE_MS = 30 * 60 * 1000
const STREAM_URL_MIN_REMAINING_MS = 2 * 60 * 1000
// A failure to get a track's stream is kept for this long, so that a track SoundCloud keeps failing to stream
// isn't asked for again by every listener who retries, which would run into SoundCloud's limits on requests.
const STREAM_FAILURE_BACKOFF_MS = 30 * 1000

// Where to stream the track `trackId` from, through `soundcloud`.
export type TrackStreams = (soundcloud: SoundCloudClient, trackId: string) => Promise<HlsStream>

// Each track's stream, or the failure to get it, is reused until it expires: 30 minutes at most after it was asked for, or
// 30 seconds for a failure.
//
// A failure is logged once, as SoundCloud answers, rather than for each request that gets it while it's kept, e.g. past
// SoundCloud's limit, without what SoundCloud answered.
export function trackStreams(log: FastifyBaseLogger): TrackStreams {
  // By client, so that they're forgotten along with the client when other credentials are entered, then by track.
  const streamsByClient = new WeakMap<SoundCloudClient, Map<string, () => Promise<HlsStream>>>()

  function trackStream(soundcloud: SoundCloudClient, trackId: string) {
    return cached(
      () =>
        soundcloud.hlsStream(trackId).catch((error: unknown) => {
          // The deployments' alarms count this message (see deployment/main/alerts.tf).
          log.error({ trackId, ...soundCloudFailure(error) }, 'Failed to get the stream of a track from SoundCloud')
          throw error
        }),
      (outcome, startedAt) =>
        outcome.status === 'fulfilled'
          ? Math.min(startedAt + STREAM_URL_MAX_AGE_MS, outcome.value.expiresAt - STREAM_URL_MIN_REMAINING_MS)
          : startedAt + STREAM_FAILURE_BACKOFF_MS,
    )
  }

  return (soundcloud, trackId) => {
    const streams = streamsByClient.get(soundcloud) ?? new Map<string, () => Promise<HlsStream>>()
    streamsByClient.set(soundcloud, streams)
    const stream = streams.get(trackId) ?? trackStream(soundcloud, trackId)
    streams.set(trackId, stream)
    return stream()
  }
}
