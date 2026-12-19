import type { TurnstileVerifier } from './turnstile.js'

// The token that the widget gives with Cloudflare's test site key.
export const TURNSTILE_TEST_TOKEN = 'XXXX.DUMMY.TOKEN.XXXX'

// What the server checks tokens with, in place of Cloudflare, with TURNSTILE_STAND_IN, in the browser tests (see
// "Turnstile" in the README): it only accepts the test token. With type imports only, since e2e/seed.ts, which Node runs
// as it is, imports it.
export const turnstileStandIn: TurnstileVerifier = async (token) =>
  token === TURNSTILE_TEST_TOKEN ? { success: true } : { success: false, errorCodes: ['invalid-input-response'] }
