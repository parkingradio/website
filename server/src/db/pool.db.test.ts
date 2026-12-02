import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { describe, expect, it } from 'vitest'
import { databasePool } from './pool.js'

describe('databasePool', () => {
  // It only needs connections, not tables, so it doesn't create a database of its own (see test-database.ts). Without
  // the pool's listener, the dying connection's 'error' event would go unhandled, which fails the run.
  it('fails a transaction whose connection dies, rather than crashing', async () => {
    const pool = databasePool({ connectionString: process.env.DATABASE_URL })
    try {
      const transaction = drizzle(pool).transaction(async (tx) => {
        const { rows } = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`)
        await pool.query('select pg_terminate_backend($1)', [rows[0].pid])
        await tx.execute(sql`select pg_sleep(10)`)
      })

      await expect(transaction).rejects.toThrow()
      // The pool discarded it, and only has the connection that terminated it.
      expect(pool.totalCount).toBe(1)
    } finally {
      await pool.end()
    }
  })
})
