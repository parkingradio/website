import { describe, expect, it, vi } from 'vitest'
import type { SoundCloudClient } from './soundcloud.js'
import { NoSoundCloudCredentials, soundCloudApp } from './soundcloud-app.js'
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
