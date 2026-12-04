import { useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router'
import { api } from '../../api/client'
import { ConflictCountReporter, useConflictCount } from './conflict-count'
import { conflictCount } from './describe'
import { LoggedInProvider, useCurrentUser } from './logged-in'
import type { LoggedInUser } from './logged-in'
import { isAtLeast, reservedFor } from './roles'
import type { Role } from './roles'
import { RequireSession } from './session'

// Every admin page goes through here: it requires a session (see RequireSession), and shows the menu next to the page,
// which knows who the logged-in team member is, and shows them the sections their role is for.
export function AdminLayout() {
  return <RequireSession>{(user, loggedOut) => <AdminMenu user={user} loggedOut={loggedOut} />}</RequireSession>
}

// The sections after the first, in the menu's order, with the role each one is for, if it isn't for every role, and
// those above it: the menu only lists a team member's, and the others' pages, those under their path, say that they're
// reserved in their place, without being shown, so that they don't send requests the server would refuse.
const SECTIONS: readonly { path: string; label: string; role?: Exclude<Role, 'resident'> }[] = [
  { path: '/admin/candidatures', label: 'candidatures' },
  { path: '/admin/sessions', label: 'sessions' },
  { path: '/admin/artistes', label: 'artistes' },
  { path: '/admin/rotation', label: 'rotation radio', role: 'staff' },
  { path: '/admin/direct', label: 'en direct', role: 'staff' },
  { path: '/admin/integrations', label: 'intégrations' },
  { path: '/admin/equipe', label: 'équipe', role: 'admin' },
  { path: '/admin/configuration', label: 'configuration', role: 'staff' },
]

function AdminMenu({ user: loggedIn, loggedOut }: { user: LoggedInUser; loggedOut: () => void }) {
  const [logoutError, setLogoutError] = useState<string>()
  const { pathname } = useLocation()
  const [conflicts, reportConflicts] = useConflictCount(pathname)
  const user = useCurrentUser(loggedIn, pathname)
  const section = SECTIONS.find(({ path }) => pathname === path || pathname.startsWith(`${path}/`))
  const reservedTo = section?.role && !isAtLeast(user.role, section.role) ? section.role : null

  // Still logged in if the server couldn't be asked to clear the session's cookie. Once it was, logged out without saying
  // that the session ended, even if a request failed with 401 in the meantime, e.g. one that a section sent.
  const logout = async () => {
    setLogoutError(undefined)
    const result = await api.POST('/api/auth/logout')
    if (result.ok) loggedOut()
    else setLogoutError(result.error)
  }

  return (
    <div className="admin-inner">
      <nav className="admin-nav" aria-label="admin">
        <div className="admin-links">
          <NavLink
            to="/admin/calendrier"
            aria-label={conflicts ? `calendrier, ${conflictCount(conflicts)}` : undefined}
          >
            calendrier
            {conflicts ? <span className="admin-badge">{conflicts}</span> : null}
          </NavLink>
          {SECTIONS.filter(({ role }) => !role || isAtLeast(user.role, role)).map(({ path, label }) => (
            <NavLink key={path} to={path}>
              {label}
            </NavLink>
          ))}
        </div>
        <div className="admin-session">
          <span>{user.email}</span>
          <button type="button" onClick={logout}>
            se déconnecter
          </button>
          {logoutError !== undefined && (
            <p className="admin-error" role="alert">
              La déconnexion a échoué&nbsp;: {logoutError}
            </p>
          )}
        </div>
      </nav>
      {/* The section is a fragment of headings and content: this keeps it in the grid's second column. */}
      <div>
        <LoggedInProvider value={user}>
          <ConflictCountReporter value={reportConflicts}>
            {reservedTo ? (
              <>
                <h1>{section!.label[0].toUpperCase() + section!.label.slice(1)}</h1>
                <p className="admin-placeholder">{reservedFor(reservedTo)}</p>
              </>
            ) : (
              <Outlet />
            )}
          </ConflictCountReporter>
        </LoggedInProvider>
      </div>
    </div>
  )
}
