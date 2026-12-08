import { z } from 'zod'

// The team's roles (see "Roles" in docs/design/server/team.md), from the one that can do the least to the one that can do
// the most: each one can do everything the ones before it can.
export const ROLES = ['resident', 'staff', 'admin'] as const
export const Role = z.enum(ROLES).meta({ id: 'TeamRole' })
export type Role = z.infer<typeof Role>

// Who an endpoint for the team is for, as the index of the endpoints says (see "Team endpoints" in
// docs/design/server/README.md): every role, staff and admins, or admins only. "assignee" is for every role too, but
// residents only about the sessions they're assigned to, which the endpoint checks itself (see `sessionsLimitedTo`).
export type Access = 'team' | 'assignee' | 'staff' | 'admin'

// The lowest role each access is for.
const LOWEST: Record<Access, Role> = { team: 'resident', assignee: 'resident', staff: 'staff', admin: 'admin' }

// Whether a team member with `role` can use an endpoint with `access`: whether their role is the lowest one it's for, or
// one after it.
export function canAccess(role: Role, access: Access): boolean {
  return ROLES.indexOf(role) >= ROLES.indexOf(LOWEST[access])
}

// What a request to an endpoint fails with when the team member's role isn't one it's for, for the accesses that aren't
// for every role.
export const FORBIDDEN: Partial<Record<Access, string>> = {
  staff: 'Only staff and admins can do this',
  admin: 'Only admins can do this',
}

// What a request to an "assignee" endpoint fails with when it's about a session that the resident who sends it isn't
// among the assignees of, and when a resident changes a session's assignees (see "Assignees" in
// docs/design/server/sessions.md).
export const NOT_THE_ASSIGNEE = "Only staff, admins and the session's assignees can do this"
export const ASSIGNEES_FOR_STAFF = "Only staff and admins can change a session's assignees"

// The team member to whose sessions what `user` changes is limited: themselves, for a resident, or null for staff and
// admins, who change every session.
export function sessionsLimitedTo(user: { id: string; role: Role }): string | null {
  return canAccess(user.role, 'staff') ? null : user.id
}
