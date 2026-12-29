import type { ReactNode } from 'react'

// A warning, about something that's probably a mistake but that doesn't prevent anything (see "Warnings" in
// docs/design/client/admin/layout.md).
export function Warning({ children }: { children: ReactNode }) {
  return (
    <p className="admin-notice admin-warning" role="status">
      {/* With U+FE0E, so that phones don't draw it as a colored emoji. */}
      {'\u26a0\ufe0e'} {children}
    </p>
  )
}
