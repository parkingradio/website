import type { Schema } from '../../api/client'

// The team's roles, which say what each team member sees and uses on the admin pages, as the server allows it (see
// "Roles" in docs/design/server/team.md, and docs/design/client/admin/layout.md).

export type Role = Schema<'TeamRole'>

// How the pages name the roles.
export const ROLE_LABELS: Record<Role, string> = { resident: 'résident', staff: 'staff', admin: 'admin' }

// Each role can do what the ones before it can.
const ROLES: readonly Role[] = ['resident', 'staff', 'admin']

// Whether `role` can do what `needed` can, e.g. staff what residents can.
export const isAtLeast = (role: Role, needed: Role) => ROLES.indexOf(role) >= ROLES.indexOf(needed)

// Who can do what a role can't, e.g. "le staff et les admins" for what residents can't, after "Seuls".
const WHO: Record<Exclude<Role, 'resident'>, string> = { staff: 'le staff et les admins', admin: 'les admins' }

// Why `role` can't `act`, e.g. « supprimer un artiste », as a control's tooltip says it, or null when it can, i.e. when
// it's at least `needed`.
export const onlyFor = (role: Role, needed: Exclude<Role, 'resident'>, act: string): string | null =>
  isAtLeast(role, needed) ? null : `Seuls ${WHO[needed]} peuvent ${act}.`

// What a page that's only for `needed` says in its place to a team member whose role it isn't for.
export const reservedFor = (needed: Exclude<Role, 'resident'>) => `Cette page est réservée ${needed === 'admin' ? 'aux admins' : 'au staff et aux admins'}.`
