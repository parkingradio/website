import { inspect } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SoundCloudError, SoundCloudStatusError, SoundCloudUnreachable, soundCloudClient } from './soundcloud.js'

const TOKEN_URL = 'https://secure.soundcloud.com/oauth/token'
const RESOLVE_URL = 'https://api.soundcloud.com/resolve'
// Where `/resolve` redirects for a playlist.
const PLAYLIST_URL = 'https://api.soundcloud.com/playlists/soundcloud:playlists:1'
const STREAMS_URL = 'https://api.soundcloud.com/tracks/soundcloud:tracks:42/streams'
const HLS_URL = 'https://api.soundcloud.com/tracks/soundcloud:tracks:42/streams/abc/hls'

const track = {
  urn: 'soundcloud:tracks:42',
  title: '3TONS',
  duration: 3_874_581,
  permalink_url: 'https://soundcloud.com/parkingdotradio/3tons?utm_medium=api',
  created_at: '2026/09/27 19:31:03 +0000',
  access: 'playable',
  streamable: true,
  sharing: 'public',
  playback_count: 12,
}

// A CloudFront signed URL as SoundCloud hands them out, with the policy in CloudFront's URL-safe base64.
function signedUrl(policyExpiresAt: Date) {
  const policy = { Statement: [{ Resource: 'https://cdn.test/*', Condition: { DateLessThan: { 'AWS:EpochTime': policyExpiresAt.getTime() / 1000 } } }] }
  const encoded = Buffer.from(JSON.stringify(policy)).toString('base64').replaceAll('+', '-').replaceAll('=', '_').replaceAll('/', '~')
  const expires = policyExpiresAt.getTime() / 1000 + 2 * 60 * 60
  return `https://cdn.test/aac_160k/playlist.m3u8?expires=${expires}&Policy=${encoded}&Signature=sig&Key-Pair-Id=K1`
}

type Route = (init: RequestInit) => Response | Promise<Response>

const fetchMock = vi.fn()
let tokensIssued = 0

// Fakes SoundCloud: each URL gets the response of the longest route it starts with.
function fakeSoundCloud(overrides: Record<string, Route> = {}) {
  const routes: Record<string, Route> = {
    [TOKEN_URL]: () => Response.json({ access_token: `token-${++tokensIssued}`, expires_in: 3599, refresh_token: 'r', scope: '' }),
    [STREAMS_URL]: () => Response.json({ hls_aac_160_url: `${HLS_URL}?x=1`, hls_mp3_128_url: `${HLS_URL}?y=1` }),
    [HLS_URL]: () => new Response(null, { status: 302, headers: { location: signedUrl(new Date('2026-10-01T13:07:00Z')) } }),
    ...overrides,
  }
  fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
    const route = Object.keys(routes)
      .sort((a, b) => b.length - a.length)
      .find((prefix) => url.startsWith(prefix))
    if (!route) throw new Error(`Unexpected fetch: ${url}`)
    return routes[route](init)
  })
}

// What a failure of fetch's gives, as Node's fetch does: the network's error is its cause.
const networkError = (cause: object = {}, message = 'fetch failed') => new TypeError(message, { cause: Object.assign(new Error('Something about SeCrEt42'), cause) })
const timeout = () => new DOMException('The operation was aborted due to timeout', 'TimeoutError')

// An answer whose body starts, then fails with `error`.
const cutShort = (error: Error) =>
  new Response(
    new ReadableStream({
      start: (body) => body.enqueue(new TextEncoder().encode('{"title": "SeCrEt42')),
      pull: (body) => body.error(error),
    }),
  )

// The error `request` fails with, which has to be safe to log.
async function failureOf(request: Promise<unknown>): Promise<SoundCloudError> {
  const error: unknown = await request.then(
    () => null,
    (error: unknown) => error,
  )
  expect(error).toBeInstanceOf(SoundCloudError)
  expect(inspect(error, { depth: null })).not.toMatch(/SeCrEt/)
  return error as SoundCloudError
}

const client = () => soundCloudClient({ clientId: 'client-id', clientSecret: 'client-secret' })
const tokenRequests = () => fetchMock.mock.calls.filter(([url]) => url === TOKEN_URL).length
// Of the last request, by default.
const authorization = (call = -1) => new Headers(fetchMock.mock.calls.at(call)![1].headers).get('authorization')

describe('soundCloudClient', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-01T12:00:00Z'))
    fetchMock.mockReset()
    tokensIssued = 0
    fakeSoundCloud()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  describe('authentication', () => {
    it("authenticates with an app-only token obtained with the app's credentials", async () => {
      await client().hlsStream('42')

      const [url, init] = fetchMock.mock.calls[0]
      expect(url).toBe(TOKEN_URL)
      expect(init.method).toBe('POST')
      expect(authorization(0)).toBe(`Basic ${Buffer.from('client-id:client-secret').toString('base64')}`)
      expect(new URLSearchParams(init.body).get('grant_type')).toBe('client_credentials')
      expect(authorization(1)).toBe('OAuth token-1')
    })

    it('reuses the token until shortly before it expires', async () => {
      const soundcloud = client()
      await soundcloud.hlsStream('42')
      vi.advanceTimersByTime(54 * 60 * 1000)
      await soundcloud.hlsStream('42')
      expect(tokenRequests()).toBe(1)

      vi.advanceTimersByTime(2 * 60 * 1000)
      await soundcloud.hlsStream('42')
      expect(tokenRequests()).toBe(2)
      expect(authorization()).toBe('OAuth token-2')
    })

    it('shares a token request that is in flight', async () => {
      const soundcloud = client()

      await Promise.all([1, 2, 3].map(() => soundcloud.hlsStream('42')))

      expect(tokenRequests()).toBe(1)
    })

    it('retries with a new token when SoundCloud rejects the current one', async () => {
      const soundcloud = client()
      await soundcloud.hlsStream('42')
      vi.advanceTimersByTime(60 * 1000)
      fakeSoundCloud({
        [STREAMS_URL]: (init) =>
          new Headers(init.headers).get('authorization') === 'OAuth token-1'
            ? new Response('', { status: 401 })
            : Response.json({ hls_aac_160_url: `${HLS_URL}?x=1` }),
      })

      const { url } = await soundcloud.hlsStream('42')

      expect(url).toBe(signedUrl(new Date('2026-10-01T13:07:00Z')))
      expect(tokenRequests()).toBe(2)
      expect(authorization()).toBe('OAuth token-2')
    })

    it('renews a rejected token once for the requests that were using it', async () => {
      const soundcloud = client()
      await soundcloud.hlsStream('42')
      vi.advanceTimersByTime(60 * 1000)
      fakeSoundCloud({
        [STREAMS_URL]: (init) =>
          new Headers(init.headers).get('authorization') === 'OAuth token-1'
            ? new Response('', { status: 401 })
            : Response.json({ hls_aac_160_url: `${HLS_URL}?x=1` }),
      })

      await Promise.all([1, 2, 3].map(() => soundcloud.hlsStream('42')))

      expect(tokenRequests()).toBe(2)
    })

    it('fails when SoundCloud also rejects the new token', async () => {
      const soundcloud = client()
      await soundcloud.hlsStream('42')
      vi.advanceTimersByTime(60 * 1000)
      fakeSoundCloud({ [STREAMS_URL]: () => new Response('', { status: 401 }) })

      await expect(soundcloud.hlsStream('42')).rejects.toThrow('with 401')
      expect(tokenRequests()).toBe(2)
    })

    it('waits until a rejected token is a minute old before renewing it', async () => {
      const soundcloud = client()
      fakeSoundCloud({ [STREAMS_URL]: () => new Response('', { status: 401 }) })
      await expect(soundcloud.hlsStream('42')).rejects.toThrow('with 401')
      expect(tokenRequests()).toBe(1)

      vi.advanceTimersByTime(50 * 1000)
      await expect(soundcloud.hlsStream('42')).rejects.toThrow('with 401')
      expect(tokenRequests()).toBe(1)

      vi.advanceTimersByTime(10 * 1000)
      await expect(soundcloud.hlsStream('42')).rejects.toThrow('with 401')
      expect(tokenRequests()).toBe(2)

      // The new token is rejected too, and is just as recent.
      await expect(soundcloud.hlsStream('42')).rejects.toThrow('with 401')
      expect(tokenRequests()).toBe(2)
    })

    it('waits a minute before asking for a token again after failing to get one', async () => {
      const soundcloud = client()
      fakeSoundCloud({ [TOKEN_URL]: () => new Response('', { status: 401 }) })
      await expect(soundcloud.hlsStream('42')).rejects.toThrow('SoundCloud refused to issue a token: 401')

      fakeSoundCloud()
      vi.advanceTimersByTime(50 * 1000)
      await expect(soundcloud.hlsStream('42')).rejects.toThrow('SoundCloud refused to issue a token: 401')
      expect(tokenRequests()).toBe(1)

      vi.advanceTimersByTime(20 * 1000)
      await soundcloud.hlsStream('42')
      expect(tokenRequests()).toBe(2)
    })

    it('keeps the token out of errors about an unexpected token response', async () => {
      fakeSoundCloud({ [TOKEN_URL]: () => Response.json({ access_token: 'secret-token', expires_in: 'soon' }) })

      const error = await client()
        .hlsStream('42')
        .catch((error: Error) => error)

      expect(error).toBeInstanceOf(Error)
      expect(String(error)).toContain('Unexpected SoundCloud token response')
      expect(String(error)).not.toContain('secret-token')
    })
  })

  describe('when it fails', () => {
    const LINK = 'https://soundcloud.com/parkingdotradio/3tons'
    const TRACK_URL = 'https://api.soundcloud.com/tracks/soundcloud:tracks:42'
    const ROTATION_URL = 'https://api.soundcloud.com/tracks?'
    const TRACKS_URL = 'https://api.soundcloud.com/users/soundcloud:users:7/tracks'
    const redirect = (location: string) => () => new Response(null, { status: 302, headers: { location } })
    const resolveTrack = () => client().resolveTrack(LINK)
    const readTrack = () => client().readTrack('42')
    const readTracks = () => client().readTracks(['42'])
    const hlsStream = () => client().hlsStream('42')
    const userTracks = () => client().userTracks('soundcloud:users:7')

    // Every request, with the URL it's sent to, and its path.
    const REQUESTS: [string, () => Promise<unknown>, string][] = [
      [TOKEN_URL, readTrack, '/oauth/token'],
      [RESOLVE_URL, resolveTrack, '/resolve'],
      [TRACK_URL, readTrack, '/tracks/soundcloud:tracks:42'],
      [ROTATION_URL, readTracks, '/tracks'],
      [STREAMS_URL, hlsStream, '/tracks/soundcloud:tracks:42/streams'],
      [HLS_URL, hlsStream, '/tracks/soundcloud:tracks:42/streams/abc/hls'],
      [TRACKS_URL, userTracks, '/users/soundcloud:users:7/tracks'],
    ]

    it.each(REQUESTS)('says that SoundCloud answered %s with a 429, and with which limit', async (url, send) => {
      const headers = { 'X-Ratelimit-Limit': '100', 'X-Ratelimit-Remaining': '0', 'X-Ratelimit-Reset': '1792074648', 'Retry-After': '30', 'X-Other': 'SeCrEt42' }
      fakeSoundCloud({ [url]: () => new Response('SeCrEt42', { status: 429, headers }) })

      const error = await failureOf(send())
      expect(error).toBeInstanceOf(SoundCloudStatusError)
      expect(error).toMatchObject({
        status: 429,
        rateLimit: { 'x-ratelimit-limit': '100', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1792074648', 'retry-after': '30' },
      })
    })

    it('only has the limit of a 429, with the headers it has', async () => {
      fakeSoundCloud({ [RESOLVE_URL]: () => new Response('', { status: 429, headers: { 'retry-after': '30' } }) })
      expect(await failureOf(resolveTrack())).toMatchObject({ message: 'SoundCloud responded to /resolve with 429', rateLimit: { 'retry-after': '30' } })

      fakeSoundCloud({ [RESOLVE_URL]: () => new Response('', { status: 503, headers: { 'retry-after': '30' } }) })
      expect(await failureOf(resolveTrack())).toMatchObject({ message: 'SoundCloud responded to /resolve with 503', status: 503, rateLimit: undefined })
    })

    it.each(REQUESTS)("says which request couldn't reach SoundCloud, or wasn't answered in time: %s", async (url, send, path) => {
      const failWith = (error: Error) =>
        fakeSoundCloud({
          [url]: () => {
            throw error
          },
        })

      failWith(networkError({ code: 'ECONNRESET' }))
      const unreachable = await failureOf(send())
      expect(unreachable).toBeInstanceOf(SoundCloudUnreachable)
      expect(unreachable).toMatchObject({ message: 'fetch failed', path, code: 'ECONNRESET', timedOut: false })

      failWith(networkError())
      expect(await failureOf(send())).toMatchObject({ message: 'fetch failed', path, code: null, timedOut: false })

      failWith(timeout())
      expect(await failureOf(send())).toMatchObject({ message: 'The operation was aborted due to timeout', path, code: null, timedOut: true })
    })

    // Those whose answer is read.
    it.each(REQUESTS.filter(([url]) => url !== RESOLVE_URL && url !== HLS_URL))('tells an answer that is cut short from one that is not JSON: %s', async (url, send, path) => {
      fakeSoundCloud({ [url]: () => cutShort(networkError({ code: 'UND_ERR_SOCKET' }, 'terminated')) })
      expect(await failureOf(send())).toMatchObject({ message: 'fetch failed', path, code: 'UND_ERR_SOCKET', timedOut: false })

      fakeSoundCloud({ [url]: () => cutShort(timeout()) })
      expect(await failureOf(send())).toMatchObject({ path, timedOut: true })
    })

    it.each([
      ['a token answer that is not JSON', { [TOKEN_URL]: () => new Response('SeCrEt42') }, readTrack, "SoundCloud's answer to /oauth/token is not JSON"],
      ['a token answer without a token', { [TOKEN_URL]: () => Response.json({ token: 'SeCrEt42' }) }, readTrack, 'Unexpected SoundCloud token response'],
      ['tracks that are not a list', { [ROTATION_URL]: () => Response.json({ collection: [], SeCrEt42: 1 }) }, readTracks, 'Unexpected SoundCloud /tracks'],
      ['no redirect', { [RESOLVE_URL]: () => new Response('SeCrEt42') }, resolveTrack, 'SoundCloud responded to /resolve with 200'],
      ['a redirect that is not a URL', { [RESOLVE_URL]: redirect('https://[SeCrEt42') }, resolveTrack, 'malformed URL'],
      ['a stream that is not a URL', { [HLS_URL]: redirect('https://[SeCrEt42') }, hlsStream, 'without a signed policy'],
      ['a stream whose policy is not JSON', { [HLS_URL]: redirect(`https://cdn.test/?Policy=${btoa('SeCrEt42')}`) }, hlsStream, 'policy is not JSON'],
      ['a next page that is not a URL', { [TRACKS_URL]: () => Response.json({ collection: [], next_href: 'https://[SeCrEt42' }) }, userTracks, 'outside of its API'],
    ])('says what was unexpected without quoting it: %s', async (_, overrides, send, message) => {
      fakeSoundCloud(overrides)

      expect((await failureOf(send())).message).toContain(message)
    })

    it('keeps a token that cannot be sent out of the error', async () => {
      fakeSoundCloud({
        [TRACK_URL]: (init) => {
          // As fetch does.
          new Headers(init.headers)
          return new Response()
        },
        [TOKEN_URL]: () => Response.json({ access_token: 'SeCrEt\n42', expires_in: 3599 }),
      })

      expect((await failureOf(readTrack())).message).toBe('fetch failed')
    })

    it("doesn't take a failure to get a token for something about the track", async () => {
      const soundcloud = client()
      await soundcloud.checkCredentials()
      vi.advanceTimersByTime(2 * 60 * 1000)
      // SoundCloud rejects the token, then doesn't give another one.
      fakeSoundCloud({ [TRACK_URL]: () => new Response('', { status: 401 }), [TOKEN_URL]: () => new Response('not JSON') })

      expect((await failureOf(soundcloud.readTrack('42'))).message).toBe("SoundCloud's answer to /oauth/token is not JSON")
    })
  })

  describe('checkCredentials', () => {
    it('says SoundCloud accepts the credentials when it gives a token for them, which the requests that follow use', async () => {
      const soundcloud = client()

      expect(await soundcloud.checkCredentials()).toBe(true)
      await soundcloud.hlsStream('42')

      expect(tokenRequests()).toBe(1)
      expect(authorization()).toBe('OAuth token-1')
    })

    it.each([400, 401])('says SoundCloud refuses the credentials when it answers %i for a token', async (status) => {
      fakeSoundCloud({ [TOKEN_URL]: () => new Response('', { status }) })

      expect(await client().checkCredentials()).toBe(false)
    })

    it('fails when SoundCloud fails otherwise', async () => {
      fakeSoundCloud({ [TOKEN_URL]: () => new Response('', { status: 503 }) })

      await expect(client().checkCredentials()).rejects.toThrow('SoundCloud refused to issue a token: 503')
    })
  })

  describe('resolveTrack', () => {
    const resolve = (location: string | null, status = 302) =>
      fakeSoundCloud({ [RESOLVE_URL]: () => new Response(null, { status, headers: location ? { location } : {} }) })

    it('returns the id of the track a link leads to, without downloading it', async () => {
      resolve('https://api.soundcloud.com/tracks/soundcloud:tracks:42')

      expect(await client().resolveTrack('https://soundcloud.com/parkingdotradio/3tons')).toBe('42')
      const [url, init] = fetchMock.mock.calls.at(-1)!
      expect(url).toBe(`${RESOLVE_URL}?url=${encodeURIComponent('https://soundcloud.com/parkingdotradio/3tons')}`)
      expect(init.redirect).toBe('manual')
      expect(authorization()).toBe('OAuth token-1')
    })

    it.each([
      ['SoundCloud shows nothing at the link', null, 404],
      ['the link is to a user', 'https://api.soundcloud.com/users/soundcloud:users:1', 302],
      ['the link is to a playlist', PLAYLIST_URL, 302],
      ['SoundCloud redirects outside of the API', 'https://example.com/tracks/soundcloud:tracks:42', 302],
    ])('returns null when %s', async (_, location, status) => {
      resolve(location, status)

      expect(await client().resolveTrack('https://soundcloud.com/parkingdotradio/3tons')).toBeNull()
    })

    it('fails when SoundCloud responds with an error status', async () => {
      resolve(null, 500)

      await expect(client().resolveTrack('https://soundcloud.com/parkingdotradio/3tons')).rejects.toThrow('/resolve')
    })
  })

  describe('resolveUser', () => {
    const LINK = 'https://soundcloud.com/parkingdotradio'
    const USER_URL = 'https://api.soundcloud.com/users/soundcloud:users:1677037676'
    const user = { kind: 'user', urn: 'soundcloud:users:1677037676', username: 'parking.radio', permalink_url: 'https://soundcloud.com/parkingdotradio' }
    const resolveTo = (location: string | null, status = 302, answer: Route = () => Response.json(user)) =>
      fakeSoundCloud({ [RESOLVE_URL]: () => new Response(null, { status, headers: location ? { location } : {} }), [USER_URL]: answer })

    it('returns the URN and the link of the user a link leads to, read where SoundCloud redirects', async () => {
      resolveTo(USER_URL)

      expect(await client().resolveUser(LINK)).toEqual({ urn: 'soundcloud:users:1677037676', url: 'https://soundcloud.com/parkingdotradio' })
      expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([TOKEN_URL, `${RESOLVE_URL}?url=${encodeURIComponent(LINK)}`, USER_URL])
      expect(authorization()).toBe('OAuth token-1')
    })

    it.each([
      'http://soundcloud.com/parkingdotradio',
      'https://soundcloud.com/parkingdotradio?utm_medium=api',
      'https://www.soundcloud.com/parkingdotradio/',
      'http://m.soundcloud.com/parkingdotradio#about',
    ])('reduces the link SoundCloud gives the user, e.g. %s, to its page on soundcloud.com', async (permalink_url) => {
      resolveTo(USER_URL, 302, () => Response.json({ ...user, permalink_url }))

      expect((await client().resolveUser(LINK))?.url).toBe('https://soundcloud.com/parkingdotradio')
    })

    it.each([
      ['SoundCloud shows nothing at the link', null, 404],
      ['the link is to a track', 'https://api.soundcloud.com/tracks/soundcloud:tracks:42', 302],
      ['the link is to a playlist', PLAYLIST_URL, 302],
      ['SoundCloud redirects outside of the API', 'https://example.com/users/soundcloud:users:1', 302],
    ])('returns null when %s', async (_, location, status) => {
      resolveTo(location, status)

      expect(await client().resolveUser(LINK)).toBeNull()
      expect(fetchMock.mock.calls.map(([url]) => url)).not.toContain(USER_URL)
    })

    it.each([
      ['a link that is not its page on soundcloud.com', { ...user, permalink_url: 'https://soundcloud.com/parkingdotradio/tracks' }],
      ['a link to soundcloud.com itself', { ...user, permalink_url: 'https://soundcloud.com/' }],
      ['a link to another site', { ...user, permalink_url: 'https://example.com/parkingdotradio' }],
      ['a link to a site whose name starts like soundcloud.com', { ...user, permalink_url: 'https://soundcloud.com.evil.com/parkingdotradio' }],
      ['another user', { ...user, urn: 'soundcloud:users:2' }],
      ['no URN', { ...user, urn: undefined }],
    ])('fails when SoundCloud gives the user with %s', async (_, answer) => {
      resolveTo(USER_URL, 302, () => Response.json(answer))

      await expect(client().resolveUser(LINK)).rejects.toThrow(/SoundCloud/)
    })

    it.each([
      ['https://soundcloud.com/parkingdotradio/tracks?utm_medium=api', '"https://soundcloud.com/<name>/tracks?utm_medium=api"'],
      ['parkingdotradio', 'not a link'],
    ])("gives the form of the user's link, without its name, when it isn't its page on soundcloud.com: %s", async (permalink_url, form) => {
      resolveTo(USER_URL, 302, () => Response.json({ ...user, permalink_url }))

      const error: unknown = await client().resolveUser(LINK).catch((error: unknown) => error)
      expect((error as Error).message).toContain(form)
      expect((error as Error).message).not.toContain('parkingdotradio')
    })

    it('fails when SoundCloud responds with an error status', async () => {
      resolveTo(USER_URL, 302, () => new Response(null, { status: 500 }))

      await expect(client().resolveUser(LINK)).rejects.toThrow('SoundCloud responded to /users/soundcloud:users:1677037676 with 500')
    })
  })

  describe('readTrack', () => {
    const TRACK_URL = 'https://api.soundcloud.com/tracks/soundcloud:tracks:42'
    const readable = (answer: Route) => fakeSoundCloud({ [TRACK_URL]: answer })

    it('reads the track by its id, in one request', async () => {
      readable(() => Response.json(track))

      expect(await client().readTrack('42')).toEqual({ state: 'playable', durationMs: track.duration })
      expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([TOKEN_URL, TRACK_URL])
      expect(authorization()).toBe('OAuth token-1')
    })

    it.each([
      ['preview', { access: 'preview' }],
      ['blocked', { access: 'blocked' }],
      ['not-streamable', { streamable: false }],
    ])('says when only a preview can be played, or none, or it cannot be streamed: %s', async (state, fields) => {
      readable(() => Response.json({ ...track, ...fields }))

      expect(await client().readTrack('42')).toEqual({ state, durationMs: track.duration })
    })

    it('says the track is missing when SoundCloud shows none, or says that it is private', async () => {
      readable(() => new Response(null, { status: 404 }))
      expect(await client().readTrack('42')).toEqual({ state: 'missing', durationMs: null })

      readable(() => Response.json({ ...track, sharing: 'private' }))
      expect(await client().readTrack('42')).toEqual({ state: 'missing', durationMs: null })
    })

    it("says what's unexpected without quoting SoundCloud's answer", async () => {
      readable(() => Response.json({ ...track, access: 'SeCrEt42' }))
      const read = await client().readTrack('42')
      expect(read).toMatchObject({ state: 'unexpected', durationMs: null })
      expect(read.problem).toContain('access')
      expect(read.problem).not.toContain('SeCrEt')

      // Longer than what the database can keep.
      readable(() => Response.json({ ...track, duration: 2 ** 31 }))
      expect(await client().readTrack('42')).toMatchObject({ state: 'unexpected', durationMs: null, problem: expect.stringContaining('duration') })

      readable(() => Response.json({ ...track, urn: 'soundcloud:tracks:43' }))
      expect(await client().readTrack('42')).toMatchObject({ state: 'unexpected', problem: expect.stringContaining('another track') })
    })

    it.each([
      ['a page', '<html>SeCrEt42</html>'],
      ['an answer cut short that fetch takes for a whole one', '{"title": "SeCrEt42"'],
      ['nothing', ''],
    ])("fails, rather than calling the track unexpected, when SoundCloud's answer isn't JSON: %s", async (_, answer) => {
      readable(() => new Response(answer))

      const error = await failureOf(client().readTrack('42'))
      expect(error.message).toBe("SoundCloud's answer to /tracks/soundcloud:tracks:42 is not JSON")
    })

    it("fails with the server's own message when SoundCloud answers with an error", async () => {
      readable(() => new Response('SeCrEt42', { status: 503 }))

      const failure = client().readTrack('42')
      await expect(failure).rejects.toThrow('SoundCloud responded to /tracks/soundcloud:tracks:42 with 503')
      await expect(failure).rejects.not.toThrow('SeCrEt')
    })
  })

  describe('readTracks', () => {
    const TRACKS_URL = 'https://api.soundcloud.com/tracks?'
    const other = (id: number, fields: object = {}) => ({ ...track, urn: `soundcloud:tracks:${id}`, ...fields })
    const answering = (...answer: unknown[]) => fakeSoundCloud({ [TRACKS_URL]: () => Response.json(answer) })

    it('reads the tracks by their ids, in one request, whatever can be played of them', async () => {
      answering(track, other(43, { access: 'preview', duration: 30_000 }), other(44, { access: 'blocked' }), other(45, { sharing: 'private' }))

      expect([...(await client().readTracks(['42', '43', '44', '45']))]).toEqual([
        ['42', { state: 'playable', durationMs: track.duration }],
        ['43', { state: 'preview', durationMs: 30_000 }],
        ['44', { state: 'blocked', durationMs: track.duration }],
        ['45', { state: 'missing', durationMs: null }],
      ])
      // As it was tried with SoundCloud, with its `:` and `,` as they are.
      const urns = 'soundcloud:tracks:42,soundcloud:tracks:43,soundcloud:tracks:44,soundcloud:tracks:45'
      expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([TOKEN_URL, `${TRACKS_URL}urns=${urns}&access=playable,preview,blocked&limit=200`])
      expect(authorization()).toBe('OAuth token-1')
    })

    it('leaves out the tracks that SoundCloud does, and those it describes unexpectedly', async () => {
      answering(other(42, { access: 'other' }), other(43, { urn: 'other' }), null, other(45, { duration: 2 ** 31 }), other(46, { duration: 2 ** 31 - 1 }))

      expect([...(await client().readTracks(['42', '43', '44', '45', '46'])).keys()]).toEqual(['46'])
    })
  })

  describe('hlsStream', () => {
    it("returns the signed CDN URL of the track's AAC stream, which expires as its policy says", async () => {
      const stream = await client().hlsStream('42')

      expect(fetchMock.mock.calls.map(([url]) => url)).toContain(STREAMS_URL)
      expect(stream).toEqual({
        url: signedUrl(new Date('2026-10-01T13:07:00Z')),
        expiresAt: new Date('2026-10-01T13:07:00Z').getTime(),
      })
      const [url, init] = fetchMock.mock.calls.at(-1)!
      expect(url).toBe(`${HLS_URL}?x=1`)
      expect(init.redirect).toBe('manual')
      expect(authorization()).toBe('OAuth token-1')
    })

    const giving = (streams: object) => fakeSoundCloud({ [STREAMS_URL]: () => Response.json(streams) })
    const [aac160, aac96, mp3, preview] = ['aac160', 'aac96', 'mp3', 'preview'].map((format) => `${HLS_URL}?${format}`)

    it.each([
      ['AAC at 160 kbps, whatever else there is', { preview_mp3_128_url: preview, hls_mp3_128_url: mp3, hls_aac_96_url: 'SeCrEt42', hls_aac_160_url: aac160 }, aac160],
      ['AAC at 96 kbps without it', { hls_mp3_128_url: mp3, hls_aac_96_url: aac96 }, aac96],
      ['MP3 without AAC', { preview_mp3_128_url: preview, hls_mp3_128_url: mp3 }, mp3],
      ['the next format when one is null', { hls_aac_160_url: null, hls_aac_96_url: null, hls_mp3_128_url: mp3 }, mp3],
    ])('streams %s', async (_, streams, url) => {
      giving(streams)

      expect((await client().hlsStream('42')).url).toBe(signedUrl(new Date('2026-10-01T13:07:00Z')))
      expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([TOKEN_URL, STREAMS_URL, url])
    })

    it.each([
      ['a preview, and formats it does not know', { preview_mp3_128_url: preview, SeCrEt42: aac160, other: 1 }, 'preview_mp3_128_url, 2 unknown'],
      ['a preview', { preview_mp3_128_url: preview }, 'preview_mp3_128_url'],
      ['nothing but nulls', { hls_aac_160_url: null, hls_aac_96_url: null, hls_mp3_128_url: null, preview_mp3_128_url: null, SeCrEt42: null }, 'nothing'],
    ])('says what SoundCloud gave when the full track cannot be streamed: %s', async (_, streams, only) => {
      giving(streams)

      expect((await failureOf(client().hlsStream('42'))).message).toBe(`SoundCloud gave no full stream for /tracks/soundcloud:tracks:42/streams, only: ${only}`)
    })

    it.each([
      ['hls_aac_160_url', { hls_aac_160_url: 'https://cdn.test/SeCrEt42', hls_aac_96_url: aac96, hls_mp3_128_url: mp3 }],
      ['hls_aac_96_url', { hls_aac_96_url: 42, hls_mp3_128_url: mp3 }],
      ['hls_mp3_128_url', { hls_mp3_128_url: '' }],
    ])('fails when %s is malformed, rather than falling back', async (format, streams) => {
      giving(streams)

      const { message } = await failureOf(client().hlsStream('42'))
      expect(message).toContain('Unexpected SoundCloud /tracks/soundcloud:tracks:42/streams')
      expect(message).toContain(`at ${format}`)
      expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([TOKEN_URL, STREAMS_URL])
    })

    it.each([
      ['the stream does not redirect', { [HLS_URL]: () => new Response('#EXTM3U') }],
      [
        'the stream URL has no signed policy',
        { [HLS_URL]: () => new Response(null, { status: 302, headers: { location: 'https://cdn.test/playlist.m3u8?expires=1' } }) },
      ],
      [
        'the stream URL expires before the year 2000',
        { [HLS_URL]: () => new Response(null, { status: 302, headers: { location: signedUrl(new Date('1999-12-31T23:59:59Z')) } }) },
      ],
      [
        'the stream URL expires after the year 2999',
        { [HLS_URL]: () => new Response(null, { status: 302, headers: { location: signedUrl(new Date('3000-01-01T00:00:00Z')) } }) },
      ],
    ])('fails when %s, without quoting the stream URL', async (_, overrides) => {
      fakeSoundCloud(overrides)

      await expect(client().hlsStream('42')).rejects.not.toThrow('cdn.test')
    })

    it("fails with SoundCloud's status when it refuses the stream, e.g. past its limit, without quoting the URL", async () => {
      fakeSoundCloud({
        [HLS_URL]: () => new Response('', { status: 429, headers: { location: signedUrl(new Date('2026-10-01T13:07:00Z')) } }),
      })

      const failure = client().hlsStream('42')
      await expect(failure).rejects.toThrow(new SoundCloudStatusError('SoundCloud responded to /tracks/soundcloud:tracks:42/streams/abc/hls with 429', 429, {}))
      await expect(failure).rejects.toMatchObject({ status: 429 })
    })
  })

  describe('userTracks', () => {
    const TRACKS_URL = 'https://api.soundcloud.com/users/soundcloud:users:7/tracks'
    const NEXT_URL = 'https://api.soundcloud.com/users/soundcloud:users:7/tracks?limit=200&cursor=2'
    const other = { ...track, urn: 'soundcloud:tracks:43', title: 'DEUX', permalink_url: 'https://soundcloud.com/parkingdotradio/deux', created_at: '2026/10/02 03:04:05 +0000', duration: 61_000 }
    const pages = (...answers: object[]) => {
      let page = 0
      fakeSoundCloud({ [TRACKS_URL]: () => Response.json(answers[page++]) })
    }

    it("reads every public track of the user's, page after page, with what SoundCloud lets be played of them or not", async () => {
      pages({ collection: [track], next_href: NEXT_URL }, { collection: [other], next_href: null })

      expect(await client().userTracks('soundcloud:users:7')).toEqual([
        { id: '42', permalinkUrl: track.permalink_url, title: '3TONS', createdAt: new Date('2026-09-27T19:31:03Z'), durationMs: 3_874_581 },
        { id: '43', permalinkUrl: other.permalink_url, title: 'DEUX', createdAt: new Date('2026-10-02T03:04:05Z'), durationMs: 61_000 },
      ])
      const urls = fetchMock.mock.calls.map(([url]) => url as string).filter((url) => url.startsWith(TRACKS_URL))
      expect(urls).toEqual([`${TRACKS_URL}?access=playable%2Cpreview%2Cblocked&limit=200&linked_partitioning=true`, NEXT_URL])
      expect(authorization()).toBe('OAuth token-1')
    })

    it('leaves out the tracks that SoundCloud says are private, and keeps those it says nothing of', async () => {
      const unsaid: Partial<typeof other> = { ...other }
      delete unsaid.sharing
      pages({ collection: [{ ...track, sharing: 'private' }, unsaid] })

      expect((await client().userTracks('soundcloud:users:7')).map(({ id }) => id)).toEqual(['43'])
    })

    it('renews a token that SoundCloud rejects between two pages, and reads on', async () => {
      const soundcloud = client()
      await soundcloud.hlsStream('42')
      vi.advanceTimersByTime(60 * 1000)
      fakeSoundCloud({
        [TRACKS_URL]: () => Response.json({ collection: [track], next_href: NEXT_URL }),
        [NEXT_URL]: (init) =>
          new Headers(init.headers).get('authorization') === 'OAuth token-1' ? new Response('', { status: 401 }) : Response.json({ collection: [other] }),
      })

      expect((await soundcloud.userTracks('soundcloud:users:7')).map(({ id }) => id)).toEqual(['42', '43'])
      expect(tokenRequests()).toBe(2)
      expect(authorization()).toBe('OAuth token-2')
    })

    it.each([
      ['a track has an upload time that is not one', { collection: [{ ...track, created_at: '2026-09-27T19:31:03Z' }] }, 'created_at'],
      ['a track has no title', { collection: [{ ...track, title: undefined }] }, 'title'],
      ['the next page is outside of the API', { collection: [track], next_href: 'https://example.com/tracks?cursor=2' }, 'outside of its API'],
    ])('fails when %s', async (_, answer, message) => {
      pages(answer)

      await expect(client().userTracks('soundcloud:users:7')).rejects.toThrow(message)
    })

    it('fails rather than reading pages forever', async () => {
      fakeSoundCloud({ [TRACKS_URL]: () => Response.json({ collection: [track], next_href: NEXT_URL }) })

      await expect(client().userTracks('soundcloud:users:7')).rejects.toThrow('more than 50 pages')
    })

    it('fails when SoundCloud responds with an error status', async () => {
      fakeSoundCloud({ [TRACKS_URL]: () => new Response('', { status: 500 }) })

      await expect(client().userTracks('soundcloud:users:7')).rejects.toThrow('with 500')
    })
  })
})
