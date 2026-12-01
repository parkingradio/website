import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { Ok, zodRoutes } from '../api/schemas.js'
import { YOUTUBE_VIDEO_ID } from '../sessions/links.js'
import type { VideoReads } from './reads.js'
import type { YouTubeStandIn } from './youtube-stand-in.js'

// The endpoints that simulate lives on the stand-in for YouTube, for tests and developers (see "YouTube" in the README).
// They're only registered when the server uses the stand-in, apart from the API's routes, so they're never in the OpenAPI
// document. Each one responds once the server has read the stand-in again, so that what it changes is seen right away.

const StandInLive = z.object({ ok: z.literal(true), video: z.object({ id: z.string(), title: z.string() }) })
// A real video, which the live is then on, so that the site can play it, e.g. to try it on a phone.
const StartLive = z.object({ videoId: z.string().regex(YOUTUBE_VIDEO_ID).optional() }).nullish()

export async function youTubeStandInRoutes(app: FastifyInstance, { standIn, reads }: { standIn: YouTubeStandIn; reads: VideoReads }) {
  const api = zodRoutes(app)

  api.post('/api/youtube-stand-in/scheduled', { schema: { response: { 200: StandInLive } } }, async () => {
    const video = standIn.scheduleLive()
    await reads.refresh()
    return { ok: true as const, video }
  })

  api.post('/api/youtube-stand-in/live', { schema: { body: StartLive, response: { 200: StandInLive } } }, async (request) => {
    const video = standIn.startLive(request.body?.videoId)
    await reads.refresh()
    return { ok: true as const, video }
  })

  api.delete('/api/youtube-stand-in/live', { schema: { response: { 200: Ok } } }, async () => {
    if (standIn.endLive()) await reads.refresh()
    return { ok: true as const }
  })
}
