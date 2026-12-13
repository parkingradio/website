import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import fastifyCookie from '@fastify/cookie'

import { useZodSchemas } from '../api/schemas.js'
import { acceptSessions, sessionCookies } from '../team/test-sessions.js'
import type { SoundCloudClient } from './soundcloud.js'
import type { EnteredApp, SoundCloudApp } from './soundcloud-app.js'
import { soundCloudAccountRoutes } from './soundcloud-account.js'
import type { SoundCloudAccount } from './soundcloud-account.js'

// The endpoints of Parking Radio's account on SoundCloud (see "Parking Radio's account" in docs/design/server/radio.md).

const NOW = new Date('2026-10-01T12:00:00Z').getTime()
const URL = '/api/admin/radio/soundcloud-account'
const PARKING_RADIO = { urn: 'soundcloud:users:1677037676', url: 'https://soundcloud.com/parkingdotradio' }

const resolveUser = vi.fn<SoundCloudClient['resolveUser']>()
// The credentials of the SoundCloud app, with their client, or null while none are entered.
let entered: EnteredApp | null
const soundcloud = { entered: async () => entered } as unknown as SoundCloudApp
// The account, as the database would keep it.
let saved: SoundCloudAccount | null
const save = vi.fn(async (account: SoundCloudAccount) => {
  saved = account
})

async function buildApp(logs?: string[]) {
  const app = Fastify({ logger: logs ? { stream: { write: (line: string) => logs.push(line) } } : false })
  useZodSchemas(app)
  await app.register(fastifyCookie)
  acceptSessions(app, { staff: 'staff' })
  await app.register(soundCloudAccountRoutes, { soundcloud, account: { load: async () => saved, save } })
  return app
}

type App = Awaited<ReturnType<typeof buildApp>>

async function put(app: App, account: unknown, user = 'admin') {
  const response = await app.inject({
    method: 'PUT',
    url: URL,
    payload: { account } as object,
    cookies: await sessionCookies({ id: user, email: `${user}@example.com`, sessionVersion: 0 }),
  })
  return { status: response.statusCode, body: response.json() }
}

async function get(app: App, user = 'admin') {
  const response = await app.inject({ method: 'GET', url: URL, cookies: await sessionCookies({ id: user, email: `${user}@example.com`, sessionVersion: 0 }) })
  return { status: response.statusCode, body: response.json() }
}

describe("Parking Radio's account on SoundCloud", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    process.env.JWT_SECRET = 'test-secret'
    resolveUser.mockReset().mockResolvedValue(PARKING_RADIO)
    entered = { credentials: { clientId: 'id', clientSecret: 'secret', updatedBy: 'a', updatedAt: new Date() }, client: { resolveUser } as unknown as SoundCloudClient }
    saved = null
    save.mockClear()
  })

  afterEach(() => {
    vi.useRealTimers()
    delete process.env.JWT_SECRET
  })

  it('is null until it is entered', async () => {
    expect(await get(await buildApp())).toEqual({ status: 200, body: { ok: true, account: null } })
  })

  it.each([
    ['its name, in any case', ' ParkingDotRadio '],
    ['a link to it', 'https://soundcloud.com/parkingdotradio'],
    ['a link to it without https://', 'm.soundcloud.com/parkingdotradio/'],
    ['a link to one of its tracks', 'https://soundcloud.com/parkingdotradio/3tons?si=abc'],
    ['a link to one of its playlists', 'https://soundcloud.com/parkingdotradio/sets/rotation'],
  ])('saves it, from %s, as SoundCloud resolves it, and gives it from then on', async (_, account) => {
    const logs: string[] = []
    const app = await buildApp(logs)

    const response = await put(app, account)

    const expected = { ok: true, account: { url: PARKING_RADIO.url, updatedBy: 'admin@example.com', updatedAt: '2026-10-01T08:00:00-04:00' } }
    expect(response).toEqual({ status: 200, body: expected })
    expect(resolveUser).toHaveBeenCalledExactlyOnceWith('https://soundcloud.com/parkingdotradio')
    expect(save).toHaveBeenCalledExactlyOnceWith({ userUrn: PARKING_RADIO.urn, url: PARKING_RADIO.url, updatedBy: 'admin@example.com', updatedAt: new Date(NOW) })
    expect((await get(app)).body).toEqual(expected)
    expect(logs.join('')).toContain("Changed Parking Radio's SoundCloud account")
  })

  it.each([
    ['blank', '  ', 'account'],
    ['too long', 'a'.repeat(201), 'account'],
    ['a link to another site', 'https://example.com/parkingdotradio', "Not a SoundCloud account's name or link"],
    ['a short link', 'https://on.soundcloud.com/AbC123', "Not a SoundCloud account's name or link"],
    ["one of SoundCloud's own pages", 'https://soundcloud.com/discover', "Not a SoundCloud account's name or link"],
    ['not a name', 'parking radio', "Not a SoundCloud account's name or link"],
  ])('refuses an account that is %s, in English, before SoundCloud is asked, and even before the credentials are entered', async (_, account, error) => {
    entered = null
    const response = await put(await buildApp(), account)

    expect(response.status).toBe(400)
    expect(response.body.error).toContain(error)
    expect(resolveUser).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
  })

  it('fails with 409 until the credentials of the SoundCloud app are entered', async () => {
    entered = null

    expect(await put(await buildApp(), 'parkingdotradio')).toEqual({
      status: 409,
      body: { ok: false, error: 'The credentials of the SoundCloud app have not been entered yet' },
    })
    expect(save).not.toHaveBeenCalled()
  })

  it('fails with 400 when SoundCloud shows no account there', async () => {
    resolveUser.mockResolvedValue(null)

    expect(await put(await buildApp(), 'parkingdotradio')).toEqual({ status: 400, body: { ok: false, error: 'SoundCloud shows no account there' } })
    expect(save).not.toHaveBeenCalled()
  })

  it("fails with 503 when SoundCloud can't be reached, or answers unexpectedly", async () => {
    resolveUser.mockRejectedValue(new Error('SoundCloud responded to /resolve with 500'))

    expect(await put(await buildApp(), 'parkingdotradio')).toEqual({
      status: 503,
      body: { ok: false, error: 'The account cannot be resolved through SoundCloud: SoundCloud responded to /resolve with 500' },
    })
    expect(save).not.toHaveBeenCalled()
  })

  it('is for admins only, and requires a session', async () => {
    const app = await buildApp()

    expect((await get(app, 'staff')).status).toBe(403)
    expect((await put(app, 'parkingdotradio', 'staff')).status).toBe(403)
    expect((await app.inject({ method: 'GET', url: URL })).statusCode).toBe(401)
    expect(resolveUser).not.toHaveBeenCalled()
  })
})
