import { describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import { createLogger } from '../core/logger.js'

vi.mock('../db/connection.js', () => ({
  db: { execute: vi.fn() },
}))

import { db } from '../db/connection.js'
import { healthRoutes } from './health.js'

async function healthApp() {
  const logs: Record<string, unknown>[] = []
  const app = Fastify({ loggerInstance: createLogger({ write: (line: string) => logs.push(JSON.parse(line)) }) })
  await app.register(healthRoutes, { db })
  return { app, logs }
}

describe('GET /healthz', () => {
  it('returns ok when the database responds, without logging the request', async () => {
    vi.mocked(db.execute).mockResolvedValueOnce(undefined as never)
    const { app, logs } = await healthApp()

    const response = await app.inject({ method: 'GET', url: '/healthz' })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ ok: true })
    expect(response.headers['cache-control']).toBe('no-store')
    expect(logs).toEqual([])
  })

  it('returns 500 when the database fails, and logs why', async () => {
    vi.mocked(db.execute).mockRejectedValueOnce(new Error('boom'))
    const { app, logs } = await healthApp()

    const response = await app.inject({ method: 'GET', url: '/healthz' })

    expect(response.statusCode).toBe(500)
    expect(response.json()).toEqual({ ok: false })
    expect(response.headers['cache-control']).toBe('no-store')
    expect(logs).toEqual([
      expect.objectContaining({ level: 50, msg: 'Failed to check that the database answers, for /healthz', err: expect.objectContaining({ message: 'boom' }) }),
    ])
  })
})
