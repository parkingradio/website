import { randomBytes } from 'node:crypto'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Pool } from 'pg'
import type { Queryable } from './connection.js'
import { MIGRATIONS_FOLDER, migrateDatabase } from './migrate.js'
import { databasePool } from './pool.js'

// For the tests that need a real database (*.db.test.ts, see vitest.db.config.ts): a database of their own, created on
// the Postgres server at DATABASE_URL, e.g. the development one (`npm run db:up`), with every migration applied, and
// dropped once they're done. For the tests of a migration, `before` is its tag, e.g. "0009_session_types": only the
// migrations before it are applied, and `migrateDatabase` then applies the others.

export type TestDatabase = { db: Queryable; drop(): Promise<void> }

// Whether a query of `db`'s database is waiting for a lock, e.g. one that a transaction of a test holds.
export async function waitingForLock(db: Queryable): Promise<boolean> {
  const { rows } = await db.execute<{ waiting: boolean }>(
    sql`select exists (select from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock') as waiting`,
  )
  return rows[0].waiting
}

// Applies the migrations of drizzle/ before the one tagged `tag`, from a copy whose journal stops there.
async function migrateUntil(db: NodePgDatabase, tag: string) {
  const folder = await mkdtemp(path.join(tmpdir(), 'parking-radio-migrations-'))
  try {
    await cp(MIGRATIONS_FOLDER, folder, { recursive: true })
    const journalPath = path.join(folder, 'meta/_journal.json')
    const journal = JSON.parse(await readFile(journalPath, 'utf8')) as { entries: { tag: string }[] }
    const index = journal.entries.findIndex((entry) => entry.tag === tag)
    if (index < 0) throw new Error(`No migration is tagged ${tag}`)
    await writeFile(journalPath, JSON.stringify({ ...journal, entries: journal.entries.slice(0, index) }))
    await migrate(db, { migrationsFolder: folder })
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

export async function testDatabase({ before }: { before?: string } = {}): Promise<TestDatabase> {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error("DATABASE_URL isn't set: these tests need a Postgres server, e.g. the development one (npm run db:up)")
  const name = `parking_radio_test_${randomBytes(6).toString('hex')}`
  const server = new Pool({ connectionString: url, max: 1 })
  try {
    await server.query(`create database ${name}`)
  } catch (error) {
    await server.end()
    throw error
  }

  const own = new URL(url)
  own.pathname = `/${name}`
  const pool = databasePool({ connectionString: own.toString() })
  // pg's `pool.end()` resolves before the pool's connections have closed, so `drop` waits for each one's 'end' too. It
  // drops the database without `force`, so that any other connection still open to it fails the drop rather than being
  // terminated. (A connection the tests never released makes `pool.end()` hang instead.)
  const closed: Promise<void>[] = []
  pool.on('connect', (client) => closed.push(new Promise((resolve) => client.once('end', resolve))))
  const db = drizzle(pool)
  const drop = async () => {
    try {
      await pool.end()
      await Promise.all(closed)
      await server.query(`drop database if exists ${name}`)
    } finally {
      await server.end()
    }
  }
  try {
    await (before === undefined ? migrateDatabase(db) : migrateUntil(db, before))
  } catch (error) {
    await drop()
    throw error
  }
  return { db, drop }
}
