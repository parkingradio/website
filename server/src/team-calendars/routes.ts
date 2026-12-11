import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { UNAUTHORIZED } from '../team/auth.js'
import { yearBack } from '../api/formats.js'
import { ApiError, zodRoutes } from '../api/schemas.js'
import type { CalendarFeedsStore } from '../calendar/feeds.js'
import { calendarInputs } from '../calendar/inputs.js'
import type { CalendarReads, FeedRead } from '../calendar/reads.js'
import type { SessionsStore } from '../sessions/store.js'
import { availabilityCalendar, mySessionsCalendar, sessionsCalendar, unavailabilitiesCalendar } from './calendars.js'
import type { TeamCalendarsStore } from './store.js'

// The team's calendars, and the token in their links (see docs/design/server/team-calendars.md). The calendars aren't
// part of the API, since they aren't JSON: like /calendar.ics, their routes have no schema, so they aren't in
// openapi.json, nor tools of the MCP server. The token's endpoints are in openapi.json, but aren't tools either, since the
// token is a secret.

// Every response of the calendars, whether they succeed or fail, unexpectedly too, is never kept, since what they give is
// private, and a failure mustn't be kept in its place. In onSend, since the error handler removes the headers set before.
const noStore = async (_request: FastifyRequest, reply: FastifyReply) => {
  reply.header('cache-control', 'no-store')
}

const NOT_A_TEAM_MEMBERS_TOKEN: ApiError = { ok: false, error: "The link's token isn't a team member's" }
const NOT_READ_YET: ApiError = { ok: false, error: "The calendar feeds of unavailabilities haven't all been read yet, with their links, since the server started" }
const FEEDS_NOT_READ_YET: ApiError = { ok: false, error: "The calendar feeds haven't all been read yet, with their links, since the server started" }
// Whether something was read from the feed since the server started, with the link it has (see `CalendarReads.of`).
const isRead = <Feed>(withRead: { feed: Feed; read: FeedRead | undefined }): withRead is { feed: Feed; read: FeedRead } => withRead.read !== undefined

const IcsSubscriptionToken = z
  .object({ ok: z.literal(true), token: z.string().meta({ description: "The token of the links of the team member's calendars" }) })
  .meta({ id: 'IcsSubscriptionToken' })
// What the token's endpoints respond: also 401 when the team member is revoked after their session was checked, since
// their session has then ended.
const TOKEN_RESPONSE = { 200: IcsSubscriptionToken, 401: ApiError }

type Options = {
  store: TeamCalendarsStore
  feeds: CalendarFeedsStore
  reads: CalendarReads
  sessions: Pick<SessionsStore, 'forCalendar'>
  // Where the site is, which the calendars' events link to.
  siteOrigin: string
  // The server's environment, which the calendars' names have outside production.
  environment: string
}

export async function teamCalendarsRoutes(app: FastifyInstance, { store, feeds, reads, sessions, siteOrigin, environment }: Options) {
  // The id of the team member whose token the request's `token` is, or else null, once it's refused, before anything
  // else is read. Its other query parameters are ignored.
  async function authorized(request: FastifyRequest, reply: FastifyReply): Promise<string | null> {
    const { token } = request.query as Record<string, string | string[] | undefined>
    const userId = typeof token === 'string' ? await store.ownerOf(token) : null
    if (userId === null) await reply.code(403).send(NOT_A_TEAM_MEMBERS_TOKEN)
    return userId
  }

  const sendCalendar = (reply: FastifyReply, body: string) => reply.type('text/calendar; charset=utf-8').send(body)

  // The calendar that `calendarOf` makes of the sessions that end after a year back, for the team member whose token it
  // is.
  const sessionsFeed = (calendarOf: typeof sessionsCalendar) => async (request: FastifyRequest, reply: FastifyReply) => {
    const userId = await authorized(request, reply)
    if (userId === null) return reply
    const now = new Date()
    const rows = await store.sessions(yearBack(now))
    return sendCalendar(reply, calendarOf(rows, userId, { siteOrigin, environment, now }))
  }

  app.get('/sessions.ics', { onSend: noStore }, sessionsFeed(sessionsCalendar))

  app.get('/my-sessions.ics', { onSend: noStore }, sessionsFeed(mySessionsCalendar))

  app.get('/unavailabilities.ics', { onSend: noStore }, async (request, reply) => {
    if ((await authorized(request, reply)) === null) return reply
    // What was read from each `unavailabilities` feed is taken once, as GET /api/admin/calendar does, so that whether
    // it was read and what it gives are from the same read. Until a read of each one, with the link it has, has ended
    // since the server started, whether it failed or not, the calendar fails, so that calendar apps keep what they had
    // rather than lose the unavailabilities of the feeds that haven't been read yet. `holds` feeds don't count.
    const withReads = (await feeds.list()).filter(({ kind }) => kind === 'unavailabilities').map((feed) => ({ feed, read: reads.of(feed) }))
    if (!withReads.every(isRead)) return reply.code(503).send(NOT_READ_YET)
    // Only the unavailabilities that end after a year back.
    const now = new Date()
    const since = yearBack(now)
    const kept = withReads.map(({ feed, read }) => ({ feed, read: { ...read, events: read.events.filter(({ end }) => end > since) } }))
    return sendCalendar(reply, unavailabilitiesCalendar(kept, { siteOrigin, environment, now }))
  })

  app.get('/availability.ics', { onSend: noStore }, async (request, reply) => {
    if ((await authorized(request, reply)) === null) return reply
    // The available time from a year back to the end of the year ahead, and every feed with what was read from it, as
    // GET /api/admin/calendar works them out. Without a `holds` feed, there's none, whatever was read. Otherwise, until
    // a read of every feed, of either kind, with the link it has, has ended since the server started, the calendar
    // fails, like /unavailabilities.ics.
    const now = new Date()
    const { withReads, holds, available } = await calendarInputs({ feeds, reads, sessions }, { now, since: yearBack(now) })
    if (holds === null) return sendCalendar(reply, availabilityCalendar([], [], { siteOrigin, environment, now }))
    if (!withReads.every(isRead)) return reply.code(503).send(FEEDS_NOT_READ_YET)
    return sendCalendar(reply, availabilityCalendar(available, withReads, { siteOrigin, environment, now }))
  })

  const api = zodRoutes(app)

  api.get(
    '/api/admin/ics-subscription-token',
    {
      config: { access: 'team', tool: null },
      schema: {
        summary: "The token of the links of the team member's calendars, which they get the first time they ask for it",
        tags: ["The team's calendars"],
        response: TOKEN_RESPONSE,
      },
    },
    async (request, reply) => {
      const token = await store.token(request.user!.id)
      return token === null ? reply.code(401).send(UNAUTHORIZED) : { ok: true as const, token }
    },
  )

  api.post(
    '/api/admin/ics-subscription-token',
    {
      config: { access: 'team', tool: null },
      schema: {
        summary: "Replaces the token of the links of the team member's calendars, which makes the previous links stop working",
        tags: ["The team's calendars"],
        response: TOKEN_RESPONSE,
      },
    },
    async (request, reply) => {
      const token = await store.replace(request.user!.id)
      if (token === null) return reply.code(401).send(UNAUTHORIZED)
      request.log.info({ by: request.user!.email }, "Replaced a team member's ICS subscription token")
      return { ok: true as const, token }
    },
  )
}
