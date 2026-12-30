import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { ApiError, Ok, zodRoutes } from '../api/schemas.js'
import { standInChatPage } from '../core/stand-in-chat-page.js'
import { YOUTUBE_VIDEO_ID } from '../sessions/links.js'
import type { VideoReads } from './reads.js'
import { CHAT_PAGE } from './youtube-stand-in.js'
import type { YouTubeStandIn } from './youtube-stand-in.js'

// The endpoints that simulate lives on the stand-in for YouTube, for tests and developers (see "YouTube" in the README), and
// the page that shows the live's chat, which the site embeds in place of YouTube's. They're only registered when the server
// uses the stand-in, apart from the API's routes, so they're never in the OpenAPI document. Those that change the lives
// respond once the server has read the stand-in again, so that it's seen right away.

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

  const message = z.object({ author: z.string(), text: z.string() })
  api.post('/api/youtube-stand-in/chat', { schema: { body: message, response: { 200: Ok, 409: ApiError } } }, async (request, reply) => {
    if (!standIn.writeInChat(request.body)) return reply.status(409).send({ ok: false, error: 'There is no live to write in the chat of' })
    return { ok: true as const }
  })

  const chat = z.object({ ok: z.literal(true), messages: z.array(message) })
  api.get('/api/youtube-stand-in/chat', { schema: { response: { 200: chat, 409: ApiError } } }, async (_request, reply) => {
    const messages = standIn.chat()
    if (!messages) return reply.status(409).send({ ok: false, error: 'There is no live to read the chat of' })
    return { ok: true as const, messages: messages.map(({ author, text }) => ({ author, text })) }
  })

  standInChatPage(app, CHAT_PAGE, 'Chat YouTube simulé', () => standIn.chat() ?? [])
}
