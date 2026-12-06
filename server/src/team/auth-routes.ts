import { randomBytes } from 'node:crypto'
import { and, eq, gt, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import rateLimit from '@fastify/rate-limit'
import type { RateLimitOptions } from '@fastify/rate-limit'
import { z } from 'zod'
import { ApiError, Ok, zodRoutes } from '../api/schemas.js'
import type { Queryable } from '../db/connection.js'
import { users, invites } from '../db/schema.js'
import { hashPassword, verifyPassword, setSessionCookie, clearSessionCookie } from './auth.js'
import { hashToken } from '../core/tokens.js'
import { endConnections } from '../oauth/store.js'
import { clientAddress } from '../api/client-address.js'
import { checkTurnstile } from '../api/turnstile.js'
import type { TurnstileVerifier } from '../api/turnstile.js'
import { Role } from './roles.js'

// Logging in and out, and choosing a password from an invite. The team itself is seen and invited through
// team/routes.ts.

const MIN_PASSWORD_LENGTH = 8

// Throttle password guessing: each client gets this many login attempts per window.
export const LOGIN_ATTEMPTS_PER_WINDOW = 10
const LOGIN_WINDOW = '15 minutes'

const TURNSTILE_REFUSED = { ok: false as const, error: 'The anti-bot check failed, try again' }
const TURNSTILE_UNAVAILABLE = { ok: false as const, error: "The anti-bot check couldn't be done, try again in a few minutes" }

// What a password is checked against when there's none to check it against: no team member has the email, or they
// haven't chosen their password yet. That way, logging in takes as long either way, so how long a 401 takes doesn't
// tell which emails are the team's. Made by hashPassword, so that checking it takes as long as checking a team
// member's. No password matches it, and it's never taken as a match anyway.
const dummyHash = hashPassword(randomBytes(32).toString('hex'))

// The logged-in team member, with their role as it is now.
const LoggedIn = z.object({ ok: z.literal(true), id: z.string(), email: z.string(), role: Role }).meta({ id: 'LoggedIn' })
// When looking an invite up or accepting it fails: with whether it's because the invite can't be used.
const InviteError = ApiError.extend({ invalidInvite: z.literal(true).optional() }).meta({ id: 'InviteError' })
const INVALID_INVITE = { ok: false as const, error: 'Invalid or expired invite link', invalidInvite: true as const }

// Which invite `token` is, as long as it can be used: none once it's accepted, replaced by a newer invite, or cancelled
// by revoking its team member, which all delete it, or once it has expired. Looking an invite up and accepting it both go
// by this, so that they agree (see "Invites" in docs/design/server/team.md).
function usableInvite(token: string): SQL {
  return and(eq(invites.tokenHash, hashToken(token)), gt(invites.expiresAt, new Date()))!
}

export async function authRoutes(app: FastifyInstance, { db, verifyTurnstile }: { db: Queryable; verifyTurnstile: TurnstileVerifier }) {
  const api = zodRoutes(app)
  // Only routes that opt in through `config.rateLimit` are limited.
  await app.register(rateLimit, { global: false, keyGenerator: clientAddress })

  const loginRateLimit: RateLimitOptions = {
    max: LOGIN_ATTEMPTS_PER_WINDOW,
    timeWindow: LOGIN_WINDOW,
    // The plugin throws this error, and the app's error handler sends its message (see `useApiErrors`).
    errorResponseBuilder: (_request, context) =>
      Object.assign(new Error(`Too many login attempts, try again in ${context.after}`), { statusCode: 429 }),
  }

  api.post(
    '/api/auth/login',
    {
      config: { rateLimit: loginRateLimit },
      schema: {
        summary: 'Logs in as a team member',
        tags: ['The team'],
        // An empty token is a refused one rather than a missing field, as Turnstile refuses it.
        body: z.object({
          email: z.string().min(1),
          password: z.string().min(1),
          turnstileToken: z.string().meta({ description: 'The token the Turnstile widget gave the page' }),
        }),
        response: { 200: LoggedIn, 400: ApiError, 401: ApiError, 429: ApiError, 503: ApiError },
      },
    },
    async (request, reply) => {
      const { email, password, turnstileToken } = request.body
      // Before anything about the email or the password, so that guessing passwords takes passing Turnstile each time.
      const turnstile = await checkTurnstile(request, verifyTurnstile, turnstileToken)
      if (turnstile === 'unavailable') return reply.status(503).send(TURNSTILE_UNAVAILABLE)
      if (turnstile === 'refused') return reply.status(400).send(TURNSTILE_REFUSED)

      const [user] = await db
        .select({ id: users.id, email: users.email, role: users.role, passwordHash: users.passwordHash, sessionVersion: users.sessionVersion })
        .from(users)
        .where(sql`lower(${users.email}) = lower(${email})`)

      const matches = await verifyPassword(password, user?.passwordHash ?? (await dummyHash))
      if (!user?.passwordHash || !matches) {
        return reply.status(401).send({ ok: false, error: 'Invalid email or password' })
      }

      await setSessionCookie(reply, user)
      return { ok: true as const, id: user.id, email: user.email, role: user.role }
    },
  )

  api.post(
    '/api/auth/logout',
    { schema: { summary: 'Logs out', tags: ['The team'], response: { 200: Ok } } },
    async (_request, reply) => {
      clearSessionCookie(reply)
      return { ok: true as const }
    },
  )

  api.get(
    '/api/auth/invite',
    {
      schema: {
        summary: 'The address an invite is for, while it can be used',
        tags: ['The team'],
        // In the query string, which the server doesn't log, rather than in the path. An empty token is an invalid one
        // rather than a missing parameter, as for accepting the invite.
        querystring: z.object({ token: z.string() }),
        response: { 200: z.object({ ok: z.literal(true), email: z.string() }), 400: InviteError },
      },
    },
    async (request, reply) => {
      const [invite] = await db
        .select({ email: users.email })
        .from(invites)
        .innerJoin(users, eq(users.id, invites.userId))
        .where(usableInvite(request.query.token))
      if (!invite) return reply.status(400).send(INVALID_INVITE)
      return { ok: true as const, email: invite.email }
    },
  )

  api.post(
    '/api/auth/accept-invite',
    {
      schema: {
        summary: "Sets an invited team member's password",
        tags: ['The team'],
        // An empty token is an invalid one rather than a missing field, e.g. from a link without one.
        body: z.object({ token: z.string(), password: z.string().min(MIN_PASSWORD_LENGTH) }),
        response: { 200: Ok, 400: InviteError },
      },
    },
    async (request, reply) => {
      const { token, password } = request.body

      const accepted = await db.transaction(async (tx) => {
        // Taken as it's deleted, so that of two requests at once with the same token, only one gets it.
        const [invite] = await tx.delete(invites).where(usableInvite(token)).returning({ userId: invites.userId })
        if (!invite) return false

        // A new password ends the sessions that started with the old one, e.g. when a team member's password is reset
        // with the create-admin command, and the apps they connected.
        const passwordHash = await hashPassword(password)
        await tx
          .update(users)
          .set({ passwordHash, sessionVersion: sql`${users.sessionVersion} + 1` })
          .where(eq(users.id, invite.userId))
        await endConnections(tx, invite.userId)
        return true
      })

      if (!accepted) {
        return reply.status(400).send(INVALID_INVITE)
      }

      // As logging out does, so that whoever was logged in in this browser, e.g. the team member who sent the invite,
      // isn't anymore.
      clearSessionCookie(reply)
      return { ok: true as const }
    },
  )

  api.get(
    '/api/admin/me',
    { config: { access: 'team', tool: null }, schema: { summary: 'The logged-in team member', tags: ['The team'], response: { 200: LoggedIn } } },
    async (request) => ({ ok: true as const, id: request.user!.id, email: request.user!.email, role: request.user!.role }),
  )
}
