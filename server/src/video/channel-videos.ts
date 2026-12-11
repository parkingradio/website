import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { ApiError, Timestamp, Total, firstIssue, zodRoutes } from '../api/schemas.js'
import { cachedFor } from '../core/cache.js'
import { youtubeVideoUrl } from '../sessions/links.js'
import { RecordingSet, linkedSets, recordingsList, recordingsQuery } from '../sessions/recordings.js'
import type { SessionsStore } from '../sessions/store.js'
import type { YouTubeCredentials } from './credentials.js'
import type { VideoReads } from './reads.js'
import { NOT_LOADED } from './routes.js'
import type { YouTube } from './youtube.js'

// The YouTube channel's public videos, read when the team asks for them, each with the set it's linked to, if any (see
// "The channel's videos" in docs/design/server/video.md).

// How long the outcome of a read, successful or not, is kept: longer than SoundCloud's tracks, since every read costs
// some of the key's daily quota, which the lives are read with too.
export const VIDEOS_KEPT_FOR_MS = 5 * 60 * 1000

const YouTubeVideo = z
  .object({
    id: z.string().meta({ description: "The video's id, as a set's `youtubeVideo` has it" }),
    url: z.string().meta({ description: "The video's link, as a set's `youtubeVideo` has it" }),
    title: z.string(),
    publishedAt: Timestamp.meta({ description: 'When it was published on YouTube' }),
    liveStartedAt: Timestamp.nullable().meta({ description: "When its live started, for a video that was a live, or is one, or null for one that wasn't" }),
    set: RecordingSet,
  })
  .meta({ id: 'YouTubeVideo' })
type Video = Omit<z.infer<typeof YouTubeVideo>, 'set'>

const NOT_ENTERED: ApiError = { ok: false, error: 'The YouTube credentials have not been entered yet' }
const UNAVAILABLE: ApiError = { ok: false, error: "YouTube's videos cannot be read right now" }

// The channel's videos, read through `credentials`.
async function readVideos(youtube: YouTube, { apiKey, uploadsPlaylistId }: YouTubeCredentials): Promise<Video[]> {
  return (await youtube.videos(apiKey, uploadsPlaylistId)).map(({ id, title, publishedAt, liveStartedAt }) => ({
    id,
    url: youtubeVideoUrl(id),
    title,
    publishedAt: publishedAt.toISOString(),
    liveStartedAt: liveStartedAt?.toISOString() ?? null,
  }))
}

export async function channelVideosRoutes(
  app: FastifyInstance,
  { youtube, reads, sessions }: { youtube: YouTube; reads: VideoReads; sessions: Pick<SessionsStore, 'listSets'> },
) {
  const api = zodRoutes(app)
  // The messages of the time range's schemas are whole sentences, which are sent as they are.
  app.setSchemaErrorFormatter(firstIssue)
  // What was read through the credentials entered last, or null when it failed, kept for VIDEOS_KEPT_FOR_MS: another
  // channel, or another key, reads them again.
  const videos = cachedFor(
    (credentials: YouTubeCredentials) =>
      readVideos(youtube, credentials).catch((error: unknown) => {
        // YouTube's own errors never have the key (see youtube.ts).
        app.log.error(error, "Failed to read the YouTube channel's videos")
        return null
      }),
    (a, b) => a.channelId === b.channelId && a.apiKey === b.apiKey,
    (_, startedAt) => startedAt + VIDEOS_KEPT_FOR_MS,
  )

  api.get(
    '/api/admin/video/youtube-videos',
    {
      config: { access: 'team', tool: { title: 'Voir les vidéos YouTube' } },
      schema: {
        operationId: 'list_youtube_videos',
        summary:
          "The YouTube channel's public videos, the most recent first, each with the set it's linked to, if any, or only those that match the filters given: whether they're linked to a set, and when they're dated: when their live started, or when they were published if they weren't lives. There are many: narrow them with the filters, e.g. `linked` false and a few months at a time",
        tags: ['Video'],
        querystring: recordingsQuery('videos', 'are dated'),
        response: { 200: z.object({ ok: z.literal(true), total: Total, videos: z.array(YouTubeVideo) }), 503: ApiError },
      },
    },
    async (request, reply) => {
      const current = await reads.current()
      if (current === undefined) return reply.status(503).send(NOT_LOADED)
      if (current === null) return reply.status(503).send(NOT_ENTERED)
      const read = await videos(current.credentials)
      if (!read) return reply.status(503).send(UNAVAILABLE)
      const dateOf = (video: Video) => video.liveStartedAt ?? video.publishedAt
      const listed = recordingsList(read, dateOf, await linkedSets(sessions, (set) => set.youtubeVideoId), request.query)
      return { ok: true as const, total: listed.length, videos: listed }
    },
  )
}
