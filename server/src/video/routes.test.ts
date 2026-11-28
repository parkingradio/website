import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import type { FastifyBaseLogger } from 'fastify'
import { DrizzleQueryError } from 'drizzle-orm'
import fastifyCookie from '@fastify/cookie'

import { useZodSchemas } from '../api/schemas.js'
import { acceptSessions, sessionCookies } from '../admins/test-sessions.js'
import { inQuebecTime } from '../api/formats.js'
import type { YouTubeCredentials } from './credentials.js'
import { videoReads } from './reads.js'
import type { VideoReads } from './reads.js'
import { videoRoutes } from './routes.js'
import { youTubeStandInRoutes } from './stand-in-routes.js'
import { STAND_IN_VIDEOS } from './stand-in-videos.js'
import { NOT_AN_API_KEY, YouTubeKeyRefused } from './youtube.js'
import type { Uploads, YouTube } from './youtube.js'
import { youTubeStandIn } from './youtube-stand-in.js'

const channel = vi.fn<YouTube['channel']>()
const uploads = vi.fn<YouTube['uploads']>()

// The credentials, as the database would keep them.
let entered: YouTubeCredentials | null = null
const load = vi.fn<() => Promise<YouTubeCredentials | null>>()
const save = vi.fn<(credentials: YouTubeCredentials) => Promise<void>>()

const NOW = new Date('2026-10-01T12:00:00Z').getTime()
const MINUTE = 60 * 1000

const CHANNEL_ID = 'UCvMw4qUIPPwkcZmBRRS0vNA'
const OTHER_CHANNEL_ID = 'UC_other-channel-0123456'
const ENTERED: YouTubeCredentials = {
  channelId: CHANNEL_ID,
  apiKey: 'the-key',
  uploadsPlaylistId: 'UUvMw4qUIPPwkcZmBRRS0vNA',
  updatedBy: 'someone@example.com',
  updatedAt: new Date(NOW - 48 * 60 * MINUTE),
}

const VIDEO = 'dQw4w9WgXcQ'
const newest = (id: string | null): Uploads => ({ newest: id, lives: [], scheduled: [] })

// What the routes of the last app built read from YouTube.
let reads: VideoReads

// The routes, with what they read from YouTube, which, unlike the server, only reads when it's asked to, or when the
// credentials are entered. With `standIn`, through the stand-in for YouTube, rather than `channel` and `uploads`.
async function buildApp({ logs, standIn = false }: { logs?: string[]; standIn?: boolean } = {}) {
  const app = Fastify({ logger: logs ? { stream: { write: (line: string) => logs.push(line) } } : false })
  useZodSchemas(app)
  await app.register(fastifyCookie)
  acceptSessions(app)
  const youtubeStandIn = standIn ? youTubeStandIn(() => new Date(NOW)) : null
  const youtube = youtubeStandIn ?? { channel, uploads }
  const credentials = { load, save }
  reads = videoReads({ youtube, credentials, log: app.log as FastifyBaseLogger })
  await app.register(videoRoutes, { youtube, credentials, reads })
  if (youtubeStandIn) await app.register(youTubeStandInRoutes, { standIn: youtubeStandIn, reads })
  return app
}

type App = Awaited<ReturnType<typeof buildApp>>

async function video(app: App) {
  const response = await app.inject({ method: 'GET', url: '/api/video' })
  return { status: response.statusCode, body: response.json() }
}

const URL = '/api/admin/video/credentials'
const LIVE_URL = '/api/admin/video/live'

async function credentials(app: App) {
  return (await app.inject({ method: 'GET', url: URL, cookies: await sessionCookies() })).json()
}

async function liveNow(app: App) {
  const response = await app.inject({ method: 'GET', url: LIVE_URL, cookies: await sessionCookies() })
  return { status: response.statusCode, body: response.json() }
}

async function send(app: App, method: 'PUT' | 'POST', url: string, body: unknown) {
  return app.inject({
    method,
    url,
    headers: { 'content-type': 'application/json' },
    payload: JSON.stringify(body),
    cookies: await sessionCookies(),
  })
}

const put = (app: App, body: unknown) => send(app, 'PUT', URL, body)

describe('video routes', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    process.env.JWT_SECRET = 'test-secret'
    channel.mockReset().mockResolvedValue({ uploadsPlaylistId: 'UU_other-channel-0123456' })
    uploads.mockReset().mockResolvedValue(newest(VIDEO))
    entered = ENTERED
    load.mockReset().mockImplementation(async () => entered)
    save.mockReset().mockImplementation(async (credentials) => {
      entered = credentials
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    delete process.env.JWT_SECRET
  })

  describe('GET /api/video', () => {
    it("gives the channel's newest upload, read with the credentials that were entered, without asking YouTube again", async () => {
      const app = await buildApp()

      expect(await video(app)).toEqual({ status: 200, body: { video: { id: VIDEO } } })
      expect(await video(app)).toEqual({ status: 200, body: { video: { id: VIDEO } } })
      expect(uploads).toHaveBeenCalledExactlyOnceWith('the-key', ENTERED.uploadsPlaylistId, expect.any(AbortSignal))
      expect(load).toHaveBeenCalledOnce()
    })

    it('gives no video when the channel has no uploads', async () => {
      uploads.mockResolvedValue(newest(null))
      const app = await buildApp()

      expect(await video(app)).toEqual({ status: 200, body: { video: null } })
    })

    it('responds 503 until the credentials have been entered, without asking YouTube', async () => {
      entered = null
      const app = await buildApp()

      expect(await video(app)).toEqual({ status: 503, body: { ok: false, error: 'The video is unavailable right now' } })
      expect(uploads).not.toHaveBeenCalled()
    })

    it("responds 503, without YouTube's error, until a read succeeds", async () => {
      uploads.mockRejectedValue(new YouTubeKeyRefused('YouTube refused this key: API key not valid.'))
      const app = await buildApp()

      expect(await video(app)).toEqual({ status: 503, body: { ok: false, error: 'The video is unavailable right now' } })

      uploads.mockResolvedValue(newest(VIDEO))
      await reads.refresh()
      expect(await video(app)).toEqual({ status: 200, body: { video: { id: VIDEO } } })
    })

    it('responds 503 until the credentials have been loaded', async () => {
      load.mockRejectedValueOnce(new Error('connection refused'))
      const app = await buildApp()

      expect((await video(app)).status).toBe(503)
      expect((await video(app)).status).toBe(200)
    })
  })

  describe('GET /api/admin/video/credentials', () => {
    it('returns null until the credentials have been entered', async () => {
      entered = null
      const app = await buildApp()

      expect(await credentials(app)).toEqual({ ok: true, credentials: null })
    })

    it('returns the channel, who entered the credentials and when, and that the last read succeeded, but never the key', async () => {
      const app = await buildApp()

      const response = await credentials(app)

      expect(response).toEqual({
        ok: true,
        credentials: { channelId: CHANNEL_ID, updatedBy: 'someone@example.com', updatedAt: inQuebecTime(ENTERED.updatedAt), error: null },
      })
      expect(JSON.stringify(response)).not.toContain('the-key')
    })

    it('says why the last read failed, until one succeeds', async () => {
      const app = await buildApp()
      await video(app)

      uploads.mockRejectedValue(new YouTubeKeyRefused('YouTube refused this key: API key expired.'))
      await reads.refresh()
      expect((await credentials(app)).credentials.error).toBe('YouTube refused this key: API key expired.')
      expect((await video(app)).body).toEqual({ video: { id: VIDEO } })

      uploads.mockResolvedValue(newest(VIDEO))
      await reads.refresh()
      expect((await credentials(app)).credentials.error).toBeNull()
    })

    it("responds 503 until the credentials have been loaded, rather than saying they haven't been entered", async () => {
      load.mockRejectedValueOnce(new Error('connection refused'))
      const app = await buildApp()

      const response = await app.inject({ method: 'GET', url: URL, cookies: await sessionCookies() })
      expect(response.statusCode).toBe(503)
      expect(response.json()).toEqual({ ok: false, error: 'The YouTube credentials cannot be loaded right now' })
    })
  })

  describe('/api/admin/video/credentials', () => {
    it.each([
      ['GET', URL],
      ['PUT', URL],
      ['POST', `${URL}/check`],
      ['GET', LIVE_URL],
    ] as const)('%s %s requires a session', async (method, url) => {
      const app = await buildApp()

      const response = await app.inject({ method, url, payload: method === 'GET' ? undefined : { channelId: CHANNEL_ID, apiKey: 'key' } })

      expect(response.statusCode).toBe(401)
      expect(channel).not.toHaveBeenCalled()
    })

    it('saves the credentials, trimmed, with the uploads of the channel, once YouTube accepts the key and finds the channel', async () => {
      entered = null
      const app = await buildApp()

      const response = await put(app, { channelId: ` ${OTHER_CHANNEL_ID} `, apiKey: ' new-key ' })

      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({
        ok: true,
        credentials: { channelId: OTHER_CHANNEL_ID, updatedBy: 'admin@example.com', updatedAt: '2026-10-01T08:00:00-04:00', error: null },
      })
      expect(channel).toHaveBeenCalledExactlyOnceWith('new-key', OTHER_CHANNEL_ID)
      expect(save).toHaveBeenCalledExactlyOnceWith({
        channelId: OTHER_CHANNEL_ID,
        apiKey: 'new-key',
        uploadsPlaylistId: 'UU_other-channel-0123456',
        updatedBy: 'admin@example.com',
        updatedAt: new Date(NOW),
      })
    })

    it('reads YouTube right away through them', async () => {
      entered = null
      const app = await buildApp()
      expect((await video(app)).status).toBe(503)

      await put(app, { channelId: OTHER_CHANNEL_ID, apiKey: 'new-key' })
      expect(uploads).toHaveBeenCalledExactlyOnceWith('new-key', 'UU_other-channel-0123456', expect.any(AbortSignal))

      expect((await video(app)).body).toEqual({ video: { id: VIDEO } })
      expect(uploads).toHaveBeenCalledOnce()
    })

    it('says why the read it makes right away failed, though the credentials are saved, and gives that error from then on', async () => {
      const app = await buildApp()
      await video(app)
      uploads.mockRejectedValue(new Error('YouTube cannot be reached: fetch failed'))

      const response = await put(app, { channelId: OTHER_CHANNEL_ID, apiKey: 'new-key' })

      expect(response.statusCode).toBe(200)
      expect(response.json().credentials.error).toBe('YouTube cannot be reached: fetch failed')
      expect(save).toHaveBeenCalledOnce()
      expect((await credentials(app)).credentials).toMatchObject({ channelId: OTHER_CHANNEL_ID, error: 'YouTube cannot be reached: fetch failed' })
    })

    it('goes on with the video it read before with a new key for the same channel, and starts over with another channel', async () => {
      const app = await buildApp()
      await video(app)
      uploads.mockRejectedValue(new Error('YouTube cannot be reached: fetch failed'))

      await put(app, { channelId: CHANNEL_ID, apiKey: 'new-key' })
      expect((await video(app)).body).toEqual({ video: { id: VIDEO } })

      await put(app, { channelId: OTHER_CHANNEL_ID, apiKey: 'new-key' })
      expect((await video(app)).status).toBe(503)
    })

    it('keeps the key out of the logs and the response when the database fails to save it', async () => {
      const cause = Object.assign(new Error('terminating connection due to administrator command'), { code: '57P01' })
      const query = 'insert into "youtube_credentials" ("id", "channel_id", "api_key") values (default, $1, $2)'
      save.mockRejectedValueOnce(new DrizzleQueryError(query, [CHANNEL_ID, 'new-key'], cause))
      const logs: string[] = []
      const app = await buildApp({ logs })

      const response = await put(app, { channelId: CHANNEL_ID, apiKey: 'new-key' })

      expect(response.statusCode).toBe(500)
      expect(response.json()).toEqual({ ok: false, error: 'Internal server error' })
      expect(logs.join('')).toContain('57P01')
      expect(logs.join('')).not.toContain('new-key')
    })

    it('checks credentials with YouTube without saving them', async () => {
      const app = await buildApp()
      await video(app)

      const response = await send(app, 'POST', `${URL}/check`, { channelId: ` ${OTHER_CHANNEL_ID} `, apiKey: ' new-key ' })

      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({ ok: true })
      expect(channel).toHaveBeenCalledExactlyOnceWith('new-key', OTHER_CHANNEL_ID)
      expect(save).not.toHaveBeenCalled()
      await reads.refresh()
      expect(uploads).toHaveBeenLastCalledWith('the-key', ENTERED.uploadsPlaylistId, expect.any(AbortSignal))
    })

    // Saving them checks them too, the same way.
    describe.each([
      ['PUT', URL],
      ['POST', `${URL}/check`],
    ] as const)('%s %s', (method, url) => {
      const sendTo = (app: App, body: unknown) => send(app, method, url, body)
      const NOT_A_CHANNEL = "`channelId`: Not a YouTube channel's id, which is UC then 22 letters, digits, - or _"

      it.each([
        ['the channel id is missing', { apiKey: 'key' }, '`channelId`: Invalid input: expected string, received undefined'],
        ['the key is missing', { channelId: CHANNEL_ID }, '`apiKey`: Invalid input: expected string, received undefined'],
        ['the channel id is blank', { channelId: '  ', apiKey: 'key' }, NOT_A_CHANNEL],
        ['the channel id is a handle', { channelId: '@parkingradio', apiKey: 'key' }, NOT_A_CHANNEL],
        ['the channel id is a link', { channelId: `https://www.youtube.com/channel/${CHANNEL_ID}`, apiKey: 'key' }, NOT_A_CHANNEL],
        ['the channel id names two channels', { channelId: `${CHANNEL_ID},${CHANNEL_ID}`, apiKey: 'key' }, NOT_A_CHANNEL],
        ['the key is blank', { channelId: CHANNEL_ID, apiKey: ' ' }, '`apiKey`: Too small: expected string to have >=1 characters'],
        ['the key is too long', { channelId: CHANNEL_ID, apiKey: 'x'.repeat(201) }, '`apiKey`: Too big: expected string to have <=200 characters'],
        ['the key has a line break in it', { channelId: CHANNEL_ID, apiKey: 'the-key\nline' }, `\`apiKey\`: ${NOT_AN_API_KEY}`],
        ['the key has a space in it', { channelId: CHANNEL_ID, apiKey: 'the key' }, `\`apiKey\`: ${NOT_AN_API_KEY}`],
        ['the body is null', null, 'body: Invalid input: expected object, received null'],
      ])('responds 400 when %s, saying why, without asking YouTube', async (_, body, error) => {
        const app = await buildApp()

        const response = await sendTo(app, body)

        expect(response.statusCode).toBe(400)
        expect(response.json()).toEqual({ ok: false, error })
        expect(channel).not.toHaveBeenCalled()
        expect(save).not.toHaveBeenCalled()
      })

      it("doesn't quote a key that isn't in its format, in the response or in the logs", async () => {
        const logs: string[] = []
        const app = await buildApp({ logs })

        const response = await sendTo(app, { channelId: CHANNEL_ID, apiKey: ' the-secret\nline ' })

        expect(response.statusCode).toBe(400)
        expect(response.body).not.toContain('the-secret')
        expect(logs.join('')).toContain(NOT_AN_API_KEY)
        expect(logs.join('')).not.toContain('the-secret')
      })

      it('responds 400, saying why, and keeps the credentials it had, when YouTube refuses the key', async () => {
        channel.mockRejectedValue(new YouTubeKeyRefused('YouTube refused this key: API key not valid. Please pass a valid API key.'))
        const app = await buildApp()

        const response = await sendTo(app, { channelId: CHANNEL_ID, apiKey: 'wrong-key' })

        expect(response.statusCode).toBe(400)
        expect(response.json()).toEqual({ ok: false, error: 'YouTube refused this key: API key not valid. Please pass a valid API key.' })
        expect(save).not.toHaveBeenCalled()
      })

      it('responds 400 when YouTube finds no such channel', async () => {
        channel.mockResolvedValue(null)
        const app = await buildApp()

        const response = await sendTo(app, { channelId: OTHER_CHANNEL_ID, apiKey: 'key' })

        expect(response.statusCode).toBe(400)
        expect(response.json()).toEqual({ ok: false, error: 'YouTube finds no such channel' })
        expect(save).not.toHaveBeenCalled()
      })

      it("responds 503 when YouTube can't be reached, or refuses requests for now", async () => {
        channel.mockRejectedValue(new Error('YouTube refuses requests for now: Quota exceeded.'))
        const app = await buildApp()

        const response = await sendTo(app, { channelId: CHANNEL_ID, apiKey: 'key' })

        expect(response.statusCode).toBe(503)
        expect(response.json()).toEqual({ ok: false, error: 'The credentials cannot be checked with YouTube: YouTube refuses requests for now: Quota exceeded.' })
        expect(save).not.toHaveBeenCalled()
      })
    })
  })

  describe('GET /api/admin/video/live', () => {
    const LIVE = { id: 'liveVideo01', title: 'NUIT EN DIRECT', startedAt: new Date('2026-10-01T11:55:00Z') }
    const SCHEDULED = { id: 'scheduled01', title: 'PROCHAINE NUIT', scheduledStart: new Date('2026-10-02T01:00:00Z') }

    it('gives the live, with when YouTube says it started, and the scheduled lives', async () => {
      uploads.mockResolvedValue({ newest: SCHEDULED.id, lives: [LIVE], scheduled: [SCHEDULED] })
      const app = await buildApp()

      expect(await liveNow(app)).toEqual({
        status: 200,
        body: {
          ok: true,
          credentialsEntered: true,
          live: { id: LIVE.id, title: LIVE.title, startedAt: '2026-10-01T07:55:00-04:00' },
          scheduled: [{ id: SCHEDULED.id, title: SCHEDULED.title, scheduledStart: '2026-10-01T21:00:00-04:00' }],
          error: null,
        },
      })
    })

    it('says that none is detected, and why the last read failed, if it did', async () => {
      uploads.mockRejectedValue(new Error('YouTube cannot be reached: fetch failed'))
      const app = await buildApp()

      expect((await liveNow(app)).body).toEqual({ ok: true, credentialsEntered: true, live: null, scheduled: [], error: 'YouTube cannot be reached: fetch failed' })
    })

    it('says that the credentials have not been entered, only once it knows', async () => {
      load.mockRejectedValueOnce(new Error('connection refused'))
      entered = null
      const app = await buildApp()

      expect(await liveNow(app)).toEqual({ status: 503, body: { ok: false, error: 'The YouTube credentials cannot be loaded right now' } })
      expect((await liveNow(app)).body).toEqual({ ok: true, credentialsEntered: false, live: null, scheduled: [], error: null })
    })
  })

  describe('the stand-in for YouTube', () => {
    const standIn = (app: App, method: 'POST' | 'DELETE', what: 'live' | 'scheduled') =>
      app.inject({ method, url: `/api/youtube-stand-in/${what}` }).then((response) => ({ status: response.statusCode, body: response.json() }))

    it('has its uploads, newest first, and accepts any credentials', async () => {
      const app = await buildApp({ standIn: true })

      expect((await video(app)).body).toEqual({ video: { id: STAND_IN_VIDEOS[0] } })
      expect((await put(app, { channelId: OTHER_CHANNEL_ID, apiKey: 'any-key' })).statusCode).toBe(200)
    })

    it('schedules, starts and ends lives, which are seen as soon as it responds', async () => {
      const app = await buildApp({ standIn: true })
      await video(app)

      const scheduled = await standIn(app, 'POST', 'scheduled')
      expect(scheduled).toEqual({ status: 200, body: { ok: true, video: { id: expect.stringMatching(/^[\w-]{11}$/), title: expect.any(String) } } })
      const { id, title } = scheduled.body.video
      expect((await liveNow(app)).body).toMatchObject({
        live: null,
        scheduled: [{ id, title, scheduledStart: inQuebecTime(new Date(NOW + 24 * 60 * MINUTE)) }],
      })
      expect((await video(app)).body).toEqual({ video: { id } })

      // The live scheduled soonest is the one that starts.
      expect(await standIn(app, 'POST', 'live')).toEqual({ status: 200, body: { ok: true, video: { id, title } } })
      expect((await liveNow(app)).body).toMatchObject({ live: { id, startedAt: inQuebecTime(new Date(NOW)) }, scheduled: [] })

      expect(await standIn(app, 'DELETE', 'live')).toEqual({ status: 200, body: { ok: true } })
      expect((await liveNow(app)).body).toMatchObject({ live: null, scheduled: [] })
      expect((await video(app)).body).toEqual({ video: { id } })

      // Without one, it changes nothing.
      expect(await standIn(app, 'DELETE', 'live')).toEqual({ status: 200, body: { ok: true } })

      // Without one scheduled, a new one starts.
      const started = await standIn(app, 'POST', 'live')
      expect(started.body.video.id).not.toBe(id)
      expect((await liveNow(app)).body.live).toMatchObject({ id: started.body.video.id })
    })

    it("doesn't exist without the stand-in", async () => {
      const app = await buildApp()

      expect((await standIn(app, 'POST', 'live')).status).toBe(404)
    })
  })
})
