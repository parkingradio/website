import { createContext, useContext } from 'react'
import { useRole } from '../logged-in'
import { isAtLeast } from '../roles'

// Whether the logged-in team member only sees the configuration, as staff do, without changing it, which only admins
// do: its fields are read-only, and its buttons greyed out, which the page says once, under its title (see
// docs/design/client/admin/configuration.md). `note` is the id of that sentence, which describes the buttons.
const Note = createContext<string | undefined>(undefined)
export const ReadOnlyNote = Note.Provider
export const useReadOnly = () => ({ readOnly: !isAtLeast(useRole(), 'admin'), note: useContext(Note) })
