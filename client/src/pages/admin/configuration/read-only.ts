import { useRole } from '../logged-in'
import { isAtLeast } from '../roles'

// Whether the logged-in team member only sees the configuration, as staff do, without changing it, which only admins
// do: its fields are read-only, and its buttons greyed out, which the page says once, under its title (see
// docs/design/client/admin/configuration.md).
export const useReadOnly = () => !isAtLeast(useRole(), 'admin')
