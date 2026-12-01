import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { LAST_DAY, YEAR_DAYS, addDays, dayStart, daysBetween, quebecDay, queryDay, yearBack } from '../api/formats.js'
import { ApiError, Timestamp, Total, firstIssue, objectError, zodRoutes } from '../api/schemas.js'
import { Status } from '../sessions/fields.js'
import { SessionBody } from '../sessions/routes.js'
import type { SessionsStore } from '../sessions/store.js'
import type { Approval, ConflictApprovalsStore } from './approvals.js'
import { MAX_DAYS, Unavailability, timesBody, unavailabilityBody } from './calendar-routes.js'
import { conflictId, sessionOf, unavailabilityOf } from './conflicts.js'
import type { Conflict, Thing } from './conflicts.js'
import type { CalendarFeedsStore } from './feeds.js'
import { Feed, feedBody } from './feeds-routes.js'
import { conflictInputs } from './inputs.js'
import type { CalendarReads } from './reads.js'

// The calendar's conflicts, and their approvals (see "Conflicts" and "Approving conflicts" in
// docs/design/server/calendar.md).

const ConflictsQuery = z.object({
  from: queryDay('from', 'The first day, in Québec, e.g. "2026-11-01", or today when it is left out').optional(),
  to: queryDay(
    'to',
    `The last day, in Québec, included, e.g. "2027-10-31": at most ${MAX_DAYS} days from \`from\`, both included, or, when it is left out, ${YEAR_DAYS - 1} days after \`from\`, or ${LAST_DAY} if that is earlier`,
  ).optional(),
  approved: z
    .enum(['true', 'false'], { error: '`approved` must be true or false' })
    .optional()
    .meta({ description: '"true" for only the approved conflicts, "false" for only those that are not: both when it is left out' }),
})

const Thing = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('session'), ...SessionBody.pick({ id: true, title: true }).shape, start: Timestamp, end: Timestamp, status: Status }),
    z.object({ kind: z.literal('unavailability'), ...Unavailability.shape }),
  ])
  .meta({ id: 'CalendarThing' })

const ConflictApproval = z
  .object({
    reason: z.string().meta({ description: 'Why the conflict is expected' }),
    approvedBy: z.string().meta({ description: 'The email of the admin who approved it' }),
    approvedAt: Timestamp.meta({ description: 'When it was approved' }),
  })
  .meta({ id: 'CalendarConflictApproval' })

const ConflictBody = z
  .object({
    id: z.string().meta({
      description:
        "Made from its session's id, whatever its times, and its unavailability's feed, start, end, whole days and title: it stays the same as long as they do, and two conflicts with unavailabilities that are the same have the same id",
    }),
    start: Timestamp.meta({ description: 'When its two things start to overlap' }),
    end: Timestamp.meta({ description: 'When its two things stop overlapping' }),
    things: z.tuple([Thing, Thing]).meta({ description: 'The session and the unavailability that overlap, in their order' }),
    approval: ConflictApproval.nullable().meta({ description: 'Its approval, or null when it is not approved, and needs settling' }),
  })
  .meta({ id: 'CalendarConflict' })

const ConflictsResponse = z.object({
  ok: z.literal(true),
  from: z.string().meta({ description: 'The first day, as it was given, or today' }),
  to: z.string().meta({ description: 'The last day, as it was given, or worked out from `from`' }),
  feeds: z.array(Feed).meta({
    description: 'Every feed, in the order they were added, with when each was last read, and why that failed: conflicts can be missing while a feed is not read, or its last read failed',
  }),
  total: Total,
  conflicts: z.array(ConflictBody).meta({ description: 'By start, then end' }),
})

const REASON_MAX_LENGTH = 500
const Reason = z
  .string({ error: 'The reason must be text' })
  .trim()
  .min(1, 'The reason must not be blank')
  .max(REASON_MAX_LENGTH, `The reason must be at most ${REASON_MAX_LENGTH} characters`)
  .meta({ description: `Why the conflict is expected, e.g. "Le DJ est le locataire du Airbnb": trimmed, then between 1 and ${REASON_MAX_LENGTH} characters` })
const ApprovalBody = z.strictObject({ reason: Reason }, { error: objectError('The approval must be an object with its reason') })

const ConflictResponse = z.object({ ok: z.literal(true), conflict: ConflictBody })

const NO_SUCH_CONFLICT: ApiError = { ok: false, error: 'No such conflict' }
const NOT_READ_YET: ApiError = { ok: false, error: "Some calendar feeds haven't been read yet, so their conflicts aren't known yet" }

function thingBody(thing: Thing): z.infer<typeof Thing> {
  if (thing.kind === 'unavailability') return { kind: thing.kind, ...unavailabilityBody(thing) }
  const { kind, id, title, start, end, status } = thing
  return { kind, id, title, ...timesBody({ start, end }), status }
}

function conflictBody({ start, end, things: [first, second] }: Conflict, id: string, approval: Approval | null): z.infer<typeof ConflictBody> {
  return {
    id,
    ...timesBody({ start, end }),
    things: [thingBody(first), thingBody(second)],
    approval: approval && { ...approval, approvedAt: approval.approvedAt.toISOString() },
  }
}

// Any id, so that one that isn't a conflict's gets a 404.
const ConflictParams = z.object({ id: z.string().meta({ description: "The conflict's id" }) })

type Options = { feeds: CalendarFeedsStore; reads: CalendarReads; sessions: SessionsStore; approvals: ConflictApprovalsStore }

export async function conflictsRoutes(app: FastifyInstance, { feeds, reads, sessions, approvals }: Options) {
  const api = zodRoutes(app)
  // The messages of its schemas are whole sentences, which are sent as they are.
  app.setSchemaErrorFormatter(firstIssue)

  // The conflict the server has with the id `id` at `now`, the first of them, or the error to fail with.
  async function conflictWithId(id: string, now: Date): Promise<{ conflict: Conflict } | { status: 404 | 503; error: ApiError }> {
    const { unread, found } = await conflictInputs({ feeds, reads, sessions }, { now })
    const conflict = found.find((each) => conflictId(each) === id)
    if (conflict) return { conflict }
    return unread ? { status: 503, error: NOT_READ_YET } : { status: 404, error: NO_SUCH_CONFLICT }
  }

  api.get(
    '/api/admin/calendar/conflicts',
    {
      config: { admin: true, tool: { title: 'Voir les conflits du calendrier' } },
      schema: {
        operationId: 'list_calendar_conflicts',
        summary:
          "The calendar's conflicts, sessions that overlap unavailabilities, over the days from `from` to `to`, both included, in Québec, the next 365 days by default, approved or not, or only those that are, or aren't, with every calendar feed and its status. Those that aren't approved need settling",
        tags: ['Calendar'],
        querystring: ConflictsQuery,
        response: { 200: ConflictsResponse, 400: ApiError },
      },
    },
    async (request, reply) => {
      const now = new Date()
      const from = request.query.from ?? quebecDay(now)
      const yearAhead = addDays(from, YEAR_DAYS - 1)
      const to = request.query.to ?? (yearAhead < LAST_DAY ? yearAhead : LAST_DAY)
      if (to < from) {
        const error = request.query.from === undefined ? "`to` can't be before today, which `from` is when it's left out" : "`to` can't be before `from`"
        return reply.status(400).send({ ok: false, error })
      }
      if (daysBetween(from, to) >= MAX_DAYS) {
        return reply.status(400).send({ ok: false, error: `The conflicts can be asked for at most ${MAX_DAYS} days, \`from\` and \`to\` included` })
      }
      const period = { from: dayStart(from), to: dayStart(addDays(to, 1)) }
      const [{ withReads, found }, approved] = await Promise.all([conflictInputs({ feeds, reads, sessions }, { now, period }), approvals.current(yearBack(now))])
      const conflicts = found
        .map((conflict) => {
          const id = conflictId(conflict)
          return conflictBody(conflict, id, approved.get(id) ?? null)
        })
        .filter(({ approval }) => request.query.approved === undefined || (approval !== null) === (request.query.approved === 'true'))
      return { ok: true as const, from, to, feeds: withReads.map(({ feed, read }) => feedBody(feed, read)), total: conflicts.length, conflicts }
    },
  )

  api.put(
    '/api/admin/calendar/conflicts/:id/approval',
    {
      config: { admin: true, tool: { title: 'Approuver un conflit' } },
      schema: {
        operationId: 'update_calendar_conflict_approval',
        summary:
          "Approves a conflict that the admin says is expected, with the reason they give, or replaces its approval: it then no longer needs settling. Changing the session's times keeps the approval while the session still overlaps the unavailability, and forgets it once it doesn't, while changing the unavailability's times or title makes it another conflict, which needs settling",
        tags: ['Calendar'],
        params: ConflictParams,
        body: ApprovalBody,
        response: { 200: ConflictResponse, 400: ApiError, 404: ApiError, 503: ApiError },
      },
    },
    async (request, reply) => {
      const { id } = request.params
      const now = new Date()
      const found = await conflictWithId(id, now)
      if ('error' in found) return reply.status(found.status).send(found.error)
      const { conflict } = found
      const approval = { reason: request.body.reason, approvedBy: request.user!.email, approvedAt: now }
      const unavailability = unavailabilityOf(conflict)
      const saved = await approvals.approve(
        {
          id,
          sessionId: sessionOf(conflict).id,
          feedId: unavailability.feedId,
          unavailabilityStart: unavailability.start,
          unavailabilityEnd: unavailability.end,
          ...approval,
        },
        yearBack(now),
      )
      // Its session or its feed was deleted meanwhile.
      if (!saved) return reply.status(404).send(NO_SUCH_CONFLICT)
      request.log.info({ conflict: id, by: approval.approvedBy }, 'Approved a calendar conflict')
      return { ok: true as const, conflict: conflictBody(conflict, id, approval) }
    },
  )

  api.delete(
    '/api/admin/calendar/conflicts/:id/approval',
    {
      config: { admin: true, tool: { title: 'Désapprouver un conflit' } },
      schema: {
        operationId: 'delete_calendar_conflict_approval',
        summary: "Un-approves a conflict, which then needs settling again, even when it wasn't approved",
        tags: ['Calendar'],
        params: ConflictParams,
        response: { 200: ConflictResponse, 404: ApiError, 503: ApiError },
      },
    },
    async (request, reply) => {
      const { id } = request.params
      const found = await conflictWithId(id, new Date())
      if ('error' in found) return reply.status(found.status).send(found.error)
      await approvals.remove(id)
      request.log.info({ conflict: id, by: request.user!.email }, 'Un-approved a calendar conflict')
      return { ok: true as const, conflict: conflictBody(found.conflict, id, null) }
    },
  )
}
