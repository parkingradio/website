import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import { DrizzleQueryError } from 'drizzle-orm'
import fastifyCookie from '@fastify/cookie'

import { useZodSchemas } from '../api/schemas.js'
import { TEST_ADMIN, acceptSessions, sessionCookies } from '../team/test-sessions.js'
import { inQuebecTime } from '../api/formats.js'
import { SoundCloudStatusError, soundCloudClient } from './soundcloud.js'
import type { SoundCloudClient, SoundCloudCredentials } from './soundcloud.js'
import type { StoredSoundCloudCredentials } from './soundcloud-credentials.js'
import { soundCloudApp } from './soundcloud-app.js'
import type { SoundCloudApp } from './soundcloud-app.js'
import { soundCloudAppRoutes } from './soundcloud-app-routes.js'

// The endpoints of the SoundCloud app's credentials. How the app's client follows them is in soundcloud-app.test.ts.

const checkCredentials = vi.fn<SoundCloudClient['checkCredentials']>()
const resolveUser = vi.fn<SoundCloudClient['resolveUser']>()
// Every client is a new one, as far as the routes can tell, but they all share the mocks above.
const newClient = vi.fn<(credentials: SoundCloudCredentials) => SoundCloudClient>(() => ({ checkCredentials, resolveUser }) as unknown as SoundCloudClient)
// Parking Radio's account, as SoundCloud resolves it.
const PARKING_RADIO = { urn: 'soundcloud:users:1677037676', url: 'https://soundcloud.com/parkingdotradio' }

// The credentials of the SoundCloud app, as the database would keep them.
let entered: StoredSoundCloudCredentials | null = null
const loadCredentials = vi.fn<() => Promise<StoredSoundCloudCredentials | null>>()
const saveCredentials = vi.fn<(credentials: StoredSoundCloudCredentials) => Promise<void>>()

const NOW = new Date('2026-10-01T12:00:00Z').getTime()
const MINUTE = 60 * 1000

const ENTERED: StoredSoundCloudCredentials = {
  clientId: 'client-id',
  clientSecret: 'client-secret',
  account: PARKING_RADIO,
  updatedBy: 'someone@example.com',
  updatedAt: new Date(NOW - 48 * 60 * MINUTE),
}

const URL = '/api/admin/radio/credentials'

let soundcloud: SoundCloudApp

async function buildApp(logs?: string[]) {
  const app = Fastify({ logger: logs ? { stream: { write: (line: string) => logs.push(line) } } : false })
  useZodSchemas(app)
  await app.register(fastifyCookie)
  acceptSessions(app)
  soundcloud = soundCloudApp(newClient, { load: loadCredentials, save: saveCredentials })
  await app.register(soundCloudAppRoutes, { soundcloud })
  return app
}

type App = Awaited<ReturnType<typeof buildApp>>

async function credentials(app: App) {
  return (await app.inject({ method: 'GET', url: URL, cookies: await sessionCookies() })).json()
}

// Enters the credentials of the SoundCloud app.
async function put(app: App, body: unknown) {
  return app.inject({ method: 'PUT', url: URL, payload: body as object, cookies: await sessionCookies() })
}

// Sends `body` as JSON, whatever it is, e.g. `null`, or no body at all when it's undefined.
async function sendJson(app: App, method: 'POST' | 'PUT', url: string, body: unknown, headers: Record<string, string> = {}) {
  const json = body === undefined ? {} : { headers: { 'content-type': 'application/json', ...headers }, payload: JSON.stringify(body) }
  return app.inject({ method, url, headers, ...json, cookies: await sessionCookies() })
}

describe("the SoundCloud app's credentials", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    process.env.JWT_SECRET = 'test-secret'
    newClient.mockClear()
    checkCredentials.mockReset().mockResolvedValue(true)
    resolveUser.mockReset().mockResolvedValue(PARKING_RADIO)
    entered = ENTERED
    loadCredentials.mockReset().mockImplementation(async () => entered)
    saveCredentials.mockReset().mockImplementation(async (credentials) => {
      entered = credentials
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    delete process.env.JWT_SECRET
  })

  const CHANGES = [
    ['PUT', URL, { clientId: 'id', clientSecret: 'secret', account: 'parkingdotradio' }],
    ['POST', `${URL}/check`, { clientId: 'id', clientSecret: 'secret', account: 'parkingdotradio' }],
  ] as const

  // Requests that are refused before they're handled.
  function expectNothingDone() {
    expect(saveCredentials).not.toHaveBeenCalled()
    expect(checkCredentials).not.toHaveBeenCalled()
    expect(resolveUser).not.toHaveBeenCalled()
  }

  it.each([['GET', URL, undefined], ...CHANGES] as const)(
    'responds 401 to %s %s without a session, whatever the request',
    async (method, url, payload) => {
      const app = await buildApp()

      // Bodies that are valid, invalid, null, or not even JSON.
      for (const sent of payload ? [JSON.stringify(payload), '{}', 'null', '{'] : [undefined]) {
        const headers = sent === undefined ? {} : { 'content-type': 'application/json' }
        const response = await app.inject({ method, url, headers, payload: sent })

        expect(response.statusCode).toBe(401)
        expect(response.json()).toEqual({ ok: false, error: 'Unauthorized' })
      }
      expectNothingDone()
    },
  )

  it.each(CHANGES)('responds 403 to %s %s from another origin, whatever the request', async (method, url, payload) => {
    const app = await buildApp()

    for (const sent of [payload, {}, null]) {
      const response = await sendJson(app, method, url, sent, { 'sec-fetch-site': 'cross-site' })

      expect(response.statusCode).toBe(403)
      expect(response.json()).toEqual({ ok: false, error: 'Cross-origin request refused' })
    }
    expectNothingDone()
  })

  it('returns null until the credentials have been entered', async () => {
    entered = null
    const app = await buildApp()

    expect(await credentials(app)).toEqual({ ok: true, credentials: null })
  })

  it("returns the client id, the account's link, and who entered the credentials and when, but never the secret", async () => {
    const app = await buildApp()

    const response = await credentials(app)

    expect(response).toEqual({
      ok: true,
      credentials: { clientId: 'client-id', account: PARKING_RADIO.url, updatedBy: 'someone@example.com', updatedAt: inQuebecTime(ENTERED.updatedAt) },
    })
    expect(JSON.stringify(response)).not.toContain('client-secret')
    expect(JSON.stringify(response)).not.toContain(PARKING_RADIO.urn)
  })

  it('returns no account for credentials saved without one', async () => {
    entered = { ...ENTERED, account: null }
    const app = await buildApp()

    expect((await credentials(app)).credentials).toMatchObject({ clientId: 'client-id', account: null })
  })

  it('shows who entered the same credentials again elsewhere, and when', async () => {
    const app = await buildApp()
    await credentials(app)

    entered = { ...ENTERED, updatedBy: 'other@example.com', updatedAt: new Date(NOW - MINUTE) }

    expect((await credentials(app)).credentials).toMatchObject({ updatedBy: 'other@example.com', updatedAt: inQuebecTime(new Date(NOW - MINUTE)) })
  })

  it('saves the credentials, trimmed, with the account found through them, and returns them without the secret', async () => {
    entered = null
    const logs: string[] = []
    const app = await buildApp(logs)

    const response = await put(app, { clientId: ' new-id ', clientSecret: ' new-secret ', account: ' parkingdotradio ' })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({
      ok: true,
      credentials: { clientId: 'new-id', account: PARKING_RADIO.url, updatedBy: 'admin@example.com', updatedAt: '2026-10-01T08:00:00-04:00' },
    })
    expect(newClient).toHaveBeenCalledExactlyOnceWith({ clientId: 'new-id', clientSecret: 'new-secret' })
    expect(checkCredentials).toHaveBeenCalledOnce()
    expect(resolveUser).toHaveBeenCalledExactlyOnceWith('https://soundcloud.com/parkingdotradio')
    expect(saveCredentials).toHaveBeenCalledExactlyOnceWith({
      clientId: 'new-id',
      clientSecret: 'new-secret',
      account: PARKING_RADIO,
      updatedBy: 'admin@example.com',
      updatedAt: new Date(NOW),
    })
    // From then on, SoundCloud is read through the client that checked them, which already has a token for them.
    expect(await soundcloud.client()).toBe(newClient.mock.results[0].value)
    expect(newClient).toHaveBeenCalledOnce()
    const logged = logs.map((line) => JSON.parse(line)).find((line) => line.msg === 'Changed the credentials of the SoundCloud app of the radio')
    expect(logged).toMatchObject({ by: TEST_ADMIN.id })
    expect(logs.join('')).not.toContain(TEST_ADMIN.email)
  })

  it('keeps the credentials out of the logs and the response when the database fails to save them', async () => {
    const cause = Object.assign(new Error('terminating connection due to administrator command'), { code: '57P01' })
    const query = 'insert into "soundcloud_credentials" ("id", "client_id", "client_secret") values (default, $1, $2)'
    saveCredentials.mockRejectedValueOnce(new DrizzleQueryError(query, ['new-id', 'new-secret'], cause))
    const logs: string[] = []
    const app = await buildApp(logs)

    const response = await put(app, { clientId: 'new-id', clientSecret: 'new-secret', account: 'parkingdotradio' })

    expect(response.statusCode).toBe(500)
    expect(response.json()).toEqual({ ok: false, error: 'Internal server error' })
    expect(logs.join('')).toContain('57P01')
    expect(logs.join('')).not.toContain('new-secret')
  })

  it('checks credentials with SoundCloud without saving them', async () => {
    const app = await buildApp()

    const response = await app.inject({
      method: 'POST',
      url: `${URL}/check`,
      payload: { clientId: ' new-id ', clientSecret: ' new-secret ', account: 'parkingdotradio' },
      cookies: await sessionCookies(),
    })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ ok: true })
    expect(newClient).toHaveBeenCalledExactlyOnceWith({ clientId: 'new-id', clientSecret: 'new-secret' })
    expect(checkCredentials).toHaveBeenCalledOnce()
    expect(resolveUser).toHaveBeenCalledOnce()
    expect(saveCredentials).not.toHaveBeenCalled()
    // SoundCloud is still read through the credentials that were entered.
    await soundcloud.client()
    expect(newClient).toHaveBeenLastCalledWith(expect.objectContaining({ clientId: 'client-id' }))
  })

  // Saving them checks them too, the same way.
  describe.each([
    ['PUT', URL],
    ['POST', `${URL}/check`],
  ] as const)('%s %s', (method, url) => {
    const send = (app: App, body: unknown) => sendJson(app, method, url, body)

    it.each([
      ['the client id is missing', { clientSecret: 'secret', account: 'a' }, '`clientId`: Invalid input: expected string, received undefined'],
      ['the client secret is missing', { clientId: 'id', account: 'a' }, '`clientSecret`: Invalid input: expected string, received undefined'],
      ['the account is missing', { clientId: 'id', clientSecret: 'secret' }, '`account`: Invalid input: expected string, received undefined'],
      ['the client id is blank', { clientId: '  ', clientSecret: 'secret', account: 'a' }, '`clientId`: Too small: expected string to have >=1 characters'],
      ['the account is blank', { clientId: 'id', clientSecret: 'secret', account: ' ' }, '`account`: Too small: expected string to have >=1 characters'],
      ['the client secret is not a string', { clientId: 'id', clientSecret: 42, account: 'a' }, '`clientSecret`: Invalid input: expected string, received number'],
      ['the client id is too long', { clientId: 'x'.repeat(201), clientSecret: 'secret', account: 'a' }, '`clientId`: Too big: expected string to have <=200 characters'],
      ['the account is too long', { clientId: 'id', clientSecret: 'secret', account: 'a'.repeat(201) }, '`account`: Too big: expected string to have <=200 characters'],
      ['the account is another site', { clientId: 'id', clientSecret: 'secret', account: 'https://example.com/a' }, "Not a SoundCloud account's name or link"],
      ['the account is a short link', { clientId: 'id', clientSecret: 'secret', account: 'https://on.soundcloud.com/AbC' }, "Not a SoundCloud account's name or link"],
      ["the account is one of SoundCloud's own pages", { clientId: 'id', clientSecret: 'secret', account: 'soundcloud.com/discover' }, "Not a SoundCloud account's name or link"],
      ['the body is null', null, 'body: Invalid input: expected object, received null'],
      ['there is no body', undefined, 'body: Invalid input: expected object, received null'],
    ])('responds 400 when %s, saying why', async (_, body, error) => {
      const app = await buildApp()

      const response = await send(app, body)

      expect(response.statusCode).toBe(400)
      expect(response.json()).toEqual({ ok: false, error })
      expect(checkCredentials).not.toHaveBeenCalled()
      expect(saveCredentials).not.toHaveBeenCalled()
    })

    it.each([
      ['its name, in any case', 'ParkingDotRadio'],
      ['a link to it', 'https://soundcloud.com/parkingdotradio'],
      ['a link to it without https://', 'm.soundcloud.com/parkingdotradio/'],
      ['a link to one of its tracks', 'https://soundcloud.com/parkingdotradio/3tons?si=abc'],
      ['a link to one of its playlists', 'https://soundcloud.com/parkingdotradio/sets/rotation'],
    ])('finds the account from %s, through the credentials', async (_, account) => {
      const app = await buildApp()

      expect((await send(app, { clientId: 'id', clientSecret: 'secret', account })).statusCode).toBe(200)
      expect(resolveUser).toHaveBeenCalledExactlyOnceWith('https://soundcloud.com/parkingdotradio')
    })

    it('responds 400, and keeps the credentials it had, when SoundCloud shows no account there', async () => {
      resolveUser.mockResolvedValue(null)
      const app = await buildApp()

      const response = await send(app, { clientId: 'id', clientSecret: 'secret', account: 'nobody' })

      expect(response.statusCode).toBe(400)
      expect(response.json()).toEqual({ ok: false, error: 'SoundCloud shows no account there' })
      expect(saveCredentials).not.toHaveBeenCalled()
    })

    it('responds 503 when the account cannot be found through SoundCloud', async () => {
      resolveUser.mockRejectedValue(new Error('SoundCloud responded to /resolve with 500'))
      const app = await buildApp()

      const response = await send(app, { clientId: 'id', clientSecret: 'secret', account: 'parkingdotradio' })

      expect(response.statusCode).toBe(503)
      expect(response.json()).toEqual({ ok: false, error: 'The credentials cannot be checked with SoundCloud: SoundCloud responded to /resolve with 500' })
      expect(saveCredentials).not.toHaveBeenCalled()
    })

    it("says that SoundCloud's answer isn't JSON, and logs it as an error, without quoting it", async () => {
      vi.stubGlobal('fetch', async () => new Response('s-SeCrEt42 <html>'))
      newClient.mockImplementationOnce(soundCloudClient)
      const logs: string[] = []
      const app = await buildApp(logs)

      const response = await send(app, { clientId: 'id', clientSecret: 'secret', account: 'parkingdotradio' })
      vi.unstubAllGlobals()

      const why = "SoundCloud's answer to /oauth/token is not JSON"
      const error = `The credentials cannot be checked with SoundCloud: ${why}`
      expect(response.statusCode).toBe(503)
      expect(response.json()).toEqual({ ok: false, error })
      const lines = logs.map((line) => JSON.parse(line))
      expect(lines).toContainEqual(expect.objectContaining({ level: 50, msg: 'Failed to check SoundCloud credentials', error: why }))
      expect(lines).toContainEqual(expect.objectContaining({ msg: 'request completed', error }))
      expect(logs.join('')).not.toContain('SeCrEt')
    })

    it('accepts credentials of 200 characters once trimmed', async () => {
      const app = await buildApp()

      const response = await send(app, { clientId: ` ${'x'.repeat(200)} `, clientSecret: 'secret', account: 'parkingdotradio' })

      expect(response.statusCode).toBe(200)
      expect(newClient).toHaveBeenCalledExactlyOnceWith({ clientId: 'x'.repeat(200), clientSecret: 'secret' })
    })

    it('responds 400, and keeps the credentials it had, when SoundCloud refuses them', async () => {
      checkCredentials.mockResolvedValue(false)
      const app = await buildApp()

      const response = await send(app, { clientId: 'wrong-id', clientSecret: 'wrong-secret', account: 'parkingdotradio' })

      expect(response.statusCode).toBe(400)
      expect(response.json()).toEqual({ ok: false, error: 'SoundCloud refused these credentials' })
      expect(saveCredentials).not.toHaveBeenCalled()
      expect(resolveUser).not.toHaveBeenCalled()
      await soundcloud.client()
      expect(newClient).toHaveBeenLastCalledWith(expect.objectContaining({ clientId: 'client-id' }))
    })

    it('responds 503, and only logs a warning, when SoundCloud fails for now', async () => {
      checkCredentials.mockRejectedValue(new SoundCloudStatusError('SoundCloud refused to issue a token: 503', 503))
      const logs: string[] = []
      const app = await buildApp(logs)

      const response = await send(app, { clientId: 'new-id', clientSecret: 'new-secret', account: 'parkingdotradio' })

      expect(response.statusCode).toBe(503)
      expect(response.json()).toEqual({
        ok: false,
        error: 'The credentials cannot be checked with SoundCloud: SoundCloud refused to issue a token: 503',
      })
      expect(logs.map((line) => JSON.parse(line))).toContainEqual(expect.objectContaining({ level: 40, msg: 'Failed to check SoundCloud credentials' }))
      expect(saveCredentials).not.toHaveBeenCalled()
    })
  })
})
