import { z } from 'zod'

// The team's roles (see "Roles" in docs/design/server/team.md), from the one that can do the least to the one that can do
// the most: each one can do everything the ones before it can.
export const ROLES = ['resident', 'staff', 'admin'] as const
export const Role = z.enum(ROLES).meta({ id: 'TeamRole' })
export type Role = z.infer<typeof Role>

// Who an endpoint for the team is for, as the index of the endpoints says (see "Team endpoints" in
// docs/design/server/README.md): every role, staff and admins, or admins only.
export type Access = 'team' | 'staff' | 'admin'

// The lowest role each access is for.
const LOWEST: Record<Access, Role> = { team: 'resident', staff: 'staff', admin: 'admin' }

// Whether a team member with `role` can use an endpoint with `access`: whether their role is the lowest one it's for, or
// one after it.
export function canAccess(role: Role, access: Access): boolean {
  return ROLES.indexOf(role) >= ROLES.indexOf(LOWEST[access])
}

// The accesses that aren't for every role, so that some team members are refused.
export type RestrictedAccess = Exclude<Access, 'team'>
export const isRestricted = (access: Access): access is RestrictedAccess => access !== 'team'

// What a request to an endpoint fails with when the team member's role isn't one it's for.
export const FORBIDDEN: Record<RestrictedAccess, string> = {
  staff: 'Only staff and admins can do this',
  admin: 'Only admins can do this',
}
