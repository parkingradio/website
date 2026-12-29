import { and, asc, eq, sql } from 'drizzle-orm'
import { keyNamed } from '../images/keys.js'
import type { Profile } from './profile.js'
import type { Queryable } from '../db/connection.js'
import { artists, collectiveMembers, collectives } from '../db/schema.js'
import { violatesConstraint } from '../api/errors.js'
import type { Reference } from '../api/schemas.js'
import { isUuid } from '../db/uuid.js'
import { isPublicArtist } from '../events/store.js'
import { lockSessions } from '../sessions/store.js'
import { photoColumns } from '../images/store.js'
import type { NewPhoto } from '../images/store.js'

// Keeps artists in the database. Their photos are kept in the private bucket (see images/store.ts).

// An artist, as the database keeps them, and with the collectives they're in, by name, whatever its case.
export type ArtistRow = typeof artists.$inferSelect
export type StoredArtist = ArtistRow & { collectives: Reference[] }

// Thrown when saving an artist with the email of another one, whatever its case, and a collective with the email of
// another collective.
export class EmailTaken extends Error {}

// The artists, as the admin pages manage them. Each method that's about one artist returns null when there's no such
// artist, which is the case of any id that isn't a UUID.
export type ArtistsStore = {
  // By name, whatever its case, or only the members of the collective with `collectiveId`, in its order: none when
  // there's no such collective.
  list(collectiveId?: string): Promise<StoredArtist[]>
  get(id: string): Promise<StoredArtist | null>
  // The artist, without their collectives, only when they're public (see "Public profiles" in
  // docs/design/server/artists.md).
  getPublic(id: string): Promise<ArtistRow | null>
  // The key of the photo named `name` (see `photoName` in images/keys.ts) that a public artist has, or null when none
  // has it.
  getPublicPhoto(name: string): Promise<string | null>
  // `createdBy` is the email of the team member who adds the artist, or null if they come through the form, applying
  // alone or as one of a collective's artists. `photo` is their photo, once it's stored, or null for none.
  // Throws an EmailTaken.
  create(artist: Profile & { photo: NewPhoto | null; createdBy: string | null }): Promise<StoredArtist>
  // Changes the fields of the artist's profile that `changes` has, and their photo when it has one: a new one, once
  // it's stored, or null to remove it. Returns the artist as they were, so that a photo that was replaced or removed
  // can be deleted, and as they are then. Throws an EmailTaken.
  update(
    id: string,
    changes: Partial<Profile> & { photo?: NewPhoto | null; updatedBy: string; updatedAt: Date },
  ): Promise<{ before: ArtistRow; after: StoredArtist } | null>
  // Returns the artist as they were, so that their photo can be deleted too. They're taken out of their collectives and
  // their sets.
  delete(id: string): Promise<ArtistRow | null>
}

// The collectives that each artist is in, by name, whatever its case, or only those of the artist with `artistId`.
async function collectivesOf(db: Queryable, artistId?: string): Promise<Map<string, Reference[]>> {
  const rows = await db
    .select({ artistId: collectiveMembers.artistId, id: collectives.id, name: collectives.name })
    .from(collectiveMembers)
    .innerJoin(collectives, eq(collectives.id, collectiveMembers.collectiveId))
    .where(artistId === undefined ? undefined : eq(collectiveMembers.artistId, artistId))
    .orderBy(asc(sql`lower(${collectives.name})`))
  const found = new Map<string, Reference[]>()
  for (const { artistId, ...collective } of rows) {
    if (!found.has(artistId)) found.set(artistId, [])
    found.get(artistId)!.push(collective)
  }
  return found
}

async function withCollectives(db: Queryable, row: ArtistRow): Promise<StoredArtist> {
  return { ...row, collectives: (await collectivesOf(db, row.id)).get(row.id) ?? [] }
}

export function artistsStore(db: Queryable): ArtistsStore {
  return {
    async list(collectiveId) {
      if (collectiveId !== undefined && !isUuid(collectiveId)) return []
      const rows =
        collectiveId === undefined
          ? await db.select().from(artists).orderBy(asc(sql`lower(${artists.name})`))
          : (
              await db
                .select({ artist: artists })
                .from(collectiveMembers)
                .innerJoin(artists, eq(artists.id, collectiveMembers.artistId))
                .where(eq(collectiveMembers.collectiveId, collectiveId))
                .orderBy(asc(collectiveMembers.position))
            ).map((member) => member.artist)
      const found = await collectivesOf(db)
      return rows.map((row) => ({ ...row, collectives: found.get(row.id) ?? [] }))
    },

    async get(id) {
      if (!isUuid(id)) return null
      const [row] = await db.select().from(artists).where(eq(artists.id, id))
      return row ? withCollectives(db, row) : null
    },

    async getPublic(id) {
      if (!isUuid(id)) return null
      const [row] = await db
        .select()
        .from(artists)
        .where(and(eq(artists.id, id), isPublicArtist(db, artists.id)))
      return row ?? null
    },

    getPublicPhoto: (name) => keyNamed(db, artists.photoKey, 'artists', name, isPublicArtist(db, artists.id)),

    async create({ photo, ...artist }) {
      const insert = async (tx: Queryable) => {
        await photo?.keep(tx)
        const [row] = await tx.insert(artists).values({ ...artist, ...photoColumns(photo) }).returning()
        return row
      }
      try {
        // Only in a transaction of its own when there's a photo to keep with it.
        const row = photo ? await db.transaction(insert) : await insert(db)
        return { ...row, collectives: [] }
      } catch (error) {
        if (violatesConstraint(error, 'artists_email_lower_idx')) throw new EmailTaken()
        throw error
      }
    },

    async update(id, { photo, ...changes }) {
      if (!isUuid(id)) return null
      try {
        return await db.transaction(async (tx) => {
          // Before the artist's row is locked (see `Photos` in images/store.ts).
          await photo?.keep(tx)
          // Like the update itself, which doesn't change a key, so that it doesn't wait for sets' performers referring to
          // the artist (see `lockSessions` in sessions/store.ts).
          const [before] = await tx.select().from(artists).where(eq(artists.id, id)).for('no key update')
          if (!before) return null
          const [after] = await tx
            .update(artists)
            .set({ ...changes, ...(photo === undefined ? {} : photoColumns(photo)) })
            .where(eq(artists.id, id))
            .returning()
          return { before, after: await withCollectives(tx, after) }
        })
      } catch (error) {
        if (violatesConstraint(error, 'artists_email_lower_idx')) throw new EmailTaken()
        throw error
      }
    },

    async delete(id) {
      if (!isUuid(id)) return null
      return db.transaction(async (tx) => {
        // Deleting them deletes their rows in set_performers, which writes sets' performers, and their applications, which
        // takes them from their sets (see `lockSessions`).
        await lockSessions(tx)
        const [row] = await tx.delete(artists).where(eq(artists.id, id)).returning()
        return row ?? null
      })
    },
  }
}
