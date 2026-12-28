import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import pino from 'pino'
import type { FastifyBaseLogger } from 'fastify'
import type { YouTubeCredentials } from './credentials.js'
import { CHECK_INTERVAL_MS, CannotConnect, RECHECK_AFTER_MS, RETRY_AFTER_MS, START_LASTS_MS, googleLogin } from './google-login.js'
import type { EnteredClient, GoogleLoginStore, YouTubeLogin } from './google-login-store.js'
import { GoogleRefused, GoogleUnavailable } from './google.js'
import type { Google } from './google.js'

// Connecting the YouTube channel, and whether its Google login works (see "The channel's Google login" in
// docs/design/server/video.md), with a Google and a database of their own.

const NOW = Date.parse('2026-12-27T12:00:00Z')
const HOUR = 60 * 60 * 1000
const CHANNEL_ID = 'UCvMw4qUIPPwkcZmBRRS0vNA'
const OTHER_CHANNEL_ID = 'UC_other-channel-0123456'
const ADMIN = { id: 'admin-id', email: 'admin@example.com' }

const CLIENT: EnteredClient = { clientId: 'one.apps.googleusercontent.com', clientSecret: 'secret-one', updatedBy: ADMIN.email, updatedAt: new Date(NOW) }
const OTHER_CLIENT: EnteredClient = { ...CLIENT, clientId: 'two.apps.googleusercontent.com', clientSecret: 'secret-two' }
const LOGIN: YouTubeLogin = {
  refreshToken: 'secret-refresh',
  channelId: CHANNEL_ID,
  handle: '@parkingdotradio',
  clientId: CLIENT.clientId,
  connectedBy: 'someone@example.com',
  connectedAt: new Date(NOW - 48 * HOUR),
}
const ENDED = new GoogleRefused('Google ended the login', 'invalid_grant')
const UNREACHABLE = new GoogleUnavailable('Google cannot be reached: fetch failed')

function setUp({ client = CLIENT, login = LOGIN }: { client?: EnteredClient | null; login?: YouTubeLogin | null } = {}) {
  const saved = { client, login, channelId: CHANNEL_ID as string | null }
  const store: GoogleLoginStore = {
    loadClient: async () => saved.client,
    saveClient: async (client) => void (saved.client = client),
    loadLogin: async () => saved.login,
    saveLogin: async (login) => void (saved.login = login),
    deleteLogin: async () => void (saved.login = null),
  }
  let given = 0
  const token = () => ({ value: `secret-access-${++given}`, expiresAt: Date.now() + HOUR })
  const google = {
    authorizationAddress: vi.fn<Google['authorizationAddress']>(({ state }) => `https://google.example/?state=${state}`),
    checkClient: vi.fn<Google['checkClient']>(async () => {}),
    exchange: vi.fn<Google['exchange']>(async () => ({ accessToken: token(), refreshToken: 'secret-refresh-new' })),
    refresh: vi.fn<Google['refresh']>(async () => token()),
    revoke: vi.fn<Google['revoke']>(async () => {}),
    channel: vi.fn<Google['channel']>(async () => ({ id: CHANNEL_ID, handle: '@parkingdotradio' })),
  }
  const lines: string[] = []
  const log = pino({}, { write: (line: string) => lines.push(line) }) as unknown as FastifyBaseLogger
  const credentials = { load: async () => (saved.channelId ? ({ channelId: saved.channelId } as YouTubeCredentials) : null), save: vi.fn() }
  const login_ = googleLogin({ google, store, credentials, siteOrigin: 'https://radio.example', log })
  // Starts connecting as `userId`, and gives the state.
  const begin = async (userId = ADMIN.id) => new URL((await login_.begin(userId))!).searchParams.get('state')!
  const errorNow = async () => (await login_.status()).login?.error
  const logged = (level: number) => lines.filter((line) => (JSON.parse(line) as { level: number }).level === level)
  return { login: login_, google, saved, lines, begin, errorNow, errors: () => logged(50), warnings: () => logged(40) }
}

describe('the Google login of the channel', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('connecting', () => {
    it('sends the admin to Google, then keeps the login of the channel entered, with who made it', async () => {
      const { login, google, saved, lines, begin } = setUp({ login: null })

      const state = await begin()
      const { verifier, ...asked } = google.authorizationAddress.mock.calls[0][0]
      expect(asked).toEqual({ clientId: CLIENT.clientId, redirectAddress: 'https://radio.example/admin/configuration/youtube', state })
      await login.connect({ code: 'secret-code', state }, ADMIN)

      expect(google.exchange).toHaveBeenCalledExactlyOnceWith(CLIENT, { code: 'secret-code', verifier, redirectAddress: asked.redirectAddress })
      expect(google.channel).toHaveBeenCalledExactlyOnceWith('secret-access-1')
      expect(saved.login).toEqual({
        refreshToken: 'secret-refresh-new',
        channelId: CHANNEL_ID,
        handle: '@parkingdotradio',
        clientId: CLIENT.clientId,
        connectedBy: ADMIN.email,
        connectedAt: new Date(NOW),
      })
      expect((await login.status()).login?.error).toBeNull()
      // It has just been made: there's nothing to check yet.
      expect(google.refresh).not.toHaveBeenCalled()
      expect(lines.join('')).toContain('Connected the YouTube channel')
      expect(lines.join('')).not.toMatch(/secret|example\.com/)
    })

    it('needs the client and the channel to be entered', async () => {
      const { login, saved } = setUp({ client: null, login: null })
      expect(await login.begin(ADMIN.id)).toBeNull()

      Object.assign(saved, { client: CLIENT, channelId: null })
      expect(await login.begin(ADMIN.id)).toBeNull()
    })

    it("refuses a state that's made up, another admin's, outdated, or already used, without asking Google", async () => {
      const { login, google, begin } = setUp()
      const connect = (state: string) => login.connect({ code: 'code', state }, ADMIN)

      await expect(connect('made-up')).rejects.toBeInstanceOf(CannotConnect)
      await expect(connect(await begin('another-admin'))).rejects.toBeInstanceOf(CannotConnect)
      const outdated = await begin()
      vi.setSystemTime(NOW + START_LASTS_MS)
      await expect(connect(outdated)).rejects.toBeInstanceOf(CannotConnect)
      expect(google.exchange).not.toHaveBeenCalled()

      const state = await begin()
      await connect(state)
      await expect(connect(state)).rejects.toBeInstanceOf(CannotConnect)
      expect(google.exchange).toHaveBeenCalledOnce()
    })

    it('refuses a login started with another client than the one entered since', async () => {
      const { login, google, begin } = setUp()
      const state = await begin()
      await login.saveClient(OTHER_CLIENT)

      await expect(login.connect({ code: 'code', state }, ADMIN)).rejects.toThrow('The OAuth client changed meanwhile')
      expect(google.exchange).not.toHaveBeenCalled()
    })

    it.each([
      ['another channel', { id: OTHER_CHANNEL_ID, handle: '@madeup' }, `This Google account's channel is @madeup (${OTHER_CHANNEL_ID}), not the one entered`],
      ['another channel without a handle', { id: OTHER_CHANNEL_ID, handle: null }, `This Google account's channel is ${OTHER_CHANNEL_ID}, not the one entered`],
      ['no channel', null, 'This Google account has no YouTube channel'],
    ])('refuses an account with %s, and keeps the login it had, without revoking anything', async (_, channel, message) => {
      const { login, google, saved, begin } = setUp()
      google.channel.mockResolvedValue(channel)

      await expect(login.connect({ code: 'code', state: await begin() }, ADMIN)).rejects.toThrow(message)

      expect(saved.login).toBe(LOGIN)
      expect(google.revoke).not.toHaveBeenCalled()
    })

    it('waits for a check under way, whose outcome is about the login before', async () => {
      const { login, google, begin, errorNow } = setUp()
      let refuse = () => {}
      google.refresh.mockImplementationOnce(() => new Promise((_, reject) => (refuse = () => reject(ENDED))))
      const checking = login.status()
      await vi.advanceTimersByTimeAsync(0)

      const connecting = login.connect({ code: 'code', state: await begin() }, ADMIN)
      await vi.advanceTimersByTimeAsync(0)
      expect(google.exchange).not.toHaveBeenCalled()
      refuse()

      expect((await checking).login?.error).toBe(ENDED.message)
      await connecting
      expect(await errorNow()).toBeNull()
    })
  })

  describe('whether it works', () => {
    it('checks the login when asked for it, at most once a minute, and says why Google refuses it', async () => {
      const { google, errorNow, errors } = setUp()
      expect(await errorNow()).toBeNull()
      google.refresh.mockRejectedValue(ENDED)

      vi.setSystemTime(NOW + RECHECK_AFTER_MS - 1)
      expect(await errorNow()).toBeNull()
      expect(google.refresh).toHaveBeenCalledExactlyOnceWith(CLIENT, LOGIN.refreshToken, expect.any(AbortSignal))
      vi.setSystemTime(NOW + RECHECK_AFTER_MS)
      expect(await errorNow()).toBe(ENDED.message)

      // It's only logged once, until the daily check.
      vi.setSystemTime(NOW + 2 * RECHECK_AFTER_MS)
      expect(await errorNow()).toBe(ENDED.message)
      expect(google.refresh).toHaveBeenCalledTimes(3)
      expect(errors()).toHaveLength(1)
    })

    it("keeps what it knew when Google can't be reached", async () => {
      const { google, errorNow, errors, warnings } = setUp()
      google.refresh.mockRejectedValueOnce(UNREACHABLE)
      expect(await errorNow()).toBeNull()

      vi.setSystemTime(NOW + RECHECK_AFTER_MS)
      google.refresh.mockRejectedValueOnce(ENDED)
      expect(await errorNow()).toBe(ENDED.message)
      vi.setSystemTime(NOW + 2 * RECHECK_AFTER_MS)
      google.refresh.mockRejectedValueOnce(UNREACHABLE)
      expect(await errorNow()).toBe(ENDED.message)

      expect(errors()).toHaveLength(1)
      expect(warnings()).toHaveLength(2)
    })

    it("doesn't work while another channel is entered, and works again once it's back", async () => {
      const { login, saved, errorNow } = setUp()
      saved.channelId = OTHER_CHANNEL_ID
      expect(await errorNow()).toBe("The login's channel isn't the one entered with the YouTube credentials")
      expect(await login.accessToken()).toEqual({ error: "The login's channel isn't the one entered with the YouTube credentials" })

      saved.channelId = CHANNEL_ID
      expect(await errorNow()).toBeNull()
      expect(await login.accessToken()).toHaveProperty('token')
    })

    it("doesn't work while another client is entered, which Google isn't asked about, and works again once it's back", async () => {
      const { login, google, errorNow } = setUp()
      await login.saveClient(OTHER_CLIENT)
      expect(await errorNow()).toBe('The login was made with another OAuth client than the one entered')
      expect(await login.accessToken()).toEqual({ error: 'The login was made with another OAuth client than the one entered' })
      expect(google.refresh).not.toHaveBeenCalled()

      await login.saveClient(CLIENT)
      expect(await errorNow()).toBeNull()
    })

    it('is checked again right away with a new secret for the same client', async () => {
      const { login, google, errorNow } = setUp()
      google.refresh.mockRejectedValueOnce(new GoogleRefused("Google doesn't know this client", 'invalid_client'))
      expect(await errorNow()).toBe("Google doesn't know this client")

      const renewed = { ...CLIENT, clientSecret: 'secret-renewed' }
      await login.saveClient(renewed)

      expect(await errorNow()).toBeNull()
      expect(google.refresh).toHaveBeenLastCalledWith(renewed, LOGIN.refreshToken, expect.any(AbortSignal))
    })
  })

  describe('on its own', () => {
    it("checks the login when it starts, then daily, logging an error each time it doesn't work", async () => {
      const { login, google, errors } = setUp()
      login.start()
      await vi.advanceTimersByTimeAsync(0)
      expect(google.refresh).toHaveBeenCalledOnce()

      google.refresh.mockRejectedValue(ENDED)
      await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS - 1)
      expect(google.refresh).toHaveBeenCalledOnce()
      await vi.advanceTimersByTimeAsync(1)
      await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS)
      expect(google.refresh).toHaveBeenCalledTimes(3)
      expect(errors()).toHaveLength(2)

      login.stop()
      await login.stopped()
    })

    it("tries again an hour later when Google can't be reached, without an error", async () => {
      const { login, google, errors, warnings } = setUp()
      google.refresh.mockRejectedValueOnce(UNREACHABLE)
      login.start()
      await vi.advanceTimersByTimeAsync(0)
      expect(warnings()).toHaveLength(1)

      await vi.advanceTimersByTimeAsync(RETRY_AFTER_MS)
      expect(google.refresh).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(RETRY_AFTER_MS)
      expect(google.refresh).toHaveBeenCalledTimes(2)
      expect(errors()).toHaveLength(0)

      login.stop()
      await login.stopped()
    })

    it('checks nothing while the channel is not connected, but still keeps alive a login whose channel is not entered', async () => {
      const { login, google, saved } = setUp({ login: null })
      login.start()
      await vi.advanceTimersByTimeAsync(0)
      expect(google.refresh).not.toHaveBeenCalled()

      Object.assign(saved, { login: LOGIN, channelId: OTHER_CHANNEL_ID })
      await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS)
      expect(google.refresh).toHaveBeenCalledOnce()

      login.stop()
      await login.stopped()
    })

    it('cuts the check under way short when it stops, without logging it', async () => {
      const { login, google, lines } = setUp()
      google.refresh.mockImplementation((_, __, signal) => new Promise((_, reject) => signal!.addEventListener('abort', () => reject(UNREACHABLE))))
      login.start()
      await vi.advanceTimersByTimeAsync(0)

      login.stop()
      await login.stopped()

      expect(lines).toEqual([])
    })
  })

  describe('disconnecting', () => {
    it('revokes the login, then forgets it, and keeps the client', async () => {
      const { login, google, saved } = setUp()

      await login.disconnect(ADMIN)

      expect(google.revoke).toHaveBeenCalledExactlyOnceWith(LOGIN.refreshToken)
      expect(saved).toMatchObject({ client: CLIENT, login: null })
      expect(await login.accessToken()).toEqual({ error: "The YouTube channel isn't connected" })
      await login.disconnect(ADMIN)
      expect(google.revoke).toHaveBeenCalledOnce()
    })

    it('has a connection started meanwhile wait, so that it only forgets the login before', async () => {
      const { login, google, saved, begin } = setUp()
      let revoked = () => {}
      google.revoke.mockImplementationOnce(() => new Promise((resolve) => (revoked = resolve)))
      const disconnecting = login.disconnect(ADMIN)
      await vi.advanceTimersByTimeAsync(0)

      const connecting = login.connect({ code: 'code', state: await begin() }, ADMIN)
      await vi.advanceTimersByTimeAsync(0)
      expect(google.exchange).not.toHaveBeenCalled()
      revoked()

      await Promise.all([disconnecting, connecting])
      expect(saved.login?.refreshToken).toBe('secret-refresh-new')
    })

    it("keeps the login when Google can't be reached, so that it can still be revoked", async () => {
      const { login, google, saved } = setUp()
      google.revoke.mockRejectedValueOnce(UNREACHABLE)

      await expect(login.disconnect(ADMIN)).rejects.toBe(UNREACHABLE)
      expect(saved.login).toBe(LOGIN)
    })
  })

  describe('access tokens', () => {
    it('gives the same one until shortly before it expires, or YouTube refuses it', async () => {
      const { login, google } = setUp()

      expect(await login.accessToken()).toEqual({ token: 'secret-access-1' })
      vi.setSystemTime(NOW + HOUR / 2)
      expect(await login.accessToken()).toEqual({ token: 'secret-access-1' })
      expect(await login.accessToken('secret-access-1')).toEqual({ token: 'secret-access-2' })
      // Refused again, by a request that was sent before: it already has a newer one.
      expect(await login.accessToken('secret-access-1')).toEqual({ token: 'secret-access-2' })
      vi.setSystemTime(NOW + HOUR / 2 + HOUR - 60 * 1000)
      expect(await login.accessToken()).toEqual({ token: 'secret-access-3' })
      expect(google.refresh).toHaveBeenCalledTimes(3)
    })

    it("records why there's none, once YouTube refused one because the login ended", async () => {
      const { login, google, errorNow } = setUp()
      await login.accessToken()
      google.refresh.mockRejectedValue(ENDED)

      expect(await login.accessToken('secret-access-1')).toEqual({ error: ENDED.message })
      expect(await errorNow()).toBe(ENDED.message)
    })
  })
})
