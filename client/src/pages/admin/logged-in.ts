import { createContext, useContext } from 'react'

// The logged-in team member, whom the admin pages tell apart from other team members, e.g. as the assignee of their own
// sessions (see docs/design/client/admin/layout.md).

export type LoggedInUser = { id: string; email: string }

// What the layout gives the admin pages. Nothing outside the layout, e.g. in tests of a page alone, which then has no
// team member of its own.
const LoggedIn = createContext<LoggedInUser | null>(null)
export const LoggedInProvider = LoggedIn.Provider
export const useLoggedInUser = () => useContext(LoggedIn)
