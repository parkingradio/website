import { createHash } from 'node:crypto'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { buffer } from 'node:stream/consumers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import type { FastifyBaseLogger } from 'fastify'
import sharp from 'sharp'
import { privateBucket } from '../core/private-bucket.js'
import type { PrivateFiles } from '../core/private-bucket.js'
import type { Queryable } from '../db/connection.js'
import { PHOTO_MAX_BYTES } from './rules.js'
import { sizeKey } from './sizes.js'
import { InvalidProfile } from '../api/validate-profile.js'
import { privatePhotos, validatePhoto, withSizes } from './store.js'
import { UNREADABLE_JPEG, testImage } from './test-photos.js'

describe('validatePhoto', () => {
  it('tells the type of a JPEG, PNG or WebP image from its contents', () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0])
    expect(validatePhoto(jpeg)).toEqual({ body: jpeg, type: 'image/jpeg' })
    expect(validatePhoto(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))!.type).toBe('image/png')
    expect(validatePhoto(Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1'))!.type).toBe('image/webp')
  })

  it('refuses anything else', () => {
    expect(() => validatePhoto(Buffer.from('%PDF-1.7'))).toThrow('La photo doit être en JPEG, PNG ou WebP.')
    expect(() => validatePhoto(Buffer.alloc(0))).toThrow('La photo doit être en JPEG, PNG ou WebP.')
  })

  it('refuses one larger than the limit', () => {
    expect(() => validatePhoto(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(PHOTO_MAX_BYTES)]))).toThrow('La photo dépasse 10 Mo.')
  })

  it('returns null when there is no photo, which is fine', () => {
    expect(validatePhoto(undefined)).toBeNull()
  })
})

describe('withSizes', () => {
  it('returns the photo with its sizes', async () => {
    const photo = { body: await testImage('png', 2000, 1000), type: 'image/png' as const }
    const sized = await withSizes(photo)
    expect(sized).toMatchObject(photo)
    expect(await sharp(sized.sizes.get(320)!).metadata()).toMatchObject({ format: 'webp', width: 320 })
    expect(await sharp(sized.sizes.get(1280)!).metadata()).toMatchObject({ format: 'webp', width: 1280 })
  })

  it("refuses a photo that can't be read, in French, or as `errors` says", async () => {
    const photo = { body: UNREADABLE_JPEG, type: 'image/jpeg' as const }
    await expect(withSizes(photo)).rejects.toThrow(
      new InvalidProfile('La photo ne peut pas être lue : elle est endommagée, ou dépasse 100 millions de pixels.'),
    )
    await expect(withSizes(photo, { wrongType: '', tooLarge: '', unreadable: 'Unreadable' })).rejects.toThrow('Unreadable')
  })
})

describe('privatePhotos', () => {
  const log = { error: vi.fn() } as unknown as FastifyBaseLogger & { error: Mock }
  // Storing and reading photos doesn't use the database, unless storing one fails, which is tested on it, as deleting
  // them is (see images/photos.db.test.ts).
  const noDatabase = {} as Queryable
  let directory: string
  let files: PrivateFiles

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'photos-'))
    files = privateBucket({ directory })
    log.error.mockClear()
  })

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  const kept = async () => (await readdir(directory, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).length
  const sized = async (format: 'jpeg' | 'png' | 'webp' = 'jpeg') => withSizes({ body: await testImage(format, 2000, 1000), type: `image/${format}` })
  const sha256 = (body: Buffer) => createHash('sha256').update(body).digest('hex')

  it('stores each photo under the SHA-256 of its content in its folder, with its type, and its sizes next to it', async () => {
    const put = vi.spyOn(files, 'put')
    const photos = privatePhotos(files, noDatabase, log)
    const png = await sized('png')
    const webp = await sized('webp')
    const first = await photos.store(png, 'artists')
    const second = await photos.store(webp, 'collectives')
    expect(first).toEqual({ key: `artists/${sha256(png.body)}.png`, type: 'image/png', keep: expect.any(Function) })
    expect(second).toEqual({ key: `collectives/${sha256(webp.body)}.webp`, type: 'image/webp', keep: expect.any(Function) })
    expect(put).toHaveBeenCalledWith(first.key, png.body, 'image/png')
    expect(put).toHaveBeenCalledWith(second.key, webp.body, 'image/webp')
    expect(put).toHaveBeenCalledWith(sizeKey(first.key, 320), png.sizes.get(320), 'image/webp')
    expect(put).toHaveBeenCalledWith(sizeKey(first.key, 1280), png.sizes.get(1280), 'image/webp')
    expect(await kept()).toBe(6)

    expect(await buffer((await photos.read(first.key))!)).toEqual(png.body)
    expect(await buffer((await photos.readSize(first.key, 320))!)).toEqual(png.sizes.get(320))
    expect(await buffer((await photos.readSize(second.key, 1280))!)).toEqual(webp.sizes.get(1280))
  })

  it('stores a photo that is already there once, with its sizes, in each folder', async () => {
    const photos = privatePhotos(files, noDatabase, log)
    const photo = await sized()
    const first = await photos.store(photo, 'sessions')
    const put = vi.spyOn(files, 'put')
    expect((await photos.store(photo, 'sessions')).key).toBe(first.key)
    expect(put).not.toHaveBeenCalled()
    expect(await kept()).toBe(3)
    // Only the files that aren't there anymore are stored again.
    await files.delete(sizeKey(first.key, 1280))
    await photos.store(photo, 'sessions')
    expect(put).toHaveBeenCalledExactlyOnceWith(sizeKey(first.key, 1280), photo.sizes.get(1280), 'image/webp')
    // Each kind has its own.
    expect((await photos.store(photo, 'artists')).key).toBe(`artists/${sha256(photo.body)}.jpg`)
    expect(await kept()).toBe(6)
  })

  it('reads a size that is missing as null', async () => {
    const photos = privatePhotos(files, noDatabase, log)
    const { key } = await photos.store(await sized(), 'artists')
    await files.delete(sizeKey(key, 320))
    expect(await photos.readSize(key, 320)).toBeNull()
    expect(await photos.readSize('artists/missing.jpg', 1280)).toBeNull()
  })
})
