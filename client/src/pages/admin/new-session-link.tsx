import { ButtonLink } from './button'
import { useCantAddSession } from './logged-in'

// A link to "nouvelle session", `to`, named `label`, e.g. « nouvelle session », greyed out for residents, who can't add
// sessions.
export function NewSessionLink({ to, label = 'nouvelle session' }: { to: string; label?: string }) {
  return <ButtonLink to={to} label={label} unavailable={useCantAddSession()} />
}
