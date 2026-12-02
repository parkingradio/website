import { createContext, useContext } from 'react'

// The logged-in admin, whom the admin pages tell apart from other admins, e.g. as the assignee of their own sessions (see
// docs/design/client/admin/layout.md).

export type LoggedInAdmin = { id: string; email: string }

// What the layout gives the admin pages. Nothing outside the layout, e.g. in tests of a page alone, which then has no
// admin of its own.
const LoggedIn = createContext<LoggedInAdmin | null>(null)
export const LoggedInProvider = LoggedIn.Provider
export const useLoggedInAdmin = () => useContext(LoggedIn)
