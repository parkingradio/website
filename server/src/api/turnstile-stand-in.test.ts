import { describe, expect, it } from 'vitest'
import { turnstileStandIn } from './turnstile-stand-in.js'

describe('turnstileStandIn', () => {
  it('accepts the test token', async () => {
    expect(await turnstileStandIn('XXXX.DUMMY.TOKEN.XXXX', '203.0.113.1')).toEqual({ success: true })
  })

  it.each(['another-token', 'XXXX.DUMMY.TOKEN.XXXX ', ''])('refuses any other token, e.g. "%s"', async (token) => {
    expect(await turnstileStandIn(token, '203.0.113.1')).toEqual({ success: false, errorCodes: ['invalid-input-response'] })
  })
})
