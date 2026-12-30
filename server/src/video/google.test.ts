import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GoogleRefused, GoogleUnavailable, YouTubeRefused, YouTubeTokenRefused, googleApi } from './google.js'

const NOW = Date.parse('2026-12-27T12:00:00Z')
const CLIENT = { clientId: '123-abc.apps.googleusercontent.com', clientSecret: 'the-client-secret' }
const REDIRECT = 'https://radio.example/admin/configuration/youtube'
const SCOPE = 'https://www.googleapis.com/auth/youtube'
const LOGIN = { code: 'the-code', verifier: 'the-verifier', redirectAddress: REDIRECT }
const TOKENS = { access_token: 'the-access-token', expires_in: 3599, refresh_token: 'the-refresh-token', scope: SCOPE, token_type: 'Bearer' }
const SECRETS = /the-(client-secret|code|verifier|access-token|refresh-token)/

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()

const count = vi.fn()
const google = googleApi(count)

const answers = (body: unknown, status = 200) => fetchMock.mockImplementation(async () => Response.json(body, { status }))
const sent = () => {
  const [url, init] = fetchMock.mock.calls.at(-1)!
  return { url, form: Object.fromEntries(init.body as URLSearchParams) }
}

// The error that `work` fails with, which never has a secret, nor a cause, which the logs would include.
async function failure(work: Promise<unknown>): Promise<Error> {
  const error = await work.then(
    () => expect.unreachable('it should have failed'),
    (error: unknown) => error as Error,
  )
  expect(`${error.stack} ${JSON.stringify(error)}`).not.toMatch(SECRETS)
  expect(error.cause).toBeUndefined()
  return error
}

describe('google', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    vi.stubGlobal('fetch', fetchMock)
    fetchMock.mockReset()
    count.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("asks for lasting access to the channel on Google's page, with the challenge of the verifier rather than the verifier", () => {
    const address = new URL(google.authorizationAddress({ clientId: CLIENT.clientId, redirectAddress: REDIRECT, state: 'the-state', verifier: LOGIN.verifier }))

    expect(address.origin + address.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(Object.fromEntries(address.searchParams)).toEqual({
      client_id: CLIENT.clientId,
      redirect_uri: REDIRECT,
      response_type: 'code',
      scope: SCOPE,
      state: 'the-state',
      access_type: 'offline',
      prompt: 'consent select_account',
      code_challenge: createHash('sha256').update(LOGIN.verifier).digest('base64url'),
      code_challenge_method: 'S256',
    })
  })

  describe('exchange', () => {
    it("exchanges the code, with its verifier, for the login's tokens", async () => {
      answers(TOKENS)

      expect(await google.exchange(CLIENT, LOGIN)).toEqual({
        accessToken: { value: 'the-access-token', expiresAt: NOW + 3599 * 1000 },
        refreshToken: 'the-refresh-token',
      })

      expect(sent()).toEqual({
        url: 'https://oauth2.googleapis.com/token',
        form: {
          client_id: CLIENT.clientId,
          client_secret: CLIENT.clientSecret,
          grant_type: 'authorization_code',
          code: 'the-code',
          code_verifier: 'the-verifier',
          redirect_uri: REDIRECT,
        },
      })
    })

    it.each([
      ['without the scope', { ...TOKENS, scope: 'openid' }, 'Managing the YouTube channel was not allowed'],
      ['with only a longer scope', { ...TOKENS, scope: `${SCOPE}.readonly` }, 'Managing the YouTube channel was not allowed'],
      ['without a refresh token', { ...TOKENS, refresh_token: undefined }, 'Google gave no refresh token'],
    ])('refuses a login %s', async (_, body, message) => {
      answers(body)

      const error = await failure(google.exchange(CLIENT, LOGIN))
      expect(error).toBeInstanceOf(GoogleRefused)
      expect(error.message).toContain(message)
    })

    it('says that a code that Google refuses has to be asked again', async () => {
      answers({ error: 'invalid_grant', error_description: 'Malformed auth code the-code.' }, 400)

      const error = await failure(google.exchange(CLIENT, LOGIN))
      expect(error).toBeInstanceOf(GoogleRefused)
      expect(error.message).toBe("Google doesn't accept the code it gave anymore: connect the channel again")
    })
  })

  describe('checkClient', () => {
    it('accepts a client for which Google only refuses the made-up token', async () => {
      answers({ error: 'invalid_grant', error_description: 'Bad Request' }, 400)

      await google.checkClient(CLIENT)

      expect(sent().form).toEqual({ client_id: CLIENT.clientId, client_secret: CLIENT.clientSecret, grant_type: 'refresh_token', refresh_token: 'made-up-token' })
    })

    it('refuses a client that Google refuses', async () => {
      answers({ error: 'invalid_client', error_description: 'The OAuth client was not found.' }, 401)

      const error = await failure(google.checkClient(CLIENT))
      expect(error).toBeInstanceOf(GoogleRefused)
      expect(error.message).toBe("Google doesn't know this client, or the secret isn't its own")
    })

    it("doesn't take Google being unavailable for a client that's accepted", async () => {
      answers({ error: 'internal_failure' }, 500)

      expect(await failure(google.checkClient(CLIENT))).toBeInstanceOf(GoogleUnavailable)
    })
  })

  describe('refresh', () => {
    it('gets a new access token', async () => {
      answers({ ...TOKENS, refresh_token: undefined })

      expect(await google.refresh(CLIENT, 'the-refresh-token')).toEqual({ value: 'the-access-token', expiresAt: NOW + 3599 * 1000 })
      expect(sent().form).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'the-refresh-token' })
    })

    it.each([
      [400, { error: 'invalid_grant', error_description: 'Token the-refresh-token has been revoked.' }, 'Google ended the login, e.g. because its access was removed in the Google account'],
      [401, { error: 'deleted_client' }, 'The client was deleted on Google Cloud'],
      [400, { error: 'some_new_code', error_description: 'About the-refresh-token.' }, 'Google refused: some_new_code'],
    ])('says why Google refuses it with %i %j', async (status, body, message) => {
      answers(body, status)

      const error = await failure(google.refresh(CLIENT, 'the-refresh-token'))
      expect(error).toBeInstanceOf(GoogleRefused)
      expect(error.message).toBe(message)
    })

    it.each([
      ['answers 503', () => Response.json({ error: 'temporarily_unavailable' }, { status: 503 }), 'Google refuses requests for now: temporarily_unavailable'],
      ['answers 429', () => new Response('the-refresh-token', { status: 429 }), 'Google refuses requests for now: 429'],
      ['fails without a code', () => new Response('<p>the-refresh-token</p>', { status: 400 }), 'Google answered with 400, without an error code'],
      ["gives a code that isn't one", () => Response.json({ error: 'the-refresh-token' }, { status: 400 }), 'Google answered with 400, without an error code'],
      ["answers something that isn't JSON", () => new Response('the-access-token'), 'Google answered something unexpected: the answer'],
      ["gives a token that can't be sent", () => Response.json({ ...TOKENS, access_token: 'the-access-token\n' }), 'Google answered something unexpected: access_token'],
      ["can't be reached", () => Promise.reject(new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND') })), 'Google cannot be reached: getaddrinfo ENOTFOUND'],
      ['breaks off its answer', () => new Response(new ReadableStream({ start: (body) => body.error(new TypeError('terminated', { cause: new Error('other side closed') })) })), 'Google cannot be reached: other side closed'],
    ])("says nothing of the login when Google %s, without quoting it", async (_, answer, message) => {
      fetchMock.mockImplementation(async () => answer())

      const error = await failure(google.refresh(CLIENT, 'the-refresh-token'))
      expect(error).toBeInstanceOf(GoogleUnavailable)
      expect(error.message).toBe(message)
    })
  })

  describe('revoke', () => {
    it('revokes the login', async () => {
      answers({})

      await google.revoke('the-refresh-token')

      expect(sent()).toEqual({ url: 'https://oauth2.googleapis.com/revoke', form: { token: 'the-refresh-token' } })
    })

    it("takes a login that Google doesn't know anymore for revoked", async () => {
      answers({ error: 'invalid_token', error_description: 'Token expired or revoked' }, 400)

      await expect(google.revoke('the-refresh-token')).resolves.toBeUndefined()
    })

    it("doesn't take another refusal for a login that's revoked", async () => {
      answers({ error: 'invalid_request' }, 400)

      expect(await failure(google.revoke('the-refresh-token'))).toBeInstanceOf(GoogleRefused)
    })

    it("fails when Google can't revoke it for now", async () => {
      answers({}, 503)

      expect(await failure(google.revoke('the-refresh-token'))).toBeInstanceOf(GoogleUnavailable)
    })
  })

  describe('channel', () => {
    const UPLOADS = { contentDetails: { relatedPlaylists: { uploads: 'UU_made-up-channel-01234' } } }

    it("reads the account's channel, sending the token in a header rather than in the address", async () => {
      answers({ items: [{ id: 'UC_made-up-channel-01234', snippet: { customUrl: '@madeup' }, ...UPLOADS }] })

      expect(await google.channel('the-access-token')).toEqual({ id: 'UC_made-up-channel-01234', handle: '@madeup', uploadsPlaylistId: 'UU_made-up-channel-01234' })

      const [url, init] = fetchMock.mock.calls[0]
      expect(url).toBe('https://www.googleapis.com/youtube/v3/channels?part=snippet%2CcontentDetails&mine=true&fields=items%28id%2Csnippet%2FcustomUrl%2CcontentDetails%2FrelatedPlaylists%2Fuploads%29')
      expect(new Headers(init.headers).get('authorization')).toBe('Bearer the-access-token')
    })

    it.each([
      ['in any script', '@パーキング', '@パーキング'],
      ['without one', undefined, null],
      ['with an older custom address rather than a handle', 'parkingradio', null],
      ['with something that is not one', '@parking radio', null],
    ])("reads the channel's handle %s", async (_, customUrl, handle) => {
      answers({ items: [{ id: 'UC_made-up-channel-01234', snippet: { customUrl }, ...UPLOADS }] })

      expect(await google.channel('the-access-token')).toMatchObject({ handle })
    })

    it('is counted before its request is sent, even one that fails, unlike the requests to Google for the login', async () => {
      fetchMock.mockImplementation(async () => {
        expect(count).toHaveBeenCalledOnce()
        throw new TypeError('fetch failed')
      })

      expect((await failure(google.channel('the-access-token'))).message).toBe('Google cannot be reached: fetch failed')

      answers(TOKENS)
      await google.refresh(CLIENT, 'the-refresh-token')
      await google.exchange(CLIENT, LOGIN)
      await google.checkClient(CLIENT)
      await google.revoke('the-refresh-token')
      expect(count).toHaveBeenCalledOnce()
    })

    it('is null for an account without one', async () => {
      answers({})

      expect(await google.channel('the-access-token')).toBeNull()
    })

    it.each([
      ['accessNotConfigured', YouTubeRefused, "The YouTube Data API isn't enabled for the client's Google Cloud project"],
      ['quotaExceeded', GoogleUnavailable, 'Google refuses requests for now: quotaExceeded'],
      ['dailyLimitExceeded', GoogleUnavailable, 'Google refuses requests for now: dailyLimitExceeded'],
      ['rateLimitExceeded', GoogleUnavailable, 'Google refuses requests for now: rateLimitExceeded'],
      ['userRateLimitExceeded', GoogleUnavailable, 'Google refuses requests for now: userRateLimitExceeded'],
    ])('says why YouTube refuses to give it with %s', async (reason, type, message) => {
      answers({ error: { code: 403, message: 'About the-access-token.', errors: [{ reason, domain: 'youtube' }] } }, 403)

      const error = await failure(google.channel('the-access-token'))
      expect(error).toBeInstanceOf(type)
      expect(error.message).toBe(message)
      expect(error).not.toBeInstanceOf(YouTubeTokenRefused)
    })

    it.each([
      ['with an error', () => Response.json({ error: { code: 401, message: 'About the-access-token.', errors: [{ reason: 'authError' }] } }, { status: 401 })],
      ["with an answer that can't be read", () => new Response(new ReadableStream({ start: (body) => body.error(new Error('terminated')) }), { status: 401 })],
    ])("takes any 401 for YouTube refusing the token, which isn't Google refusing the login: %s", async (_, answer) => {
      fetchMock.mockImplementation(async () => answer())

      const error = await failure(google.channel('the-access-token'))
      expect(error).toBeInstanceOf(YouTubeTokenRefused)
      expect(error).not.toBeInstanceOf(GoogleRefused)
      expect(error.message).toBe('YouTube refused the access token')
    })
  })
})
