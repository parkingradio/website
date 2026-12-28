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

// Why a resident can't `act`, e.g. « supprimer un artiste », as a control's tooltip tells them, without naming the roles
// that can, or null for the other roles, which can.
export const notForResidents = (role: Role, act: string): string | null =>
  role === 'resident' ? `Les résidents ne peuvent pas ${act}.` : null

// Why a resident can't change an application, but for its decision and its notes, which they change (see "Roles" in
// docs/design/server/team.md).
export const ONLY_DECISION_AND_NOTES = "Les résidents ne peuvent modifier que le statut et les notes d'une candidature."

// Why `role` can't change an application, but for its decision and its notes, when it's a resident, or null when it can.
export const cantChangeApplication = (role: Role): string | null => (role === 'resident' ? ONLY_DECISION_AND_NOTES : null)

// Why a resident can't change a session, or its sets, that isn't assigned to them, as its controls tell them (see
// "Assignees" in docs/design/server/sessions.md).
export const NOT_THEIRS = 'Les résidents ne peuvent modifier que les sessions qui leur sont attribuées.'

// Why `user` can't change `session`, when they're a resident who isn't among its assignees, or null when they can.
export const notTheirs = (user: { id: string; role: Role }, session: { assignees: { id: string }[] }): string | null =>
  user.role === 'resident' && !isAssigned(session, user.id) ? NOT_THEIRS : null

// Whether the team member whose id is `id` is among the assignees of `session`.
export const isAssigned = (session: { assignees: { id: string }[] }, id: string | undefined): boolean => session.assignees.some((assignee) => assignee.id === id)

// The sections after the first, in the menu's order. Those that are only for a role, and those above it, name their
// page, as AdminPage knows it, which gives way to « Page introuvable » for a team member whose role it isn't for,
// without being shown, so that it doesn't send requests the server would refuse, and the menu doesn't list them for
// that team member.
export const SECTIONS: readonly { path: string; label: string; only?: { role: Restricted; page: PageName } }[] = [
  { path: '/admin/candidatures', label: 'candidatures' },
  { path: '/admin/sessions', label: 'sessions' },
  { path: '/admin/sets', label: 'sets' },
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

// Pages other than the sections that only some roles see, the role and those above it, which give way to « Page
// introuvable » like the sections that are: residents don't add sessions, artists, collectives or applications (see
// "Roles" in docs/design/server/team.md), and only admins connect the YouTube channel.
const PAGES: Partial<Record<PageName, Restricted>> = {
  NewSessionPage: 'staff',
  NewArtistPage: 'staff',
  NewCollectivePage: 'staff',
  NewApplicationPage: 'staff',
  ConnectYouTube: 'admin',
}

// Whether `role` sees `page`, as AdminPage knows it: whether it sees its section, if it's one, and the page itself.
export const seesPage = (role: Role, page: PageName) => sees(role, sectionOf(page)) && (!PAGES[page] || isAtLeast(role, PAGES[page]))
