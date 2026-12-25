import type { ReactNode } from 'react'

// Why the last change made from a list's rows failed, and the id of the entry it's about. It shows under the entry's row
// (see EntryRow), or above the list when the entry isn't listed (see "Errors of actions" in
// docs/design/client/admin/layout.md).
export type RowError = { id: string; message: ReactNode }

// What `error` says under the row of the entry whose id is `id`, if it's about it.
export const errorOf = (error: RowError | null | undefined, id: string): ReactNode => (error?.id === id ? error.message : null)

// What `error` says above the list, when its entry isn't among those `listed`.
export const errorAboveList = (error: RowError | null, listed: { id: string }[]): ReactNode =>
  error && !listed.some(({ id }) => id === error.id) ? error.message : null
