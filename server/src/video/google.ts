import { createHash } from 'node:crypto'
import { z } from 'zod'
import { whyUnreachable } from '../api/errors.js'

// A minimal client for logging in to Google as the owner of a YouTube channel, with OAuth
// (https://developers.google.com/identity/protocols/oauth2/web-server), and for finding which channel that is (see "The login
// and its client" in docs/design/server/video.md). And the way every request to the YouTube Data API is sent (see
// `sendToYouTube`).
//
// What's sent and what's answered are secrets: the client's secret, codes and tokens, and private videos. So errors never
// quote an answer, nor another error that could, e.g. the one of parsing its JSON, and they have no cause, which the logs
// would include. They only have the server's own words, the names of the fields it expected, or Google's error code when it
// looks like one (see `ERROR_CODE`).
const AUTHORIZATION = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN = 'https://oauth2.googleapis.com/token'
const REVOKE = 'https://oauth2.googleapis.com/revoke'
const YOUTUBE_API = 'https://www.googleapis.com/youtube/v3'
const REQUEST_TIMEOUT_MS = 10_000

// Managing the account's YouTube channel, which is enough for its broadcasts.
const SCOPE = 'https://www.googleapis.com/auth/youtube'

// What the client is checked with, since Google has no request for that alone: once it has accepted the client, it refuses
// this token, with this code.
const MADE_UP_TOKEN = 'made-up-token'
const REFUSES_THE_TOKEN = 'invalid_grant'

// What Google's error codes are made of, e.g. "invalid_grant" or "accessNotConfigured": letters alone, so that nothing
// secret can pass for one.
const ERROR_CODE = /^[A-Za-z_]{1,40}$/

// The codes that refuse requests for now, rather than for good.
const USED_UP_CODES = new Set(['quotaExceeded', 'dailyLimitExceeded'])
const QUOTA_CODES = new Set([...USED_UP_CODES, 'rateLimitExceeded', 'userRateLimitExceeded', 'userRequestsExceedRateLimit'])

// What Google's error codes mean, whatever was asked.
const REASONS: Record<string, string> = {
  invalid_client: "Google doesn't know this client, or the secret isn't its own",
  deleted_client: 'The client was deleted on Google Cloud',
  disabled_client: 'The client is disabled on Google Cloud',
  unauthorized_client: "The login wasn't made with this client, or Google doesn't let the client make it",
  admin_policy_enforced: "The Google organization's settings don't allow this login",
  redirect_uri_mismatch: "The redirect address isn't one of the client's on Google Cloud",
  accessNotConfigured: "The YouTube Data API isn't enabled for the client's Google Cloud project",
  liveStreamingNotEnabled: "The YouTube channel isn't allowed to stream live: see https://www.youtube.com/features",
  livePermissionBlocked: "The YouTube channel can't stream live at this time: see https://www.youtube.com/features",
  userBroadcastsExceedLimit: 'The YouTube channel has too many live or scheduled broadcasts: delete some in YouTube Studio',
  invalidLatencyPreferenceOptions: "YouTube doesn't allow the broadcast's other settings with this latency",
  liveBroadcastDeletionNotAllowed: "YouTube doesn't let this broadcast be deleted in its current state",
}

// A channel's handle, e.g. "@parkingdotradio", which can be in any script, as its `customUrl` gives it. One that doesn't
// start with "@" is an older custom address of the channel's, rather than a handle.
const HANDLE = /^@[^\s/?#]+$/

// A channel's handle, from its `customUrl`, or null when it has none.
function handleOf(customUrl: string | undefined): string | null {
  return customUrl && HANDLE.test(customUrl) ? customUrl : null
}

const Tokens = z.object({
  // Only what can be sent in a header: Node's fetch refuses the rest with an error that quotes it.
  access_token: z.string().regex(/^[\x21-\x7e]+$/),
  expires_in: z.number().positive(),
  refresh_token: z.string().min(1).optional(),
  scope: z.string().optional(),
})
const OwnChannels = z.object({
  // Without any, when the account has no channel.
  items: z
    .array(
      z.object({
        id: z.string().min(1),
        snippet: z.object({ customUrl: z.string().optional() }).optional(),
        contentDetails: z.object({ relatedPlaylists: z.object({ uploads: z.string().min(1) }) }),
      }),
    )
    .optional(),
})

// Google's error codes: OAuth's, or the reason that its other APIs give (https://cloud.google.com/apis/design/errors).
const OAuthError = z.object({ error: z.string() }).transform(({ error }) => error)
const ApiReason = z.object({ error: z.object({ errors: z.array(z.object({ reason: z.string() })).min(1) }) }).transform(({ error }) => error.errors[0].reason)
const ErrorCode = z.union([OAuthError, ApiReason]).pipe(z.string().regex(ERROR_CODE))

// Google refused what it was sent, for good, giving `code` for it, if any.
export class GoogleRefused extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message)
  }
}

// YouTube refused a request sent with an access token, for good, giving `code` for it, if any. It isn't a GoogleRefused,
// since it doesn't mean that the login ended.
export class YouTubeRefused extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message)
  }
}

// It's the access token that YouTube refused, which has to be replaced.
export class YouTubeTokenRefused extends YouTubeRefused {}

// Google can't be reached, refuses requests for now, or answered something unexpected, which says nothing of what it was
// sent, nor whether it did what it was asked.
export class GoogleUnavailable extends Error {}

// Google refuses requests for now, e.g. because the day's quota is used up (`quotaUsedUp`), so it didn't do what it was asked.
export class GoogleBusy extends GoogleUnavailable {
  constructor(
    message: string,
    readonly quotaUsedUp = false,
  ) {
    super(message)
  }
}

// Whether a request failed because the day's quota is used up.
export function isQuotaUsedUp(error: unknown): boolean {
  return error instanceof GoogleBusy && error.quotaUsedUp
}

export type GoogleClient = { clientId: string; clientSecret: string }

// An access token, with when it expires, in milliseconds since the epoch.
export type AccessToken = { value: string; expiresAt: number }

// What each function throws is a GoogleRefused (for `channel`, a YouTubeRefused instead) or a GoogleUnavailable, e.g. when
// `signal` cuts its request short.
export type Google = {
  // Where to send the browser to log in, which comes back to `redirectAddress` with a code, and with `state`.
  authorizationAddress(login: { clientId: string; redirectAddress: string; state: string; verifier: string }): string
  // Resolves once Google accepts the client.
  checkClient(client: GoogleClient): Promise<void>
  // The tokens of the login that the browser came back with `code` from, with the `verifier` and the `redirectAddress` it
  // was started with. Refused when the login lacks the scope or a refresh token.
  exchange(client: GoogleClient, login: { code: string; verifier: string; redirectAddress: string }): Promise<{ accessToken: AccessToken; refreshToken: string }>
  // A new access token.
  refresh(client: GoogleClient, refreshToken: string, signal?: AbortSignal): Promise<AccessToken>
  // Ends the access of a login. Resolves too when Google says that it had already ended.
  revoke(refreshToken: string): Promise<void>
  // The YouTube channel of the account that logged in, or null when it has none.
  channel(accessToken: string): Promise<{ id: string; handle: string | null; uploadsPlaylistId: string } | null>
}

// Undefined when it isn't JSON, since the error would quote it.
function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

type Sent = Pick<RequestInit, 'method' | 'headers' | 'body' | 'signal'> & { accessToken?: string; timeoutMs?: number }

// Sends a request, and gives its answer, as `schema` reads it. `reasons` says what error codes mean for this one. Only
// YouTube's API is sent an `accessToken`, so what's refused with one is a YouTubeRefused.
async function send<T>(url: string, { accessToken, signal, timeoutMs = REQUEST_TIMEOUT_MS, headers, ...init }: Sent, schema: z.ZodType<T>, reasons: Record<string, string> = {}): Promise<T> {
  const timeout = AbortSignal.timeout(timeoutMs)
  const unreachable = (error: unknown): never => {
    throw new GoogleUnavailable(`Google cannot be reached: ${whyUnreachable(error)}`)
  }
  const response = await fetch(url, {
    ...init,
    headers: { ...headers, ...(accessToken && { Authorization: `Bearer ${accessToken}` }) },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  }).catch(unreachable)
  const { status } = response
  // From the status alone, so that the token is replaced whatever the answer, even one that can't be read.
  if (accessToken && status === 401) throw new YouTubeTokenRefused('YouTube refused the access token')

  const answer = parsedJson(await response.text().catch(unreachable))
  if (!response.ok) {
    const code = ErrorCode.safeParse(answer).data
    const why = `Google refuses requests for now: ${code ?? status}`
    if (status === 429 || (code && QUOTA_CODES.has(code))) throw new GoogleBusy(why, code !== undefined && USED_UP_CODES.has(code))
    if (status >= 500) throw new GoogleUnavailable(why)
    if (!code) throw new GoogleUnavailable(`Google answered with ${status}, without an error code`)
    const Refused = accessToken ? YouTubeRefused : GoogleRefused
    throw new Refused({ ...REASONS, ...reasons }[code] ?? `Google refused: ${code}`, code)
  }
  const parsed = schema.safeParse(answer)
  // Only the names of the fields, never their values.
  if (!parsed.success) throw new GoogleUnavailable(`Google answered something unexpected: ${parsed.error.issues.map(({ path }) => path.join('.') || 'the answer').join(', ')}`)
  return parsed.data
}

// Counts a request to the YouTube Data API that's about to be sent, which costs `units` (see video/quota.ts). It mustn't
// throw.
export type CountRequest = (units: number) => void

// Gets a resource of the YouTube Data API (https://developers.google.com/youtube/v3/docs), or, with `insert`, adds it, or
// deletes it, and gives YouTube's answer, as `schema` reads it, undefined when it's empty, as a deletion's is. Throws a
// YouTubeRefused or a GoogleUnavailable. Every request to that API is sent here, so that it's counted, whatever happens to
// it, since those that YouTube refuses cost some of the quota too: `units`, one for most
// (https://developers.google.com/youtube/v3/determine_quota_cost).
export function sendToYouTube<T>(
  count: CountRequest,
  accessToken: string,
  resource: string,
  query: Record<string, string>,
  schema: z.ZodType<T>,
  { insert, units = 1, ...options }: { insert?: object; units?: number; method?: 'DELETE'; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<T> {
  const body = insert && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(insert) }
  count(units)
  return send(`${YOUTUBE_API}/${resource}?${new URLSearchParams(query)}`, { accessToken, ...body, ...options }, schema)
}

function tokens({ clientId, clientSecret }: GoogleClient, grant: Record<string, string>, reasons: Record<string, string>, signal?: AbortSignal) {
  const body = new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...grant })
  return send(TOKEN, { method: 'POST', body, signal }, Tokens, reasons)
}

const accessTokenOf = ({ access_token, expires_in }: z.infer<typeof Tokens>): AccessToken => ({ value: access_token, expiresAt: Date.now() + expires_in * 1000 })

// A new access token.
async function refresh(client: GoogleClient, refreshToken: string, signal?: AbortSignal): Promise<AccessToken> {
  const grant = { grant_type: 'refresh_token', refresh_token: refreshToken }
  const reasons = { invalid_grant: 'Google ended the login, e.g. because its access was removed in the Google account' }
  return accessTokenOf(await tokens(client, grant, reasons, signal))
}

export const googleApi = (count: CountRequest): Google => ({
  authorizationAddress({ clientId, redirectAddress, state, verifier }) {
    const query = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectAddress,
      response_type: 'code',
      scope: SCOPE,
      state,
      // For a refresh token, which Google only gives along with the admin's consent.
      access_type: 'offline',
      prompt: 'consent select_account',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    })
    return `${AUTHORIZATION}?${query}`
  },

  async checkClient(client) {
    try {
      await refresh(client, MADE_UP_TOKEN)
    } catch (error) {
      if (!(error instanceof GoogleRefused && error.code === REFUSES_THE_TOKEN)) throw error
    }
  },

  async exchange(client, { code, verifier, redirectAddress }) {
    const grant = { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectAddress }
    const answer = await tokens(client, grant, { invalid_grant: "Google doesn't accept the code it gave anymore: connect the channel again" })
    if (!answer.scope?.split(' ').includes(SCOPE)) throw new GoogleRefused('Managing the YouTube channel was not allowed on the page of Google')
    if (!answer.refresh_token) throw new GoogleRefused('Google gave no refresh token, without which the login would not last')
    return { accessToken: accessTokenOf(answer), refreshToken: answer.refresh_token }
  },

  refresh,

  async revoke(refreshToken) {
    try {
      await send(REVOKE, { method: 'POST', body: new URLSearchParams({ token: refreshToken }) }, z.unknown())
    } catch (error) {
      if (!(error instanceof GoogleRefused && error.code === 'invalid_token')) throw error
    }
  },

  async channel(accessToken) {
    const query = { part: 'snippet,contentDetails', mine: 'true', fields: 'items(id,snippet/customUrl,contentDetails/relatedPlaylists/uploads)' }
    const { items } = await sendToYouTube(count, accessToken, 'channels', query, OwnChannels)
    const channel = items?.[0]
    return channel ? { id: channel.id, handle: handleOf(channel.snippet?.customUrl), uploadsPlaylistId: channel.contentDetails.relatedPlaylists.uploads } : null
  },
})
