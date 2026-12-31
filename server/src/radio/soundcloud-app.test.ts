import { describe, expect, it, vi } from 'vitest'
import { DrizzleQueryError } from 'drizzle-orm'
import { SoundCloudError, SoundCloudStatusError, SoundCloudUnreachable } from './soundcloud.js'
import type { SoundCloudClient } from './soundcloud.js'
import { NO_CREDENTIALS, NoSoundCloudCredentials, soundCloudApp, soundCloudError, soundCloudFailure, soundCloudLevel } from './soundcloud-app.js'
import type { StoredSoundCloudCredentials } from './soundcloud-credentials.js'

const ENTERED: StoredSoundCloudCredentials = { clientId: 'id', clientSecret: 'secret', account: null, updatedBy: 'admin@example.com', updatedAt: new Date(1_000) }

// An app whose credentials are `entered` as the database has them, with a new client each time it builds one.
function setUp() {
  const resolveTrack = vi.fn<SoundCloudClient['resolveTrack']>(async () => '42')
  const newClient = vi.fn(() => ({ resolveTrack }) as unknown as SoundCloudClient)
  const stored = { entered: null as StoredSoundCloudCredentials | null }
  const load = vi.fn(async () => stored.entered)
  const app = soundCloudApp(newClient, {
    load,
    save: async (credentials) => {
      stored.entered = credentials
    },
  })
  return { app, newClient, resolveTrack, stored, load }
}

describe('soundCloudApp', () => {
  it('resolves tracks through the client for the credentials that were entered, once they are', async () => {
    const { app, newClient, resolveTrack, stored } = setUp()

    await expect(app.resolveTrack('https://soundcloud.com/a/b')).rejects.toBeInstanceOf(NoSoundCloudCredentials)
    await expect(app.client()).rejects.toBeInstanceOf(NoSoundCloudCredentials)
    expect(await app.credentials()).toBeNull()
    expect(newClient).not.toHaveBeenCalled()

    stored.entered = ENTERED
    expect(await app.resolveTrack('https://soundcloud.com/a/b')).toBe('42')
    expect(await app.resolveTrack('https://soundcloud.com/a/c')).toBe('42')
    expect(resolveTrack).toHaveBeenLastCalledWith('https://soundcloud.com/a/c')
    // The same client, and its token, every time.
    expect(newClient).toHaveBeenCalledTimes(1)
  })

  it('keeps the client of the same credentials entered again, e.g. by another team member, and shows who entered them', async () => {
    const { app, newClient, stored } = setUp()
    stored.entered = ENTERED
    const client = await app.client()

    stored.entered = { ...ENTERED, updatedBy: 'other@example.com', updatedAt: new Date(2_000) }

    expect(await app.credentials()).toEqual(stored.entered)
    expect(await app.client()).toBe(client)
    expect(newClient).toHaveBeenCalledOnce()
  })

  it('builds a new client for other credentials entered elsewhere, e.g. on another server', async () => {
    const { app, newClient, stored } = setUp()
    stored.entered = ENTERED
    const client = await app.client()

    stored.entered = { ...ENTERED, clientId: 'other-id', clientSecret: 'other-secret', updatedAt: new Date(2_000) }

    expect(await app.client()).not.toBe(client)
    expect(newClient).toHaveBeenLastCalledWith(stored.entered)
  })

  it('uses the client that checked the credentials it saves, which has a token for them already', async () => {
    const { app, newClient } = setUp()
    const checking = app.newClient({ clientId: 'new-id', clientSecret: 'new-secret' })

    await app.save({ ...ENTERED, clientId: 'new-id', clientSecret: 'new-secret' }, checking)

    expect(await app.client()).toBe(checking)
    expect(newClient).toHaveBeenCalledOnce()
  })

  it('ignores credentials that a request loaded before newer ones were saved', async () => {
    const { app, stored, load } = setUp()
    stored.entered = ENTERED
    let resolveStale: ((credentials: StoredSoundCloudCredentials) => void) | undefined
    load.mockImplementationOnce(() => new Promise((resolve) => (resolveStale = resolve)))
    const stale = app.credentials()

    const saved = { ...ENTERED, clientId: 'new-id', clientSecret: 'new-secret', updatedAt: new Date(2_000) }
    const client = app.newClient(saved)
    await app.save(saved, client)
    resolveStale!(ENTERED)

    expect(await stale).toEqual(saved)
    expect(await app.client()).toBe(client)
  })
})

describe('why asking SoundCloud something failed', () => {
  const RESOLVE = 'https://api.soundcloud.com/resolve?url=s-SeCrEt42'
  const GENERIC = "SoundCloud can't be reached, or answered unexpectedly"
  const withCode = (code: string) => Object.assign(new Error('Something about s-SeCrEt42'), { code })
  const limit = { 'x-ratelimit-remaining': '0', 'retry-after': '30' }

  it.each<[string, unknown, 'warn' | 'error', ReturnType<typeof soundCloudFailure>, string]>([
    ['a status', new SoundCloudStatusError('SoundCloud responded to /resolve with 503', 503), 'warn', { error: 'SoundCloud responded to /resolve with 503' }, 'SoundCloud responded to /resolve with 503'],
    ['a refusal', new SoundCloudStatusError('SoundCloud responded to /resolve with 403', 403), 'error', { error: 'SoundCloud responded to /resolve with 403' }, 'SoundCloud responded to /resolve with 403'],
    ['a limit', new SoundCloudStatusError('SoundCloud responded to /resolve with 429', 429, limit), 'warn', { error: 'SoundCloud responded to /resolve with 429', rateLimit: limit }, 'SoundCloud responded to /resolve with 429'],
    ['the network', new SoundCloudUnreachable(RESOLVE, new TypeError('fetch failed', { cause: withCode('ENOTFOUND') })), 'warn', { error: "SoundCloud can't be reached for /resolve: ENOTFOUND" }, GENERIC],
    ['the network, without a code', new SoundCloudUnreachable(RESOLVE, new TypeError('fetch failed')), 'warn', { error: "SoundCloud can't be reached for /resolve" }, GENERIC],
    ['a timeout', new SoundCloudUnreachable(RESOLVE, new DOMException('Aborted', 'TimeoutError')), 'warn', { error: "SoundCloud didn't answer /resolve in time" }, "SoundCloud didn't answer in time"],
    ['something unexpected', new SoundCloudError("SoundCloud's answer to /oauth/token is not JSON"), 'error', { error: "SoundCloud's answer to /oauth/token is not JSON" }, GENERIC],
    ['no credentials', new NoSoundCloudCredentials(), 'error', { error: NO_CREDENTIALS }, NO_CREDENTIALS],
    ['the database', new DrizzleQueryError('select 1', ['s-SeCrEt42'], withCode('ECONNREFUSED')), 'error', { error: 'Unexpected error: DrizzleQueryError (ECONNREFUSED)' }, GENERIC],
    ['a bug', new TypeError('s-SeCrEt42 is not a function'), 'error', { error: 'Unexpected error: TypeError' }, GENERIC],
    ['not even an error', 's-SeCrEt42', 'error', { error: 'Unexpected error: string' }, GENERIC],
  ])("logs what's known of it, as an error unless it's temporary, and tells the team as it does: %s", (_, error, level, logged, told) => {
    expect(soundCloudLevel(error)).toBe(level)
    expect(soundCloudFailure(error)).toEqual(logged)
    expect(soundCloudError(error)).toBe(told)
  })
})
