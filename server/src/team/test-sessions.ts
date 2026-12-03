import type { FastifyInstance } from 'fastify'
import { config } from '../core/config.js'
import { signSessionToken } from './auth.js'
import type { Role } from './roles.js'

// For the tests of routes that require a team member's session (see requireAuth in team/auth.ts).

// The team member the tests send requests as.
export const TEST_ADMIN = { id: 'admin-id', email: 'admin@example.com', sessionVersion: 0 }

// The cookies of a session of `admin`, TEST_ADMIN unless told otherwise.
export async function sessionCookies(admin = TEST_ADMIN) {
  return { [config.sessionCookie]: await signSessionToken(admin) }
}

// Lets requireAuth check sessions without a database, as if every team member existed and had never chosen a new
// password, with the role `roles` gives them by id, or else as admins.
export function acceptSessions(app: FastifyInstance, roles: Record<string, Role> = {}) {
  app.decorate('loginSessions', { findMember: async (id: string) => ({ email: `${id}@example.com`, sessionVersion: 0, role: roles[id] ?? 'admin' }) })
}
