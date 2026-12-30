import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import fastifyCookie from '@fastify/cookie'

import { useZodSchemas } from '../api/schemas.js'
import { acceptSessions, sessionCookies } from '../team/test-sessions.js'
import type { StoredSetWithSession } from '../sessions/store.js'
import { storedSession, storedSet } from '../sessions/test-rows.js'
import { VIDEOS_KEPT_FOR_MS, channelVideosRoutes } from './channel-videos.js'
import type { YouTubeLogin } from './google-login-store.js'
import type { GoogleLogin } from './google-login.js'
import { GoogleBusy, GoogleRefused, GoogleUnavailable, YouTubeTokenRefused } from './google.js'
import type { ChannelVideo, YouTube } from './youtube.js'

// The YouTube channel's videos, with the sets they're linked to (see "The channel's videos" in
// docs/design/server/video.md). That the sets are as the database has them is tested in recordings.db.test.ts.

const NOW = new Date('2026-12-01T12:00:00Z').getTime()
const URL = '/api/admin/video/youtube-videos'

const LOGIN: YouTubeLogin = {
  refreshToken: 'the-refresh-token',
  channelId: 'UCvMw4qUIPPwkcZmBRRS0vNA',
  handle: '@parkingdotradio',
  uploadsPlaylistId: 'UUvMw4qUIPPwkcZmBRRS0vNA',
  clientId: 'one.apps.googleusercontent.com',
  connectedBy: 'someone@example.com',
  connectedAt: new Date(NOW - 60_000),
}

// The id of the video n, of 11 characters, as YouTube's.
const id = (n: string) => `video${n}`.padEnd(11, '0')
const video = (n: string, publishedAt: string, liveStartedAt: string | null = null): ChannelVideo => ({
  id: id(n),
  title: `VIDEO ${n}`,
  publishedAt: new Date(publishedAt),
  liveStartedAt: liveStartedAt === null ? null : new Date(liveStartedAt),
})
// The second live was published after the upload, but started before it.
const VIDEOS = [video('1', '2026-10-01T12:00:00Z'), video('2', '2026-11-21T12:00:00Z', '2026-10-31T23:00:00Z'), video('3', '2026-11-20T12:00:00Z')]

const videos = vi.fn<YouTube['videos']>()
const youtube = { videos } as unknown as YouTube
// The login that's saved, or null while the channel isn't connected.
let connected: YouTubeLogin | null
const accessToken = vi.fn<GoogleLogin['accessToken']>()
const login = { accessToken, saved: async () => ({ client: null, login: connected }) }
let recorded: StoredSetWithSession[]
const listSets = vi.fn(async () => recorded)

async function buildApp({ logs = [] as string[] } = {}) {
  const app = Fastify({ logger: { stream: { write: (line: string) => logs.push(line) } } })
  useZodSchemas(app)
  await app.register(fastifyCookie)
  acceptSessions(app, { resident: 'resident' })
  await app.register(channelVideosRoutes, { youtube, login, sessions: { listSets } })
  return app
}

type App = Awaited<ReturnType<typeof buildApp>>

async function list(app: App, query = '', user = 'admin-id') {
  const response = await app.inject({ method: 'GET', url: `${URL}${query}`, cookies: await sessionCookies({ id: user, email: `${user}@example.com`, sessionVersion: 0 }) })
  return { status: response.statusCode, body: response.json() }
}

const linkedTo = (videoId: string): StoredSetWithSession => ({ set: { ...storedSet(['Ana']), youtubeVideoId: videoId }, session: storedSession({ startAt: null }) })
const ids = (body: { videos: { id: string }[] }) => body.videos.map((video) => video.id)

describe("the YouTube channel's videos", () => {
  beforeEach(() => {
    process.env.JWT_SECRET = 'test-secret'
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    videos.mockReset().mockResolvedValue(VIDEOS)
    connected = LOGIN
    accessToken.mockReset().mockResolvedValue({ token: 'the-access-token', uploadsPlaylistId: LOGIN.uploadsPlaylistId })
    recorded = []
  })

  afterEach(() => {
    vi.useRealTimers()
    delete process.env.JWT_SECRET
  })

  it('lists the public videos, the most recent first, by when their live started, or else when they were published, with their sets', async () => {
    const app = await buildApp()
    recorded = [linkedTo(id('2'))]

    const { status, body } = await list(app)

    expect(status).toBe(200)
    expect(body.total).toBe(3)
    expect(body.videos).toEqual([
      { id: id('3'), url: `https://www.youtube.com/watch?v=${id('3')}`, title: 'VIDEO 3', publishedAt: '2026-11-20T07:00:00-05:00', liveStartedAt: null, set: null },
      {
        id: id('2'),
        url: `https://www.youtube.com/watch?v=${id('2')}`,
        title: 'VIDEO 2',
        publishedAt: '2026-11-21T07:00:00-05:00',
        liveStartedAt: '2026-10-31T19:00:00-04:00',
        set: { id: 'set-Ana', status: 'planned', performers: [{ id: 'artist-Ana', name: 'Ana' }], session: { id: 'session-1', title: 'GUEST MIXES', start: null } },
      },
      { id: id('1'), url: `https://www.youtube.com/watch?v=${id('1')}`, title: 'VIDEO 1', publishedAt: '2026-10-01T08:00:00-04:00', liveStartedAt: null, set: null },
    ])
    expect(videos).toHaveBeenCalledWith('the-access-token', 'UUvMw4qUIPPwkcZmBRRS0vNA')
  })

  it('narrows them down to those linked to a set, or not, and to those dated in a time range', async () => {
    const app = await buildApp()
    recorded = [linkedTo(id('2'))]

    expect(ids((await list(app, '?linked=true')).body)).toEqual([id('2')])
    expect(ids((await list(app, '?linked=false')).body)).toEqual([id('3'), id('1')])
    // By when the live started, rather than when it was published.
    expect(ids((await list(app, '?from=2026-11-01T00:00-04:00')).body)).toEqual([id('3')])
    expect(ids((await list(app, '?to=2026-11-01T00:00-04:00')).body)).toEqual([id('2'), id('1')])
    expect((await list(app, '?from=2026-11-01T00:00-04:00&to=2026-11-01T00:00-04:00')).status).toBe(400)
    expect((await list(app, '?linked=1')).body).toEqual({ ok: false, error: '`linked` must be true or false' })
  })

  it('is for the whole team, residents included, who link their sets', async () => {
    const app = await buildApp()

    expect((await list(app, '', 'resident')).status).toBe(200)
    expect((await app.inject({ method: 'GET', url: URL })).statusCode).toBe(401)
  })

  it('keeps what it read, or that it failed, for 5 minutes, through the same login', async () => {
    const app = await buildApp()
    videos.mockRejectedValue(new GoogleUnavailable('Google refuses requests for now: quotaExceeded'))

    expect(await list(app)).toEqual({ status: 503, body: { ok: false, error: "YouTube's videos cannot be read right now" } })
    videos.mockResolvedValue(VIDEOS)
    vi.setSystemTime(NOW + VIDEOS_KEPT_FOR_MS - 1)
    expect((await list(app)).status).toBe(503)
    expect(videos).toHaveBeenCalledTimes(1)

    vi.setSystemTime(NOW + VIDEOS_KEPT_FOR_MS)
    expect((await list(app)).body.total).toBe(3)
    videos.mockResolvedValue([])
    expect((await list(app)).body.total).toBe(3)
    expect(videos).toHaveBeenCalledTimes(2)
  })

  it('shares a read under way between requests', async () => {
    const app = await buildApp()

    const responses = await Promise.all([list(app), list(app), list(app)])

    expect(responses.map(({ status }) => status)).toEqual([200, 200, 200])
    expect(videos).toHaveBeenCalledTimes(1)
  })

  it('reads them again once the channel is connected again, even when they could not be read before', async () => {
    const app = await buildApp()
    accessToken.mockRejectedValueOnce(new GoogleRefused('Google ended the login', 'invalid_grant'))
    expect(await list(app)).toEqual({ status: 503, body: { ok: false, error: "YouTube's videos cannot be read right now" } })
    expect(videos).not.toHaveBeenCalled()

    connected = { ...LOGIN, connectedAt: new Date(NOW) }
    expect((await list(app)).status).toBe(200)
    expect(videos).toHaveBeenCalledExactlyOnceWith('the-access-token', LOGIN.uploadsPlaylistId)
  })

  it("logs that they couldn't be read as an error, but only as a warning when the lives' reads alert someone already: the login doesn't work, or the quota is used up", async () => {
    const logs: string[] = []
    const app = await buildApp({ logs })
    const failures = () => logs.map((line) => JSON.parse(line)).filter(({ msg }) => msg === "Failed to read the YouTube channel's videos").map(({ level }) => level)
    accessToken.mockRejectedValue(new GoogleRefused('Google ended the login', 'invalid_grant'))
    await list(app)
    vi.setSystemTime(NOW + VIDEOS_KEPT_FOR_MS)
    await list(app)
    expect(failures()).toEqual([40, 40])

    accessToken.mockRejectedValue(new GoogleUnavailable('Google cannot be reached: fetch failed'))
    vi.setSystemTime(NOW + 2 * VIDEOS_KEPT_FOR_MS)
    await list(app)
    expect(failures()).toEqual([40, 40, 50])

    accessToken.mockResolvedValue({ token: 'the-access-token', uploadsPlaylistId: LOGIN.uploadsPlaylistId })
    videos.mockRejectedValue(new YouTubeTokenRefused('YouTube refused the access token'))
    vi.setSystemTime(NOW + 3 * VIDEOS_KEPT_FOR_MS)
    await list(app)
    expect(failures()).toEqual([40, 40, 50, 50])

    videos.mockRejectedValue(new GoogleBusy('Google refuses requests for now: quotaExceeded', true))
    vi.setSystemTime(NOW + 4 * VIDEOS_KEPT_FOR_MS)
    await list(app)
    videos.mockRejectedValue(new GoogleBusy('Google refuses requests for now: rateLimitExceeded'))
    vi.setSystemTime(NOW + 5 * VIDEOS_KEPT_FOR_MS)
    await list(app)
    expect(failures()).toEqual([40, 40, 50, 50, 40, 50])
  })

  it("fails with 503 while the channel isn't connected", async () => {
    const app = await buildApp()
    connected = null

    expect(await list(app)).toEqual({ status: 503, body: { ok: false, error: 'The YouTube channel is not connected' } })
    expect(videos).not.toHaveBeenCalled()
  })
})
