import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { ApiError, Ok, Timestamp, Total, zodRoutes } from '../api/schemas.js'
import { TeamMemberStatus, inviteLink, teamMemberStatus } from './store.js'
import type { StoredTeamMember, TeamStore } from './store.js'
import type { SendEmail } from '../core/email.js'
import { EMAIL_MAX_LENGTH, isEmailAddress } from '../artists/profile.js'
import { FORBIDDEN, Role } from './roles.js'

// The team endpoints of team members: list them, invite them, and revoke them. Logging in is in team/auth-routes.ts.

const TeamMember = z
  .object({
    id: z.string(),
    email: z.string(),
    // Which they have once they accept their invite.
    role: Role,
    status: TeamMemberStatus,
    // While they're invited.
    inviteExpiresAt: Timestamp.nullable(),
    // The email of the team member who invited them. Null when they were created with the create-admin command, or
    // before that was known.
    invitedBy: z.string().nullable(),
    // When they were invited.
    createdAt: Timestamp,
    // Whether this is the team member who asked.
    you: z.boolean(),
  })
  .meta({ id: 'TeamMember' })

const NO_SUCH_TEAM_MEMBER: z.infer<typeof ApiError> = { ok: false, error: 'No such team member' }
// When the team member who asks to revoke someone, or to change a role, is no longer an admin, e.g. since another admin
// changed their role at the same time.
const NOT_AN_ADMIN: z.infer<typeof ApiError> = { ok: false, error: FORBIDDEN.admin! }

// Whether the team member a request is about is the one who sends it. Ids are UUIDs, which the database matches whatever
// their case, and are lowercase in sessions.
const isYou = (request: FastifyRequest<{ Params: { id: string } }>) => request.params.id.toLowerCase() === request.user!.id

// Who to invite: an email address like an artist's (see artists/profile.ts), trimmed. Whatever's wrong with it gets the
// same single error, which doesn't repeat it.
const NOT_AN_EMAIL_ADDRESS = 'Not an email address'
const InviteEmail = z
  .string()
  .trim()
  .max(EMAIL_MAX_LENGTH, { error: NOT_AN_EMAIL_ADDRESS, abort: true })
  .refine(isEmailAddress, NOT_AN_EMAIL_ADDRESS)
  .meta({ description: `An email address, which is trimmed, up to ${EMAIL_MAX_LENGTH} characters` })

// A team member, as the admin pages show them to `you`, the team member who asked, `now`.
function teamMember(stored: StoredTeamMember, you: string, now: Date): z.infer<typeof TeamMember> {
  const status = teamMemberStatus(stored, now)
  return {
    id: stored.id,
    email: stored.email,
    role: stored.role,
    status,
    inviteExpiresAt: status === 'invited' ? stored.inviteExpiresAt!.toISOString() : null,
    invitedBy: stored.invitedBy,
    createdAt: stored.createdAt.toISOString(),
    you: stored.id === you,
  }
}

type TeamOptions = {
  store: TeamStore
  // Null when the server can't send emails, e.g. in development, where MAIL_DOMAIN isn't set.
  sendEmail: SendEmail | null
  // Where the site that invites link to is.
  origin: string
}

export async function teamRoutes(app: FastifyInstance, { store, sendEmail, origin }: TeamOptions) {
  const api = zodRoutes(app)

  api.get(
    '/api/admin/team-members',
    {
      // A tool, unlike the team's other routes, since it gives no access: apps need team members' ids to assign
      // sessions.
      config: { access: 'team', tool: { title: "Voir l'équipe" } },
      schema: {
        operationId: 'list_team_members',
        summary: 'Every team member, with their id, and whether they accepted their invite, which they need to be assigned sessions',
        tags: ['The team'],
        response: { 200: z.object({ ok: z.literal(true), total: Total, teamMembers: z.array(TeamMember) }) },
      },
    },
    async (request) => {
      const now = new Date()
      const teamMembers = (await store.list()).map((stored) => teamMember(stored, request.user!.id, now))
      return { ok: true as const, total: teamMembers.length, teamMembers }
    },
  )

  api.delete(
    '/api/admin/team-members/:id',
    {
      config: { access: 'admin', tool: null },
      schema: {
        summary: 'Revokes a team member, or cancels their invite',
        tags: ['The team'],
        // Any id, so that one that isn't a team member's gets a 404.
        params: z.object({ id: z.string() }),
        // 403 too when the team member who asks is no longer an admin (see `NOT_AN_ADMIN`).
        response: { 200: Ok, 403: ApiError, 404: ApiError, 409: ApiError },
      },
    },
    async (request, reply) => {
      // There's always an admin left this way, the one who asks, whom the store checks is still one (see `stillAdmin`).
      if (isYou(request)) return reply.status(409).send({ ok: false, error: "You can't revoke yourself" })
      const revoked = await store.delete(request.params.id, request.user!.id)
      if (revoked === 'forbidden') return reply.status(403).send(NOT_AN_ADMIN)
      if (!revoked) return reply.status(404).send(NO_SUCH_TEAM_MEMBER)
      // Nothing else keeps track of it once the team member is gone.
      request.log.info({ teamMember: revoked.email, by: request.user!.email }, 'Revoked a team member')
      return { ok: true as const }
    },
  )

  api.put(
    '/api/admin/team-members/:id/role',
    {
      config: { access: 'admin', tool: null },
      schema: {
        summary: "Changes a team member's role, which takes effect right away, and ends their connections that have a scope it can't grant",
        tags: ['The team'],
        // Any id, so that one that isn't a team member's gets a 404.
        params: z.object({ id: z.string() }),
        body: z.object({ role: Role }),
        response: { 200: z.object({ ok: z.literal(true), teamMember: TeamMember }), 403: ApiError, 404: ApiError, 409: ApiError },
      },
    },
    async (request, reply) => {
      // There's always an admin left this way, the one who asks, whom the store checks is still one (see `stillAdmin`).
      if (isYou(request)) return reply.status(409).send({ ok: false, error: "You can't change your own role" })
      const changed = await store.changeRole(request.params.id, request.body.role, request.user!.id)
      if (changed === 'forbidden') return reply.status(403).send(NOT_AN_ADMIN)
      if (!changed) return reply.status(404).send(NO_SUCH_TEAM_MEMBER)
      request.log.info({ teamMember: changed.email, role: changed.role, by: request.user!.email }, "Changed a team member's role")
      return { ok: true as const, teamMember: teamMember(changed, request.user!.id, new Date()) }
    },
  )

  api.post(
    '/api/admin/invite',
    {
      config: { access: 'admin', tool: null },
      schema: {
        summary: 'Invites someone to the team by email',
        tags: ['The team'],
        body: z.object({ email: InviteEmail, role: Role }),
        // 500 when the server can't send emails.
        response: { 200: Ok, 409: ApiError, 500: ApiError },
      },
    },
    async (request, reply) => {
      const { email, role } = request.body
      // Checked first, since inviting replaces the earlier invite, e.g. one the create-admin command printed.
      if (!sendEmail) {
        return reply.status(500).send({ ok: false, error: 'Server is not configured to send email' })
      }

      const outcome = await store.invite(email, { active: 'refuse', invitedBy: request.user!.email, role })
      if (outcome.kind === 'active') {
        return reply.status(409).send({ ok: false, error: 'This email address is already that of a team member who accepted their invite' })
      }

      try {
        await sendEmail({
          to: [email],
          subject: 'Parking Radio - team invite',
          text: `You've been invited to join Parking Radio's team. Set your password to activate your account: ${inviteLink(origin, outcome.token)}`,
        })
      } catch (error) {
        // An EmailNotSent, which leaves the addresses out.
        request.log.error({ err: error }, 'Failed to email a team invite')
      }

      return { ok: true as const }
    },
  )
}
