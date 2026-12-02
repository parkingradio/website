import { Pool } from 'pg'
import type { PoolConfig } from 'pg'
import { logger } from '../core/logger.js'

// A pool whose connections can fail at any time without crashing the process, e.g. when the database restarts, or when
// TCP keepalive finds one dead. pg reports that as an 'error' event on the connection's client, which would crash the
// process if unhandled:
// - While the connection is idle, pg-pool listens to it: it discards the connection, opens a new one when needed, and
//   reports the error as an 'error' event on the pool, which is logged.
// - While it's checked out, e.g. by a transaction, pg-pool doesn't, so a listener on each connection does. Its queries
//   fail, which is how whoever holds it finds out, and pg-pool discards it once it's released.
export function databasePool(config: PoolConfig): Pool {
  const pool = new Pool(config)
  pool.on('error', (error) => logger.error(error, 'Idle database connection closed unexpectedly'))
  pool.on('connect', (client) => client.on('error', () => {}))
  return pool
}
