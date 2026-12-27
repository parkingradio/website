import type { FastifyBaseLogger } from 'fastify'
import { withoutValues } from '../api/errors.js'
import { pause } from '../core/pause.js'
import { randomToken } from '../core/tokens.js'
import { turns } from '../core/turns.js'
import type { YouTubeCredentialsStore } from './credentials.js'
import { GoogleRefused, GoogleUnavailable } from './google.js'
import type { AccessToken, Google, GoogleClient } from './google.js'
import type { EnteredClient, GoogleLoginStore, YouTubeLogin } from './google-login-store.js'

// The Google login with which the server acts as the YouTube channel: connecting it, disconnecting it, and checking that
// it still works, on its own and when it's asked for (see "The channel's Google login" in docs/design/server/video.md).
// It's apart from the reads of the lives (see reads.ts), which go on whatever happens to it.

// How long an admin has to log in on Google's page.
export const START_LASTS_MS = 15 * 60 * 1000
// How often the login is checked, and how long after a check that couldn't reach Google it's tried again.
export const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000
export const RETRY_AFTER_MS = 60 * 60 * 1000
// How often asking for the login checks it, at most.
export const RECHECK_AFTER_MS = 60 * 1000
// Access tokens last an hour. They're renewed a little before they expire, so that one doesn't expire mid-request.
const TOKEN_RENEWAL_MARGIN_MS = 5 * 60 * 1000

// The channel can't be connected, for a reason that isn't Google's, which the message says. `logged` is what the logs say
// instead, when the message names an account that isn't Parking Radio's.
export class CannotConnect extends Error {
  constructor(
    message: string,
    readonly logged = message,
  ) {
    super(message)
  }
}

// The client and the login, each null when there's none, and why the login doesn't work, or null when it does.
export type GoogleLoginStatus = { client: EnteredClient | null; login: (YouTubeLogin & { error: string | null }) | null }

// An access token, or why there's none: `unavailable` when it's only for now, e.g. because Google can't be reached.
export type TokenOrWhy = { token: string } | { error: string; unavailable?: true }

export type GoogleLogin = {
  // Where Google sends the browser back.
  redirectAddress: string
  // Checks the login with Google first, unless it was less than a minute ago.
  status(): Promise<GoogleLoginStatus>
  // Resolves once Google accepts the client, and otherwise throws a GoogleRefused or a GoogleUnavailable.
  checkClient(client: GoogleClient): Promise<void>
  // Saves a client, without checking it.
  saveClient(client: EnteredClient): Promise<void>
  // Where to send the browser of the admin `userId` to log in, or null until the client and the channel are entered.
  begin(userId: string): Promise<string | null>
  // Connects the channel with what Google sent the browser of `user` back with. Throws a CannotConnect, or like
  // `checkClient`.
  connect(answer: { code: string; state: string }, user: { id: string; email: string }): Promise<void>
  // Revokes the login at Google, then forgets it. Throws like `checkClient`, and then keeps it.
  disconnect(user: { id: string }): Promise<void>
  // An access token to act as the channel with, or why there's none. `refused` is one it gave before, which YouTube
  // refused: it's never given again.
  accessToken(refused?: string): Promise<TokenOrWhy>
  // Checks the login, then once a day, until it stops.
  start(): void
  stop(): void
  // Once it's stopped, and the check under way has ended.
  stopped(): Promise<void>
}

type Options = { google: Google; store: GoogleLoginStore; credentials: YouTubeCredentialsStore; siteOrigin: string; log: FastifyBaseLogger }

export function googleLogin({ google, store, credentials, siteOrigin, log }: Options): GoogleLogin {
  const redirectAddress = `${siteOrigin}/admin/configuration/youtube`
  const stopping = new AbortController()
  let running: Promise<void> = Promise.resolve()

  // The logins that admins started on Google's page, by their `state`.
  const started = new Map<string, { userId: string; clientId: string; verifier: string; expiresAt: number }>()

  // What's known of the login that's kept: its last access token, why Google refused it, if it did, and when it was last
  // checked, or 0 when it wasn't.
  type Known = { token: AccessToken | null; error: string | null; checkedAt: number }
  const UNKNOWN: Known = { token: null, error: null, checkedAt: 0 }
  let known = UNKNOWN

  // What changes the client or the login, or checks the login, is done in turn, so that a check never says something of
  // a login that was replaced meanwhile.
  const inTurn = turns()

  async function load() {
    const [client, login, youtube] = await Promise.all([store.loadClient(), store.loadLogin(), credentials.load()])
    return { client, login, channelId: youtube?.channelId ?? null }
  }
  type Loaded = Awaited<ReturnType<typeof load>>

  // Gets a new access token, which checks the login. What it finds is only logged as an error when it wasn't known yet,
  // or when it's the daily check, which reminds of it.
  async function renew(client: GoogleClient, login: YouTubeLogin, { daily = false } = {}): Promise<TokenOrWhy> {
    try {
      const token = await google.refresh(client, login.refreshToken, stopping.signal)
      known = { token, error: null, checkedAt: Date.now() }
      return { token: token.value }
    } catch (error) {
      if (stopping.signal.aborted) return { error: 'The server is stopping', unavailable: true }
      if (error instanceof GoogleRefused) {
        if (daily || known.error !== error.message) log.error(error, "The YouTube channel's Google login doesn't work anymore")
        known = { token: null, error: error.message, checkedAt: Date.now() }
        return { error: error.message }
      }
      if (error instanceof GoogleUnavailable) {
        log.warn(error, "Failed to check the YouTube channel's Google login")
        known = { ...known, checkedAt: Date.now() }
        return { error: error.message, unavailable: true }
      }
      throw error
    }
  }

  // Whether the login was made with the client entered: Google would refuse it with another one.
  const madeWith = (client: EnteredClient | null, login: YouTubeLogin): client is EnteredClient => client?.clientId === login.clientId

  // Why the login can't be used, whatever Google says, or null when it can.
  function mismatch(login: YouTubeLogin, { client, channelId }: Loaded): string | null {
    if (!madeWith(client, login)) return 'The login was made with another OAuth client than the one entered'
    if (login.channelId !== channelId) return "The login's channel isn't the one entered with the YouTube credentials"
    return null
  }

  // Checks the login, if there's one, even of another channel than the one entered, to keep it alive. Gives whether Google
  // couldn't be reached.
  function check(): Promise<boolean> {
    return inTurn(async () => {
      const { client, login } = await load()
      if (!login || !madeWith(client, login)) return false
      const renewed = await renew(client, login, { daily: true })
      return 'unavailable' in renewed
    })
  }

  return {
    redirectAddress,

    status() {
      return inTurn(async () => {
        const loaded = await load()
        const { client, login } = loaded
        const recent = Date.now() - known.checkedAt < RECHECK_AFTER_MS
        if (login && madeWith(client, login) && !recent) await renew(client, login)
        return { client, login: login && { ...login, error: mismatch(login, loaded) ?? known.error } }
      })
    },

    checkClient(client) {
      return google.checkClient(client)
    },

    saveClient(client) {
      return inTurn(async () => {
        await store.saveClient(client)
        known = UNKNOWN
      })
    },

    async begin(userId) {
      const { client, channelId } = await load()
      if (!client || !channelId) return null
      const now = Date.now()
      for (const [state, { expiresAt }] of started) if (expiresAt <= now) started.delete(state)
      const state = randomToken()
      const verifier = randomToken()
      started.set(state, { userId, clientId: client.clientId, verifier, expiresAt: now + START_LASTS_MS })
      return google.authorizationAddress({ clientId: client.clientId, redirectAddress, state, verifier })
    },

    async connect({ code, state }, user) {
      const start = started.get(state)
      started.delete(state)
      if (!start || start.userId !== user.id || start.expiresAt <= Date.now()) {
        throw new CannotConnect('This login was not started by you in the last 15 minutes, or was already used: connect the channel again')
      }
      return inTurn(async () => {
        const { client, channelId } = await load()
        if (client?.clientId !== start.clientId) throw new CannotConnect('The OAuth client changed meanwhile: connect the channel again')
        const { accessToken, refreshToken } = await google.exchange(client, { code, verifier: start.verifier, redirectAddress })
        const channel = await google.channel(accessToken.value)
        if (!channel) throw new CannotConnect('This Google account has no YouTube channel')
        if (channel.id !== channelId) {
          const found = channel.handle ? `${channel.handle} (${channel.id})` : channel.id
          throw new CannotConnect(
            `This Google account's channel is ${found}, not the one entered with the YouTube credentials`,
            "This Google account's channel isn't the one entered with the YouTube credentials",
          )
        }
        await store.saveLogin({
          refreshToken,
          channelId: channel.id,
          handle: channel.handle,
          clientId: client.clientId,
          connectedBy: user.email,
          connectedAt: new Date(),
        })
        known = { token: accessToken, error: null, checkedAt: Date.now() }
        log.info({ channelId, by: user.id }, 'Connected the YouTube channel')
      })
    },

    disconnect(user) {
      return inTurn(async () => {
        const login = await store.loadLogin()
        if (!login) return
        await google.revoke(login.refreshToken)
        // Before it's forgotten, since it doesn't work anymore, whether that succeeds or fails.
        known = UNKNOWN
        await store.deleteLogin()
        log.info({ channelId: login.channelId, by: user.id }, 'Disconnected the YouTube channel')
      })
    },

    accessToken(refused) {
      return inTurn(async () => {
        const loaded = await load()
        const { client, login } = loaded
        if (!client || !login) return { error: "The YouTube channel isn't connected" }
        const error = mismatch(login, loaded)
        if (error) return { error }
        if (known.token?.value === refused) known = { ...known, token: null }
        if (known.token && known.token.expiresAt - TOKEN_RENEWAL_MARGIN_MS > Date.now()) return { token: known.token.value }
        return renew(client, login)
      })
    },

    start() {
      running = (async () => {
        while (!stopping.signal.aborted) {
          let retry = true
          try {
            retry = await check()
          } catch (error) {
            log.error({ err: withoutValues(error) }, "Failed to load the YouTube channel's Google login from the database")
          }
          await pause(retry ? RETRY_AFTER_MS : CHECK_INTERVAL_MS, stopping.signal)
        }
      })()
    },

    stop() {
      stopping.abort()
    },

    async stopped() {
      await running
    },
  }
}
