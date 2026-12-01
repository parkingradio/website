import { eq, gt, lte, sql } from 'drizzle-orm'
import { violatesConstraint } from '../api/errors.js'
import type { Queryable } from '../db/connection.js'
import { calendarConflictApprovals, sessions } from '../db/schema.js'

// The approvals of the calendar's conflicts (see "Approving conflicts" in docs/design/server/calendar.md), by their
// conflicts' ids (see `conflictId` in conflicts.ts). An approval is kept until its unavailability ends before a year
// back, even while no conflict has its id, e.g. while its session is cancelled, or until its session's times no longer
// overlap its unavailability (see `forgetApprovalsNoLongerOverlapping`). Deleting its session or its feed deletes it,
// through their foreign keys.

export type Approval = { reason: string; approvedBy: string; approvedAt: Date }

// What approving a conflict saves: its id, its session and its feed, which the approval goes with, and when its
// unavailability starts and ends.
export type NewApproval = Approval & { id: string; sessionId: string; feedId: string; unavailabilityStart: Date; unavailabilityEnd: Date }

export type ConflictApprovalsStore = {
  // The approvals of the unavailabilities that end after `since`, a year back, by their conflicts' ids.
  current(since: Date): Promise<Map<string, Approval>>
  // Approves a conflict, or replaces its approval, once the approvals of the unavailabilities that end at `since`, a year
  // back, or before, are forgotten. Returns false when its session or its feed doesn't exist anymore.
  approve(approval: NewApproval, since: Date): Promise<boolean>
  // Forgets the approval of the conflict `id`, if it has one.
  remove(id: string): Promise<void>
}

export function conflictApprovalsStore(db: Queryable): ConflictApprovalsStore {
  const { id, unavailabilityEnd } = calendarConflictApprovals
  return {
    async current(since) {
      const rows = await db.select().from(calendarConflictApprovals).where(gt(unavailabilityEnd, since))
      return new Map(rows.map(({ id, reason, approvedBy, approvedAt }) => [id, { reason, approvedBy, approvedAt }]))
    },

    async approve(approval, since) {
      await db.delete(calendarConflictApprovals).where(lte(unavailabilityEnd, since))
      const { reason, approvedBy, approvedAt } = approval
      try {
        await db.insert(calendarConflictApprovals).values(approval).onConflictDoUpdate({ target: id, set: { reason, approvedBy, approvedAt } })
        return true
      } catch (error) {
        // The session or the feed was deleted meanwhile.
        const gone = ['calendar_conflict_approvals_session_id_sessions_id_fk', 'calendar_conflict_approvals_feed_id_calendar_feeds_id_fk']
        if (gone.some((constraint) => violatesConstraint(error, constraint))) return false
        throw error
      }
    },

    async remove(conflict) {
      await db.delete(calendarConflictApprovals).where(eq(id, conflict))
    },
  }
}

// Forgets the approvals of the session `sessionId` whose unavailabilities its times no longer overlap, e.g. once it was
// moved, or every one of them once it has no start, as the database has it, e.g. within the transaction that changed it.
export async function forgetApprovalsNoLongerOverlapping(db: Queryable, sessionId: string): Promise<void> {
  const approvals = calendarConflictApprovals
  await db.execute(sql`
    delete from ${approvals} using ${sessions}
    where ${approvals.sessionId} = ${sessionId} and ${sessions.id} = ${approvals.sessionId}
      and (${sessions.startAt} is null
        or not (session_period(${sessions.startAt}, ${sessions.durationMinutes}) && tstzrange(${approvals.unavailabilityStart}, ${approvals.unavailabilityEnd})))`)
}
