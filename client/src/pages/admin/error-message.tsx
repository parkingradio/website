import type { ReactNode } from 'react'

// What went wrong, if anything, as the pages say it, e.g. above a list.
export function ErrorMessage({ error }: { error: ReactNode }) {
  return (
    error && (
      <p className="admin-error" role="alert">
        {error}
      </p>
    )
  )
}
