import { use, useLayoutEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { NavLink, Outlet, useLocation } from 'react-router'
import { api } from '../../api/client'
import { DRAWER_SCREENS, DrawerContext } from '../../drawer-context'
import { useMediaQuery } from '../../use-media-query'
import { ConflictCountReporter, useConflictCount } from './conflict-count'
import { conflictCount } from './describe'
import { LoggedInProvider, useCurrentUser } from './logged-in'
import type { LoggedInUser } from './logged-in'
import { SECTIONS, sees } from './roles'
import { RequireSession } from './session'

// Every admin page goes through here: it requires a session (see RequireSession), and shows the menu next to the page, or
// on narrow screens in the site's drawer, behind the navigation bar's menu button (see drawer-context.ts). The menu knows
// who the logged-in team member is, and shows them the sections their role is for.
export function AdminLayout() {
  return <RequireSession>{(user, loggedOut) => <AdminMenu user={user} loggedOut={loggedOut} />}</RequireSession>
}

// Shows the menu in the site's drawer, the full-screen menu or the legacy bar's drawer, whose button has the number of
// conflicts. Once the menu is gone from there, e.g. when logging out, when the session ends, or on a wider screen, the
// drawer closes, and its button has no badge, before what replaces the menu is drawn.
function InDrawer({ conflicts, children }: { conflicts: number | null; children: ReactNode }) {
  const { place, setBadge, close } = use(DrawerContext)
  useLayoutEffect(() => {
    if (!conflicts) return
    setBadge({ count: conflicts, label: conflictCount(conflicts) })
    return () => setBadge(null)
  }, [conflicts, setBadge])
  useLayoutEffect(() => close, [close])
  return place && createPortal(children, place)
}

function AdminMenu({ user: loggedIn, loggedOut }: { user: LoggedInUser; loggedOut: () => void }) {
  const [logoutError, setLogoutError] = useState<string>()
  const { pathname } = useLocation()
  const [conflicts, reportConflicts] = useConflictCount(pathname)
  const user = useCurrentUser(loggedIn, pathname)
  const inDrawer = useMediaQuery(DRAWER_SCREENS)

  // Still logged in if the server couldn't be asked to clear the session's cookie. Once it was, logged out without saying
  // that the session ended, even if a request failed with 401 in the meantime, e.g. one that a section sent.
  const logout = async () => {
    setLogoutError(undefined)
    const result = await api.POST('/api/auth/logout')
    if (result.ok) loggedOut()
    else setLogoutError(result.error)
  }

  const menu = (
    <nav className="admin-nav" aria-label="admin">
      <div className="admin-links">
        <NavLink
          to="/admin/calendrier"
          aria-label={conflicts ? `calendrier, ${conflictCount(conflicts)}` : undefined}
        >
          calendrier
          {conflicts ? <span className="count-badge">{conflicts}</span> : null}
        </NavLink>
        {SECTIONS.filter((section) => sees(user.role, section)).map(({ path, label }) => (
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
  )

  return (
    <div className={inDrawer ? 'admin-inner' : 'admin-inner admin-with-column'}>
      {/* Only the menu changes place, e.g. when a tablet is turned: the section stays, with what's typed in its forms. */}
      {inDrawer ? <InDrawer conflicts={conflicts}>{menu}</InDrawer> : <div className="admin-column">{menu}</div>}
      {/* The section is a fragment of headings and content: this keeps it in the grid's second column. */}
      <div>
        <LoggedInProvider value={user}>
          <ConflictCountReporter value={reportConflicts}>
            <Outlet />
          </ConflictCountReporter>
        </LoggedInProvider>
      </div>
    </div>
  )
}
