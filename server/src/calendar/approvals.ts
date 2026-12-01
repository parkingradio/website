import { and, eq, gt, lte, sql } from 'drizzle-orm'
import { violatesConstraint } from '../api/errors.js'
import type { Queryable } from '../db/connection.js'
import { calendarConflictApprovals, sessions } from '../db/schema.js'
import type { ConflictSubject } from './conflicts.js'

// The approvals of the calendar's conflicts (see "Approving conflicts" in docs/design/server/calendar.md), each kept by
// what its conflict is about (see `ConflictSubject` in conflicts.ts), which conflicts are matched to it by. An approval
// holds while its session overlaps its unavailability: it's only saved while they do (see `approve`), and changing the
// session's times forgets it once they don't (see `forgetApprovalsNoLongerOverlapping`). Otherwise, it stays while its
// conflict isn't there, e.g. while its session is cancelled, until its unavailability ends before a year back, when no
// conflict can have it anymore. Deleting its session or its feed deletes it, through their foreign keys.

export type Approval = { reason: string; approvedBy: string; approvedAt: Date }

export type StoredApproval = ConflictSubject & Approval

export type ConflictApprovalsStore = {
  // The approvals whose unavailabilities end after `since`, a year back.
  current(since: Date): Promise<StoredApproval[]>
  // Approves a conflict, or replaces its approval, while its session still overlaps its unavailability, once the
  // approvals whose unavailabilities end at `since`, a year back, or before, are forgotten. Returns false, saving
  // nothing, when they no longer overlap, or its session or its feed doesn't exist anymore.
  approve(approval: StoredApproval, since: Date): Promise<boolean>
  // Forgets the approval of what `subject` is about, if there's one.
  remove(subject: ConflictSubject): Promise<void>
}

const approvals = calendarConflictApprovals

export function conflictApprovalsStore(db: Queryable): ConflictApprovalsStore {
  return {
    async current(since) {
      // The others can't be any conflict's: the server has the conflicts that end after a year back, and a conflict ends
      // when its unavailability does, or before.
      const rows = await db.select().from(approvals).where(gt(approvals.unavailabilityEnd, since))
      return rows.map(({ sessionId, feedId, unavailabilityStart, unavailabilityEnd, unavailabilityWholeDay, unavailabilityTitle, reason, approvedBy, approvedAt }) => ({
        sessionId,
        unavailability: { feedId, start: unavailabilityStart, end: unavailabilityEnd, wholeDay: unavailabilityWholeDay, title: unavailabilityTitle },
        reason,
        approvedBy,
        approvedAt,
      }))
    },

    async approve({ sessionId, unavailability: { feedId, start, end, wholeDay, title }, reason, approvedBy, approvedAt }, since) {
      await db.delete(approvals).where(lte(approvals.unavailabilityEnd, since))
      const [from, to] = [start.toISOString(), end.toISOString()]
      try {
        // Only while the session overlaps the unavailability. Locking the session's row waits for a change to it under
        // way, after which its times are those saved, and has a change that comes later wait for this one, after which it
        // forgets the approval if they no longer overlap (see `forgetApprovalsNoLongerOverlapping`).
        const saved = await db.execute(sql`
          insert into ${approvals} (session_id, feed_id, unavailability_start, unavailability_end, unavailability_whole_day,
            unavailability_title, reason, approved_by, approved_at)
          select ${sessions.id}, ${feedId}::uuid, ${from}::timestamptz, ${to}::timestamptz, ${wholeDay}::boolean, ${title}::text,
            ${reason}::text, ${approvedBy}::text, ${approvedAt.toISOString()}::timestamptz
          from ${sessions}
          where ${sessions.id} = ${sessionId}
            and session_period(${sessions.startAt}, ${sessions.durationMinutes}) && tstzrange(${from}::timestamptz, ${to}::timestamptz)
          for share
          on conflict (session_id, feed_id, unavailability_start, unavailability_end, unavailability_whole_day, unavailability_title)
          do update set reason = excluded.reason, approved_by = excluded.approved_by, approved_at = excluded.approved_at`)
        return saved.rowCount === 1
      } catch (error) {
        // The feed was removed meanwhile.
        if (violatesConstraint(error, 'calendar_conflict_approvals_feed_id_calendar_feeds_id_fk')) return false
        throw error
      }
    },

    async remove({ sessionId, unavailability: { feedId, start, end, wholeDay, title } }) {
      await db
        .delete(approvals)
        .where(
          and(
            eq(approvals.sessionId, sessionId),
            eq(approvals.feedId, feedId),
            eq(approvals.unavailabilityStart, start),
            eq(approvals.unavailabilityEnd, end),
            eq(approvals.unavailabilityWholeDay, wholeDay),
            eq(approvals.unavailabilityTitle, title),
          ),
        )
    },
  }
}

// Forgets the approvals of the session `sessionId` whose unavailabilities its times no longer overlap, e.g. once it was
// moved, or every one of them once it has no start, as the database has it, e.g. within the transaction that changed it.
export async function forgetApprovalsNoLongerOverlapping(db: Queryable, sessionId: string): Promise<void> {
  await db.execute(sql`
    delete from ${approvals} using ${sessions}
    where ${approvals.sessionId} = ${sessionId} and ${sessions.id} = ${approvals.sessionId}
      and (${sessions.startAt} is null
        or not (session_period(${sessions.startAt}, ${sessions.durationMinutes}) && tstzrange(${approvals.unavailabilityStart}, ${approvals.unavailabilityEnd})))`)
}
