import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import type { FastifyBaseLogger } from 'fastify'
import { DrizzleQueryError } from 'drizzle-orm'
import fastifyCookie from '@fastify/cookie'

import { useZodSchemas } from '../api/schemas.js'
import { acceptSessions, sessionCookies } from '../team/test-sessions.js'
import type { YouTubeCredentials } from './credentials.js'
import { googleLoginRoutes } from './google-login-routes.js'
import { googleLogin } from './google-login.js'
import type { EnteredClient, YouTubeLogin } from './google-login-store.js'
import { googleStandIn } from './google-stand-in.js'
import { GoogleRefused, GoogleUnavailable } from './google.js'
import type { Google } from './google.js'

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
  const saved = { client: null as EnteredClient | null, login: null as YouTubeLogin | null, channelId: CHANNEL_ID }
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
  const credentials = { load: async () => ({ channelId: saved.channelId }) as YouTubeCredentials, save: vi.fn() }
  const google = { ...googleStandIn, ...overrides }
  const login = googleLogin({ google, store, credentials, siteOrigin: 'http://localhost:5173', log: app.log as FastifyBaseLogger })
  await app.register(googleLoginRoutes, { login })

  const send = async (method: 'GET' | 'PUT' | 'POST' | 'DELETE', url: string, payload?: object) => {
    const response = await app.inject({ method, url, payload, cookies: await sessionCookies() })
    return { status: response.statusCode, body: response.json() }
  }
  // Starts connecting, and gives what the browser comes back with.
  const start = async () => Object.fromEntries(new globalThis.URL((await send('POST', `${URL}/start`)).body.address, REDIRECT).searchParams)
  return { app, saved, store, logs, send, start }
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
      body: { ok: false, error: 'The OAuth client and the YouTube credentials have to be entered first' },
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

  it('refuse an answer that was already used, or a wrong channel, which only the response names', async () => {
    const { send, start, saved, logs } = await setUp()
    await send('PUT', CLIENT_URL, CLIENT)
    saved.channelId = 'UC_other-channel-0123456'

    const answer = await start()
    const wrong = await send('POST', URL, answer)
    expect(wrong.status).toBe(400)
    expect(wrong.body.error).toBe(`This Google account's channel is @parkingdotradio (${CHANNEL_ID}), not the one entered with the YouTube credentials`)
    expect(logs.join('')).toContain("This Google account's channel isn't the one entered")
    expect(logs.join('')).not.toContain('@parkingdotradio')

    saved.channelId = CHANNEL_ID
    expect((await send('POST', URL, answer)).status).toBe(400)
    expect(saved.login).toBeNull()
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
