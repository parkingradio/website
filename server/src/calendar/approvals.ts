import { eq, gt, lte } from 'drizzle-orm'
import { violatesConstraint } from '../api/errors.js'
import type { Queryable } from '../db/connection.js'
import { calendarConflictApprovals } from '../db/schema.js'

// The approvals of the calendar's conflicts (see "Approving conflicts" in docs/design/server/calendar.md), by their
// conflicts' ids (see `conflictId` in conflicts.ts). An approval is kept until its conflict ends before a year back,
// even while no conflict has its id, e.g. while its session is cancelled, and deleting its session or its feed deletes
// it, through their foreign keys.

export type Approval = { reason: string; approvedBy: string; approvedAt: Date }

// What approving a conflict saves: its id, its session and its feed, which the approval goes with, and when it ends.
export type NewApproval = Approval & { id: string; sessionId: string; feedId: string; endsAt: Date }

export type ConflictApprovalsStore = {
  // The approvals of the conflicts that end after `since`, a year back, by their conflicts' ids.
  current(since: Date): Promise<Map<string, Approval>>
  // Approves a conflict, or replaces its approval, once the approvals of the conflicts that end at `since`, a year back,
  // or before, are forgotten. Returns false when its session or its feed doesn't exist anymore.
  approve(approval: NewApproval, since: Date): Promise<boolean>
  // Forgets the approval of the conflict `id`, if it has one.
  remove(id: string): Promise<void>
}

export function conflictApprovalsStore(db: Queryable): ConflictApprovalsStore {
  const { id, endsAt } = calendarConflictApprovals
  return {
    async current(since) {
      const rows = await db.select().from(calendarConflictApprovals).where(gt(endsAt, since))
      return new Map(rows.map(({ id, reason, approvedBy, approvedAt }) => [id, { reason, approvedBy, approvedAt }]))
    },

    async approve(approval, since) {
      await db.delete(calendarConflictApprovals).where(lte(endsAt, since))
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
