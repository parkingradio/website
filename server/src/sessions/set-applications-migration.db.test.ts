import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { migrateDatabase } from '../db/migrate.js'
import { testDatabase } from '../db/test-database.js'
import type { TestDatabase } from '../db/test-database.js'

// The migration that lets a set come from several applications, 0037_set_applications, on sets as the migrations before
// it left them: each set's application, if it had one, becomes its only one, which deleting the application, the set or
// the application's artist then takes away.

describe('the migration 0037_set_applications', () => {
  let database: TestDatabase

  beforeAll(async () => {
    database = await testDatabase({ before: '0037_set_applications' })
  })

  afterAll(async () => {
    await database?.drop()
  })

  it("makes each set's application its only one, which goes once the application, the set or the artist is deleted", async () => {
    const db = database.db as NodePgDatabase
    const id = async (query: ReturnType<typeof sql>) => (await db.execute<{ id: string }>(query)).rows[0].id
    const artist = (name: string) => id(sql`insert into artists (name, country, city, genres, bio, links, phone) values (${name}, '', '', '{}', '', '{}', '') returning id`)
    const [aurore, brume, cyan] = [await artist('Aurore'), await artist('Brume'), await artist('Cyan')]
    const application = (artistId: string) =>
      id(sql`insert into applications (artist_id, dates, time_slots, performance_types, other_performance_type, details) values (${artistId}, '{2026-11-14}', '[]', '{}', '', '') returning id`)
    const [auroreApplied, brumeApplied, cyanApplied] = [await application(aurore), await application(brume), await application(cyan)]
    const session = await id(sql`insert into sessions (created_by, duration_minutes, type, name) values ('seed', 240, 'other', 'SOIRÉE') returning id`)
    const set = async (position: number, performer: string, applicationId: string | null) => {
      const setId = await id(sql`
        insert into sets (session_id, position, created_by, performance_types, other_performance_type, genres, application_id)
        values (${session}, ${position}, 'seed', '{}', '', '{}', ${applicationId}) returning id`)
      await db.execute(sql`insert into set_performers (set_id, artist_id, position) values (${setId}, ${performer}, 0)`)
      return setId
    }
    const [auroreSet, brumeSet, cyanSet] = [await set(0, aurore, auroreApplied), await set(1, brume, brumeApplied), await set(2, cyan, cyanApplied)]
    const withoutApplication = await set(3, aurore, null)

    await migrateDatabase(db)
    const links = async () => (await db.execute<{ set_id: string; application_id: string }>(sql`select set_id, application_id from set_applications order by set_id`)).rows
    const expected = [
      { set_id: auroreSet, application_id: auroreApplied },
      { set_id: brumeSet, application_id: brumeApplied },
      { set_id: cyanSet, application_id: cyanApplied },
    ]
    expect(await links()).toEqual(expected.toSorted((a, b) => a.set_id.localeCompare(b.set_id)))
    const { rows: columns } = await db.execute(sql`select column_name from information_schema.columns where table_name = 'sets' and column_name = 'application_id'`)
    expect(columns).toEqual([])

    await db.execute(sql`delete from applications where id = ${auroreApplied}`)
    await db.execute(sql`delete from sets where id = ${brumeSet}`)
    // Deleting an artist deletes their applications.
    await db.execute(sql`delete from artists where id = ${cyan}`)
    expect(await links()).toEqual([])
    const { rows: kept } = await db.execute<{ id: string }>(sql`select id from sets order by position`)
    expect(kept.map(({ id }) => id)).toEqual([auroreSet, cyanSet, withoutApplication])
  })
})
