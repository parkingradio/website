import { sql } from 'drizzle-orm'
import type { Queryable } from '../db/connection.js'
import { chatRelay } from '../db/schema.js'

// Whether the team has the chat's relay connected (see "The relay" in docs/design/server/chat.md), with the email of the
// team member who last connected or disconnected it, and when.
export type RelaySetting = { connected: boolean; updatedBy: string; updatedAt: Date }

export type RelayStore = {
  // Null until it's first connected or disconnected.
  load(): Promise<RelaySetting | null>
  // Connects or disconnects it, unless it already is, and gives the setting as it then is.
  save(setting: RelaySetting): Promise<RelaySetting>
}

export function relayStore(db: Queryable): RelayStore {
  async function load() {
    const [row] = await db.select({ connected: chatRelay.connected, updatedBy: chatRelay.updatedBy, updatedAt: chatRelay.updatedAt }).from(chatRelay)
    return row ?? null
  }

  return {
    load,

    async save(setting) {
      const changes = sql`${chatRelay.connected} <> ${setting.connected}`
      await db.insert(chatRelay).values(setting).onConflictDoUpdate({ target: chatRelay.id, set: setting, setWhere: changes })
      return (await load())!
    },
  }
}
