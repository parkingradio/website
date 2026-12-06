import { Link } from 'react-router'
import { Button } from './button'
import { useCantAddSession } from './logged-in'

// A link to "nouvelle session", `to`, named `label`, e.g. « nouvelle session », greyed out for residents, who can't add
// sessions.
export function NewSessionLink({ to, label = 'nouvelle session' }: { to: string; label?: string }) {
  const cant = useCantAddSession()
  if (cant) return <Button unavailable={cant}>{label}</Button>
  return (
    <Link to={to} className="admin-button">
      {label}
    </Link>
  )
}
