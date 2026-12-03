import { readFileSync } from 'node:fs'
import { drizzle } from 'drizzle-orm/node-postgres'
import type { NodePgQueryResultHKT } from 'drizzle-orm/node-postgres'
import type { PgDatabase } from 'drizzle-orm/pg-core'
import type { PoolConfig } from 'pg'
import { parseIntoClientConfig } from 'pg-connection-string'
import { config } from '../core/config.js'
import { secretsManagerPassword } from './password.js'
import { databasePool } from './pool.js'

// pg waits forever for a new connection by default. Opening one includes fetching the password from
// Secrets Manager, so bound it to fail requests quickly rather than hang them if that call is slow.
const CONNECTION_TIMEOUT_MILLIS = 5_000

export function poolConfig(): PoolConfig {
  const common: PoolConfig = {
    ssl: config.databaseSslCa ? { ca: readFileSync(config.databaseSslCa, 'utf8') } : undefined,
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MILLIS,
    // Idle connections stay open, rather than being closed after pg's default of 10 s: opening one is slow in
    // production (fetching the password from Secrets Manager, then TLS and SCRAM authentication with RDS), which made the
    // first requests after a pause slow, e.g. a team member's click after reading a page. The pool has at most 10
    // connections, which RDS has room for.
    idleTimeoutMillis: 0,
    // A connection that died silently, e.g. when the database's host vanishes, is discarded once TCP keepalive notices:
    // after 10 s without traffic, Node probes once a second and gives up after 10, ~20 s after its last traffic (pg's
    // default delay, 0, would leave the OS's ~2 h). A query sent on it before then waits for TCP to give up instead.
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
  }
  const secretId = config.databasePasswordSecretId
  if (!secretId) return { ...common, connectionString: config.databaseUrl }

  // pg calls the `password` function for every new connection, so a rotated password is picked up
  // by the next connection. However, pg ignores that function when it's given a connection string,
  // so parse the URL into individual settings instead, the same way pg would.
  return {
    ...common,
    ...parseIntoClientConfig(config.databaseUrl),
    password: secretsManagerPassword(secretId, config.awsRegion),
  }
}

export const db = drizzle(databasePool(poolConfig()))

// The database, or a transaction on it. Both run queries the same way, so a store built on a transaction works like one
// built on the database, except that its queries are part of the transaction.
export type Queryable = PgDatabase<NodePgQueryResultHKT>
