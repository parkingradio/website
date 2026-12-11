import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cachedFor } from './cache.js'

const NOW = new Date('2026-12-01T12:00:00Z').getTime()
const KEPT_FOR_MS = 60_000

type Key = { name: string; version: number }

describe('cachedFor', () => {
  const load = vi.fn(async (key: Key) => `${key.name}@${key.version}`)
  const kept = () => cachedFor(load, (a, b) => a.name === b.name, (_, startedAt) => startedAt + KEPT_FOR_MS)

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    load.mockClear()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('keeps the outcome for the same key, shares a load under way, and loads again once it expires', async () => {
    const get = kept()

    expect(await Promise.all([get({ name: 'a', version: 1 }), get({ name: 'a', version: 1 })])).toEqual(['a@1', 'a@1'])
    vi.setSystemTime(NOW + KEPT_FOR_MS - 1)
    expect(await get({ name: 'a', version: 1 })).toBe('a@1')
    expect(load).toHaveBeenCalledTimes(1)

    vi.setSystemTime(NOW + KEPT_FOR_MS)
    expect(await get({ name: 'a', version: 1 })).toBe('a@1')
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('keeps failures too', async () => {
    const get = kept()
    load.mockRejectedValueOnce(new Error('down'))

    await expect(get({ name: 'a', version: 1 })).rejects.toThrow('down')
    await expect(get({ name: 'a', version: 1 })).rejects.toThrow('down')
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('loads anew through another key, dropping what was kept for the one before', async () => {
    const get = kept()

    expect(await get({ name: 'a', version: 1 })).toBe('a@1')
    expect(await get({ name: 'b', version: 1 })).toBe('b@1')
    expect(await get({ name: 'a', version: 1 })).toBe('a@1')
    expect(load).toHaveBeenCalledTimes(3)
  })

  it('keeps the outcome for a key that is the same, which the loads that follow go through', async () => {
    const get = kept()

    expect(await get({ name: 'a', version: 1 })).toBe('a@1')
    expect(await get({ name: 'a', version: 2 })).toBe('a@1')
    vi.setSystemTime(NOW + KEPT_FOR_MS)
    expect(await get({ name: 'a', version: 3 })).toBe('a@3')
    expect(load.mock.calls).toEqual([[{ name: 'a', version: 1 }], [{ name: 'a', version: 3 }]])
  })
})
