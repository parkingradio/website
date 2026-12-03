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
