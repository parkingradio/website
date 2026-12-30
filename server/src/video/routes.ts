import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { Timestamp, zodRoutes } from '../api/schemas.js'
import { YOUTUBE_VIDEO_ID } from '../sessions/links.js'
import type { VideoReads } from './reads.js'
import type { Live, YouTube } from './youtube.js'

// The YouTube channel's lives (see docs/design/server/video.md).

const VideoId = z.string().regex(YOUTUBE_VIDEO_ID).meta({ description: "The video's id on YouTube" })
const VideoTitle = z.string().meta({ description: "The video's title on YouTube" })

// The channel's live, as the team endpoints and `GET /api/on-air` give it.
export const LiveVideo = z
  .object({ id: VideoId, title: VideoTitle, startedAt: Timestamp.meta({ description: 'When YouTube says it started' }) })
  .meta({ id: 'LiveVideo' })

export function liveVideo(live: Live): z.infer<typeof LiveVideo> {
  return { id: live.id, title: live.title, startedAt: live.startedAt.toISOString() }
}

// What `GET /api/admin/video/live` responds.
const VideoLive = z
  .object({
    ok: z.literal(true),
    connected: z.boolean().meta({ description: "Whether the channel is connected, with its Google login. Until it is, no live is detected. Also true when the database couldn't be read to tell, which `error` then says" }),
    live: LiveVideo.extend({ chatPage: z.string().nullable().meta({ description: "The page that shows the live's chat, on YouTube, or null when it has none" }) })
      .nullable()
      .meta({ description: 'The live, or null when none is detected, e.g. while no read has succeeded, or once one has failed 5 minutes or more after the last that did' }),
    scheduled: z
      .array(
        z.object({
          id: VideoId,
          title: VideoTitle,
          scheduledStart: Timestamp.meta({ description: "When it is scheduled to start, which isn't when it really starts" }),
        }),
      )
      .meta({ description: 'The scheduled lives, the soonest first' }),
    error: z.string().nullable().meta({ description: "Why the last read of the lives failed, e.g. because the channel's login doesn't work anymore, or null" }),
  })
  .meta({ id: 'VideoLive' })

export async function videoRoutes(app: FastifyInstance, { reads, youtube }: { reads: Pick<VideoReads, 'current'>; youtube: Pick<YouTube, 'chatPageOf'> }) {
  const api = zodRoutes(app)

  api.get(
    '/api/admin/video/live',
    {
      config: { access: 'staff', tool: { title: 'Voir le direct YouTube' } },
      schema: {
        operationId: 'get_youtube_live',
        summary: 'Whether the YouTube channel is live, with which video and since when, its scheduled lives, and why the last read failed, if it did',
        tags: ['Video'],
        response: { 200: VideoLive },
      },
    },
    async () => {
      const read = await reads.current()
      const live = read?.live ?? null
      return {
        ok: true as const,
        connected: read !== null,
        live: live && { ...liveVideo(live), chatPage: live.chatId ? youtube.chatPageOf(live.id) : null },
        scheduled: (read?.scheduled ?? []).map((live) => ({ ...live, scheduledStart: live.scheduledStart.toISOString() })),
        error: read?.error ?? null,
      }
    },
  )
}
