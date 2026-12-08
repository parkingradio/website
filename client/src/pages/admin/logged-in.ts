import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { api, onForbidden } from '../../api/client'
import { useTabShownCount } from '../../api/use-tab-shown'
import { ONLY_DECISION_AND_NOTES, notForResidents, notTheirs, seesPage } from './roles'
import type { PageName } from './admin-pages'
import type { Role } from './roles'

// The logged-in team member, whom the admin pages tell apart from other team members, e.g. as the assignee of their own
// sessions, and whose role says what they see and use (see docs/design/client/admin/layout.md).

export type LoggedInUser = { id: string; email: string; role: Role }

// What the layout gives the admin pages. Nothing outside the layout, e.g. in tests of a page alone, which then has no
// team member of its own.
const LoggedIn = createContext<LoggedInUser | null>(null)
export const LoggedInProvider = LoggedIn.Provider
export const useLoggedInUser = () => useContext(LoggedIn)

// The logged-in team member's role. A page outside the layout shows what admins see, which is everything: in
// production, that's only Autoriser and the page that accepts an invite, which don't depend on the role, and otherwise
// tests of a page alone. The server decides what each role can do anyway.
export const useRole = (): Role => useContext(LoggedIn)?.role ?? 'admin'

// Why the logged-in team member can't `act`, when they're a resident (see `notForResidents`), or null when they can.
export const useNotForResidents = (act: string) => notForResidents(useRole(), act)

// Why the logged-in team member can't change a session, when they're a resident whom it isn't assigned to (see
// `notTheirs`), or null when they can. A page outside the layout, e.g. in tests, changes every session, as admins do.
// It stays the same function while the team member is the same, e.g. for `useMemo`.
export function useNotTheirs(): (session: { assignee: { id: string } | null }) => string | null {
  const user = useLoggedInUser()
  return useCallback((session) => (user ? notTheirs(user, session) : null), [user])
}

// Why the logged-in team member can't add a session, when they're a resident, or null when they can.
export const useCantAddSession = () => useNotForResidents('créer de session')

// Why the logged-in team member can't change a session's assignee, when they're a resident, or null when they can.
export const useCantAssign = () => useNotForResidents("changer le responsable d'une session")

// Why the logged-in team member can't change an application, but for its decision and its notes, when they're a resident,
// or null when they can.
export const useCantChangeApplication = () => (useRole() === 'resident' ? ONLY_DECISION_AND_NOTES : null)

// Whether the logged-in team member sees `page`, e.g. to link to it.
export const useSees = (page: PageName) => seesPage(useRole(), page)

// The logged-in team member, from `loggedIn`, as RequireSession found them, then read again each time another admin
// page opens, at `pathname`, when the tab is shown again, at most once a minute, and as soon as a request to a team
// endpoint is refused with 403, e.g. for their role, so that what they see follows their role when it changes (see
// docs/design/client/admin/layout.md). It stays the same object while they're the same, so that the pages aren't
// rendered again for nothing. When it can't be read, it stays as it was. It's read once at a time, e.g. for a page
// whose requests are all refused at once, and once more when something asked for it meanwhile.
export function useCurrentUser(loggedIn: LoggedInUser, pathname: string): LoggedInUser {
  const [user, setUser] = useState(loggedIn)
  const tabShown = useTabShownCount()
  const [refusals, setRefusals] = useState(0)
  // But not `/api/admin/me`'s own, which would read it again, and again.
  useEffect(() => onForbidden((path) => path !== '/api/admin/me' && setRefusals((count) => count + 1)), [])
  // What it was last read for, starting with what RequireSession read it for, so that it's only read again once one of
  // them changes, even when React runs the effect twice, e.g. in StrictMode.
  const readFor = useRef({ pathname, tabShown, refusals })
  // Whether it's being read, and whether it's to be read again once it is, since something asked for it meanwhile, e.g.
  // a request refused for a role changed after that read was sent.
  const reading = useRef<'no' | 'yes' | 'again'>('no')

  useEffect(() => {
    const last = readFor.current
    if (last.pathname === pathname && last.tabShown === tabShown && last.refusals === refusals) return
    readFor.current = { pathname, tabShown, refusals }
    if (reading.current !== 'no') {
      reading.current = 'again'
      return
    }
    const read = () => {
      reading.current = 'yes'
      api.GET('/api/admin/me').then((result) => {
        const again = reading.current === 'again'
        reading.current = 'no'
        if (result.ok) {
          const { id, email, role } = result
          setUser((user) => (user.id === id && user.email === email && user.role === role ? user : { id, email, role }))
        }
        if (again) read()
      })
    }
    read()
  }, [pathname, tabShown, refusals])

  return user
}
