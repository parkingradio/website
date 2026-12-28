import { afterEach, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { migrateDatabase } from '../db/migrate.js'
import { testDatabase } from '../db/test-database.js'
import type { TestDatabase } from '../db/test-database.js'
import { googleLoginStore } from './google-login-store.js'

// The migration that drops the API key, 0048_google_login_only, on a login and a key as the migrations before it left them
// (see drizzle/0048_google_login_only.sql).

const CHANNEL_ID = 'UCvMw4qUIPPwkcZmBRRS0vNA'
const OTHER_CHANNEL_ID = 'UC_other-channel-0123456'

describe('the migration 0048_google_login_only', () => {
  let database: TestDatabase | undefined

  afterEach(async () => {
    await database?.drop()
    database = undefined
  })

  it.each([
    { has: 'a login and a key of the same channel', login: CHANNEL_ID, key: CHANNEL_ID, kept: true },
    { has: 'a login of another channel than the one entered', login: OTHER_CHANNEL_ID, key: CHANNEL_ID, kept: false },
    { has: 'a login without a key', login: CHANNEL_ID, key: null, kept: false },
    { has: 'a key without a login', login: null, key: CHANNEL_ID, kept: false },
    { has: 'neither', login: null, key: null, kept: false },
  ])('drops the key, and only keeps a login that works, with its uploads: $has', async ({ login, key, kept }) => {
    database = await testDatabase({ before: '0048_google_login_only' })
    const { db } = database
    if (key) {
      await db.execute(sql`insert into youtube_credentials (channel_id, api_key, uploads_playlist_id, handle, updated_by, updated_at)
        values (${key}, 'the-key', 'the-uploads', '@parkingdotradio', 'a@example.com', now())`)
    }
    if (login) {
      await db.execute(sql`insert into youtube_login (refresh_token, channel_id, handle, client_id, connected_by, connected_at)
        values ('the-refresh-token', ${login}, '@parkingdotradio', 'the-client', 'a@example.com', now())`)
    }

    await migrateDatabase(db)

    const saved = await googleLoginStore(db).loadLogin()
    if (kept) expect(saved).toMatchObject({ refreshToken: 'the-refresh-token', channelId: login, handle: '@parkingdotradio', uploadsPlaylistId: 'the-uploads' })
    else expect(saved).toBeNull()
    expect((await db.execute(sql`select to_regclass('youtube_credentials') as "table"`)).rows).toEqual([{ table: null }])
  })
})
