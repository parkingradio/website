import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import multipart from '@fastify/multipart'
import { z } from 'zod'
import { ApiError, ById, Ok, Reference, Timestamp, Total, changesTo, firstIssue, zodRoutes } from '../api/schemas.js'
import { PhotoForm, PublicSizes, photoRoute, publicSizeRoute, publicSizes, readImageForm, readProfileForm, sendPhoto, sendPublicSize } from '../images/photo-form.js'
import { PhotoFile } from '../images/rules.js'
import { PHOTO_ERRORS, forgetPhoto, storePhoto } from '../images/store.js'
import type { NewPhoto, Photos } from '../images/store.js'
import { AdminArtistProfile, ArtistLinks, Country, GenreId } from './profile.js'
import type { Profile } from './profile.js'
import { EmailTaken } from './store.js'
import type { ArtistRow, ArtistsStore, StoredArtist } from './store.js'

// The admin pages' side of artists: adding, viewing, changing and deleting them, and the public profiles of the artists
// who are public (see docs/design/server/artists.md).

// An artist, as the endpoints return them: their profile, as it was saved, and what the server knows of them.
const Artist = z
  .object({
    id: z.string(),
    createdAt: Timestamp,
    createdBy: z.string().nullable(),
    name: z.string(),
    country: z.union([Country, z.literal('')]),
    city: z.string(),
    genres: z.array(GenreId),
    bio: z.string(),
    links: ArtistLinks,
    email: z.string().nullable(),
    phone: z.string(),
    updatedBy: z.string().nullable(),
    updatedAt: Timestamp.nullable(),
    hasPhoto: z.boolean(),
    collectives: z.array(Reference).meta({ description: 'The collectives the artist is in, by name, whatever its case' }),
  })
  .meta({ id: 'Artist' })
type Artist = z.infer<typeof Artist>

const ArtistResponse = z.object({ ok: z.literal(true), artist: Artist })

// A public artist's profile, as the public sees it.
const PublicArtist = Artist.pick({ id: true, name: true, country: true, city: true, genres: true, bio: true, links: true })
  .extend({ photo: PublicSizes.nullable().meta({ description: 'Where the sizes of their photo are, by width, or null when they have none' }) })
  .meta({ id: 'PublicArtist' })
type PublicArtist = z.infer<typeof PublicArtist>

// What adding an artist sends, as multipart/form-data. The route reads it itself (see `readProfileForm`): only the
// profile is checked against its schema here.
const NewArtistForm = z.object({ artist: AdminArtistProfile, photo: PhotoFile.optional() })

// What changing some of an artist's fields sends, as JSON.
const ArtistChanges = changesTo(AdminArtistProfile.shape)

const NO_SUCH_ARTIST: z.infer<typeof ApiError> = { ok: false, error: 'No such artist' }
const EMAIL_TAKEN: z.infer<typeof ApiError> = { ok: false, error: 'Another artist has this email address' }

function artist(row: StoredArtist): Artist {
  return {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy,
    name: row.name,
    country: row.country,
    city: row.city,
    genres: row.genres,
    bio: row.bio,
    links: row.links,
    email: row.email,
    phone: row.phone,
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt?.toISOString() ?? null,
    hasPhoto: row.photoKey !== null,
    collectives: row.collectives,
  }
}

// Where the public gets the sizes of artists' photos.
const PHOTOS = '/api/artists/photos'

// The fields are listed one by one, so that nothing else the team endpoints give ends up public unless it's added here.
function publicArtist(row: ArtistRow): PublicArtist {
  return {
    id: row.id,
    name: row.name,
    country: row.country,
    city: row.city,
    genres: row.genres,
    bio: row.bio,
    links: row.links,
    photo: publicSizes(PHOTOS, row.photoKey),
  }
}

type ArtistsOptions = {
  store: ArtistsStore
  photos: Photos
}

export async function artistsRoutes(app: FastifyInstance, { store, photos }: ArtistsOptions) {
  // Needed by `readProfileForm`, which sets its own limits.
  await app.register(multipart)

  const api = zodRoutes(app)

  api.get(
    '/api/admin/artists',
    {
      config: { access: 'team', tool: { title: 'Lister les artistes' } },
      schema: {
        operationId: 'list_artists',
        summary: "Every artist, by name, or a collective's, in its order",
        tags: ['Artists'],
        querystring: z.object({
          collective: z
            // The field's name comes before the message (see `useZodSchemas`).
            .string({ error: 'Must be a single id' })
            .optional()
            .meta({ description: "Only this collective's members, in its order. An unknown collective has none" }),
        }),
        response: { 200: z.object({ ok: z.literal(true), total: Total, artists: z.array(Artist) }) },
      },
    },
    async (request) => {
      const artists = (await store.list(request.query.collective)).map(artist)
      return { ok: true as const, total: artists.length, artists }
    },
  )

  api.get(
    '/api/admin/artists/:id',
    {
      config: { access: 'team', tool: { title: 'Voir un artiste' } },
      schema: {
        operationId: 'get_artist',
        summary: 'An artist',
        tags: ['Artists'],
        params: ById,
        response: { 200: ArtistResponse, 404: ApiError },
      },
    },
    async (request, reply) => {
      const row = await store.get(request.params.id)
      if (!row) return reply.status(404).send(NO_SUCH_ARTIST)
      return { ok: true as const, artist: artist(row) }
    },
  )

  api.get(
    '/api/admin/artists/:id/photo',
    photoRoute('artist', { summary: "An artist's photo, as it was sent, or one of its sizes", tags: ['Artists'] }),
    async (request, reply) => {
      const row = await store.get(request.params.id)
      if (!row) return reply.status(404).send(NO_SUCH_ARTIST)
      return sendPhoto(reply, photos, row, 'artist', request.query.width)
    },
  )

  api.post(
    '/api/admin/artists',
    {
      config: { access: 'staff', tool: { title: 'Ajouter un artiste' } },
      schema: {
        operationId: 'create_artist',
        summary: 'Adds an artist, with or without a photo',
        tags: ['Artists'],
        multipart: NewArtistForm,
        response: { 200: ArtistResponse, 400: ApiError, 409: ApiError, 413: ApiError },
      },
    },
    async (request, reply) => {
      // Only the team adds and changes artists here, so the profile is `AdminArtistProfile`.
      const sent = await readProfileForm(request, 'artist', AdminArtistProfile)
      if ('error' in sent) return reply.status(sent.status).send({ ok: false, error: sent.error })

      const photo = await storePhoto(photos, sent.photo, 'artists')
      try {
        const row = await store.create({ ...sent.profile, photo, createdBy: request.user!.email })
        return { ok: true as const, artist: artist(row) }
      } catch (error) {
        await forgetPhoto(photos, request.log, photo?.key)
        if (error instanceof EmailTaken) return reply.status(409).send(EMAIL_TAKEN)
        throw error
      }
    },
  )

  // Saves `changes` to the artist with the id of `request`, some of their profile's fields, or their photo, `photo`, a new
  // one or none, and responds with the artist as they are then.
  async function update(
    request: FastifyRequest<{ Params: { id: string } }>,
    reply: FastifyReply,
    changes: Partial<Profile>,
    photo?: NewPhoto | null,
  ) {
    let changed: Awaited<ReturnType<ArtistsStore['update']>>
    try {
      changed = await store.update(request.params.id, { ...changes, photo, updatedBy: request.user!.email, updatedAt: new Date() })
    } catch (error) {
      await forgetPhoto(photos, request.log, photo?.key)
      if (error instanceof EmailTaken) return reply.status(409).send(EMAIL_TAKEN)
      throw error
    }
    if (!changed) {
      await forgetPhoto(photos, request.log, photo?.key)
      return reply.status(404).send(NO_SUCH_ARTIST)
    }

    // The photo the artist had, which was replaced or removed.
    if (photo !== undefined) await forgetPhoto(photos, request.log, changed.before.photoKey)
    return { ok: true as const, artist: artist(changed.after) }
  }

  api.patch(
    '/api/admin/artists/:id',
    {
      config: { access: 'staff', tool: { title: 'Modifier un artiste' } },
      schema: {
        operationId: 'update_artist',
        summary: "Changes an artist's profile, only the fields it's given, but not their photo",
        tags: ['Artists'],
        params: ById,
        body: ArtistChanges,
        response: { 200: ArtistResponse, 400: ApiError, 404: ApiError, 409: ApiError },
      },
      // The profile's errors are whole sentences, in French, like those of `readProfileForm`.
      schemaErrorFormatter: firstIssue,
    },
    async (request, reply) => update(request, reply, request.body),
  )

  // Not a tool: tools can't send files (see docs/design/server/mcp.md).
  api.put(
    '/api/admin/artists/:id/photo',
    {
      config: { access: 'staff', tool: null },
      schema: {
        summary: "Gives an artist a photo, or replaces their photo, which is deleted if no other artist has it, and changes nothing else",
        tags: ['Artists'],
        params: ById,
        multipart: PhotoForm,
        response: { 200: ArtistResponse, 400: ApiError, 404: ApiError, 413: ApiError },
      },
    },
    async (request, reply) => {
      const sent = await readImageForm(request, 'photo', PHOTO_ERRORS)
      if ('error' in sent) return reply.status(sent.status).send({ ok: false, error: sent.error })
      return update(request, reply, {}, await photos.store(sent.image, 'artists'))
    },
  )

  api.delete(
    '/api/admin/artists/:id/photo',
    {
      config: { access: 'staff', tool: { title: "Retirer la photo d'un artiste" } },
      schema: {
        operationId: 'delete_artist_photo',
        summary: "Removes an artist's photo, which is deleted if no other artist has it, and changes nothing else",
        tags: ['Artists'],
        params: ById,
        response: { 200: ArtistResponse, 404: ApiError },
      },
    },
    async (request, reply) => update(request, reply, {}, null),
  )

  api.delete(
    '/api/admin/artists/:id',
    {
      config: { access: 'staff', tool: { title: 'Supprimer un artiste' } },
      schema: {
        operationId: 'delete_artist',
        summary: 'Deletes an artist, their photo if no other artist has it, and their applications, and takes them out of their collectives and their sets',
        tags: ['Artists'],
        params: ById,
        response: { 200: Ok, 404: ApiError },
      },
    },
    async (request, reply) => {
      const row = await store.delete(request.params.id)
      if (!row) return reply.status(404).send(NO_SUCH_ARTIST)
      // The artist is gone either way.
      await forgetPhoto(photos, request.log, row.photoKey)
      return { ok: true as const }
    },
  )

  api.get(
    '/api/artists/:id',
    {
      config: { tool: { title: "Voir le profil public d'un artiste" } },
      schema: {
        operationId: 'get_public_artist',
        summary: "A public artist's profile, as the public sees it: an artist who isn't public is not found",
        tags: ['Artists'],
        params: ById,
        response: { 200: z.object({ ok: z.literal(true), artist: PublicArtist }), 404: ApiError },
      },
    },
    async (request, reply) => {
      // A private artist is not found, like one that doesn't exist.
      const row = await store.getPublic(request.params.id)
      if (!row) return reply.status(404).send(NO_SUCH_ARTIST)
      return { ok: true as const, artist: publicArtist(row) }
    },
  )

  api.get(
    `${PHOTOS}/:image/:size`,
    publicSizeRoute('photo', { summary: 'One of the sizes of a photo that a public artist has', tags: ['Artists'] }),
    (request, reply) => sendPublicSize(reply, photos, 'photo', request.params, store.getPublicPhoto),
  )
}
