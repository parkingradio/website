import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import type { FastifyBaseLogger } from 'fastify'
import { DrizzleQueryError } from 'drizzle-orm'
import fastifyCookie from '@fastify/cookie'

import { useZodSchemas } from '../api/schemas.js'
import { acceptSessions, sessionCookies } from '../team/test-sessions.js'
import { googleLoginRoutes } from './google-login-routes.js'
import { googleLogin } from './google-login.js'
import type { EnteredClient, YouTubeLogin } from './google-login-store.js'
import { googleStandIn } from './google-stand-in.js'
import { GoogleRefused, GoogleUnavailable, YouTubeRefused } from './google.js'
import type { Google } from './google.js'
import { videoReads } from './reads.js'
import { youTubeStandIn } from './youtube-stand-in.js'

// The endpoints of the channel's Google login, with the stand-in for Google, unless a test says otherwise. What they do is
// tested in google-login.test.ts.

const NOW = Date.parse('2026-12-27T12:00:00Z')
const URL = '/api/admin/video/google-login'
const CLIENT_URL = '/api/admin/video/google-client'
const CLIENT = { clientId: '123-abc.apps.googleusercontent.com', clientSecret: 'GOCSPX-the-secret' }
const CHANNEL_ID = 'UCvMw4qUIPPwkcZmBRRS0vNA'
const ENTERED = { clientId: CLIENT.clientId, updatedBy: 'admin@example.com', updatedAt: '2026-12-27T07:00:00-05:00' }
const REDIRECT = 'http://localhost:5173/admin/configuration/youtube'

async function setUp(overrides: Partial<Google> = {}) {
  const saved = { client: null as EnteredClient | null, login: null as YouTubeLogin | null }
  const store = {
    loadClient: async () => saved.client,
    saveClient: async (client: EnteredClient) => void (saved.client = client),
    loadLogin: async () => saved.login,
    saveLogin: vi.fn(async (login: YouTubeLogin) => void (saved.login = login)),
    deleteLogin: async () => void (saved.login = null),
  }
  const logs: string[] = []
  const app = Fastify({ logger: { stream: { write: (line: string) => logs.push(line) } } })
  useZodSchemas(app)
  await app.register(fastifyCookie)
  acceptSessions(app)
  const google = { ...googleStandIn, ...overrides }
  const login = googleLogin({ google, store, siteOrigin: 'http://localhost:5173', log: app.log as FastifyBaseLogger })
  const youtube = youTubeStandIn()
  const reads = videoReads({ youtube, login, sessions: { pendingBroadcasts: async () => [], startBroadcasts: async () => [] }, log: app.log as FastifyBaseLogger })
  await app.register(googleLoginRoutes, { login, reads })

  const send = async (method: 'GET' | 'PUT' | 'POST' | 'DELETE', url: string, payload?: object) => {
    const response = await app.inject({ method, url, payload, cookies: await sessionCookies() })
    return { status: response.statusCode, body: response.json() }
  }
  // Starts connecting, and gives what the browser comes back with.
  const start = async () => Object.fromEntries(new globalThis.URL((await send('POST', `${URL}/start`)).body.address, REDIRECT).searchParams)
  return { saved, store, logs, send, start, youtube, reads }
}

describe('the endpoints of the Google login', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    process.env.JWT_SECRET = 'test-secret'
  })

  afterEach(() => {
    vi.useRealTimers()
    delete process.env.JWT_SECRET
  })

  it('enter the client, connect the channel, and disconnect it, without ever giving a secret, or logging one', async () => {
    const { send, start, saved, logs } = await setUp()
    expect(await send('GET', URL)).toEqual({ status: 200, body: { ok: true, redirectAddress: REDIRECT, client: null, login: null } })

    const entered = { ok: true, redirectAddress: REDIRECT, client: ENTERED, login: null }
    expect(await send('PUT', CLIENT_URL, { clientId: ` ${CLIENT.clientId} `, clientSecret: ` ${CLIENT.clientSecret} ` })).toEqual({ status: 200, body: entered })
    expect(saved.client).toMatchObject(CLIENT)

    const answer = await start()
    expect(answer).toEqual({ code: 'stand-in', state: expect.stringMatching(/^[0-9a-f]{64}$/) })
    const connected = { ...entered, login: { channelId: CHANNEL_ID, handle: '@parkingdotradio', connectedBy: 'admin@example.com', connectedAt: ENTERED.updatedAt, error: null } }
    expect(await send('POST', URL, answer)).toEqual({ status: 200, body: connected })
    expect(await send('GET', URL)).toEqual({ status: 200, body: connected })

    expect(await send('DELETE', URL)).toEqual({ status: 200, body: entered })
    expect(await send('DELETE', URL)).toEqual({ status: 200, body: entered })
    for (const secret of [CLIENT.clientSecret, answer.state, 'stand-in-refresh-token', 'stand-in-access-token']) expect(logs.join('')).not.toContain(secret)
  })

  it('go back to a path of the site with the stand-in, wherever the site is served from', async () => {
    const { send } = await setUp()
    await send('PUT', CLIENT_URL, CLIENT)

    expect((await send('POST', `${URL}/start`)).body.address).toMatch(/^\/admin\/configuration\/youtube\?code=stand-in&state=/)
  })

  it('start connecting only once the client is entered', async () => {
    const { send } = await setUp()

    expect(await send('POST', `${URL}/start`)).toEqual({
      status: 409,
      body: { ok: false, error: 'The OAuth client has to be entered first' },
    })
  })

  it('check a client without saving it', async () => {
    const { send, saved } = await setUp()

    expect(await send('POST', `${CLIENT_URL}/check`, CLIENT)).toEqual({ status: 200, body: { ok: true } })
    expect(saved.client).toBeNull()
  })

  it.each([
    ['PUT', CLIENT_URL],
    ['POST', `${CLIENT_URL}/check`],
  ] as const)("%s %s refuses a client that isn't in its format, or that Google refuses, and says when Google can't be reached", async (method, url) => {
    const checkClient = vi.fn<Google['checkClient']>()
    const { send, saved, logs } = await setUp({ checkClient })

    const swapped = await send(method, url, { clientId: CLIENT.clientSecret, clientSecret: CLIENT.clientId })
    expect(swapped).toEqual({ status: 400, body: { ok: false, error: "`clientId`: Not a Google OAuth client's ID, which ends with .apps.googleusercontent.com" } })
    expect((await send(method, url, { ...CLIENT, clientSecret: ' ' })).status).toBe(400)
    expect(checkClient).not.toHaveBeenCalled()

    checkClient.mockRejectedValueOnce(new GoogleRefused("Google doesn't know this client", 'invalid_client'))
    expect(await send(method, url, CLIENT)).toEqual({ status: 400, body: { ok: false, error: "Google doesn't know this client" } })
    checkClient.mockRejectedValueOnce(new GoogleUnavailable('Google cannot be reached: fetch failed'))
    expect(await send(method, url, CLIENT)).toEqual({ status: 503, body: { ok: false, error: 'Google cannot be reached: fetch failed' } })

    expect(saved.client).toBeNull()
    expect(logs.join('')).not.toContain(CLIENT.clientSecret)
  })

  it('refuse an answer that was already used, or another channel than the one connected, which only the response names', async () => {
    const channel = vi.fn(googleStandIn.channel)
    const { send, start, saved, logs } = await setUp({ channel })
    await send('PUT', CLIENT_URL, CLIENT)
    const answer = await start()
    expect((await send('POST', URL, answer)).status).toBe(200)
    expect((await send('POST', URL, answer)).status).toBe(400)

    channel.mockResolvedValueOnce({ id: 'UC_other-channel-0123456', handle: '@madeup', uploadsPlaylistId: 'UU_other-channel-0123456' })
    const other = await send('POST', URL, await start())
    expect(other.status).toBe(400)
    expect(other.body.error).toBe(
      `This Google account's channel is @madeup (UC_other-channel-0123456), not the one connected, @parkingdotradio (${CHANNEL_ID}): disconnect that one first`,
    )
    expect(logs.join('')).toContain("This Google account's channel isn't the one connected")
    expect(logs.join('')).not.toMatch(/@madeup|UC_other/)
    expect(saved.login?.channelId).toBe(CHANNEL_ID)
  })

  it("say why YouTube refuses to give the account's channel", async () => {
    const channel = async () => Promise.reject(new YouTubeRefused("The YouTube Data API isn't enabled", 'accessNotConfigured'))
    const { send, start, saved } = await setUp({ channel })
    await send('PUT', CLIENT_URL, CLIENT)

    expect(await send('POST', URL, await start())).toEqual({ status: 400, body: { ok: false, error: "The YouTube Data API isn't enabled" } })
    expect(saved.login).toBeNull()
  })

  it('read the lives right away once the channel is connected, or its client changed, and forget them once it is disconnected', async () => {
    const { send, start, youtube, reads } = await setUp()
    const { id } = youtube.startLive()
    await send('PUT', CLIENT_URL, CLIENT)
    expect(await reads.current()).toBeNull()
    await send('POST', URL, await start())
    expect(reads.live()?.id).toBe(id)

    // The login only works with the client it was made with. The live is only dropped once that lasts.
    const other = await send('PUT', CLIENT_URL, { ...CLIENT, clientId: 'other.apps.googleusercontent.com' })
    expect(other.body.login.error).toBe('The login was made with another OAuth client than the one entered')
    expect(reads.live()?.id).toBe(id)
    expect((await send('GET', URL)).body.login.error).toBe(other.body.login.error)
    expect((await send('PUT', CLIENT_URL, CLIENT)).body.login.error).toBeNull()

    await send('DELETE', URL)
    expect(reads.live()).toBeNull()
  })

  it('keep the login when Google cannot revoke it, whatever the reason', async () => {
    const revoke = vi.fn<Google['revoke']>()
    const { send, start, saved } = await setUp({ revoke })
    await send('PUT', CLIENT_URL, CLIENT)
    await send('POST', URL, await start())

    for (const error of [new GoogleUnavailable('Google cannot be reached: fetch failed'), new GoogleRefused('Google refused: some_code', 'some_code')]) {
      revoke.mockRejectedValueOnce(error)
      expect(await send('DELETE', URL)).toEqual({ status: 503, body: { ok: false, error: error.message } })
      expect(saved.login).not.toBeNull()
    }
  })

  it('keep the refresh token out of the logs and the response when the database fails to save it', async () => {
    const { send, start, store, logs } = await setUp()
    await send('PUT', CLIENT_URL, CLIENT)
    const cause = Object.assign(new Error('terminating connection due to administrator command'), { code: '57P01' })
    store.saveLogin.mockRejectedValueOnce(new DrizzleQueryError('insert into "youtube_login" ("refresh_token") values ($1)', ['stand-in-refresh-token'], cause))

    expect(await send('POST', URL, await start())).toEqual({ status: 500, body: { ok: false, error: 'Internal server error' } })
    expect(logs.join('')).toContain('57P01')
    expect(logs.join('')).not.toContain('stand-in-refresh-token')
  })
})
