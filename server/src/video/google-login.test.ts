import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import pino from 'pino'
import type { FastifyBaseLogger } from 'fastify'
import { CannotConnect, START_LASTS_MS, googleLogin } from './google-login.js'
import type { EnteredClient, GoogleLoginStore, YouTubeLogin } from './google-login-store.js'
import { GoogleRefused, GoogleUnavailable } from './google.js'
import type { Google } from './google.js'

// Connecting the YouTube channel, and getting access tokens with its Google login (see "The login and its client" in
// docs/design/server/video.md), with a Google and a database of their own.

const NOW = Date.parse('2026-12-27T12:00:00Z')
const HOUR = 60 * 60 * 1000
const CHANNEL_ID = 'UCvMw4qUIPPwkcZmBRRS0vNA'
const UPLOADS = 'UUvMw4qUIPPwkcZmBRRS0vNA'
const OTHER_CHANNEL = { id: 'UC_other-channel-0123456', handle: '@madeup', uploadsPlaylistId: 'UU_other-channel-0123456' }
const ADMIN = { id: 'admin-id', email: 'admin@example.com' }

const CLIENT: EnteredClient = { clientId: 'one.apps.googleusercontent.com', clientSecret: 'secret-one', updatedBy: ADMIN.email, updatedAt: new Date(NOW) }
const OTHER_CLIENT: EnteredClient = { ...CLIENT, clientId: 'two.apps.googleusercontent.com', clientSecret: 'secret-two' }
const LOGIN: YouTubeLogin = {
  refreshToken: 'secret-refresh',
  channelId: CHANNEL_ID,
  handle: '@parkingdotradio',
  uploadsPlaylistId: UPLOADS,
  clientId: CLIENT.clientId,
  connectedBy: 'someone@example.com',
  connectedAt: new Date(NOW - 48 * HOUR),
}
const ENDED = new GoogleRefused('Google ended the login', 'invalid_grant')
const UNREACHABLE = new GoogleUnavailable('Google cannot be reached: fetch failed')

function setUp({ client = CLIENT, login = LOGIN }: { client?: EnteredClient | null; login?: YouTubeLogin | null } = {}) {
  const saved = { client, login }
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
    channel: vi.fn<Google['channel']>(async () => ({ id: CHANNEL_ID, handle: '@parkingdotradio', uploadsPlaylistId: UPLOADS })),
  }
  const lines: string[] = []
  const log = pino({}, { write: (line: string) => lines.push(line) }) as unknown as FastifyBaseLogger
  const login_ = googleLogin({ google, store, siteOrigin: 'https://radio.example', log })
  // Starts connecting as `userId`, and gives the state.
  const begin = async (userId = ADMIN.id) => new URL((await login_.begin(userId))!).searchParams.get('state')!
  return { login: login_, google, saved, lines, begin }
}

describe('the Google login of the channel', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('connecting', () => {
    it("sends the admin to Google, then keeps the login of the account's channel, with who made it", async () => {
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
        uploadsPlaylistId: UPLOADS,
        clientId: CLIENT.clientId,
        connectedBy: ADMIN.email,
        connectedAt: new Date(NOW),
      })
      expect(await login.saved()).toEqual({ client: CLIENT, login: saved.login })
      // With the token it was made with.
      expect(await login.accessToken()).toEqual({ token: 'secret-access-1', uploadsPlaylistId: UPLOADS })
      expect(google.refresh).not.toHaveBeenCalled()
      expect(lines.join('')).toContain('Connected the YouTube channel')
      expect(lines.join('')).not.toMatch(/secret|example\.com/)
    })

    it('needs the client to be entered', async () => {
      const { login } = setUp({ client: null, login: null })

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
      ['another channel', OTHER_CHANNEL, `This Google account's channel is @madeup (${OTHER_CHANNEL.id}), not the one connected, @parkingdotradio (${CHANNEL_ID}): disconnect that one first`],
      ['another channel without a handle', { ...OTHER_CHANNEL, handle: null }, `This Google account's channel is ${OTHER_CHANNEL.id}, not the one connected`],
      ['no channel', null, 'This Google account has no YouTube channel'],
    ])('refuses an account with %s, and keeps the login it had, without revoking anything', async (_, channel, message) => {
      const { login, google, saved, begin } = setUp()
      google.channel.mockResolvedValue(channel)

      await expect(login.connect({ code: 'code', state: await begin() }, ADMIN)).rejects.toThrow(message)

      expect(saved.login).toBe(LOGIN)
      expect(google.revoke).not.toHaveBeenCalled()
    })

    it("replaces the login of the same channel, even when it doesn't work anymore, or was made with another client", async () => {
      const { login, google, saved, begin } = setUp()
      google.refresh.mockRejectedValue(ENDED)
      await expect(login.accessToken()).rejects.toBe(ENDED)
      await login.saveClient(OTHER_CLIENT)

      await login.connect({ code: 'code', state: await begin() }, ADMIN)

      expect(saved.login).toMatchObject({ channelId: CHANNEL_ID, refreshToken: 'secret-refresh-new', clientId: OTHER_CLIENT.clientId })
      expect(await login.accessToken()).toEqual({ token: 'secret-access-1', uploadsPlaylistId: UPLOADS })
    })

    it('takes another channel once the one connected is disconnected', async () => {
      const { login, google, saved, begin } = setUp()
      google.channel.mockResolvedValue(OTHER_CHANNEL)
      await login.disconnect(ADMIN)

      await login.connect({ code: 'code', state: await begin() }, ADMIN)

      expect(saved.login?.channelId).toBe(OTHER_CHANNEL.id)
      expect(await login.accessToken()).toMatchObject({ uploadsPlaylistId: OTHER_CHANNEL.uploadsPlaylistId })
    })

    it('waits for a token being renewed, which is of the login before', async () => {
      const { login, google, begin } = setUp()
      let refuse = () => {}
      google.refresh.mockImplementationOnce(() => new Promise((_, reject) => (refuse = () => reject(ENDED))))
      const renewing = login.accessToken()
      const connecting = login.connect({ code: 'code', state: await begin() }, ADMIN)
      await vi.advanceTimersByTimeAsync(0)
      expect(google.exchange).not.toHaveBeenCalled()
      refuse()

      await expect(renewing).rejects.toBe(ENDED)
      await connecting
      expect(await login.accessToken()).toMatchObject({ token: 'secret-access-1' })
    })
  })

  describe('disconnecting', () => {
    it('revokes the login, then forgets it, and keeps the client', async () => {
      const { login, google, saved } = setUp()

      await login.disconnect(ADMIN)

      expect(google.revoke).toHaveBeenCalledExactlyOnceWith(LOGIN.refreshToken)
      expect(saved).toMatchObject({ client: CLIENT, login: null })
      expect(await login.accessToken()).toBeNull()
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
      const token = async (refused?: string) => (await login.accessToken(refused))?.token

      expect(await login.accessToken()).toEqual({ token: 'secret-access-1', uploadsPlaylistId: UPLOADS })
      vi.setSystemTime(NOW + HOUR / 2)
      expect(await token()).toBe('secret-access-1')
      expect(await token('secret-access-1')).toBe('secret-access-2')
      // Refused again, by a request that was sent before: it already has a newer one.
      expect(await token('secret-access-1')).toBe('secret-access-2')
      vi.setSystemTime(NOW + HOUR / 2 + HOUR - 60 * 1000)
      expect(await token()).toBe('secret-access-3')
      expect(google.refresh).toHaveBeenCalledTimes(3)
    })

    it('never gives one that YouTube refused again, even when it cannot be renewed', async () => {
      const { login, google } = setUp()
      await login.accessToken()
      google.refresh.mockRejectedValueOnce(UNREACHABLE)

      await expect(login.accessToken('secret-access-1')).rejects.toBe(UNREACHABLE)
      expect(await login.accessToken()).toMatchObject({ token: 'secret-access-2' })
    })

    it("gives none while another client is entered, which Google isn't asked about, and gives some again once it's back", async () => {
      const { login, google } = setUp()
      await login.saveClient(OTHER_CLIENT)
      await expect(login.accessToken()).rejects.toThrow(new GoogleRefused('The login was made with another OAuth client than the one entered'))
      expect(google.refresh).not.toHaveBeenCalled()

      await login.saveClient(CLIENT)
      expect(await login.accessToken()).toMatchObject({ token: 'secret-access-1' })
    })

    it('are renewed with a new secret for the same client', async () => {
      const { login, google } = setUp()
      await login.accessToken()

      const renewed = { ...CLIENT, clientSecret: 'secret-renewed' }
      await login.saveClient(renewed)
      await login.accessToken()

      expect(google.refresh).toHaveBeenLastCalledWith(renewed, LOGIN.refreshToken, undefined)
    })
  })
})
