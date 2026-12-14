import type { Queryable } from '../db/connection.js'
import { soundcloudCredentials } from '../db/schema.js'
import type { SoundCloudCredentials, SoundCloudUser } from './soundcloud.js'

// The credentials of the SoundCloud app the server reads SoundCloud through, as entered on the admin pages.
export type StoredSoundCloudCredentials = SoundCloudCredentials & {
  // Parking Radio's account, found through them when they were checked, or null for credentials saved before the account
  // was entered with them (see "Parking Radio's account" in docs/design/server/radio.md).
  account: SoundCloudUser | null
  // The email of the team member who last changed them, and when.
  updatedBy: string
  updatedAt: Date
}

export type SoundCloudCredentialsStore = {
  // Null until the credentials have been entered.
  load(): Promise<StoredSoundCloudCredentials | null>
  save(credentials: StoredSoundCloudCredentials): Promise<void>
}

export function soundCloudCredentialsStore(db: Queryable): SoundCloudCredentialsStore {
  return {
    async load() {
      const [row] = await db.select().from(soundcloudCredentials)
      if (!row) return null
      const { clientId, clientSecret, accountUrn, accountUrl, updatedBy, updatedAt } = row
      return { clientId, clientSecret, account: accountUrn && accountUrl ? { urn: accountUrn, url: accountUrl } : null, updatedBy, updatedAt }
    },

    async save({ account, ...credentials }) {
      const row = { ...credentials, accountUrn: account?.urn ?? null, accountUrl: account?.url ?? null }
      await db.insert(soundcloudCredentials).values(row).onConflictDoUpdate({ target: soundcloudCredentials.id, set: row })
    },
  }
}
