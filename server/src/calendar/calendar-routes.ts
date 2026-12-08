import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { Day, addDays, dayStart, daysBetween, queryDay, toNotBeforeFrom } from '../api/formats.js'
import { Timestamp, firstIssue, zodRoutes } from '../api/schemas.js'
import { SessionBody, sessionBody } from '../sessions/routes.js'
import type { SessionsStore } from '../sessions/store.js'
import { approvedTimes } from './approvals.js'
import type { ConflictApprovalsStore } from './approvals.js'
import { compareStrings, takesSomeOf, thingOrder } from './conflicts.js'
import type { UnavailabilityThing } from './conflicts.js'
import type { CalendarFeedsStore } from './feeds.js'
import type { CalendarReads } from './reads.js'
import { Feed, feedBody } from './feeds-routes.js'
import { calendarInputs } from './inputs.js'
import { unprotectedSessions } from './protected-time.js'
import { unassignedSessions } from './to-come.js'

// The studio's calendar: its sessions and unavailabilities over a range of days, and what needs settling besides its
// conflicts, which have endpoints of their own (see conflicts-routes.ts, and "The calendar" in
// docs/design/server/calendar.md).

// How many days the calendar, or its conflicts, can be asked for at most.
export const MAX_DAYS = 400

const CalendarQuery = z
  .object({
    from: queryDay('from', 'The first day, in Québec, e.g. "2026-11-01"'),
    to: queryDay('to', `The last day, in Québec, included, e.g. "2026-11-30": at most ${MAX_DAYS} days from \`from\`, both included`),
  })
  .refine(...toNotBeforeFrom)
  .refine(({ from, to }) => daysBetween(from, to) < MAX_DAYS, `The calendar has at most ${MAX_DAYS} days, \`from\` and \`to\` included`)

export const Unavailability = z
  .object({
    feedId: z.string().meta({ description: "The id of the feed it's read from, one of `feeds`" }),
    start: Timestamp,
    end: Timestamp,
    wholeDay: z.boolean().meta({ description: 'Whether it takes whole days' }),
    title: z.string().meta({ description: 'Its title, empty when it has none' }),
  })
  .meta({ id: 'CalendarUnavailability' })

const AvailableStretch = z.object({ start: Timestamp, end: Timestamp }).meta({ id: 'CalendarAvailableStretch' })

// A session that needs settling, as the calendar names it.
const SessionToSettle = z.object({ ...SessionBody.pick({ id: true, title: true }).shape, start: Timestamp, end: Timestamp })
const UnprotectedSession = SessionToSettle.meta({ id: 'CalendarUnprotectedSession' })
const UnassignedSession = SessionToSettle.meta({ id: 'CalendarUnassignedSession' })

const CalendarResponse = z.object({
  ok: z.literal(true),
  today: Day.meta({ description: 'The day the sessions outside protected time and the available time are counted from: today, in Québec' }),
  feeds: z.array(Feed).meta({ description: 'Every feed, in the order they were added, with when each was last read, and why that failed' }),
  sessions: z.array(SessionBody).meta({ description: 'The sessions with a start that take some of the days, whatever their status, by start' }),
  unavailabilities: z.array(Unavailability).meta({ description: 'The unavailabilities that take some of the days, by start, then end' }),
  availability: z.array(AvailableStretch).meta({
    description:
      "The available time that takes some of the days, stretch by stretch, by start: the protected time of the next 365 days, from 00:00 today, without any session that isn't cancelled, or unavailability",
  }),
  unprotectedSessions: z
    .array(UnprotectedSession)
    .meta({ description: 'The sessions outside protected time, of the next 365 days, from today, by start, whatever the days asked for' }),
  unassignedSessions: z.array(UnassignedSession).meta({
    description: "The planned sessions without an assignee that haven't ended, of the next 365 days, from today, by start, whatever the days asked for",
  }),
  undatedSessions: z
    .array(SessionBody)
    .meta({ description: "The sessions without a start that aren't cancelled, the most recently added first, whatever the days asked for" }),
})

export const timesBody = ({ start, end }: { start: Date; end: Date }) => ({ start: start.toISOString(), end: end.toISOString() })
export const unavailabilityBody = ({ feedId, start, end, wholeDay, title }: UnavailabilityThing) => ({ feedId, ...timesBody({ start, end }), wholeDay, title })

const toSettleBody = ({ id, title, start, end }: { id: string; title: string; start: Date; end: Date }) => ({ id, title, ...timesBody({ start, end }) })

type Options = { feeds: CalendarFeedsStore; reads: CalendarReads; sessions: SessionsStore; approvals: ConflictApprovalsStore }

export async function adminCalendarRoutes(app: FastifyInstance, { feeds, reads, sessions, approvals }: Options) {
  const api = zodRoutes(app)
  // The messages of its query's schema are whole sentences, which are sent as they are.
  app.setSchemaErrorFormatter(firstIssue)

  api.get(
    '/api/admin/calendar',
    {
      config: { access: 'team', tool: { title: 'Voir le calendrier' } },
      schema: {
        operationId: 'get_calendar',
        summary:
          "The studio's sessions and unavailabilities over the days from `from` to `to`, both included, in Québec, its available time, and the calendar feeds that unavailabilities and holds are read from, with their status, and, whatever the days, the sessions outside protected time and those without an assignee of the next 365 days, and the sessions without a date: `list_calendar_conflicts` gives its conflicts",
        tags: ['Calendar'],
        querystring: CalendarQuery,
        response: { 200: CalendarResponse },
      },
    },
    async (request) => {
      const { from, to } = request.query
      const range = { from: dayStart(from), to: dayStart(addDays(to, 1)) }
      // The same instant for today and for whether sessions have ended, so that they can't disagree around midnight.
      const now = new Date()
      const [{ today, window, withReads, unavailabilities, holds, given, counted, available }, approved] = await Promise.all([
        calendarInputs({ feeds, reads, sessions }, { now, range }),
        // Only those whose unavailability ends after now can protect what's left of a session.
        approvals.current(now),
      ])
      const inRange = takesSomeOf(range)

      const sessionsInRange = given
        .filter((row) => row.startAt !== null)
        .sort((a, b) => a.startAt!.getTime() - b.startAt!.getTime() || a.createdAt.getTime() - b.createdAt.getTime() || compareStrings(a.id, b.id))
      const undated = given
        .filter((row) => row.startAt === null)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || compareStrings(a.id, b.id))
      const unprotected = unprotectedSessions(counted, holds, { window, now, approved: approvedTimes(approved, unavailabilities) })
      const unassigned = unassignedSessions(counted, { window, now })

      return {
        ok: true as const,
        today,
        feeds: withReads.map(({ feed, read }) => feedBody(feed, read)),
        sessions: sessionsInRange.map(sessionBody),
        unavailabilities: unavailabilities.filter(inRange).sort(thingOrder).map(unavailabilityBody),
        availability: available.filter(inRange).map(timesBody),
        unprotectedSessions: unprotected.map(toSettleBody),
        unassignedSessions: unassigned.map(toSettleBody),
        undatedSessions: undated.map(sessionBody),
      }
    },
  )
}
