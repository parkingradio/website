import type { Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { eq, exists, sql } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import type { FastifyBaseLogger } from 'fastify'
import { PHOTO_MAX_BYTES, PHOTO_TOO_LARGE, PHOTO_UNREADABLE, PHOTO_WRONG_TYPE } from './rules.js'
import { makeSizes } from './processing.js'
import { PHOTO_WIDTHS, SIZE_TYPE, sizeKey } from './sizes.js'
import { photoKey } from './keys.js'
import type { PhotoFolder } from './keys.js'
import type { PhotoWidth } from './sizes.js'
import type { PhotoType } from './rules.js'
import type { Queryable } from '../db/connection.js'
import type { PrivateFiles } from '../core/private-bucket.js'
import { artists, collectives, sessions } from '../db/schema.js'
import { InvalidProfile } from '../api/validate-profile.js'

// Checks the photos and flyers that are sent, and keeps them, with their sizes, in the private bucket.

// A photo that was sent, and its MIME type, as checked from its contents.
export type SentPhoto = { body: Buffer; type: PhotoType }

// The type of a photo, told from its first bytes rather than trusting what the browser says: JPEG, PNG or WebP, or
// null for anything else.
function photoType(body: Buffer): PhotoType | null {
  if (body.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg'
  if (body.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (body.subarray(0, 4).toString('latin1') === 'RIFF' && body.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp'
  return null
}

// What's wrong with a photo, as an artist is told, or, e.g., what's wrong with a session's flyer.
export type PhotoErrors = { wrongType: string; tooLarge: string; unreadable: string }
export const PHOTO_ERRORS: PhotoErrors = { wrongType: PHOTO_WRONG_TYPE, tooLarge: PHOTO_TOO_LARGE, unreadable: PHOTO_UNREADABLE }

// Checks the photo, from its type as told from its contents, and returns it with that type, or null when there's none.
// Throws an InvalidProfile otherwise, with the message of `errors` that says what's wrong.
export function validatePhoto(body: Buffer | undefined, errors = PHOTO_ERRORS): SentPhoto | null {
  if (!body) return null
  const type = photoType(body)
  if (!type) throw new InvalidProfile(errors.wrongType)
  if (body.length > PHOTO_MAX_BYTES) throw new InvalidProfile(errors.tooLarge)
  return { body, type }
}

// A photo that was sent and checked, with its sizes (see sizes.ts).
export type SizedPhoto = SentPhoto & { sizes: Map<PhotoWidth, Buffer> }

// Reads the photo, and returns it with its sizes. Throws an InvalidProfile, with the message of `errors` that says so,
// when it can't be read.
export async function withSizes(photo: SentPhoto, errors = PHOTO_ERRORS): Promise<SizedPhoto> {
  try {
    return { ...photo, sizes: await makeSizes(photo.body) }
  } catch {
    // An UnreadablePhoto, as makeSizes throws.
    throw new InvalidProfile(errors.unreadable)
  }
}

// Checks the photo, like `validatePhoto`, then reads it, like `withSizes`, and returns it with its sizes, or null when
// there's none.
export async function readPhoto(body: Buffer | undefined, errors = PHOTO_ERRORS): Promise<SizedPhoto | null> {
  const photo = validatePhoto(body, errors)
  return photo && withSizes(photo, errors)
}

// What an artist or a collective stores of `photo`, a photo that was stored, or null for none: where it's stored (see
// `Photos`), and its MIME type, or nulls, never one without the other, which the database checks too.
export function photoColumns(photo: Pick<NewPhoto, 'key' | 'type'> | null) {
  return { photoKey: photo?.key ?? null, photoType: photo?.type ?? null }
}

// A photo or a flyer that was stored (see `Photos`): its key, its MIME type, and `keep`, which the transaction that
// saves it in a row calls before it takes any lock but the sessions' (see `lockPhotos`).
export type NewPhoto = { key: string; type: PhotoType; keep(tx: Queryable): Promise<void> }

// Artists' and collectives' photos, and sessions' flyers, and their sizes. They're private files (see
// core/private-bucket.ts), rather than public assets: photos are personal data, and both are only for the team until
// their artist, collective or session is public, when the server serves their sizes to anyone (see
// docs/design/server/events.md).
//
// Each one is stored once, however many artists, collectives or sessions have it, and deleted once none has it anymore.
// So that it's never deleted from under a row that starts using it, both take the photos' lock (see `lockPhotos`):
// - A transaction that saves a photo in a row first calls its `keep`, which takes the lock, and stores again what was
//   deleted since `store` stored it, then saves the row: once the transaction ends, the row is committed, and the
//   photo is there.
// - `deleteUnused` takes the lock in a transaction of its own, then reads whether a row has the photo, as committed by
//   then, and only deletes it when none has.
// Both call the bucket while they hold the lock, and `keep` while its transaction is open, e.g. while it holds the
// sessions' lock, for a flyer: a request to S3 that stalls holds up the other photos' changes, and, for a flyer, the
// writes of sessions and sets, for up to its 30 seconds (see core/private-bucket.ts).
// `deleteUnused` must never be called while a transaction holds the photos' lock, e.g. after `keep` and before that
// transaction ends, even when it fails: it would wait for that transaction, from another connection, while that
// transaction waits for it, which Postgres can't tell, and the request would hang.
export type Photos = Pick<PrivateFiles, 'read'> & {
  // Stores the photo, with its sizes, under its key in `folder` (see `photoKey` in keys.ts), unless they're there
  // already, and returns it. If one can't be stored, the photo is deleted unless it's used, or that failure is logged,
  // and the error is thrown.
  store(photo: SizedPhoto, folder: PhotoFolder): Promise<NewPhoto>
  // The size at `width` of the photo with that key, or null when there's none, e.g. when the photo itself is missing.
  readSize(key: string, width: PhotoWidth): Promise<Readable | null>
  // Deletes the photo with that key and its sizes, unless a row of the kind of its folder has it, e.g. an artist for a
  // photo under `artists/`.
  deleteUnused(key: string): Promise<void>
}

// Any key but the sessions' lock's (see `lockSessions` in sessions/store.ts).
const PHOTOS_LOCK = 0x9407

// Takes the photos' lock (see `Photos`), until the transaction `tx` ends. Every transaction that takes it takes it
// before any other lock but the sessions' (see `lockSessions` in sessions/store.ts), e.g. before the row of the artist
// whose photo it changes, so that it can't be part of a deadlock.
export async function lockPhotos(tx: Queryable) {
  await tx.execute(sql`select pg_advisory_xact_lock(${PHOTOS_LOCK})`)
}

// The column that has the keys of the photos of each folder (see `PhotoFolder` in keys.ts).
const KEY_COLUMNS: Record<PhotoFolder, AnyPgColumn> = { artists: artists.photoKey, collectives: collectives.photoKey, sessions: sessions.flyerKey }

// The column that would have the photo with `key`, by its folder. Throws for a key in no folder of photos.
function keyColumn(key: string): AnyPgColumn {
  const folder = key.slice(0, key.indexOf('/'))
  if (!Object.hasOwn(KEY_COLUMNS, folder)) throw new Error(`Not the key of a photo: ${key}`)
  return KEY_COLUMNS[folder as PhotoFolder]
}

// Whether a row of `column`'s table has the photo with `key`.
async function isUsed(tx: Queryable, column: AnyPgColumn, key: string): Promise<boolean> {
  const { rows } = await tx.execute<{ used: boolean }>(sql`select ${exists(tx.select().from(column.table).where(eq(column, key)))} as used`)
  return rows[0].used
}

// The photos, kept in `files`, and used by the rows of `db`. `log` gets what fails to be deleted.
export function privatePhotos(files: PrivateFiles, db: Queryable, log: FastifyBaseLogger): Photos {
  const photos: Photos = {
    async store(photo, folder) {
      const key = photoKey(photo, folder)
      try {
        await putMissing(files, key, photo)
      } catch (error) {
        await forgetPhoto(photos, log, key)
        throw error
      }
      return {
        key,
        type: photo.type,
        // When it fails, the photo is deleted, unless it's used, once the transaction is rolled back, by whoever saves
        // it.
        keep: async (tx) => {
          await lockPhotos(tx)
          await putMissing(files, key, photo)
        },
      }
    },
    read: files.read,
    readSize: (key, width) => files.read(sizeKey(key, width)),
    deleteUnused: async (key) => {
      const column = keyColumn(key)
      await db.transaction(async (tx) => {
        await lockPhotos(tx)
        if (!(await isUsed(tx, column, key))) await deletePhoto(files, key)
      })
    },
  }
  return photos
}

// Stores the photo and its sizes under `key`, those that aren't there.
async function putMissing(files: PrivateFiles, key: string, { body, type, sizes }: SizedPhoto) {
  if (!(await files.exists(key))) await files.put(key, body, type)
  for (const [width, size] of sizes) {
    if (!(await files.exists(sizeKey(key, width)))) await files.put(sizeKey(key, width), size, SIZE_TYPE)
  }
}

async function putSizes(files: PrivateFiles, key: string, sizes: Map<PhotoWidth, Buffer>) {
  for (const [width, size] of sizes) await files.put(sizeKey(key, width), size, SIZE_TYPE)
}

// The photo first, then its sizes, so that a size made in the meantime (see `completeSizes`) is deleted either here or
// where it's made.
async function deletePhoto(files: PrivateFiles, key: string) {
  await files.delete(key)
  await Promise.all(PHOTO_WIDTHS.map((width) => files.delete(sizeKey(key, width))))
}

// Makes the sizes that the photo with `key` doesn't have, e.g. one stored before there were sizes (see
// images/backfill.ts), and returns whether it had them all, they were made, or the photo is missing, e.g. because it was
// deleted or replaced. Throws an UnreadablePhoto when it can't be read.
export async function completeSizes(
  files: PrivateFiles,
  photos: Pick<Photos, 'deleteUnused'>,
  key: string,
  log: FastifyBaseLogger,
): Promise<'complete' | 'made' | 'missing'> {
  const kept = await Promise.all(PHOTO_WIDTHS.map((width) => files.exists(sizeKey(key, width))))
  const missing = PHOTO_WIDTHS.filter((_, index) => !kept[index])
  if (missing.length === 0) return 'complete'
  const photo = await files.read(key)
  if (!photo) return 'missing'
  const sizes = await makeSizes(await buffer(photo), missing)
  const failed = await putSizes(files, key, sizes).then(
    () => null,
    (error: unknown) => ({ error }),
  )
  // The photo may have been deleted while they were made, after the sizes it had were: then those that were stored are
  // deleted too, unless a row has started using the photo again since, which stores it again (see `Photos`).
  const deleted = !(await files.exists(key))
  if (deleted) await forgetPhoto(photos, log, key)
  if (failed) throw failed.error
  return deleted ? 'missing' : 'made'
}

// Stores the photo that was sent, if there's one, in `folder`, with its sizes, and returns it, or null when there's
// none.
export async function storePhoto(photos: Pick<Photos, 'store'>, photo: SizedPhoto | null, folder: PhotoFolder): Promise<NewPhoto | null> {
  return photo && photos.store(photo, folder)
}

// Deletes a photo (or a flyer) that was stored, if there's one, unless something uses it, e.g. one that was replaced or
// removed, or one that was stored for a request that failed. Never while a transaction holds its lock (see `Photos`).
// If that fails, the error is only logged, so that the request it's part of can still succeed.
export async function forgetPhoto(photos: Pick<Photos, 'deleteUnused'>, log: FastifyBaseLogger, key: string | null | undefined) {
  if (!key) return
  await photos.deleteUnused(key).catch((error: unknown) => {
    log.error({ err: error, key }, 'Failed to delete a photo that is not used anymore')
  })
}
