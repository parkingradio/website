import type { Schema } from '../../api/client'

// The team's roles, which say what each team member sees and uses on the admin pages, as the server allows it (see
// "Roles" in docs/design/server/team.md, and docs/design/client/admin/layout.md).

export type Role = Schema<'TeamRole'>
// The roles that some of the admin pages are only for, along with those above them.
export type Restricted = Exclude<Role, 'resident'>

// From the role that can do the least to the one that can do everything, each one doing what the ones before it can, in
// the order the pages offer them.
export const ROLES: readonly Role[] = ['resident', 'staff', 'admin']

// How the pages name the roles.
export const ROLE_LABELS: Record<Role, string> = { resident: 'résident', staff: 'staff', admin: 'admin' }

// Whether `role` can do what `needed` can, e.g. staff what residents can.
export const isAtLeast = (role: Role, needed: Role) => ROLES.indexOf(role) >= ROLES.indexOf(needed)

// Who can do what's only for a role, after « Seuls … peuvent », and after « réservée … ».
const WHO: Record<Restricted, { only: string; reserved: string }> = {
  staff: { only: 'le staff et les admins', reserved: 'au staff et aux admins' },
  admin: { only: 'les admins', reserved: 'aux admins' },
}

// Why `role` can't `act`, e.g. « supprimer un artiste », as a control's tooltip says it, or null when it can, i.e. when
// it's at least `needed`.
export const onlyFor = (role: Role, needed: Restricted, act: string): string | null =>
  isAtLeast(role, needed) ? null : `Seuls ${WHO[needed].only} peuvent ${act}.`

// What a page that's only for `needed` says in its place to a team member whose role it isn't for.
export const reservedFor = (needed: Restricted) => `Cette page est réservée ${WHO[needed].reserved}.`

// The sections after the first, in the menu's order, with the role each one is for, if it isn't for every role, and
// those above it: the menu only lists a team member's, and the others' pages, those under their path, say that they're
// reserved in their place, without being shown, so that they don't send requests the server would refuse.
export const SECTIONS: readonly { path: string; label: string; role?: Restricted }[] = [
  { path: '/admin/candidatures', label: 'candidatures' },
  { path: '/admin/sessions', label: 'sessions' },
  { path: '/admin/artistes', label: 'artistes' },
  { path: '/admin/rotation', label: 'rotation radio', role: 'staff' },
  { path: '/admin/direct', label: 'en direct', role: 'staff' },
  { path: '/admin/integrations', label: 'intégrations' },
  { path: '/admin/equipe', label: 'équipe', role: 'admin' },
  { path: '/admin/configuration', label: 'configuration', role: 'staff' },
]

// The section of the page at `pathname`, if it's one of SECTIONS'.
export const sectionOf = (pathname: string) => SECTIONS.find(({ path }) => pathname === path || pathname.startsWith(`${path}/`))

// Whether `role` sees the section of the page at `pathname`, e.g. to link to it.
export const sees = (role: Role, pathname: string) => {
  const needed = sectionOf(pathname)?.role
  return !needed || isAtLeast(role, needed)
}
