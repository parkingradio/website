import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { Ok, zodRoutes } from '../api/schemas.js'
import type { VideoReads } from './reads.js'
import type { YouTubeStandIn } from './youtube-stand-in.js'

// The endpoints that simulate lives on the stand-in for YouTube, for tests and developers (see "YouTube" in the README).
// They're only registered when the server uses the stand-in, apart from the API's routes, so they're never in the OpenAPI
// document. Each one responds once the server has read the stand-in again, so that what it changes is seen right away.

const StandInLive = z.object({ ok: z.literal(true), video: z.object({ id: z.string(), title: z.string() }) })

export async function youTubeStandInRoutes(app: FastifyInstance, { standIn, reads }: { standIn: YouTubeStandIn; reads: VideoReads }) {
  const api = zodRoutes(app)

  api.post('/api/youtube-stand-in/scheduled', { schema: { response: { 200: StandInLive } } }, async () => {
    const video = standIn.scheduleLive()
    await reads.refresh()
    return { ok: true as const, video }
  })

  api.post('/api/youtube-stand-in/live', { schema: { response: { 200: StandInLive } } }, async () => {
    const video = standIn.startLive()
    await reads.refresh()
    return { ok: true as const, video }
  })

  api.delete('/api/youtube-stand-in/live', { schema: { response: { 200: Ok } } }, async () => {
    if (standIn.endLive()) await reads.refresh()
    return { ok: true as const }
  })
}
