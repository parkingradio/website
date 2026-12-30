import type { Queryable } from '../db/connection.js'
import { discordCredentials } from '../db/schema.js'

// The token of the Discord bot the server reaches the chat through, and the channel it reaches, as entered on the admin
// pages (see docs/design/server/chat.md).
export type DiscordCredentials = {
  botToken: string
  channelId: string
  // The bot's and the channel's names on Discord, as they were when the credentials were checked.
  botName: string
  channelName: string
  // The id of the channel's server, and its name then, each null for credentials entered before it was kept.
  serverId: string | null
  serverName: string | null
  // The email of the team member who last changed them, and when.
  updatedBy: string
  updatedAt: Date
}

export type DiscordCredentialsStore = {
  // Null until the credentials have been entered.
  load(): Promise<DiscordCredentials | null>
  save(credentials: DiscordCredentials): Promise<void>
}

export function discordCredentialsStore(db: Queryable): DiscordCredentialsStore {
  return {
    async load() {
      const [row] = await db.select().from(discordCredentials)
      return row
        ? {
            botToken: row.botToken,
            channelId: row.channelId,
            botName: row.botName,
            channelName: row.channelName,
            serverId: row.serverId,
            serverName: row.serverName,
            updatedBy: row.updatedBy,
            updatedAt: row.updatedAt,
          }
        : null
    },

    async save(credentials) {
      await db.insert(discordCredentials).values(credentials).onConflictDoUpdate({ target: discordCredentials.id, set: credentials })
    },
  }
}
