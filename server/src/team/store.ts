import { eq, lt, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable } from '../db/connection.js'
import { invites, users } from '../db/schema.js'
import { isUuid } from '../db/uuid.js'
import { generateToken } from '../core/tokens.js'
import { lockSessions } from '../sessions/store.js'

// The team, and the invites that let team members choose their password. Team members are invited from the admin pages,
// or with the create-admin command (see create-admin.ts), which is also how the first team member is created.

export const INVITE_TTL_MS = 24 * 60 * 60 * 1000

export type InviteOutcome =
  // `invitee` is who the invite is for: a new team member, one who hadn't accepted their invite yet, or one who had,
  // whose password it resets.
  | { kind: 'invited'; token: string; invitee: 'new' | 'pending' | 'active' }
  | { kind: 'active' } // only when `active` is 'refuse'

export type StoredTeamMember = {
  id: string
  email: string
  // Whether they've chosen their password, i.e. accepted an invite.
  active: boolean
  // When their latest invite expires, or null if they have none, e.g. once it's accepted, or cleaned up after expiring.
  inviteExpiresAt: Date | null
  invitedBy: string | null
  createdAt: Date
}

export type TeamStore = {
  // Every team member, by email whatever its case.
  list(): Promise<StoredTeamMember[]>
  // Creates an invite to `email` that lasts INVITE_TTL_MS, replacing any earlier invite to that address, and creating the
  // team member if there's none, as invited by `invitedBy` (a team member's email, or null for the create-admin
  // command). A team member who already accepted an invite is refused, unless `active` is 'reinvite': then the invite
  // resets their password once accepted, and their current one keeps working until then.
  invite(email: string, options: { active: 'refuse' | 'reinvite'; invitedBy: string | null }): Promise<InviteOutcome>
  // Deletes a team member, with their invites, and takes them from the sessions they're assigned to, and returns their
  // email. Null if there's no such team member.
  delete(id: string): Promise<{ email: string } | null>
  // The version of the team member's sessions (see `sessionVersion` in db/schema.ts), or null if there's no such team
  // member, e.g. once they were revoked. What requireAuth checks sessions against.
  sessionVersion(id: string): Promise<number | null>
  // The team member's email, and the version of their sessions, or null if there's no such team member. What the tokens
  // for publishing on RA are checked against, which say who changed what they change (see ra-publication/routes.ts).
  emailAndSessionVersion(id: string): Promise<{ email: string; sessionVersion: number } | null>
}

// 'active' once the team member has chosen their password. Until then, 'invited' while their invite lasts, and
// 'expired' after.
export const TeamMemberStatus = z.enum(['active', 'invited', 'expired'])
export type TeamMemberStatus = z.infer<typeof TeamMemberStatus>

// What the admin pages say of a team member, `now`.
export function teamMemberStatus({ active, inviteExpiresAt }: Pick<StoredTeamMember, 'active' | 'inviteExpiresAt'>, now: Date): TeamMemberStatus {
  if (active) return 'active'
  return inviteExpiresAt && inviteExpiresAt > now ? 'invited' : 'expired'
}

export function teamStore(db: Queryable): TeamStore {
  async function emailAndSessionVersion(id: string) {
    if (!isUuid(id)) return null
    const [row] = await db.select({ email: users.email, sessionVersion: users.sessionVersion }).from(users).where(eq(users.id, id))
    return row ?? null
  }

  return {
    async list() {
      // Team members only have more than one invite if two were sent at once, in which case the latest is the one that
      // counts.
      return db
        .select({
          id: users.id,
          email: users.email,
          active: sql<boolean>`${users.passwordHash} is not null`,
          inviteExpiresAt: sql<Date | null>`max(${invites.expiresAt})`.mapWith(invites.expiresAt),
          invitedBy: users.invitedBy,
          createdAt: users.createdAt,
        })
        .from(users)
        .leftJoin(invites, eq(invites.userId, users.id))
        .groupBy(users.id)
        .orderBy(sql`lower(${users.email})`)
    },

    async invite(email, { active, invitedBy }) {
      return db.transaction(async (tx) => {
        const [existing] = await tx
          .select({ id: users.id, passwordHash: users.passwordHash })
          .from(users)
          .where(sql`lower(${users.email}) = lower(${email})`)

        if (existing?.passwordHash && active === 'refuse') return { kind: 'active' as const }

        const userId = existing ? existing.id : (await tx.insert(users).values({ email, invitedBy }).returning({ id: users.id }))[0].id
        if (existing) await tx.delete(invites).where(eq(invites.userId, userId))

        const { token, tokenHash } = generateToken()
        await tx.insert(invites).values({ userId, tokenHash, expiresAt: new Date(Date.now() + INVITE_TTL_MS) })
        await tx.delete(invites).where(lt(invites.expiresAt, new Date())) // garbage collect expired invites

        const invitee = !existing ? 'new' : existing.passwordHash ? 'active' : 'pending'
        return { kind: 'invited' as const, token, invitee }
      })
    },

    async delete(id) {
      if (!isUuid(id)) return null
      // Under the sessions' lock, since it takes them from the sessions they're assigned to (see `lockSessions`).
      return db.transaction(async (tx) => {
        await lockSessions(tx)
        const [row] = await tx.delete(users).where(eq(users.id, id)).returning({ email: users.email })
        return row ?? null
      })
    },

    async sessionVersion(id) {
      return (await emailAndSessionVersion(id))?.sessionVersion ?? null
    },

    emailAndSessionVersion,
  }
}

// Where an invite leads: the page where the team member chooses their password, on the site at `origin`.
export function inviteLink(origin: string, token: string): string {
  return `${origin}/accept-invite?token=${token}`
}

// What the create-admin command does: invites `email` whatever the team member's state, and returns what to tell
// whoever ran it, invite link included. The command gives them the link rather than emailing it, so that it works
// before email is set up, and so that whoever has access to the server can always get back into the admin pages.
export async function createAdmin(store: Pick<TeamStore, 'invite'>, email: string, origin: string): Promise<string> {
  const outcome = await store.invite(email, { active: 'reinvite', invitedBy: null })
  if (outcome.kind !== 'invited') throw new Error(`Unexpected outcome: ${outcome.kind}`)
  const link = inviteLink(origin, outcome.token)
  const what = {
    new: `Created admin ${email}.`,
    pending: `${email} hadn't accepted their invite yet: earlier links no longer work.`,
    active:
      `${email} is already an admin: this link resets their password, which keeps working until then. ` +
      'Resetting it logs them out everywhere.',
  }[outcome.invitee]
  return `${what}\nInvite link, valid for ${INVITE_TTL_MS / 3_600_000} hours and usable once:\n${link}`
}
