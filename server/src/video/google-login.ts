import type { FastifyBaseLogger } from 'fastify'
import { randomToken } from '../core/tokens.js'
import { turns } from '../core/turns.js'
import { GoogleRefused } from './google.js'
import type { AccessToken, Google, GoogleClient } from './google.js'
import type { EnteredClient, GoogleLoginStore, YouTubeLogin } from './google-login-store.js'

// The Google login with which the server reads the YouTube channel, and can act as it: connecting it, disconnecting it, and
// getting access tokens with it (see "The login and its client" in docs/design/server/video.md).

// How long an admin has to log in on Google's page.
export const START_LASTS_MS = 15 * 60 * 1000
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

export type GoogleLogin = {
  // Where Google sends the browser back.
  redirectAddress: string
  // The client, and the login, each null when there's none.
  saved(): Promise<{ client: EnteredClient | null; login: YouTubeLogin | null }>
  // Resolves once Google accepts the client, and otherwise throws a GoogleRefused or a GoogleUnavailable.
  checkClient(client: GoogleClient): Promise<void>
  // Saves a client, without checking it.
  saveClient(client: EnteredClient): Promise<void>
  // Where to send the browser of the admin `userId` to log in, or null until the client is entered.
  begin(userId: string): Promise<string | null>
  // Connects the channel with what Google sent the browser of `user` back with. Throws a CannotConnect, a
  // YouTubeRefused, or like `checkClient`.
  connect(answer: { code: string; state: string }, user: { id: string; email: string }): Promise<void>
  // Revokes the login at Google, then forgets it. Throws like `checkClient`, and then keeps it.
  disconnect(user: { id: string }): Promise<void>
  // An access token of the channel's, with the playlist of its uploads, or null while it isn't connected. Throws like
  // `checkClient`. `refused` is one it gave before, which YouTube refused: it's never given again. `signal` cuts asking
  // Google short.
  accessToken(refused?: string, signal?: AbortSignal): Promise<{ token: string; uploadsPlaylistId: string } | null>
}

type Options = { google: Google; store: GoogleLoginStore; siteOrigin: string; log: FastifyBaseLogger }

export function googleLogin({ google, store, siteOrigin, log }: Options): GoogleLogin {
  const redirectAddress = `${siteOrigin}/admin/configuration/youtube`

  // The logins that admins started on Google's page, by their `state`.
  const started = new Map<string, { userId: string; clientId: string; verifier: string; expiresAt: number }>()

  // The last access token of the login that's kept, if any.
  let token: AccessToken | null = null

  // What changes the client or the login, or gets a token, is done in turn, so that a token is never one of a login that was
  // replaced meanwhile.
  const inTurn = turns()

  async function saved() {
    const [client, login] = await Promise.all([store.loadClient(), store.loadLogin()])
    return { client, login }
  }

  return {
    redirectAddress,

    saved,

    checkClient(client) {
      return google.checkClient(client)
    },

    saveClient(client) {
      return inTurn(async () => {
        await store.saveClient(client)
        token = null
      })
    },

    async begin(userId) {
      const client = await store.loadClient()
      if (!client) return null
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
        const { client, login } = await saved()
        if (client?.clientId !== start.clientId) throw new CannotConnect('The OAuth client changed meanwhile: connect the channel again')
        const { accessToken, refreshToken } = await google.exchange(client, { code, verifier: start.verifier, redirectAddress })
        const channel = await google.channel(accessToken.value)
        if (!channel) throw new CannotConnect('This Google account has no YouTube channel')
        if (login && login.channelId !== channel.id) {
          const named = ({ id, handle }: { id: string; handle: string | null }) => (handle ? `${handle} (${id})` : id)
          throw new CannotConnect(
            `This Google account's channel is ${named(channel)}, not the one connected, ${named({ ...login, id: login.channelId })}: disconnect that one first`,
            "This Google account's channel isn't the one connected",
          )
        }
        await store.saveLogin({
          refreshToken,
          channelId: channel.id,
          handle: channel.handle,
          uploadsPlaylistId: channel.uploadsPlaylistId,
          clientId: client.clientId,
          connectedBy: user.email,
          connectedAt: new Date(),
        })
        token = accessToken
        log.info({ channelId: channel.id, by: user.id }, 'Connected the YouTube channel')
      })
    },

    disconnect(user) {
      return inTurn(async () => {
        const login = await store.loadLogin()
        if (!login) return
        await google.revoke(login.refreshToken)
        // Before it's forgotten, since it doesn't work anymore, whether that succeeds or fails.
        token = null
        await store.deleteLogin()
        log.info({ channelId: login.channelId, by: user.id }, 'Disconnected the YouTube channel')
      })
    },

    accessToken(refused, signal) {
      return inTurn(async () => {
        const { client, login } = await saved()
        if (!login) return null
        // Google would refuse it.
        if (client?.clientId !== login.clientId) throw new GoogleRefused('The login was made with another OAuth client than the one entered')
        if (!token || token.value === refused || token.expiresAt - TOKEN_RENEWAL_MARGIN_MS <= Date.now()) {
          token = null
          token = await google.refresh(client, login.refreshToken, signal)
        }
        return { token: token.value, uploadsPlaylistId: login.uploadsPlaylistId }
      })
    },
  }
}
