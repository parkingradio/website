import { useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { api } from '../../api/client'
import type { ApiError, Schema } from '../../api/client'
import { useApi } from '../../api/use-api'
import { EMAIL_MAX_LENGTH, isEmailAddress } from '../../artist-profile'
import { dateFormat, formatDateTime } from './describe'
import { FieldError, Labeled } from './fields'
import { Button } from './button'
import { TeamFailure } from './profile-details'
import { ROLE_LABELS } from './roles'
import type { Role } from './roles'

// The team's section, for admins: inviting people to the team, with their role, and the team members there are, whose
// role can be changed, who can be invited again until they accept, and revoked.

// In the order the pages offer them: from the role that can do the least to the one that can do everything.
const ROLES: readonly Role[] = ['resident', 'staff', 'admin']

type Status = { kind: 'idle' | 'sending' | 'success' } | { kind: 'error'; message: string }

function describeStatus(teamMember: Schema<'TeamMember'>): string {
  if (teamMember.status === 'active') return 'actif'
  if (teamMember.status === 'invited') return `invitation envoyée, expire le ${formatDateTime(teamMember.inviteExpiresAt!)}`
  return 'invitation expirée'
}

// A team member, with what can be done about them. `onChange` reloads the list once their role is changed, or they're
// invited again or revoked.
function TeamMemberRow({ teamMember, onChange }: { teamMember: Schema<'TeamMember'>; onChange: () => void }) {
  // Success is only said of inviting them again, since they're no longer listed once they're revoked.
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const pending = teamMember.status !== 'active'
  // The role picked for them, while it's saved and until the list has it, over the one they had then.
  const [picked, setPicked] = useState<{ role: Role; over: Role } | null>(null)

  const act = async (send: () => Promise<{ ok: true } | ApiError>, failed: string, succeeded: 'idle' | 'success') => {
    setStatus({ kind: 'sending' })
    const result = await send()
    setStatus(result.ok ? { kind: succeeded } : { kind: 'error', message: `${failed}\u00a0: ${result.error}` })
    // Even after a failure, which can come from the list being out of date, e.g. another team member revoked them
    // already.
    onChange()
  }

  // Changing an active team member's role to resident ends their connections, e.g. Claude's, since residents can't grant
  // the scope they have (see docs/design/server/oauth.md): it's confirmed first. Invited team members have none yet.
  const changeRole = (role: Role) => {
    if (role === 'resident' && teamMember.status === 'active') {
      if (!window.confirm(`${teamMember.email} deviendra résident\u00a0: ses applications connectées, comme Claude, seront déconnectées.`)) return
    }
    setPicked({ role, over: teamMember.role })
    return act(
      async () => {
        const result = await api.PUT('/api/admin/team-members/{id}/role', { params: { path: { id: teamMember.id } }, body: { role } })
        if (!result.ok) setPicked(null)
        return result
      },
      "Le rôle n'a pas pu être changé",
      'idle',
    )
  }

  const reinvite = () =>
    act(
      () => api.POST('/api/admin/invite', { body: { email: teamMember.email, role: teamMember.role } }),
      "L'invitation n'a pas pu être renvoyée",
      'success',
    )

  const revoke = () => {
    const question = pending ? `Révoquer l'invitation de ${teamMember.email} ?` : `Révoquer l'accès de ${teamMember.email} ? Les sessions dont cette personne est responsable n'auront plus de responsable.`
    if (!window.confirm(question)) return
    return act(
      () => api.DELETE('/api/admin/team-members/{id}', { params: { path: { id: teamMember.id } } }),
      pending ? "L'invitation n'a pas pu être révoquée" : "L'accès n'a pas pu être révoqué",
      'idle',
    )
  }

  return (
    <tr>
      <td>
        {teamMember.email}
        {teamMember.you && ' (vous)'}
      </td>
      <td>
        {/* Admins can't change their own role. */}
        {teamMember.you ? (
          ROLE_LABELS[teamMember.role]
        ) : (
          <select
            className="admin-status-select"
            aria-label={`Rôle : ${teamMember.email}`}
            value={picked?.over === teamMember.role ? picked.role : teamMember.role}
            disabled={status.kind === 'sending'}
            onChange={(event) => changeRole(event.target.value as Role)}
          >
            {ROLES.map((role) => (
              <option key={role} value={role}>
                {ROLE_LABELS[role]}
              </option>
            ))}
          </select>
        )}
      </td>
      <td>{describeStatus(teamMember)}</td>
      <td>
        {dateFormat.format(new Date(teamMember.createdAt))}
        {teamMember.invitedBy && `, par ${teamMember.invitedBy}`}
      </td>
      <td>
        {pending && (
          <Button busy={status.kind === 'sending'} onClick={reinvite}>
            renvoyer
          </Button>
        )}{' '}
        {!teamMember.you && (
          <Button busy={status.kind === 'sending'} onClick={revoke}>
            révoquer
          </Button>
        )}
        {status.kind === 'success' && <p className="admin-notice">Invitation renvoyée.</p>}
        {status.kind === 'error' && (
          <p className="admin-error" role="alert">
            {status.message}
          </p>
        )}
      </td>
    </tr>
  )
}

function TeamList({ version, onChange }: { version: number; onChange: () => void }) {
  const team = useApi('/api/admin/team-members', { version })
  if (team.kind === 'loading') return null
  if (team.kind === 'error') return <TeamFailure message={team.message} />
  return (
    <table className="admin-table">
      <thead>
        <tr>
          <th>Courriel</th>
          <th>Rôle</th>
          <th>Statut</th>
          <th>Ajouté</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {team.value.teamMembers.map((teamMember) => (
          <TeamMemberRow key={teamMember.id} teamMember={teamMember} onChange={onChange} />
        ))}
      </tbody>
    </table>
  )
}

export function Team() {
  const [email, setEmail] = useState('')
  // None at first, so that it's always chosen, rather than making someone an admin by mistake.
  const [role, setRole] = useState<Role | null>(null)
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  // Changed to reload the list, e.g. once someone is invited.
  const [version, setVersion] = useState(0)
  const reload = () => setVersion((version) => version + 1)

  // What's wrong with the address, once the form was sent with it, and that the role is missing.
  const [emailError, setEmailError] = useState<string | null>(null)
  const [roleError, setRoleError] = useState<string | null>(null)
  const emailInput = useRef<HTMLInputElement>(null)
  const roleInput = useRef<HTMLInputElement>(null)
  const roleName = useId()

  const invite = async (event: FormEvent) => {
    event.preventDefault()
    // Checked as the server does (see server/src/team/routes.ts), blank included.
    const address = email.trim()
    const wrongEmail = isEmailAddress(address) ? null : 'Adresse e-mail invalide.'
    const noRole = role ? null : 'Choisissez un rôle.'
    if (wrongEmail || !role) {
      setEmailError(wrongEmail)
      setRoleError(noRole)
      setStatus({ kind: 'idle' })
      const firstWrong = wrongEmail ? emailInput : roleInput
      firstWrong.current?.focus()
      return
    }
    setStatus({ kind: 'sending' })
    const result = await api.POST('/api/admin/invite', { body: { email: address, role } })
    if (result.ok) {
      setStatus({ kind: 'success' })
      setEmail('')
      setRole(null)
      reload()
    } else {
      setStatus({ kind: 'error', message: result.error })
    }
  }

  return (
    <>
      <h1>Équipe</h1>

      <h2>Ajouter un membre</h2>
      <form className="admin-form" onSubmit={invite} noValidate>
        <Labeled label="Courriel" error={emailError}>
          <input
            ref={emailInput}
            type="email"
            value={email}
            maxLength={EMAIL_MAX_LENGTH}
            aria-invalid={emailError ? true : undefined}
            onChange={(event) => {
              setEmail(event.target.value)
              setEmailError(null)
            }}
          />
        </Labeled>
        <fieldset className="admin-fields">
          <legend>Rôle</legend>
          <div className="admin-choices">
            {ROLES.map((value, i) => (
              <label key={value}>
                <input
                  ref={i === 0 ? roleInput : undefined}
                  type="radio"
                  name={roleName}
                  checked={role === value}
                  aria-invalid={roleError ? true : undefined}
                  onChange={() => {
                    setRole(value)
                    setRoleError(null)
                  }}
                />
                {ROLE_LABELS[value]}
              </label>
            ))}
          </div>
          <FieldError message={roleError} />
        </fieldset>
        <Button type="submit" busy={status.kind === 'sending'}>
          envoyer l'invitation
        </Button>
      </form>
      {status.kind === 'success' && <p className="admin-notice">Invitation envoyée.</p>}
      {status.kind === 'error' && (
        <p className="admin-error" role="alert">
          L'invitation n'a pas pu être envoyée&nbsp;: {status.message}
        </p>
      )}

      <h2>Membres de l'équipe</h2>
      <TeamList version={version} onChange={reload} />
    </>
  )
}
