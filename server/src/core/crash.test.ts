import { describe, expect, it, vi } from 'vitest'
import { DrizzleQueryError } from 'drizzle-orm'
import { createLogger } from './logger.js'
import { logCrash } from './crash.js'

describe('logCrash', () => {
  it('logs the crash at fatal, without the values of a failed query, then exits with 1', () => {
    const logs: Record<string, unknown>[] = []
    const exit = vi.fn()
    const crashed = logCrash(createLogger({ write: (line: string) => logs.push(JSON.parse(line)) }), exit)

    crashed(new DrizzleQueryError('select $1', ['someone@example.com'], new Error('boom')), 'unhandledRejection')

    expect(logs).toEqual([
      expect.objectContaining({
        level: 60,
        msg: 'The server crashed',
        origin: 'unhandledRejection',
        err: { type: 'DrizzleQueryError', query: 'select $1', cause: { message: 'boom' } },
      }),
    ])
    expect(JSON.stringify(logs)).not.toContain('someone@example.com')
    expect(exit).toHaveBeenCalledWith(1)
  })
})
