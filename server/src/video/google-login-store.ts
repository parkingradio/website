import type { Queryable } from '../db/connection.js'
import { googleClient, youtubeLogin } from '../db/schema.js'
import type { GoogleClient } from './google.js'

// The OAuth client that the server logs in to Google with, as entered on the admin pages, with the email of the team
// member who last changed it, and when.
export type EnteredClient = GoogleClient & { updatedBy: string; updatedAt: Date }

// The Google login with which the server reads the YouTube channel, and can act as it.
export type YouTubeLogin = {
  refreshToken: string
  // The channel of the account that logged in, and its handle then, or null when it had none.
  channelId: string
  handle: string | null
  // The playlist of the channel's uploads.
  uploadsPlaylistId: string
  // The ID of the client it was made with, the only one it works with.
  clientId: string
  // The email of the team member who made it, and when.
  connectedBy: string
  connectedAt: Date
}

export type GoogleLoginStore = {
  // Null until it's been entered.
  loadClient(): Promise<EnteredClient | null>
  saveClient(client: EnteredClient): Promise<void>
  // Null while the channel isn't connected.
  loadLogin(): Promise<YouTubeLogin | null>
  saveLogin(login: YouTubeLogin): Promise<void>
  deleteLogin(): Promise<void>
}

export function googleLoginStore(db: Queryable): GoogleLoginStore {
  return {
    async loadClient() {
      const [row] = await db.select().from(googleClient)
      return row ?? null
    },

    async saveClient(client) {
      await db.insert(googleClient).values(client).onConflictDoUpdate({ target: googleClient.id, set: client })
    },

    async loadLogin() {
      const [row] = await db.select().from(youtubeLogin)
      return row ?? null
    },

    async saveLogin(login) {
      await db.insert(youtubeLogin).values(login).onConflictDoUpdate({ target: youtubeLogin.id, set: login })
    },

    async deleteLogin() {
      await db.delete(youtubeLogin)
    },
  }
}
