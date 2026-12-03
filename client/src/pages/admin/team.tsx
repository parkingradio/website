import { useState } from 'react'
import type { FormEvent } from 'react'
import { api } from '../../api/client'
import type { ApiError, Schema } from '../../api/client'
import { useApi } from '../../api/use-api'
import { EMAIL_MAX_LENGTH, isEmailAddress } from '../../artist-profile'
import { dateFormat, formatDateTime } from './describe'
import { Labeled } from './fields'
import { Button } from './button'
import { TeamFailure } from './profile-details'

// The team's section: inviting people to the team, and the team members there are, who can be invited again until they
// accept, and revoked.

type Status = { kind: 'idle' | 'sending' | 'success' } | { kind: 'error'; message: string }

function describeStatus(teamMember: Schema<'TeamMember'>): string {
  if (teamMember.status === 'active') return 'actif'
  if (teamMember.status === 'invited') return `invitation envoyée, expire le ${formatDateTime(teamMember.inviteExpiresAt!)}`
  return 'invitation expirée'
}

// A team member, with what can be done about them. `onChange` reloads the list once they're invited again or revoked.
function TeamMemberRow({ teamMember, onChange }: { teamMember: Schema<'TeamMember'>; onChange: () => void }) {
  // Success is only said of inviting them again, since they're no longer listed once they're revoked.
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const pending = teamMember.status !== 'active'

  const act = async (send: () => Promise<{ ok: true } | ApiError>, failed: string, succeeded: 'idle' | 'success') => {
    setStatus({ kind: 'sending' })
    const result = await send()
    setStatus(result.ok ? { kind: succeeded } : { kind: 'error', message: `${failed}\u00a0: ${result.error}` })
    // Even after a failure, which can come from the list being out of date, e.g. another team member revoked them
    // already.
    onChange()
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
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  // Changed to reload the list, e.g. once someone is invited.
  const [version, setVersion] = useState(0)
  const reload = () => setVersion((version) => version + 1)

  // What's wrong with the address, once the form was sent with it.
  const [emailError, setEmailError] = useState<string | null>(null)

  const invite = async (event: FormEvent) => {
    event.preventDefault()
    // Checked as the server does (see server/src/team/routes.ts), blank included.
    const address = email.trim()
    if (!isEmailAddress(address)) {
      setEmailError('Adresse e-mail invalide.')
      setStatus({ kind: 'idle' })
      return
    }
    setStatus({ kind: 'sending' })
    // As an admin, the only role the page invites with for now (see docs/design/client/admin/equipe.md).
    const result = await api.POST('/api/admin/invite', { body: { email: address, role: 'admin' } })
    if (result.ok) {
      setStatus({ kind: 'success' })
      setEmail('')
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
