import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { migrateDatabase } from '../db/migrate.js'
import { testDatabase } from '../db/test-database.js'
import type { TestDatabase } from '../db/test-database.js'

// The migration after which sets only have public links to their tracks, 0043_public_soundcloud_tracks_only, on sets and
// reads as the migrations before it left them (see drizzle/0043_public_soundcloud_tracks_only.sql).

describe('the migration 0043_public_soundcloud_tracks_only', () => {
  let database: TestDatabase

  beforeAll(async () => {
    database = await testDatabase({ before: '0043_public_soundcloud_tracks_only' })
  })

  afterAll(async () => {
    await database?.drop()
  })

  it('takes the secret out of private links, and forgets what was read through them, and leaves the other sets as they are', async () => {
    const db = database.db as NodePgDatabase
    const [{ id: session }] = (
      await db.execute<{ id: string }>(sql`insert into sessions (created_by, duration_minutes, type, name) values ('seed', 240, 'other', 'SOIRÉE') returning id`)
    ).rows
    // Each set's track, its link before, whether it was read, and its link after.
    const sets: [track: string | null, before: string | null, read: boolean, after: string | null][] = [
      ['1', 'https://soundcloud.com/a/private/s-SeCrEt', true, 'https://soundcloud.com/a/private'],
      ['2', 'https://soundcloud.com/a/unread/s-SeCrEt', false, 'https://soundcloud.com/a/unread'],
      ['3', 'https://soundcloud.com/s-acct/s-mix/s-SeCrEt', true, 'https://soundcloud.com/s-acct/s-mix'],
      // Public links.
      ['4', 'https://soundcloud.com/a/public', true, 'https://soundcloud.com/a/public'],
      ['5', 'https://soundcloud.com/s-acct/s-mix-2', true, 'https://soundcloud.com/s-acct/s-mix-2'],
      [null, null, false, null],
    ]
    for (const [position, [track, link, read]] of sets.entries()) {
      const { rows } = await db.execute<{ id: string }>(sql`
        insert into sets (session_id, position, created_by, performance_types, other_performance_type, genres, soundcloud_track_id, soundcloud_track_url)
        values (${session}, ${position}, 'seed', '{}', '', '{}', ${track}, ${link}) returning id`)
      if (!read) continue
      await db.execute(sql`
        insert into set_track_reads (set_id, link, state, duration_ms, secret_token, read_at, attempted_at)
        values (${rows[0].id}, ${link}, 'playable', 3600000, 's-SeCrEt', now(), now())`)
    }

    await migrateDatabase(db)
    const { rows: links } = await db.execute(sql`select soundcloud_track_id as track, soundcloud_track_url as link, updated_at from sets order by position`)
    expect(links).toEqual(sets.map(([track, , , after]) => ({ track, link: after, updated_at: null })))
    // By their tracks, as the migrations after it keep them.
    const { rows: reads } = await db.execute(sql`select * from set_track_reads order by track_id`)
    expect(reads.map(({ track_id, state }) => [track_id, state])).toEqual([
      ['4', 'playable'],
      ['5', 'playable'],
    ])
    expect(JSON.stringify(reads)).not.toContain('SeCrEt')
  })
})
