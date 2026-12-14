import { z } from 'zod'
import { EARLIEST_INSTANT, LATEST_INSTANT } from '../api/formats.js'
import { cached } from '../core/cache.js'
import type { TrackState } from './track-states.js'

// A minimal client for SoundCloud's API (https://developers.soundcloud.com/docs/api/guide), authenticated
// as the SoundCloud app whose credentials it's given. It uses app-only tokens obtained with the app's own
// credentials (the "client credentials" grant), with no user attached.
//
// SoundCloud's responses are checked against these schemas rather than trusted, and anything unexpected
// fails the request with an error that says what was wrong. The exception is a track that's unexpected,
// which `readTrack` only reports, so that its set is skipped rather than its read failing.
//
// Private tracks can be read too, through their private link, which ends with its secret, and streamed with their own
// secret, which SoundCloud gives with the track.
const API_ORIGIN = 'https://api.soundcloud.com'
const TOKEN_URL = 'https://secure.soundcloud.com/oauth/token'
const REQUEST_TIMEOUT_MS = 10_000

// Tokens last an hour. They're renewed a little before they expire, so that one doesn't expire mid-request.
const TOKEN_RENEWAL_MARGIN_MS = 5 * 60 * 1000
// SoundCloud limits how many tokens an app can obtain, so a failure to get one is kept for this long
// rather than retried by every request, e.g. if the credentials are wrong.
const TOKEN_FAILURE_BACKOFF_MS = 60 * 1000
// For the same reason, a token SoundCloud rejects is only renewed if it's at least this old, so that requests
// that keep getting rejected, whatever the reason, don't each obtain a new token.
const REJECTED_TOKEN_MIN_AGE_MS = 60 * 1000

const TokenResponse = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
})
// When it was obtained, in milliseconds since the epoch.
type Token = z.infer<typeof TokenResponse> & { obtainedAt: number }

const TRACK_URN = /^soundcloud:tracks:\d+$/
// For a private track, its address on the API, with its secret, which is what's kept: the secret its streams take.
const SecretUri = z
  .string()
  .startsWith(`${API_ORIGIN}/`)
  .nullish()
  .transform((uri) => (uri && new URL(uri).searchParams.get('secret_token')) || null)

// What `readTrack` reads of a track: its state, its length in milliseconds, when it's known, and what it takes to stream it
// when it's private, which mustn't be handed out. `problem` is what was unexpected, for the logs, when it's "unexpected".
export type TrackRead = { state: TrackState; durationMs: number | null; secretToken: string | null; problem?: string }

// A track, as `readTrack` reads it, which only needs what says whether it can be played, and its secret. It doesn't require
// a private track's `secret_uri`, since the link it's read through has a secret too.
const ReadTrack = z.object({
  urn: z.string().regex(TRACK_URN),
  duration: z.number().int().positive(),
  access: z.enum(['playable', 'preview', 'blocked']),
  streamable: z.boolean(),
  secret_uri: SecretUri,
})

// A track, as `trackLink` reads it.
const TrackLink = z.object({ urn: z.string().regex(TRACK_URN), permalink_url: z.string() })

// A track of a user's, as `userTracks` reads it. `sharing` is checked when it's there, though an app's token is only shown
// public tracks: it isn't required, since its documentation doesn't say that it's always given.
const UserTrackAnswer = z.object({
  urn: z.string().regex(TRACK_URN),
  title: z.string(),
  permalink_url: z.string(),
  // E.g. "2026/09/27 19:31:03 +0000".
  created_at: z
    .string()
    .regex(/^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2} \+0000$/, 'not a time as SoundCloud gives them')
    .transform((time) => new Date(`${time.slice(0, 19).replaceAll('/', '-').replace(' ', 'T')}Z`))
    .refine((date) => !Number.isNaN(date.getTime()), 'not a time'),
  duration: z.number().int().positive(),
  sharing: z.string().optional(),
})

// A page of a list, which `next_href` follows, until there's none.
const TracksPage = z.object({ collection: z.array(UserTrackAnswer), next_href: z.string().nullish() })

// How many tracks a page of a user's tracks has, at most, as SoundCloud allows, and how many pages are read at most, so
// that a list that never ends fails rather than being read forever.
const TRACKS_PAGE_SIZE = 200
const MAX_TRACK_PAGES = 50

// A public track of a user's, as `userTracks` gives it: SoundCloud's id for it, its link, as SoundCloud gives it, its
// title, when it was uploaded, and its length in milliseconds.
export type UserTrack = { id: string; permalinkUrl: string; title: string; createdAt: Date; durationMs: number }

// Where `/resolve` redirects for a track, and for a user.
const TRACK_PATH = /^\/tracks\/soundcloud:tracks:(\d+)$/
const USER_PATH = /^\/users\/(soundcloud:users:\d+)$/

// A user's page on soundcloud.com, as SoundCloud gives it, e.g. "http://soundcloud.com/parkingdotradio", or with
// parameters, e.g. "?utm_medium=api".
const USER_LINK = /^https?:\/\/(?:www\.|m\.)?soundcloud\.com\/([^/?#\s]+)\/?(?:[?#]\S*)?$/

// A user, as `resolveUser` reads it: its URN, and its link, which is its page on soundcloud.com, reduced to
// "https://soundcloud.com/<name>".
const User = z.object({
  urn: z.string().regex(/^soundcloud:users:\d+$/),
  permalink_url: z
    .string()
    .regex(USER_LINK, { error: (issue) => `not a user's link on soundcloud.com: ${linkForm(String(issue.input))}` })
    .transform((link) => link.replace(USER_LINK, 'https://soundcloud.com/$1')),
})

// The form of a link SoundCloud gave a user, for an error, so that one `USER_LINK` doesn't take can be seen: its first
// segment, the name, which the request sent, is "<name>" (see "Logs" in docs/design/server/README.md), e.g.
// "http://soundcloud.com/<name>?utm_medium=api".
function linkForm(link: string): string {
  return /^\w+:\/\//.test(link) ? JSON.stringify(link.replace(/^(\w+:\/\/[^/?#]*\/)[^/?#]+/, '$1<name>')) : 'not a link'
}

// A user, as `resolveUser` gives it: SoundCloud's URN for it, e.g. "soundcloud:users:1", which stays the same when it's
// renamed, and its link, e.g. "https://soundcloud.com/parkingdotradio".
export type SoundCloudUser = { urn: string; url: string }

const Streams = z.object({
  // SoundCloud only serves full tracks as HLS, either as MP3 at 128 kbps or AAC at 160 kbps. AAC sounds
  // better at that rate, and every browser that plays HLS plays it.
  hls_aac_160_url: z.string().startsWith(`${API_ORIGIN}/`),
})

// https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-creating-signed-url-custom-policy.html
// The expiry, in seconds since the epoch, is handed out as a `Timestamp`, so it's kept to the instants requests can send.
const EpochTime = z.number().min(EARLIEST_INSTANT / 1000).lt(LATEST_INSTANT / 1000)
const CloudFrontPolicy = z.object({
  Statement: z.array(z.object({ Condition: z.object({ DateLessThan: z.object({ 'AWS:EpochTime': EpochTime }) }) })).min(1),
})

export type HlsStream = {
  url: string
  // When `url` stops working, in milliseconds since the epoch.
  expiresAt: number
}

export type SoundCloudCredentials = {
  clientId: string
  clientSecret: string
}

export function soundCloudClient({ clientId, clientSecret }: SoundCloudCredentials) {
  // The last token requested, successfully or not, until it has to be renewed.
  const token = cached(requestToken, (outcome) =>
    outcome.status === 'fulfilled'
      ? Date.now() + outcome.value.expires_in * 1000 - TOKEN_RENEWAL_MARGIN_MS
      : Date.now() + TOKEN_FAILURE_BACKOFF_MS,
  )

  async function requestToken(): Promise<Token> {
    const response = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json; charset=utf-8',
      },
      body: new URLSearchParams({ grant_type: 'client_credentials' }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!response.ok) {
      await response.body?.cancel()
      throw new SoundCloudStatusError(`SoundCloud refused to issue a token: ${response.status}`, response.status)
    }
    // Not parsed with `parse`, which would put the response, and so the token, in the error message.
    const parsed = TokenResponse.safeParse(await response.json())
    if (!parsed.success) throw new Error(`Unexpected SoundCloud token response: ${z.prettifyError(parsed.error)}`)
    return { ...parsed.data, obtainedAt: Date.now() }
  }

  // `signal` cuts the request short, besides its timeout. With `renew` false, a token SoundCloud rejects isn't renewed.
  async function get(url: string, { redirect = 'follow', signal, renew = true }: GetOptions = {}): Promise<Response> {
    const send = async (accessToken: Promise<Token>) =>
      fetch(url, {
        headers: { Authorization: `OAuth ${(await accessToken).access_token}`, Accept: 'application/json; charset=utf-8' },
        redirect,
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]) : AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })

    // Tokens are renewed before they expire, so SoundCloud only rejects one if it revoked it early, e.g.
    // after the app's secret was changed. The request is then retried once, with a new token, unless the
    // token is too recent to be renewed already.
    const accessToken = token()
    const response = await send(accessToken)
    if (!renew || response.status !== 401 || Date.now() - (await accessToken).obtainedAt < REJECTED_TOKEN_MIN_AGE_MS) return response
    await response.body?.cancel()
    token.forget(accessToken)
    return send(token())
  }

  async function getJson<T>(url: string, schema: z.ZodType<T>, options: Omit<GetOptions, 'redirect'> = {}): Promise<T> {
    const response = await get(url, options)
    const { pathname } = new URL(url)
    if (!response.ok) {
      await response.body?.cancel()
      throw new SoundCloudStatusError(`SoundCloud responded to ${pathname} with ${response.status}`, response.status)
    }
    let body: unknown
    try {
      body = await response.json()
    } catch {
      // Not the error itself, whose message can quote the answer.
      throw new UnexpectedAnswer(`SoundCloud's answer to ${pathname} is not JSON`)
    }
    return parse(schema, body, pathname)
  }

  // What a link on soundcloud.com leads to on the API, or null when SoundCloud shows nothing there. SoundCloud redirects
  // to it, with the secret of a private link. Following the redirect would download what's there.
  async function resolve(link: string, signal?: AbortSignal): Promise<URL | null> {
    const response = await get(`${API_ORIGIN}/resolve?url=${encodeURIComponent(link)}`, { redirect: 'manual', signal })
    await response.body?.cancel()
    if (response.status === 404) return null
    const location = response.headers.get('location')
    if (response.status < 300 || response.status >= 400 || !location) {
      throw new Error(`SoundCloud responded to /resolve with ${response.status}`)
    }
    const resolved = new URL(location, API_ORIGIN)
    return resolved.origin === API_ORIGIN ? resolved : null
  }

  return {
    /**
     * Whether SoundCloud accepts the app's credentials, i.e. gives a token for them, which is then used by the requests
     * that follow. Throws when SoundCloud can't be reached, or answers unexpectedly.
     */
    async checkCredentials(): Promise<boolean> {
      try {
        await token()
        return true
      } catch (error) {
        // What OAuth servers answer for credentials they don't know (https://www.rfc-editor.org/rfc/rfc6749#section-5.2).
        if (error instanceof SoundCloudStatusError && (error.status === 400 || error.status === 401)) return false
        throw error
      }
    },

    /**
     * The id of the track a link to it on soundcloud.com leads to, e.g. "https://soundcloud.com/user/name", or
     * "https://soundcloud.com/user/name/s-secret" for a private one. Null when SoundCloud shows no track there, e.g.
     * because the link is to a user or a playlist, or the private link was reset.
     */
    async resolveTrack(link: string): Promise<string | null> {
      const resolved = await resolve(link)
      return (resolved && TRACK_PATH.exec(resolved.pathname)?.[1]) ?? null
    },

    /**
     * The user a link to it on soundcloud.com leads to, e.g. "https://soundcloud.com/parkingdotradio". Null when SoundCloud
     * shows no user there, e.g. because the link is to a track. Throws when SoundCloud can't be reached, or answers with an
     * error or unexpectedly.
     */
    async resolveUser(link: string): Promise<SoundCloudUser | null> {
      const resolved = await resolve(link)
      const urn = resolved && USER_PATH.exec(resolved.pathname)?.[1]
      if (!urn) return null
      const user = await getJson(resolved.href, User)
      if (user.urn !== urn) throw new UnexpectedAnswer('SoundCloud gave another user than the one it resolved')
      return { urn, url: user.permalink_url }
    },

    /**
     * Reads the track with SoundCloud's id `trackId` through `link`, a link to it on soundcloud.com, or a private track's
     * private link, as the set it's the track of has it. It's resolved, as when the set was saved, then read where SoundCloud
     * redirects, which has the secret of a private link. A private track's secret is that of its `secret_uri`, which its
     * streams take, or else, without one, that of the redirect. Throws when SoundCloud can't be reached, or answers with an
     * error other than a 404, or `signal` aborts.
     */
    async readTrack(link: string, trackId: string, signal?: AbortSignal): Promise<TrackRead> {
      const missing: TrackRead = { state: 'missing', durationMs: null, secretToken: null }
      const resolved = await resolve(link, signal)
      // A link that leads to another track now is as if the set's track were gone.
      if (!resolved || TRACK_PATH.exec(resolved.pathname)?.[1] !== trackId) return missing
      const secretToken = resolved.searchParams.get('secret_token')
      try {
        const { duration, access, streamable, secret_uri } = await getJson(resolved.href, ReadTrack, { signal })
        const state = access !== 'playable' ? access : streamable ? 'playable' : 'not-streamable'
        return { state, durationMs: duration, secretToken: secret_uri ?? secretToken }
      } catch (error) {
        if (error instanceof SoundCloudStatusError && error.status === 404) return missing
        if (error instanceof UnexpectedAnswer) return { state: 'unexpected', durationMs: null, secretToken, problem: error.message }
        throw error
      }
    },

    /**
     * The link SoundCloud gives the track with SoundCloud's id `trackId`, as it gives it, e.g.
     * "https://soundcloud.com/parkingdotradio/3tons?utm_medium=api", read with `secretToken`, a private link's secret, if
     * it's not null, e.g. to find a track that's no longer at a set's link, once it's renamed. Null when SoundCloud shows
     * no track there. A token SoundCloud rejects isn't renewed for it, since it isn't known what SoundCloud answers for a
     * track it doesn't show: renewing it, as other requests do, could ask for a token every time. Throws when SoundCloud
     * can't be reached, or answers with another error or unexpectedly, or `signal` aborts.
     */
    async trackLink(trackId: string, secretToken: string | null, signal?: AbortSignal): Promise<string | null> {
      try {
        const url = `${API_ORIGIN}/tracks/soundcloud:tracks:${trackId}${secretQuery(secretToken)}`
        const { urn, permalink_url } = await getJson(url, TrackLink, { signal, renew: false })
        if (urn !== `soundcloud:tracks:${trackId}`) throw new UnexpectedAnswer('SoundCloud gave another track than the one asked for')
        return permalink_url
      } catch (error) {
        if (error instanceof SoundCloudStatusError && error.status === 404) return null
        throw error
      }
    },

    /**
     * The public tracks of the user with the URN `userUrn`, e.g. "soundcloud:users:1", which are all an app's token sees,
     * whatever SoundCloud lets be played of them, page after page. Throws when SoundCloud can't be reached, or answers with
     * an error or unexpectedly, e.g. with more pages than it should.
     */
    async userTracks(userUrn: string): Promise<UserTrack[]> {
      const query = new URLSearchParams({ access: 'playable,preview,blocked', limit: String(TRACKS_PAGE_SIZE), linked_partitioning: 'true' })
      let next: string | null | undefined = `${API_ORIGIN}/users/${userUrn}/tracks?${query}`
      const tracks: UserTrack[] = []
      for (let pages = 0; next; pages++) {
        // The token is sent with every page, so only to SoundCloud's API.
        if (pages === MAX_TRACK_PAGES) throw new UnexpectedAnswer(`SoundCloud gave more than ${MAX_TRACK_PAGES} pages of tracks`)
        if (new URL(next).origin !== API_ORIGIN) throw new UnexpectedAnswer('SoundCloud gave a next page outside of its API')
        const page: z.infer<typeof TracksPage> = await getJson(next, TracksPage)
        for (const { urn, permalink_url, title, created_at, duration, sharing } of page.collection) {
          if (sharing !== undefined && sharing !== 'public') continue
          tracks.push({ id: urn.slice('soundcloud:tracks:'.length), permalinkUrl: permalink_url, title, createdAt: created_at, durationMs: duration })
        }
        next = page.next_href
      }
      return tracks
    },

    /** Where a track can be streamed from, without credentials. A private track needs its secret. */
    async hlsStream(trackId: string, secretToken: string | null): Promise<HlsStream> {
      const { hls_aac_160_url } = await getJson(`${API_ORIGIN}/tracks/soundcloud:tracks:${trackId}/streams${secretQuery(secretToken)}`, Streams)
      // That URL is on the API, so it needs the token. It redirects to a signed URL on SoundCloud's CDN,
      // which doesn't, and that's what's handed out. Following the redirect would download the HLS playlist.
      const response = await get(hls_aac_160_url, { redirect: 'manual' })
      await response.body?.cancel()
      const location = response.headers.get('location')
      if (response.status < 300 || response.status >= 400 || !location?.startsWith('https://')) {
        throw new Error(`SoundCloud did not redirect to a stream: ${response.status} ${location ?? '(no location)'}`)
      }
      return { url: location, expiresAt: signedUrlExpiry(location) }
    },
  }
}

export type SoundCloudClient = ReturnType<typeof soundCloudClient>

type GetOptions = { redirect?: 'follow' | 'manual'; signal?: AbortSignal; renew?: boolean }

// The query that gives a private track's secret, if there's one, e.g. "?secret_token=s-AbC123".
function secretQuery(secretToken: string | null): string {
  return secretToken ? `?secret_token=${encodeURIComponent(secretToken)}` : ''
}

// Stream URLs are CloudFront signed URLs, whose `Policy` parameter is the policy CloudFront enforces, in a
// URL-safe variant of base64. It allows about 2 minutes more than the length of the track.
// The URLs also have an `expires` parameter, about 2 hours later than that, but it isn't the signed limit.
function signedUrlExpiry(url: string): number {
  const encoded = new URL(url).searchParams.get('Policy')
  if (!encoded) throw new Error(`SoundCloud stream URL has no signed policy: ${url}`)
  const json = Buffer.from(encoded.replaceAll('-', '+').replaceAll('_', '=').replaceAll('~', '/'), 'base64').toString()
  const policy = parse(CloudFrontPolicy, JSON.parse(json), 'stream URL policy')
  return Math.min(...policy.Statement.map((statement) => statement.Condition.DateLessThan['AWS:EpochTime'])) * 1000
}

// SoundCloud answered with something unexpected. Its message says what was wrong, but never quotes the answer, which can
// have secrets, e.g. a private track's.
class UnexpectedAnswer extends Error {}

// SoundCloud responded with an error status. Its message is the server's own, with the path it requested, but not its
// query, which can have a secret.
export class SoundCloudStatusError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

function parse<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const parsed = schema.safeParse(value)
  if (!parsed.success) {
    throw new UnexpectedAnswer(`Unexpected SoundCloud ${what}: ${z.prettifyError(parsed.error)}`)
  }
  return parsed.data
}
