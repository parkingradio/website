import { afterEach, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { migrateDatabase } from '../db/migrate.js'
import { testDatabase } from '../db/test-database.js'
import type { TestDatabase } from '../db/test-database.js'

// The migrations of calendar feeds' kinds, on feeds as the migrations before each left them: 0022_calendar_feed_kinds,
// which gives feeds a kind, every one becoming "occupations", without a default, since the API has none, and
// 0025_unavailability_feeds, which renames "occupations" to "unavailabilities".

let database: TestDatabase | undefined

afterEach(async () => {
  await database?.drop()
  database = undefined
})

const insert = (db: NodePgDatabase, kind: string | null) =>
  kind === null
    ? db.execute(sql`insert into calendar_feeds (name, link, created_by) values ('New', 'https://example.com/new.ics', 'admin@example.com')`)
    : db.execute(sql`insert into calendar_feeds (name, kind, link, created_by) values ('New', ${kind}, 'https://example.com/new.ics', 'admin@example.com')`)

const kinds = async (db: NodePgDatabase) => (await db.execute<{ name: string; kind: string }>(sql`select name, kind from calendar_feeds`)).rows

describe('the migration 0022_calendar_feed_kinds', () => {
  it('gives every existing feed the kind that 0025_unavailability_feeds then makes "unavailabilities", and then takes no feed without a kind', async () => {
    database = await testDatabase({ before: '0022_calendar_feed_kinds' })
    const db = database.db as NodePgDatabase
    await db.execute(sql`insert into calendar_feeds (name, link, created_by)
      values ('Équipe', 'https://example.com/team.ics', 'admin@example.com'), ('Séjours', 'https://example.com/stays.ics', 'admin@example.com')`)
    await migrateDatabase(db)

    const rows = await kinds(db)
    expect(rows).toHaveLength(2)
    expect(rows).toEqual(
      expect.arrayContaining([
        { name: 'Équipe', kind: 'unavailabilities' },
        { name: 'Séjours', kind: 'unavailabilities' },
      ]),
    )
    await expect(insert(db, null)).rejects.toMatchObject({ cause: { code: '23502' } })
  })
})

describe('the migration 0025_unavailability_feeds', () => {
  it('makes every "occupations" feed an "unavailabilities" one, keeps "holds" feeds, and then refuses "occupations"', async () => {
    database = await testDatabase({ before: '0025_unavailability_feeds' })
    const db = database.db as NodePgDatabase
    await db.execute(sql`insert into calendar_feeds (name, kind, link, created_by)
      values ('Équipe', 'occupations', 'https://example.com/team.ics', 'admin@example.com'),
        ('Séjours', 'occupations', 'https://example.com/stays.ics', 'admin@example.com'),
        ('Loft', 'holds', 'https://example.com/loft.ics', 'admin@example.com')`)
    await migrateDatabase(db)

    const rows = await kinds(db)
    expect(rows).toHaveLength(3)
    expect(rows).toEqual(
      expect.arrayContaining([
        { name: 'Équipe', kind: 'unavailabilities' },
        { name: 'Séjours', kind: 'unavailabilities' },
        { name: 'Loft', kind: 'holds' },
      ]),
    )
    await expect(insert(db, 'occupations')).rejects.toMatchObject({ cause: { constraint: 'calendar_feeds_kind' } })
    await expect(insert(db, 'unavailability')).rejects.toMatchObject({ cause: { constraint: 'calendar_feeds_kind' } })
    await insert(db, 'unavailabilities')
  })
})
