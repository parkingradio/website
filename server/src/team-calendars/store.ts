import { eq, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { TOKEN_FORMAT, randomToken } from '../core/tokens.js'
import type { Queryable } from '../db/connection.js'
import { users } from '../db/schema.js'
import { isUuid } from '../db/uuid.js'
import { endsAfter, sessionsWhere } from '../sessions/store.js'
import type { StoredSession } from '../sessions/store.js'

// The tokens of the team's calendars, and the sessions of their calendars of sessions (see
// docs/design/server/team-calendars.md). Each team member's token is in their row, so that revoking them, which deletes
// it, makes their links stop working.

export type TeamCalendarsStore = {
  // The team member's token, which they get the first time it's asked for, or null when there's no such team member,
  // e.g. once they're revoked.
  token(userId: string): Promise<string | null>
  // Replaces the team member's token, and returns the new one, or null when there's no such team member.
  replace(userId: string): Promise<string | null>
  // The id of the team member whose token `token` is, or null when it's no team member's.
  ownerOf(token: string): Promise<string | null>
  // The sessions with a start that end after `since`, whatever their status, announced or not, in any order.
  sessions(since: Date): Promise<StoredSession[]>
}

export function teamCalendarsStore(db: Queryable): TeamCalendarsStore {
  // Sets the team member's token to `value`, and returns it as it is then.
  async function setToken(userId: string, value: SQL | string): Promise<string | null> {
    if (!isUuid(userId)) return null
    const [row] = await db.update(users).set({ icsSubscriptionToken: value }).where(eq(users.id, userId)).returning({ token: users.icsSubscriptionToken })
    return row?.token ?? null
  }

  return {
    // In a single statement, so that two requests at once, e.g. from two tabs, both give the token that one of them keeps.
    token: (userId) => setToken(userId, sql`coalesce(${users.icsSubscriptionToken}, ${randomToken()})`),

    replace: (userId) => setToken(userId, randomToken()),

    async ownerOf(token) {
      if (!TOKEN_FORMAT.test(token)) return null
      const [row] = await db.select({ id: users.id }).from(users).where(eq(users.icsSubscriptionToken, token))
      return row?.id ?? null
    },

    sessions: (since) => sessionsWhere(db, endsAfter(since)),
  }
}
