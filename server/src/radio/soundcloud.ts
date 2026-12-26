import { z } from 'zod'
import { errorCode } from '../api/errors.js'
import { EARLIEST_INSTANT, LATEST_INSTANT } from '../api/formats.js'
import { cached } from '../core/cache.js'
import type { TrackState } from './track-states.js'

// A minimal client for SoundCloud's API (https://developers.soundcloud.com/docs/api/guide), authenticated
// as the SoundCloud app whose credentials it's given. It uses app-only tokens obtained with the app's own
// credentials (the "client credentials" grant), with no user attached.
//
// SoundCloud's responses are checked against these schemas rather than trusted, and anything unexpected
// fails the request with an error that says what was wrong (see `SoundCloudError`). The exception is a
// track that's unexpected, which `readTrack` only reports, so that its set is skipped rather than its
// read failing, and `readTracks` leaves out.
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
const trackUrn = (trackId: string) => `soundcloud:tracks:${trackId}`
const trackIdOf = (urn: string) => urn.slice(trackUrn('').length)

// What `readTrack` reads of a track: its state, and its length in milliseconds, when it's known. `problem` is what was
// unexpected, for the logs, when it's "unexpected".
export type TrackRead = { state: TrackState; durationMs: number | null; problem?: string }

const MISSING: TrackRead = { state: 'missing', durationMs: null }

// The longest a track can be, about 25 days: what the database keeps its length in can't hold more (see "set_track_reads"
// in db/schema.ts).
const MAX_DURATION_MS = 2 ** 31 - 1

// A track, as `readTrack` and `readTracks` read it, which only needs what says whether it can be played. An app's token
// should only be shown public tracks: one that SoundCloud says is private is as if it were gone.
const ReadTrack = z
  .object({
    urn: z.string().regex(TRACK_URN),
    duration: z.number().int().positive().max(MAX_DURATION_MS),
    access: z.enum(['playable', 'preview', 'blocked']),
    streamable: z.boolean(),
    sharing: z.string().optional(),
  })
  .transform(({ urn, duration, access, streamable, sharing }): { id: string; read: TrackRead } => {
    const id = trackIdOf(urn)
    if (sharing === 'private') return { id, read: MISSING }
    const state = access !== 'playable' ? access : streamable ? 'playable' : 'not-streamable'
    return { id, read: { state, durationMs: duration } }
  })

// How many tracks SoundCloud gives at once, at most.
export const MAX_TRACKS_AT_ONCE = 200
// Without this, SoundCloud leaves out of its lists the tracks that can't be played.
const ANY_ACCESS = 'playable,preview,blocked'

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

// How many pages of a user's tracks are read at most, so that a list that never ends fails rather than being read forever.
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

// What a track's stream can be in, with the field SoundCloud gives it in, the preferred one first: it only gives some
// tracks in MP3.
const STREAM_FORMATS = [
  { field: 'hls_aac_160_url', format: 'aac' },
  { field: 'hls_mp3_128_url', format: 'mp3' },
] as const
// The other fields SoundCloud is known to give, or documents, which aren't streamed: AAC at 96 kbps, and a preview.
const OTHER_FIELDS = ['hls_aac_96_url', 'preview_mp3_128_url']
const Streams = z.record(z.string(), z.unknown())
const StreamUrl = z.string().startsWith(`${API_ORIGIN}/`)

// https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-creating-signed-url-custom-policy.html
// The expiry, in seconds since the epoch, is handed out as a `Timestamp`, so it's kept to the instants requests can send.
const EpochTime = z.number().min(EARLIEST_INSTANT / 1000).lt(LATEST_INSTANT / 1000)
const CloudFrontPolicy = z.object({
  Statement: z.array(z.object({ Condition: z.object({ DateLessThan: z.object({ 'AWS:EpochTime': EpochTime }) }) })).min(1),
})

export type HlsStream = {
  url: string
  format: 'aac' | 'mp3'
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
    const response = await request(TOKEN_URL, {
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
      throw statusError(TOKEN_URL, response, `SoundCloud refused to issue a token: ${response.status}`)
    }
    // Not parsed with `parse`, whose `UnexpectedAnswer` `readTrack` would take for one about the track it reads.
    const parsed = TokenResponse.safeParse(await readJson(TOKEN_URL, response))
    if (!parsed.success) throw new SoundCloudError(`Unexpected SoundCloud token response: ${z.prettifyError(parsed.error)}`)
    return { ...parsed.data, obtainedAt: Date.now() }
  }

  // `signal` cuts the request short, besides its timeout.
  async function get(url: string, redirect: 'follow' | 'manual' = 'follow', signal?: AbortSignal): Promise<Response> {
    const send = async (accessToken: Promise<Token>) =>
      request(url, {
        headers: { Authorization: `OAuth ${(await accessToken).access_token}`, Accept: 'application/json; charset=utf-8' },
        redirect,
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]) : AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })

    // Tokens are renewed before they expire, so SoundCloud only rejects one if it stopped accepting it early,
    // e.g. revoked it, which, like an expired one, should get a 401. The request is then retried once, with a
    // new token, unless the token is too recent to be renewed already. Not on a 429: SoundCloud answers one on
    // some endpoints for a token it can't read, but the server only sends tokens it issued, and renewing on a
    // real rate limit would use up the tokens the app can get.
    const accessToken = token()
    const response = await send(accessToken)
    if (response.status !== 401 || Date.now() - (await accessToken).obtainedAt < REJECTED_TOKEN_MIN_AGE_MS) return response
    await response.body?.cancel()
    token.forget(accessToken)
    return send(token())
  }

  async function getJson<T>(url: string, schema: z.ZodType<T>, signal?: AbortSignal): Promise<T> {
    const response = await get(url, 'follow', signal)
    if (!response.ok) {
      await response.body?.cancel()
      throw statusError(url, response)
    }
    return parse(schema, await readJson(url, response), new URL(url).pathname)
  }

  // What a link on soundcloud.com leads to on the API, or null when SoundCloud shows nothing there. SoundCloud redirects
  // to it. Following the redirect would download what's there.
  async function resolve(link: string): Promise<URL | null> {
    const url = `${API_ORIGIN}/resolve?url=${encodeURIComponent(link)}`
    const response = await get(url, 'manual')
    await response.body?.cancel()
    if (response.status === 404) return null
    if (response.status >= 400) throw statusError(url, response)
    const location = response.headers.get('location')
    if (response.status < 300 || !location) throw new UnexpectedAnswer(`SoundCloud responded to /resolve with ${response.status}`)
    const resolved = URL.parse(location, API_ORIGIN)
    if (!resolved) throw new UnexpectedAnswer('SoundCloud redirected /resolve to a malformed URL')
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
     * The id of the track a link to it on soundcloud.com leads to, e.g. "https://soundcloud.com/user/name". Null when
     * SoundCloud shows no track there, e.g. because the link is to a user or a playlist, or the track is private.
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
     * Reads the track with SoundCloud's id `trackId`. Throws when SoundCloud can't be reached, or answers with an error
     * other than a 404, or `signal` aborts.
     */
    async readTrack(trackId: string, signal?: AbortSignal): Promise<TrackRead> {
      try {
        const { id, read } = await getJson(`${API_ORIGIN}/tracks/${trackUrn(trackId)}`, ReadTrack, signal)
        if (id !== trackId) throw new UnexpectedAnswer('SoundCloud gave another track than the one it was asked for')
        return read
      } catch (error) {
        if (error instanceof SoundCloudStatusError && error.status === 404) return MISSING
        if (error instanceof UnexpectedAnswer) return { state: 'unexpected', durationMs: null, problem: error.message }
        throw error
      }
    },

    /**
     * Reads the tracks with SoundCloud's ids `trackIds`, MAX_TRACKS_AT_ONCE at most, in one request: what it read, by id,
     * without those that SoundCloud leaves out, e.g. because they were deleted, or describes unexpectedly. Throws when
     * SoundCloud can't be reached, or answers with an error or anything but a list, or `signal` aborts.
     */
    async readTracks(trackIds: string[], signal?: AbortSignal): Promise<Map<string, TrackRead>> {
      const query = `urns=${trackIds.map(trackUrn).join(',')}&access=${ANY_ACCESS}&limit=${MAX_TRACKS_AT_ONCE}`
      const answers = await getJson(`${API_ORIGIN}/tracks?${query}`, z.array(z.unknown()), signal)
      return new Map(answers.flatMap((answer) => ReadTrack.safeParse(answer).data ?? []).map(({ id, read }) => [id, read]))
    },

    /**
     * The public tracks of the user with the URN `userUrn`, e.g. "soundcloud:users:1", which are all an app's token sees,
     * whatever SoundCloud lets be played of them, page after page. Throws when SoundCloud can't be reached, or answers with
     * an error or unexpectedly, e.g. with more pages than it should.
     */
    async userTracks(userUrn: string): Promise<UserTrack[]> {
      const query = new URLSearchParams({ access: ANY_ACCESS, limit: String(MAX_TRACKS_AT_ONCE), linked_partitioning: 'true' })
      let next: string | null | undefined = `${API_ORIGIN}/users/${userUrn}/tracks?${query}`
      const tracks: UserTrack[] = []
      for (let pages = 0; next; pages++) {
        // The token is sent with every page, so only to SoundCloud's API.
        if (pages === MAX_TRACK_PAGES) throw new UnexpectedAnswer(`SoundCloud gave more than ${MAX_TRACK_PAGES} pages of tracks`)
        if (URL.parse(next)?.origin !== API_ORIGIN) throw new UnexpectedAnswer('SoundCloud gave a next page outside of its API')
        const page: z.infer<typeof TracksPage> = await getJson(next, TracksPage)
        for (const { urn, permalink_url, title, created_at, duration, sharing } of page.collection) {
          if (sharing !== undefined && sharing !== 'public') continue
          tracks.push({ id: trackIdOf(urn), permalinkUrl: permalink_url, title, createdAt: created_at, durationMs: duration })
        }
        next = page.next_href
      }
      return tracks
    },

    /** Where a track can be streamed from, without credentials. */
    async hlsStream(trackId: string): Promise<HlsStream> {
      const path = `/tracks/${trackUrn(trackId)}/streams`
      const { url: streamUrl, format } = preferredStream(await getJson(`${API_ORIGIN}${path}`, Streams), path)
      // That URL is on the API, so it needs the token. It redirects to a signed URL on SoundCloud's CDN,
      // which doesn't, and that's what's handed out. Following the redirect would download the HLS playlist.
      // Errors don't quote the signed URL, which anyone can stream from.
      const response = await get(streamUrl, 'manual')
      await response.body?.cancel()
      if (response.status >= 400) throw statusError(streamUrl, response)
      const location = response.headers.get('location')
      if (response.status < 300 || !location?.startsWith('https://')) {
        throw new UnexpectedAnswer(`SoundCloud did not redirect to a stream: ${response.status}`)
      }
      return { url: location, format, expiresAt: signedUrlExpiry(location) }
    },
  }
}

export type SoundCloudClient = ReturnType<typeof soundCloudClient>

// The preferred stream among `streams`, SoundCloud's answer to `path`. One whose URL is malformed fails, rather than falling
// back to the next format, so that it's noticed. The error only names fields that the server knows, since names come from
// the answer too.
function preferredStream(streams: z.infer<typeof Streams>, path: string): Pick<HlsStream, 'url' | 'format'> {
  const given = Object.keys(streams).filter((name) => streams[name] !== null)
  const preferred = STREAM_FORMATS.find(({ field }) => given.includes(field))
  if (preferred) {
    const { field, format } = preferred
    return { url: parse(z.object({ [field]: StreamUrl }), streams, path)[field], format }
  }
  const known = OTHER_FIELDS.filter((name) => given.includes(name))
  const unknown = given.length - known.length
  const others = unknown ? [...known, `${unknown} unknown`] : known
  throw new UnexpectedAnswer(`SoundCloud gave neither AAC at 160 kbps nor MP3 for ${path}, only: ${others.join(', ') || 'nothing'}`)
}

// Stream URLs are CloudFront signed URLs, whose `Policy` parameter is the policy CloudFront enforces, in a
// URL-safe variant of base64. It allows about 2 minutes more than the length of the track.
// The URLs also have an `expires` parameter, about 2 hours later than that, but it isn't the signed limit.
function signedUrlExpiry(url: string): number {
  const encoded = URL.parse(url)?.searchParams.get('Policy')
  if (!encoded) throw new UnexpectedAnswer('SoundCloud gave a stream URL without a signed policy')
  const json = Buffer.from(encoded.replaceAll('-', '+').replaceAll('_', '=').replaceAll('~', '/'), 'base64').toString()
  let decoded: unknown
  try {
    decoded = JSON.parse(json)
  } catch {
    // Not the error itself, whose message can quote the policy.
    throw new UnexpectedAnswer('SoundCloud gave a stream URL whose policy is not JSON')
  }
  const policy = parse(CloudFrontPolicy, decoded, 'stream URL policy')
  return Math.min(...policy.Statement.map((statement) => statement.Condition.DateLessThan['AWS:EpochTime'])) * 1000
}

// Why asking SoundCloud something failed. Its message is the server's own, so it can be logged: it names requests by their
// path, without their query, and never quotes what SoundCloud answered (but see `linkForm`), since both can have secrets,
// e.g. a token, or a stream's signed URL. For the same reason, it never has the error it comes from, if any, as its cause.
export class SoundCloudError extends Error {}

// SoundCloud answered with something unexpected, which its message says. About a track, it's what makes it "unexpected".
class UnexpectedAnswer extends SoundCloudError {}

// The headers that say which limit a 429 is about, and when to ask again
// (https://developers.soundcloud.com/docs/api/rate-limits).
const RATE_LIMIT_HEADERS = ['x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset', 'retry-after']

// SoundCloud responded with an error status.
export class SoundCloudStatusError extends SoundCloudError {
  status: number
  // For a 429, those of RATE_LIMIT_HEADERS that SoundCloud gave, by name.
  rateLimit?: Record<string, string>

  constructor(message: string, status: number, rateLimit?: Record<string, string>) {
    super(message)
    this.status = status
    this.rateLimit = rateLimit
  }
}

// SoundCloud's error status in answer to `url`.
function statusError(url: string, { status, headers }: Response, message = `SoundCloud responded to ${new URL(url).pathname} with ${status}`) {
  const rateLimit = [...headers].filter(([name]) => RATE_LIMIT_HEADERS.includes(name))
  return new SoundCloudStatusError(message, status, status === 429 ? Object.fromEntries(rateLimit) : undefined)
}

// SoundCloud couldn't be reached, or its answer to `url` didn't come, or not whole.
export class SoundCloudUnreachable extends SoundCloudError {
  // The path that was requested.
  path: string
  timedOut: boolean
  // The network error's, e.g. "ECONNRESET", or null when it has none.
  code: string | null

  constructor(url: string, error: unknown) {
    const timedOut = error instanceof Error && error.name === 'TimeoutError'
    super(timedOut ? 'The operation was aborted due to timeout' : 'fetch failed')
    this.path = new URL(url).pathname
    this.timedOut = timedOut
    this.code = errorCode(error)
  }
}

async function request(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init)
  } catch (error) {
    throw new SoundCloudUnreachable(url, error)
  }
}

// The JSON of SoundCloud's answer to `url`. One that isn't JSON isn't an `UnexpectedAnswer`, since it says nothing of what
// was asked for, e.g. a track: it can be an error page, or an answer cut short that fetch takes for a whole one.
async function readJson(url: string, response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch (error) {
    // Without the error itself, whose message can quote the answer.
    if (error instanceof SyntaxError) throw new SoundCloudError(`SoundCloud's answer to ${new URL(url).pathname} is not JSON`)
    // The answer was cut short, e.g. by the request's timeout.
    throw new SoundCloudUnreachable(url, error)
  }
}

function parse<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const parsed = schema.safeParse(value)
  if (!parsed.success) {
    throw new UnexpectedAnswer(`Unexpected SoundCloud ${what}: ${z.prettifyError(parsed.error)}`)
  }
  return parsed.data
}
