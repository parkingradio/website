import type { Google } from './google.js'

// The channel that's always connected: Parking Radio's.
const STAND_IN_CHANNEL = { id: 'UCvMw4qUIPPwkcZmBRRS0vNA', handle: '@parkingdotradio', uploadsPlaylistId: 'UUvMw4qUIPPwkcZmBRRS0vNA' }

// What the server uses in place of Google with YOUTUBE_STAND_IN, e.g. in development and in tests, so that nothing reaches
// it (see "YouTube" in the README). It accepts any client, which the routes have checked the format of, and any code, and
// goes straight back to the redirect address, as a path, so that it works wherever the site is served from.
export const googleStandIn: Google = {
  authorizationAddress({ redirectAddress, state }) {
    return `${new URL(redirectAddress).pathname}?${new URLSearchParams({ code: 'stand-in', state })}`
  },
  async checkClient() {},
  async exchange() {
    return { accessToken: accessToken(), refreshToken: 'stand-in-refresh-token' }
  },
  async refresh() {
    return accessToken()
  },
  async revoke() {},
  async channel() {
    return STAND_IN_CHANNEL
  },
}

const accessToken = () => ({ value: 'stand-in-access-token', expiresAt: Date.now() + 60 * 60 * 1000 })
