import { z } from 'zod'

// The team's roles (see "Roles" in docs/design/server/team.md), from the one that can do the least to the one that can do
// the most: each one can do everything the ones before it can.
export const ROLES = ['resident', 'staff', 'admin'] as const
export const Role = z.enum(ROLES).meta({ id: 'TeamRole' })
export type Role = z.infer<typeof Role>

// Whether `role` can do what `needed` can.
export function atLeast(role: Role, needed: Role): boolean {
  return ROLES.indexOf(role) >= ROLES.indexOf(needed)
}

// Who an endpoint for the team is for, as the index of the endpoints says (see "Team endpoints" in
// docs/design/server/README.md): every role, staff and admins, or admins only.
export type Access = 'team' | 'staff' | 'admin'

// The lowest role each access is for.
const LOWEST: Record<Access, Role> = { team: 'resident', staff: 'staff', admin: 'admin' }

// Whether a team member with `role` can use an endpoint with `access`.
export function canAccess(role: Role, access: Access): boolean {
  return atLeast(role, LOWEST[access])
}

// What a request to an endpoint fails with when the team member's role isn't one it's for.
export const FORBIDDEN: Record<Exclude<Access, 'team'>, string> = {
  staff: 'Only staff and admins can do this',
  admin: 'Only admins can do this',
}
