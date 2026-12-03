import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { ApiError, ById, Ok, Timestamp, Total, changesTo, objectError, zodRoutes } from '../api/schemas.js'
import type { CalendarFeedsStore, StoredFeed } from './feeds.js'
import { LinkTaken } from './feeds.js'
import { FeedReadError, ReadAborted } from './fetch.js'
import { FeedKind, FeedName, Link } from './fields.js'
import { canAccess } from '../team/roles.js'
import type { CalendarReads, FeedRead, FeedToRead, SuccessfulRead } from './reads.js'

// The calendar feeds that the studio's unavailabilities and holds are read from (see docs/design/server/calendar.md).
// Their links are secrets, which only admins get, from the endpoints that list, add and change feeds, while the others
// give feeds without them (see `FeedStatus`): they're never logged, since requests' bodies never are, and the errors of reading a link are the
// server's own (see fetch.ts), and the MCP server's tools never give them (see mcp/tools.ts).

const Feed = z
  .object({
    id: z.string(),
    name: z.string(),
    kind: FeedKind,
    // Only admins get it: staff, who see the feeds too, get them without it (see `feedStatus`).
    link: z.string().optional().meta({ description: 'Its link, as the server keeps it. Only admins get it' }),
    createdBy: z.string().meta({ description: 'The email of the team member who added it' }),
    createdAt: Timestamp,
    updatedBy: z.string().nullable().meta({ description: 'The email of the team member who last changed it, or null until it is changed' }),
    updatedAt: Timestamp.nullable().meta({ description: 'When it was last changed, or null until it is' }),
    readAt: Timestamp.nullable().meta({ description: 'When it was last read successfully, or null until then' }),
    error: z.string().nullable().meta({ description: 'Why its last read failed, or null when it succeeded, or until it is read' }),
  })
  .meta({ id: 'CalendarFeed' })

// A feed, without its link, as the calendar, its conflicts and reading every feed again give it.
export const FeedStatus = Feed.omit({ link: true }).meta({ id: 'CalendarFeedStatus' })

const FEED_FIELDS = { name: FeedName, kind: FeedKind, link: Link }
const NewFeed = z.strictObject(FEED_FIELDS, { error: objectError('The feed must be an object with its name, kind and link') })
const FeedChanges = changesTo(FEED_FIELDS)

const FeedList = z.object({ ok: z.literal(true), total: Total, feeds: z.array(Feed) })
const FeedStatusList = z.object({ ok: z.literal(true), total: Total, feeds: z.array(FeedStatus) })

const NO_SUCH_FEED: ApiError = { ok: false, error: 'No such feed' }
const SHUTTING_DOWN: ApiError = { ok: false, error: 'The server is shutting down' }

const linkTaken = (feed: Pick<StoredFeed, 'name'> | null): ApiError => ({
  ok: false,
  error: feed ? `The feed "${feed.name}" already has this link` : 'Another feed already has this link',
})

// A feed without its link (see `FeedStatus`), with `read`, what was read from it as it is now, if anything (see
// `CalendarReads.of`).
export function feedStatus(
  { id, name, kind, createdBy, createdAt, updatedBy, updatedAt }: StoredFeed,
  read: FeedRead | undefined,
): z.infer<typeof FeedStatus> {
  return {
    id,
    name,
    kind,
    createdBy,
    createdAt: createdAt.toISOString(),
    updatedBy,
    updatedAt: updatedAt?.toISOString() ?? null,
    readAt: read?.readAt?.toISOString() ?? null,
    error: read?.error ?? null,
  }
}

// A feed, as the endpoints of feeds give it, with its link.
function feedBody(stored: StoredFeed, read: FeedRead | undefined): z.infer<typeof Feed> {
  return { ...feedStatus(stored, read), link: stored.link }
}

type Options = { feeds: CalendarFeedsStore; reads: CalendarReads }

export async function calendarFeedsRoutes(app: FastifyInstance, { feeds, reads }: Options) {
  const api = zodRoutes(app)
  const feed = (stored: StoredFeed) => feedBody(stored, reads.of(stored))

  // Reads the link of a feed that's added or changed, or says why it can't be read.
  async function readFeed(toRead: FeedToRead): Promise<SuccessfulRead | { status: 400 | 503; error: ApiError }> {
    try {
      return await reads.read(toRead)
    } catch (error) {
      if (error instanceof FeedReadError) return { status: error.status, error: { ok: false, error: error.message } }
      if (error instanceof ReadAborted) return { status: 503, error: SHUTTING_DOWN }
      throw error
    }
  }

  api.get(
    '/api/admin/calendar/feeds',
    {
      config: { access: 'staff', tool: { title: 'Voir les calendriers externes' } },
      schema: {
        operationId: 'list_calendar_feeds',
        summary: "Every calendar feed that the studio's unavailabilities and holds are read from, with its kind, in the order they were added",
        tags: ['Calendar'],
        response: { 200: FeedList },
      },
    },
    async (request) => {
      const withLinks = canAccess(request.user!.role, 'admin')
      const listed = (await feeds.list()).map((stored) => (withLinks ? feed(stored) : feedStatus(stored, reads.of(stored))))
      return { ok: true as const, total: listed.length, feeds: listed }
    },
  )

  api.post(
    '/api/admin/calendar/feeds/refresh',
    {
      // It only reads the feeds again, which changes nothing that the team relies on (see "Hints" in
      // docs/design/server/mcp.md).
      config: { access: 'team', tool: { title: 'Relire les calendriers externes', readOnly: true } },
      schema: {
        operationId: 'refresh_calendar_feeds',
        summary: 'Reads every calendar feed now, and gives every feed, without its link, once each read is done or failed',
        tags: ['Calendar'],
        response: { 200: FeedStatusList, 503: ApiError },
      },
    },
    async (_request, reply) => {
      try {
        await reads.refresh()
      } catch (error) {
        if (error instanceof ReadAborted) return reply.status(503).send(SHUTTING_DOWN)
        throw error
      }
      const listed = (await feeds.list()).map((stored) => feedStatus(stored, reads.of(stored)))
      return { ok: true as const, total: listed.length, feeds: listed }
    },
  )

  api.post(
    '/api/admin/calendar/feeds',
    {
      config: { access: 'admin', tool: null },
      schema: {
        summary: 'Adds a calendar feed of unavailabilities or holds, once its link gives a calendar',
        tags: ['Calendar'],
        body: NewFeed,
        response: { 200: z.object({ ok: z.literal(true), feed: Feed }), 400: ApiError, 409: ApiError, 503: ApiError },
      },
    },
    async (request, reply) => {
      const { name, kind, link } = request.body
      const taken = await feeds.withLink(link)
      if (taken) return reply.status(409).send(linkTaken(taken))
      const read = await readFeed({ name, link })
      if ('status' in read) return reply.status(read.status).send(read.error)
      let added: StoredFeed
      try {
        added = await feeds.add({ name, kind, link, createdBy: request.user!.email })
      } catch (error) {
        if (error instanceof LinkTaken) return reply.status(409).send(linkTaken(error.feed))
        throw error
      }
      reads.added(added.id, read)
      request.log.info({ feed: added.id, name, kind, by: added.createdBy }, 'Added a calendar feed')
      return { ok: true as const, feed: feed(added) }
    },
  )

  api.patch(
    '/api/admin/calendar/feeds/:id',
    {
      config: { access: 'admin', tool: null },
      schema: {
        summary: "Changes a calendar feed's name, kind or link, once a new link gives a calendar",
        tags: ['Calendar'],
        // Any id, so that one that isn't a feed's gets a 404.
        params: ById,
        body: FeedChanges,
        response: { 200: z.object({ ok: z.literal(true), feed: Feed }), 400: ApiError, 404: ApiError, 409: ApiError, 503: ApiError },
      },
    },
    async (request, reply) => {
      const changes = request.body
      const current = await feeds.get(request.params.id)
      if (!current) return reply.status(404).send(NO_SUCH_FEED)
      // Only a new link is read, and can be another feed's: the feed's own, e.g. as a webcal link, isn't new.
      const newLink = changes.link !== undefined && changes.link !== current.link ? changes.link : null
      let read: SuccessfulRead | undefined
      if (newLink !== null) {
        const taken = await feeds.withLink(newLink)
        if (taken) return reply.status(409).send(linkTaken(taken))
        const result = await readFeed({ id: current.id, name: changes.name ?? current.name, link: newLink })
        if ('status' in result) return reply.status(result.status).send(result.error)
        read = result
      }
      let updated: StoredFeed | null
      try {
        updated = await feeds.update(current.id, changes, request.user!.email)
      } catch (error) {
        if (error instanceof LinkTaken) return reply.status(409).send(linkTaken(error.feed))
        throw error
      }
      // Removed while its link was read.
      if (!updated) return reply.status(404).send(NO_SUCH_FEED)
      reads.changed(updated.id, updated.link, read)
      request.log.info(
        { feed: updated.id, name: updated.name, kind: updated.kind, newLink: newLink !== null, by: updated.updatedBy },
        'Changed a calendar feed',
      )
      return { ok: true as const, feed: feed(updated) }
    },
  )

  api.delete(
    '/api/admin/calendar/feeds/:id',
    {
      config: { access: 'admin', tool: null },
      schema: {
        summary: 'Removes a calendar feed, and forgets what was read from it',
        tags: ['Calendar'],
        // Any id, so that one that isn't a feed's gets a 404.
        params: ById,
        response: { 200: Ok, 404: ApiError },
      },
    },
    async (request, reply) => {
      const removed = await feeds.remove(request.params.id)
      if (!removed) return reply.status(404).send(NO_SUCH_FEED)
      reads.removed(removed)
      request.log.info({ feed: removed, by: request.user!.email }, 'Removed a calendar feed')
      return { ok: true as const }
    },
  )
}
