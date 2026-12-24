import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { migrateDatabase } from '../db/migrate.js'
import { setTrackReads } from '../db/schema.js'
import { testDatabase } from '../db/test-database.js'
import type { TestDatabase } from '../db/test-database.js'

// The migration that ties what's read of a set's track to the track rather than its link, 0044_track_reads_by_track, on
// reads as the migrations before it left them (see drizzle/0044_track_reads_by_track.sql).

describe('the migration 0044_track_reads_by_track', () => {
  let database: TestDatabase

  beforeAll(async () => {
    database = await testDatabase({ before: '0044_track_reads_by_track' })
  })

  afterAll(async () => {
    await database?.drop()
  })

  it("keeps every read, as that of its set's track, which another link to the track leaves, and which goes with the set", async () => {
    const db = database.db as NodePgDatabase
    const [{ id: session }] = (
      await db.execute<{ id: string }>(sql`insert into sessions (created_by, duration_minutes, type, name) values ('seed', 240, 'other', 'SOIRÉE') returning id`)
    ).rows
    const attemptedAt = new Date('2026-12-20T12:30:00Z')
    // Each read's state, its length, and why the last one failed.
    const reads = [
      { state: 'playable', durationMs: 3_600_000, error: "SoundCloud didn't answer in time" },
      { state: 'missing', durationMs: null, error: null },
      { state: null, durationMs: null, error: 'x' },
    ] as const
    const expected = []
    for (const [position, { state, durationMs, error }] of reads.entries()) {
      const [trackId, link] = [String(40 + position), `https://soundcloud.com/a/${position}`]
      const { rows } = await db.execute<{ id: string }>(sql`
        insert into sets (session_id, position, created_by, performance_types, other_performance_type, genres, soundcloud_track_id, soundcloud_track_url)
        values (${session}, ${position}, 'seed', '{}', '', '{}', ${trackId}, ${link}) returning id`)
      await db.execute(sql`
        insert into set_track_reads (set_id, link, state, duration_ms, read_at, attempted_at, error)
        values (${rows[0].id}, ${link}, ${state}, ${durationMs}, ${state && '2026-12-20T12:00:00Z'}, ${attemptedAt.toISOString()}, ${error})`)
      expected.push({ setId: rows[0].id, trackId, state, durationMs, attemptedAt, error })
    }

    await migrateDatabase(db)
    const kept = () => db.select().from(setTrackReads).orderBy(setTrackReads.trackId)
    expect(await kept()).toEqual(expected)
    await db.execute(sql`update sets set soundcloud_track_url = soundcloud_track_url || '-renamed'`)
    await db.execute(sql`delete from sets where position = 0`)
    expect(await kept()).toEqual(expected.slice(1))
  })
})
