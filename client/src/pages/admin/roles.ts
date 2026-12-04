import type { Schema } from '../../api/client'
import type { PageName } from './admin-pages'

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

// The sections after the first, in the menu's order. Those that are only for a role, and those above it, name their
// page, as AdminPage knows it, which gives way to a message that says that it's reserved for a team member whose role
// it isn't for, without being shown, so that it doesn't send requests the server would refuse, and the menu doesn't
// list them for that team member.
export const SECTIONS: readonly { path: string; label: string; only?: { role: Restricted; page: PageName } }[] = [
  { path: '/admin/candidatures', label: 'candidatures' },
  { path: '/admin/sessions', label: 'sessions' },
  { path: '/admin/artistes', label: 'artistes' },
  { path: '/admin/rotation', label: 'rotation radio', only: { role: 'staff', page: 'Rotation' } },
  { path: '/admin/direct', label: 'en direct', only: { role: 'staff', page: 'Direct' } },
  { path: '/admin/integrations', label: 'intégrations' },
  { path: '/admin/equipe', label: 'équipe', only: { role: 'admin', page: 'Team' } },
  { path: '/admin/configuration', label: 'configuration', only: { role: 'admin', page: 'Configuration' } },
]

// The section that `page` is, as AdminPage knows it, if it's one that's only for a role.
export const sectionOf = (page: PageName) => SECTIONS.find(({ only }) => only?.page === page)

// Whether `role` sees `section`, e.g. to list it in the menu, or to link to it.
export const sees = (role: Role, section: (typeof SECTIONS)[number] | undefined) => !section?.only || isAtLeast(role, section.only.role)
