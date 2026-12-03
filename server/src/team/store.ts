import { eq, lt, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable } from '../db/connection.js'
import { invites, users } from '../db/schema.js'
import { isUuid } from '../db/uuid.js'
import { generateToken } from '../core/tokens.js'
import { lockSessions } from '../sessions/store.js'
import { endConnectionsBeyond } from '../oauth/store.js'
import type { Role } from './roles.js'

// The team, and the invites that let team members choose their password. Team members are invited from the admin pages,
// or with the create-admin command (see create-admin.ts), which is also how the first team member is created.

export const INVITE_TTL_MS = 24 * 60 * 60 * 1000

export type InviteOutcome =
  // `invitee` is who the invite is for: a new team member, one who hadn't accepted their invite yet, or one who had,
  // whose password it resets, and `role` the role they have then.
  | { kind: 'invited'; token: string; invitee: 'new' | 'pending' | 'active'; role: Role }
  | { kind: 'active' } // only when `active` is 'refuse'

export type StoredTeamMember = {
  id: string
  email: string
  role: Role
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
  // team member if there's none, with `role`, as invited by `invitedBy` (a team member's email, or null for the
  // create-admin command). A team member who already accepted an invite is refused, unless `active` is 'reinvite': then
  // the invite resets their password once accepted, and their current one keeps working until then. A team member who
  // hasn't accepted their invite gets `role`, unless `active` is 'reinvite', which keeps the role of everyone on the team
  // (see createAdmin).
  invite(email: string, options: { active: 'refuse' | 'reinvite'; invitedBy: string | null; role: Role }): Promise<InviteOutcome>
  // Deletes a team member, with their invites, and takes them from the sessions they're assigned to, and returns their
  // email, as the team member `by` asks, as long as they're still an admin, or else returns 'forbidden'. Null if there's
  // no such team member.
  delete(id: string, by: string): Promise<{ email: string } | 'forbidden' | null>
  // Gives a team member `role`, and ends their connections, and the codes they were given, that have a scope it can't
  // grant, as the team member `by` asks, as long as they're still an admin, or else returns 'forbidden'. Returns the
  // team member as they are then, or null if there's no such team member.
  changeRole(id: string, role: Role, by: string): Promise<StoredTeamMember | 'forbidden' | null>
  // The version of the team member's sessions (see `sessionVersion` in db/schema.ts), and their role, as they are now, or
  // null if there's no such team member, e.g. once they were revoked. What requireAuth checks sessions against.
  sessionVersionAndRole(id: string): Promise<{ sessionVersion: number; role: Role } | null>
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
  // The team member `id`'s email, the version of their sessions and their role, or null if there's no such team member.
  async function byId(tx: Queryable, id: string) {
    if (!isUuid(id)) return null
    const [row] = await tx.select({ email: users.email, sessionVersion: users.sessionVersion, role: users.role }).from(users).where(eq(users.id, id))
    return row ?? null
  }

  // The team members of `where`, or all of them, by email whatever its case.
  function members(tx: Queryable, where?: SQL) {
    // Team members only have more than one invite if two were sent at once, in which case the latest is the one that
    // counts.
    return tx
      .select({
        id: users.id,
        email: users.email,
        role: users.role,
        active: sql<boolean>`${users.passwordHash} is not null`,
        inviteExpiresAt: sql<Date | null>`max(${invites.expiresAt})`.mapWith(invites.expiresAt),
        invitedBy: users.invitedBy,
        createdAt: users.createdAt,
      })
      .from(users)
      .leftJoin(invites, eq(invites.userId, users.id))
      .where(where)
      .groupBy(users.id)
      .orderBy(sql`lower(${users.email})`)
  }

  // Whether the team member `id` is still an admin, in a transaction that holds the sessions' lock, which role changes
  // and revoking take, so that it stays so until it ends: two admins who demote or revoke each other at the same time
  // can't leave the team without one (see "Roles" in docs/design/server/team.md).
  async function stillAdmin(tx: Queryable, id: string) {
    return (await byId(tx, id))?.role === 'admin'
  }

  return {
    async list() {
      return members(db)
    },

    async invite(email, { active, invitedBy, role }) {
      return db.transaction(async (tx) => {
        const [existing] = await tx
          .select({ id: users.id, passwordHash: users.passwordHash, role: users.role })
          .from(users)
          .where(sql`lower(${users.email}) = lower(${email})`)

        if (existing?.passwordHash && active === 'refuse') return { kind: 'active' as const }

        const userId = existing ? existing.id : (await tx.insert(users).values({ email, invitedBy, role }).returning({ id: users.id }))[0].id
        if (existing) await tx.delete(invites).where(eq(invites.userId, userId))
        const keepsRole = existing && active === 'reinvite'
        if (existing && !keepsRole) await tx.update(users).set({ role }).where(eq(users.id, userId))

        const { token, tokenHash } = generateToken()
        await tx.insert(invites).values({ userId, tokenHash, expiresAt: new Date(Date.now() + INVITE_TTL_MS) })
        await tx.delete(invites).where(lt(invites.expiresAt, new Date())) // garbage collect expired invites

        const invitee = !existing ? 'new' : existing.passwordHash ? 'active' : 'pending'
        return { kind: 'invited' as const, token, invitee, role: keepsRole ? existing.role : role }
      })
    },

    async delete(id, by) {
      // Under the sessions' lock, since it takes them from the sessions they're assigned to (see `lockSessions`), which
      // role changes take too (see `stillAdmin`).
      return db.transaction(async (tx) => {
        await lockSessions(tx)
        if (!(await stillAdmin(tx, by))) return 'forbidden' as const
        if (!isUuid(id)) return null
        const [row] = await tx.delete(users).where(eq(users.id, id)).returning({ email: users.email })
        return row ?? null
      })
    },

    async changeRole(id, role, by) {
      return db.transaction(async (tx) => {
        await lockSessions(tx)
        if (!(await stillAdmin(tx, by))) return 'forbidden' as const
        if (!isUuid(id)) return null
        const changed = await tx.update(users).set({ role }).where(eq(users.id, id)).returning({ id: users.id })
        if (changed.length === 0) return null
        await endConnectionsBeyond(tx, id, role)
        return (await members(tx, eq(users.id, id)))[0]
      })
    },

    async sessionVersionAndRole(id) {
      const row = await byId(db, id)
      return row && { sessionVersion: row.sessionVersion, role: row.role }
    },

    async emailAndSessionVersion(id) {
      const row = await byId(db, id)
      return row && { email: row.email, sessionVersion: row.sessionVersion }
    },
  }
}

// Where an invite leads: the page where the team member chooses their password, on the site at `origin`.
export function inviteLink(origin: string, token: string): string {
  return `${origin}/accept-invite?token=${token}`
}

// A role, as the create-admin command says it, e.g. "already on the team, as an admin".
const A_ROLE: Record<Role, string> = { admin: 'an admin', staff: 'staff', resident: 'a resident' }

// What the create-admin command does: invites `email` as an admin, or invites again a team member who's already on the
// team, whatever their state, keeping their role, and returns what to tell whoever ran it, invite link included. The
// command gives them the link rather than emailing it, so that it works before email is set up, and so that whoever
// has access to the server can always get back into the admin pages. It's also how a team member who forgot their
// password gets a new one, so it never changes anyone's role.
export async function createAdmin(store: Pick<TeamStore, 'invite'>, email: string, origin: string): Promise<string> {
  const outcome = await store.invite(email, { active: 'reinvite', invitedBy: null, role: 'admin' })
  if (outcome.kind !== 'invited') throw new Error(`Unexpected outcome: ${outcome.kind}`)
  const link = inviteLink(origin, outcome.token)
  const what = {
    new: `Created admin ${email}.`,
    pending: `${email} hadn't accepted their invite yet: earlier links no longer work. They stay ${A_ROLE[outcome.role]}.`,
    active:
      `${email} is already on the team, as ${A_ROLE[outcome.role]}: this link resets their password, which keeps working ` +
      'until then. Resetting it logs them out everywhere, and doesn\'t change their role.',
  }[outcome.invitee]
  return `${what}\nInvite link, valid for ${INVITE_TTL_MS / 3_600_000} hours and usable once:\n${link}`
}
