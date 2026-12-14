import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { errorMessage } from '../api/errors.js'
import { ApiError, Credential, Ok, Timestamp, zodRoutes } from '../api/schemas.js'
import { YOUTUBE_VIDEO_ID } from '../sessions/links.js'
import type { YouTubeCredentials, YouTubeCredentialsStore } from './credentials.js'
import type { VideoRead, VideoReads } from './reads.js'
import { API_KEY, NOT_AN_API_KEY, YouTubeKeyRefused } from './youtube.js'
import type { Channel, Live, YouTube } from './youtube.js'

// The YouTube channel's lives, and the credentials they're read with (see docs/design/server/video.md).

const VideoId = z.string().regex(YOUTUBE_VIDEO_ID).meta({ description: "The video's id on YouTube" })
const VideoTitle = z.string().meta({ description: "The video's title on YouTube" })

const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/
const CredentialsRequest = z.object({
  channelId: z
    .string()
    .trim()
    .regex(CHANNEL_ID, "Not a YouTube channel's id, which is UC then 22 letters, digits, - or _")
    .meta({ description: "The channel's id, trimmed: UC then 22 letters, digits, - or _" }),
  apiKey: Credential.regex(API_KEY, NOT_AN_API_KEY).meta({ description: `The API key, only letters, digits, - or _. ${Credential.description}` }),
})

// The channel's live, as the team endpoints and `GET /api/on-air` give it.
export const LiveVideo = z
  .object({ id: VideoId, title: VideoTitle, startedAt: Timestamp.meta({ description: 'When YouTube says it started' }) })
  .meta({ id: 'LiveVideo' })

export function liveVideo(live: Live | null): z.infer<typeof LiveVideo> | null {
  return live && { ...live, startedAt: live.startedAt.toISOString() }
}

const ReadError = z.string().nullable().meta({ description: 'Why the last read of YouTube failed, or null' })

// What `GET` and `PUT /api/admin/video/credentials` respond. The key is never sent back.
const VideoCredentials = z
  .object({
    ok: z.literal(true),
    credentials: z
      .object({
        channelId: z.string(),
        handle: z
          .string()
          .nullable()
          .meta({ description: "The channel's handle, e.g. @parkingdotradio, as it was when the credentials were saved, or null when it has none, or isn't known since they were saved before handles were read" }),
        updatedBy: z.string(),
        updatedAt: Timestamp,
        error: ReadError,
      })
      .nullable(),
  })
  .meta({ id: 'VideoCredentials' })
type VideoCredentials = z.infer<typeof VideoCredentials>

// What `GET /api/admin/video/live` responds.
const VideoLive = z
  .object({
    ok: z.literal(true),
    credentialsEntered: z.boolean().meta({ description: 'Whether the YouTube credentials have been entered. Until they are, no live is detected' }),
    live: LiveVideo.nullable().meta({
      description: 'The live, or null when none is detected, e.g. while no read has succeeded, or once one has failed 5 minutes or more after the last that did',
    }),
    scheduled: z
      .array(
        z.object({
          id: VideoId,
          title: VideoTitle,
          scheduledStart: Timestamp.meta({ description: 'When it is scheduled to start, as entered on YouTube, which it can start well after' }),
        }),
      )
      .meta({ description: 'The scheduled lives, the soonest first' }),
    error: ReadError,
  })
  .meta({ id: 'VideoLive' })

// What the video's endpoints respond until the credentials are loaded.
export const NOT_LOADED: ApiError = { ok: false, error: 'The YouTube credentials cannot be loaded right now' }

type VideoOptions = {
  youtube: YouTube
  credentials: YouTubeCredentialsStore
  reads: VideoReads
}

function credentialsResponse(read: VideoRead | null): VideoCredentials {
  return {
    ok: true,
    credentials: read && {
      channelId: read.credentials.channelId,
      handle: read.credentials.handle,
      updatedBy: read.credentials.updatedBy,
      updatedAt: read.credentials.updatedAt.toISOString(),
      error: read.error,
    },
  }
}

export async function videoRoutes(app: FastifyInstance, { youtube, credentials: store, reads }: VideoOptions) {
  // The key is a value of the query that saves it, which the app's error handler keeps out of the logs and responses (see
  // `useApiErrors`).
  const api = zodRoutes(app)

  api.get(
    '/api/admin/video/credentials',
    {
      config: { access: 'admin', tool: { title: 'Voir la connexion YouTube' } },
      schema: {
        operationId: 'get_youtube_credentials',
        summary: 'The YouTube channel the site reads its lives from, and why the last read failed, if it did',
        tags: ['Video'],
        response: { 200: VideoCredentials, 503: ApiError },
      },
    },
    async (_, reply) => {
      const read = await reads.current()
      if (read === undefined) return reply.status(503).send(NOT_LOADED)
      return credentialsResponse(read)
    },
  )

  api.get(
    '/api/admin/video/live',
    {
      config: { access: 'staff', tool: { title: 'Voir le direct YouTube' } },
      schema: {
        operationId: 'get_youtube_live',
        summary: 'Whether the YouTube channel is live, with which video and since when, its scheduled lives, and why the last read failed, if it did',
        tags: ['Video'],
        response: { 200: VideoLive, 503: ApiError },
      },
    },
    async (_, reply) => {
      const read = await reads.current()
      if (read === undefined) return reply.status(503).send(NOT_LOADED)
      return {
        ok: true as const,
        credentialsEntered: read !== null,
        live: liveVideo(read?.live ?? null),
        scheduled: (read?.scheduled ?? []).map((live) => ({ ...live, scheduledStart: live.scheduledStart.toISOString() })),
        error: read?.error ?? null,
      }
    },
  )

  // The channel, once YouTube accepts the key and finds it, or the error to respond with.
  async function checked({ channelId, apiKey }: z.infer<typeof CredentialsRequest>): Promise<Channel | { status: 400 | 503; error: string }> {
    try {
      const channel = await youtube.channel(apiKey, channelId)
      return channel ?? { status: 400, error: 'YouTube finds no such channel' }
    } catch (error) {
      if (error instanceof YouTubeKeyRefused) return { status: 400, error: error.message }
      app.log.error(error, 'Failed to check YouTube credentials')
      return { status: 503, error: `The credentials cannot be checked with YouTube: ${errorMessage(error)}` }
    }
  }

  api.post(
    '/api/admin/video/credentials/check',
    {
      config: { access: 'admin', tool: null },
      schema: {
        summary: 'Whether YouTube accepts a key and finds a channel, without saving them',
        tags: ['Video'],
        body: CredentialsRequest,
        response: { 200: Ok, 400: ApiError, 503: ApiError },
      },
    },
    async (request, reply) => {
      const channel = await checked(request.body)
      if ('error' in channel) return reply.status(channel.status).send({ ok: false, error: channel.error })
      return { ok: true as const }
    },
  )

  api.put(
    '/api/admin/video/credentials',
    {
      config: { access: 'admin', tool: null },
      schema: {
        summary: 'Entering the YouTube channel and the key it is read with',
        tags: ['Video'],
        body: CredentialsRequest,
        response: { 200: VideoCredentials, 400: ApiError, 503: ApiError },
      },
    },
    async (request, reply) => {
      // They're checked again, even if they were just checked, so that a typo can't keep lives from being detected.
      const channel = await checked(request.body)
      if ('error' in channel) return reply.status(channel.status).send({ ok: false, error: channel.error })

      const saved: YouTubeCredentials = { ...request.body, ...channel, updatedBy: request.user!.email, updatedAt: new Date() }
      await store.save(saved)
      request.log.info({ channelId: saved.channelId, handle: saved.handle, by: saved.updatedBy }, 'Changed the YouTube credentials')
      return credentialsResponse(await reads.entered(saved))
    },
  )
}
