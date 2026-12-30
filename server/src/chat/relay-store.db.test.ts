import { afterAll, beforeAll, expect, it } from 'vitest'
import { chatRelay } from '../db/schema.js'
import { testDatabase } from '../db/test-database.js'
import type { TestDatabase } from '../db/test-database.js'
import { relayStore } from './relay-store.js'

// What's saved of the chat's relay (see "The relay" in docs/design/server/chat.md).

let database: TestDatabase

beforeAll(async () => {
  database = await testDatabase()
})

afterAll(() => database.drop())

it('has nothing until it is first connected, then keeps only the last change, in a single row, and who made it when nothing changes', async () => {
  const store = relayStore(database.db)
  expect(await store.load()).toBeNull()

  const connected = { connected: true, updatedBy: 'staff@example.com', updatedAt: new Date('2027-01-05T20:00:00Z') }
  expect(await store.save(connected)).toEqual(connected)
  expect(await store.load()).toEqual(connected)
  expect(await store.save({ connected: true, updatedBy: 'admin@example.com', updatedAt: new Date('2027-01-05T20:30:00Z') })).toEqual(connected)

  const disconnected = { connected: false, updatedBy: 'admin@example.com', updatedAt: new Date('2027-01-05T21:00:00Z') }
  expect(await store.save(disconnected)).toEqual(disconnected)
  expect(await store.load()).toEqual(disconnected)
  expect(await database.db.select().from(chatRelay)).toEqual([{ id: 1, ...disconnected }])
})
