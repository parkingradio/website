import { afterAll, beforeAll, expect, it } from 'vitest'
import { youtubeQuota as table } from '../db/schema.js'
import { testDatabase } from '../db/test-database.js'
import type { TestDatabase } from '../db/test-database.js'
import { youtubeQuotaStore } from './quota.js'

// What's saved of the count of YouTube's quota (see "The quota" in docs/design/server/video.md).

let database: TestDatabase

beforeAll(async () => {
  database = await testDatabase()
})

afterAll(() => database.drop())

it('keeps only what was saved last, with its day as it is, in a single row', async () => {
  const store = youtubeQuotaStore(database.db)
  expect(await store.load()).toBeNull()

  await store.save({ day: '2027-01-05', used: 5 })
  expect(await store.load()).toEqual({ day: '2027-01-05', used: 5 })

  await store.save({ day: '2027-01-06', used: 4 })
  expect(await database.db.select().from(table)).toEqual([{ id: 1, day: '2027-01-06', used: 4 }])
})
