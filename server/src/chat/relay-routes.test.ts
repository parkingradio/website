import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import fastifyCookie from '@fastify/cookie'
import { useZodSchemas } from '../api/schemas.js'
import { TEST_ADMIN, acceptSessions, sessionCookies } from '../team/test-sessions.js'
import type { DiscordCredentials } from './credentials.js'
import { DiscordRefused, DiscordUnavailable } from './discord.js'
import type { Discord } from './discord.js'
import type { Relay } from './relay.js'
import { relayRoutes } from './relay-routes.js'
import type { RelaySetting } from './relay-store.js'

const URL = '/api/admin/chat/relay'
const NOW = new Date('2027-01-05T20:00:00Z')

const check = vi.fn<Discord['check']>()
const status = vi.fn<Relay['status']>()
const save = vi.fn<(setting: RelaySetting) => Promise<RelaySetting>>()
const CREDENTIALS: DiscordCredentials = { botToken: 'the-token', channelId: '123', botName: 'bot', channelName: 'chat', serverId: '111', serverName: 'Parking Radio', updatedBy: 'admin@example.com', updatedAt: NOW }

let setting: RelaySetting | null
let credentials: DiscordCredentials | null
let logs: string[]

async function send(method: 'GET' | 'PUT', body?: object) {
  const app = Fastify({ logger: { stream: { write: (line: string) => logs.push(line) } } })
  useZodSchemas(app)
  await app.register(fastifyCookie)
  acceptSessions(app)
  await app.register(relayRoutes, { relay: { status }, store: { load: async () => setting, save }, credentials: { load: async () => credentials }, discord: { check, pageOf: (serverId, channelId) => `https://chat.example.test/${serverId}/${channelId}` } })
  const response = await app.inject({ method, url: URL, payload: body, cookies: await sessionCookies() })
  return { status: response.statusCode, body: response.json() }
}

describe("the chat relay's endpoints", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    process.env.JWT_SECRET = 'test-secret'
    setting = null
    logs = []
    credentials = CREDENTIALS
    check.mockReset().mockResolvedValue({ botName: 'bot', channelName: 'chat', serverId: '111', serverName: 'Parking Radio' })
    status.mockReset().mockReturnValue({ state: 'waiting', pausedUntil: null, error: null })
    save.mockReset().mockImplementation(async (saved) => (setting = saved))
  })

  afterEach(() => {
    vi.useRealTimers()
    delete process.env.JWT_SECRET
  })

  it('say that it is disconnected, and that no one changed it, until it is first connected', async () => {
    status.mockReturnValue({ state: 'disconnected', pausedUntil: null, error: null })
    expect(await send('GET')).toEqual({ status: 200, body: { ok: true, connected: false, updatedBy: null, updatedAt: null, state: 'disconnected', pausedUntil: null, error: null, chatAddress: 'https://chat.example.test/111/123' } })
    expect(status).toHaveBeenCalledExactlyOnceWith(null, CREDENTIALS)
  })

  it('give who last changed it and when, and what it is doing', async () => {
    setting = { connected: true, updatedBy: 'staff@example.com', updatedAt: new Date('2027-01-04T01:00:00Z') }
    status.mockReturnValue({ state: 'paused', pausedUntil: new Date('2027-01-06T08:00:00Z'), error: null })
    expect((await send('GET')).body).toEqual({
      ok: true,
      connected: true,
      updatedBy: 'staff@example.com',
      updatedAt: '2027-01-03T20:00:00-05:00',
      state: 'paused',
      pausedUntil: '2027-01-06T03:00:00-05:00',
      error: null,
      chatAddress: 'https://chat.example.test/111/123',
    })
  })

  it('give no page of the channel until there are credentials', async () => {
    credentials = null
    expect((await send('GET')).body).toMatchObject({ chatAddress: null })
  })

  it('connect it once the bot passes the check with Discord, in the name of the team member', async () => {
    const { status: code, body } = await send('PUT', { connected: true })
    expect(code).toBe(200)
    expect(body).toMatchObject({ connected: true, updatedBy: TEST_ADMIN.email, updatedAt: '2027-01-05T15:00:00-05:00', state: 'waiting' })
    expect(check).toHaveBeenCalledExactlyOnceWith('the-token', '123')
    expect(save).toHaveBeenCalledExactlyOnceWith({ connected: true, updatedBy: TEST_ADMIN.email, updatedAt: NOW })
    expect(status).toHaveBeenCalledExactlyOnceWith(setting, CREDENTIALS)
  })

  it('give the setting as it was saved before, when it already had that value', async () => {
    setting = { connected: true, updatedBy: 'staff@example.com', updatedAt: new Date('2027-01-04T01:00:00Z') }
    save.mockImplementation(async () => setting!)
    expect((await send('PUT', { connected: true })).body).toMatchObject({ connected: true, updatedBy: 'staff@example.com', updatedAt: '2027-01-03T20:00:00-05:00' })
  })

  it('disconnect it whatever Discord says, credentials or not', async () => {
    credentials = null
    expect((await send('PUT', { connected: false })).body).toMatchObject({ ok: true, connected: false })
    expect(check).not.toHaveBeenCalled()
  })

  it.each([
    ['there are no credentials', () => (credentials = null), 409, "The Discord bot and its channel aren't entered yet: an admin has to enter them on the Configuration page", []],
    ['the bot lacks a permission', () => check.mockRejectedValue(new DiscordRefused('The bot lacks Send Messages')), 409, 'The bot lacks Send Messages', []],
    ["Discord can't be reached", () => check.mockRejectedValue(new DiscordUnavailable('Discord cannot be reached: ETIMEDOUT')), 503, "What the relay needs can't be checked with Discord: Discord cannot be reached: ETIMEDOUT", [40]],
    ['Discord answers something unexpected', () => check.mockRejectedValue(new Error('Unexpected answer from Discord')), 503, "What the relay needs can't be checked with Discord: Unexpected answer from Discord", [50]],
  ])("don't connect it when %s, and say why, which is logged as an error when it's neither the bot's nor temporary", async (_, arrange, code, error, levels) => {
    arrange()
    expect(await send('PUT', { connected: true })).toEqual({ status: code, body: { ok: false, error } })
    expect(save).not.toHaveBeenCalled()
    expect(logs.map((line) => JSON.parse(line).level).filter((level) => level >= 40)).toEqual(levels)
  })

  it.each([{}, { connected: 'yes' }])('refuse %j', async (body) => {
    expect((await send('PUT', body)).status).toBe(400)
    expect(save).not.toHaveBeenCalled()
  })
})
