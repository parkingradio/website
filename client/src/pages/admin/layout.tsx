import { useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router'
import { api } from '../../api/client'
import { ConflictCountReporter, useConflictCount } from './conflict-count'
import { capitalized, conflictCount } from './describe'
import { LoggedInProvider, useCurrentUser } from './logged-in'
import type { LoggedInUser } from './logged-in'
import { SECTIONS, reservedFor, sectionOf, sees } from './roles'
import { RequireSession } from './session'

// Every admin page goes through here: it requires a session (see RequireSession), and shows the menu next to the page,
// which knows who the logged-in team member is, and shows them the sections their role is for.
export function AdminLayout() {
  return <RequireSession>{(user, loggedOut) => <AdminMenu user={user} loggedOut={loggedOut} />}</RequireSession>
}

function AdminMenu({ user: loggedIn, loggedOut }: { user: LoggedInUser; loggedOut: () => void }) {
  const [logoutError, setLogoutError] = useState<string>()
  const { pathname } = useLocation()
  const [conflicts, reportConflicts] = useConflictCount(pathname)
  const user = useCurrentUser(loggedIn, pathname)
  // The section of the page, when it isn't for the team member's role.
  const reserved = sees(user.role, pathname) ? null : sectionOf(pathname)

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
          {SECTIONS.filter(({ path }) => sees(user.role, path)).map(({ path, label }) => (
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
            {reserved?.role ? (
              <>
                <h1>{capitalized(reserved.label)}</h1>
                <p className="admin-placeholder">{reservedFor(reserved.role)}</p>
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
