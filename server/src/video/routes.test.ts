import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import type { FastifyBaseLogger } from 'fastify'
import fastifyCookie from '@fastify/cookie'

import { useZodSchemas } from '../api/schemas.js'
import { acceptSessions, sessionCookies } from '../team/test-sessions.js'
import { inQuebecTime } from '../api/formats.js'
import type { GoogleLogin } from './google-login.js'
import { videoReads } from './reads.js'
import { videoRoutes } from './routes.js'
import { youTubeStandInRoutes } from './stand-in-routes.js'
import type { YouTube } from './youtube.js'
import { youTubeStandIn } from './youtube-stand-in.js'

const NOW = new Date('2026-10-01T12:00:00Z').getTime()
const MINUTE = 60 * 1000

const uploads = vi.fn<YouTube['uploads']>()
const accessToken = vi.fn<GoogleLogin['accessToken']>()

const LIVE = { id: 'liveVideo01', title: 'NUIT EN DIRECT', startedAt: new Date('2026-10-01T11:55:00Z'), chatId: 'the-chat' }
const LIVE_NOW = { id: LIVE.id, title: LIVE.title, startedAt: '2026-10-01T07:55:00-04:00', chatPage: 'https://chat.example.test/liveVideo01' }

// The routes, with what they read from YouTube, which, unlike the server, only reads when it's asked to. With `standIn`,
// through the stand-in for YouTube, rather than `uploads`.
async function buildApp({ standIn = false } = {}) {
  const app = Fastify()
  useZodSchemas(app)
  await app.register(fastifyCookie)
  acceptSessions(app)
  const youtubeStandIn = standIn ? youTubeStandIn(() => new Date(NOW)) : null
  const reads = videoReads({ youtube: youtubeStandIn ?? { uploads }, login: { accessToken }, sessions: { pendingBroadcasts: async () => [], startBroadcasts: async () => [] }, log: app.log as FastifyBaseLogger })
  await app.register(videoRoutes, { reads, youtube: youtubeStandIn ?? { chatPageOf: (videoId) => `https://chat.example.test/${videoId}` } })
  if (youtubeStandIn) await app.register(youTubeStandInRoutes, { standIn: youtubeStandIn, reads })
  return app
}

type App = Awaited<ReturnType<typeof buildApp>>

async function liveNow(app: App) {
  const response = await app.inject({ method: 'GET', url: '/api/admin/video/live', cookies: await sessionCookies() })
  return { status: response.statusCode, body: response.json() }
}

describe('video routes', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    process.env.JWT_SECRET = 'test-secret'
    uploads.mockReset()
    accessToken.mockReset().mockResolvedValue({ token: 'the-access-token', uploadsPlaylistId: 'UUvMw4qUIPPwkcZmBRRS0vNA' })
  })

  afterEach(() => {
    vi.useRealTimers()
    delete process.env.JWT_SECRET
  })

  describe('GET /api/admin/video/live', () => {
    const SCHEDULED = { id: 'scheduled01', title: 'PROCHAINE NUIT', scheduledStart: new Date('2026-10-02T01:00:00Z') }

    it('gives the live, with when YouTube says it started, and the scheduled lives', async () => {
      uploads.mockResolvedValue({ lives: [LIVE], scheduled: [SCHEDULED], started: [] })
      const app = await buildApp()

      expect(await liveNow(app)).toEqual({
        status: 200,
        body: {
          ok: true,
          connected: true,
          live: LIVE_NOW,
          scheduled: [{ id: SCHEDULED.id, title: SCHEDULED.title, scheduledStart: '2026-10-01T21:00:00-04:00' }],
          error: null,
        },
      })
    })

    it('gives no page of the chat of a live that has none', async () => {
      uploads.mockResolvedValue({ lives: [{ ...LIVE, chatId: undefined }], scheduled: [], started: [] })
      expect((await liveNow(await buildApp())).body.live).toEqual({ ...LIVE_NOW, chatPage: null })
    })

    it('says that none is detected, and why the last read failed, if it did', async () => {
      uploads.mockRejectedValue(new Error('Google cannot be reached: fetch failed'))
      const app = await buildApp()

      expect((await liveNow(app)).body).toEqual({ ok: true, connected: true, live: null, scheduled: [], error: 'Google cannot be reached: fetch failed' })
    })

    it("says that the channel isn't connected", async () => {
      accessToken.mockResolvedValue(null)

      expect((await liveNow(await buildApp())).body).toEqual({ ok: true, connected: false, live: null, scheduled: [], error: null })
    })
  })

  describe('the stand-in for YouTube', () => {
    const standIn = (app: App, method: 'POST' | 'DELETE', what: 'live' | 'scheduled') =>
      app.inject({ method, url: `/api/youtube-stand-in/${what}` }).then((response) => ({ status: response.statusCode, body: response.json() }))

    it('schedules, starts and ends lives, which are seen as soon as it responds', async () => {
      const app = await buildApp({ standIn: true })
      expect((await liveNow(app)).body).toMatchObject({ live: null, scheduled: [], error: null })

      const scheduled = await standIn(app, 'POST', 'scheduled')
      expect(scheduled).toEqual({ status: 200, body: { ok: true, video: { id: expect.stringMatching(/^[\w-]{11}$/), title: expect.any(String) } } })
      const { id, title } = scheduled.body.video
      expect((await liveNow(app)).body).toMatchObject({
        live: null,
        scheduled: [{ id, title, scheduledStart: inQuebecTime(new Date(NOW + 24 * 60 * MINUTE)) }],
      })

      // The live scheduled soonest is the one that starts.
      expect(await standIn(app, 'POST', 'live')).toEqual({ status: 200, body: { ok: true, video: { id, title } } })
      expect((await liveNow(app)).body).toMatchObject({ live: { id, startedAt: inQuebecTime(new Date(NOW)) }, scheduled: [] })

      expect(await standIn(app, 'DELETE', 'live')).toEqual({ status: 200, body: { ok: true } })
      expect((await liveNow(app)).body).toMatchObject({ live: null, scheduled: [] })

      // Without one, it changes nothing.
      expect(await standIn(app, 'DELETE', 'live')).toEqual({ status: 200, body: { ok: true } })

      // Without one scheduled, a new one starts.
      const started = await standIn(app, 'POST', 'live')
      expect(started.body.video.id).not.toBe(id)
      expect((await liveNow(app)).body.live).toMatchObject({ id: started.body.video.id })
    })

    it('starts a live with a real video it is sent, which must be a video id', async () => {
      const app = await buildApp({ standIn: true })
      await liveNow(app)
      const start = (payload: object) => app.inject({ method: 'POST', url: '/api/youtube-stand-in/live', payload })

      expect((await start({ videoId: 'jfKfPfyJRdk' })).json()).toEqual({ ok: true, video: { id: 'jfKfPfyJRdk', title: expect.any(String) } })
      expect((await liveNow(app)).body.live).toMatchObject({ id: 'jfKfPfyJRdk' })
      expect((await start({ videoId: 'not a video' })).statusCode).toBe(400)
    })

    it("serves the page that the site embeds, with the chat of the live under way, or no message", async () => {
      const app = await buildApp({ standIn: true })
      await liveNow(app)
      await standIn(app, 'POST', 'live')
      const { chatPage } = (await liveNow(app)).body.live
      const page = async () => (await app.inject({ method: 'GET', url: `${chatPage}?embed_domain=localhost` })).body
      const write = (text: string) => app.inject({ method: 'POST', url: '/api/youtube-stand-in/chat', payload: { author: 'Léa', text } })

      expect((await write('Allo')).statusCode).toBe(200)
      expect(await page()).toContain('<h1>Chat YouTube simulé</h1>\n<ul><li><b>Léa</b> Allo</li></ul>')
      await standIn(app, 'DELETE', 'live')
      expect(await page()).toContain('<ul></ul>')
    })

    it("doesn't exist without the stand-in", async () => {
      const app = await buildApp()

      expect((await standIn(app, 'POST', 'live')).status).toBe(404)
    })
  })
})
