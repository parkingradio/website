import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Schema } from '../../api/client'
import { jsonBody, mockFetch, requestsTo } from '../../test-utils'
import { Team } from './team'
import { dateFormat } from './describe'

const createdAt = '2026-10-01T12:00:00.000Z'
const inviteExpiresAt = '2026-10-15T12:00:00.000Z'
type Admin = Schema<'TeamMember'>
const admin = (fields: Partial<Admin> & Pick<Admin, 'id' | 'email'>): Admin => ({
  role: 'admin',
  status: 'active',
  inviteExpiresAt: null,
  invitedBy: null,
  createdAt,
  you: false,
  ...fields,
})
const ADMINS = [
  admin({ id: 'me', email: 'me@example.com', you: true }),
  admin({ id: 'other', email: 'other@example.com', invitedBy: 'me@example.com' }),
  admin({ id: 'invited', email: 'invited@example.com', status: 'invited', inviteExpiresAt, invitedBy: 'me@example.com' }),
  admin({ id: 'expired', email: 'expired@example.com', role: 'staff', status: 'expired' }),
]
const LOADED = { '/api/admin/team-members': { ok: true, teamMembers: ADMINS } }

function invite(email: string) {
  fireEvent.change(screen.getByLabelText('Courriel'), { target: { value: email } })
  fireEvent.click(screen.getByRole('button', { name: "envoyer l'invitation" }))
}

// The row of the team member with this email, once the list is loaded: the one that starts with it, since others can
// have it too, as who added them.
async function row(email: string) {
  return within(await screen.findByRole('row', { name: (name) => name.startsWith(email) }))
}

describe('Équipe', () => {
  it('shows a confirmation after inviting a new team member, as an admin, and reloads the list', async () => {
    mockFetch({ ...LOADED, 'POST /api/admin/invite': { ok: true } })
    render(<Team />)
    await row('me@example.com')

    invite('new-admin@example.com')

    await waitFor(() => expect(screen.getByText('Invitation envoyée.')).toBeInTheDocument())
    expect(requestsTo('POST', '/api/admin/invite').map(jsonBody)).toEqual([{ email: 'new-admin@example.com', role: 'admin' }])
    expect(screen.getByLabelText('Courriel')).toHaveValue('')
    await waitFor(() => expect(requestsTo('GET', '/api/admin/team-members')).toHaveLength(2))
  })

  it('says what is wrong with an address that is not one, blank included, rather than sending it', async () => {
    mockFetch({ ...LOADED, 'POST /api/admin/invite': { ok: true } })
    render(<Team />)
    await row('me@example.com')
    invite('new-admin@example.com')
    await screen.findByText('Invitation envoyée.')

    for (const address of ['foo', 'Admin <admin@example.com>', '']) {
      invite(address)
      expect(screen.getByText('Adresse e-mail invalide.')).toBeInTheDocument()
      expect(screen.getByLabelText('Courriel')).toHaveAttribute('aria-invalid', 'true')
      // What an earlier invite said no longer stays.
      expect(screen.queryByText('Invitation envoyée.')).not.toBeInTheDocument()
    }
    expect(requestsTo('POST', '/api/admin/invite')).toHaveLength(1)

    fireEvent.change(screen.getByLabelText('Courriel'), { target: { value: 'new' } })
    expect(screen.queryByText('Adresse e-mail invalide.')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Courriel')).not.toHaveAttribute('aria-invalid')
  })

  it('shows the error after a failed invite', async () => {
    mockFetch({
      ...LOADED,
      'POST /api/admin/invite': { ok: false, error: 'This email address is already that of a team member who accepted their invite' },
    })
    render(<Team />)

    invite('already-admin@example.com')

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        "L'invitation n'a pas pu être envoyée : This email address is already that of a team member who accepted their invite",
      ),
    )
  })

  it('has a section to add a team member, and one that lists the team members', async () => {
    mockFetch({ ...LOADED })
    render(<Team />)

    expect(screen.getByRole('heading', { level: 1, name: 'Équipe' })).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toEqual(['Ajouter un membre', "Membres de l'équipe"])
    await row('me@example.com')
  })

  it('lists the team members, with their status and who added them', async () => {
    mockFetch({ ...LOADED })
    render(<Team />)

    const added = dateFormat.format(new Date(createdAt))
    const me = await row('me@example.com')
    expect(me.getByText('me@example.com (vous)')).toBeInTheDocument()
    expect(me.getByText('actif')).toBeInTheDocument()
    expect(me.getByText(added)).toBeInTheDocument()
    expect((await row('other@example.com')).getByText(`${added}, par me@example.com`)).toBeInTheDocument()
    // In Québec time.
    expect((await row('invited@example.com')).getByText('invitation envoyée, expire le 15 octobre 2026 à 8 h')).toBeInTheDocument()
    expect((await row('expired@example.com')).getByText('invitation expirée')).toBeInTheDocument()
  })

  it('lets team members revoke anyone but themselves, and invite again those who have not accepted', async () => {
    mockFetch({ ...LOADED })
    render(<Team />)

    const buttons = async (email: string) => (await row(email)).queryAllByRole('button').map((button) => button.textContent)
    expect(await buttons('me@example.com')).toEqual([])
    expect(await buttons('other@example.com')).toEqual(['révoquer'])
    expect(await buttons('invited@example.com')).toEqual(['renvoyer', 'révoquer'])
    expect(await buttons('expired@example.com')).toEqual(['renvoyer', 'révoquer'])
  })

  it('revokes a team member once confirmed, and reloads the list', async () => {
    mockFetch({ ...LOADED, 'DELETE /api/admin/team-members/other': { ok: true } })
    const confirm = vi.fn(() => true)
    vi.stubGlobal('confirm', confirm)
    render(<Team />)

    fireEvent.click((await row('other@example.com')).getByRole('button', { name: 'révoquer' }))

    expect(confirm).toHaveBeenCalledWith("Révoquer l'accès de other@example.com ? Les sessions dont cette personne est responsable n'auront plus de responsable.")
    await waitFor(() => expect(requestsTo('DELETE', '/api/admin/team-members/other')).toHaveLength(1))
    await waitFor(() => expect(requestsTo('GET', '/api/admin/team-members')).toHaveLength(2))
  })

  it("doesn't revoke anyone unless confirmed", async () => {
    mockFetch({ ...LOADED })
    const confirm = vi.fn(() => false)
    vi.stubGlobal('confirm', confirm)
    render(<Team />)

    fireEvent.click((await row('invited@example.com')).getByRole('button', { name: 'révoquer' }))

    expect(confirm).toHaveBeenCalledWith("Révoquer l'invitation de invited@example.com ?")
    expect(requestsTo('DELETE', '/api/admin/team-members/invited')).toHaveLength(0)
  })

  it('says why a team member could not be revoked', async () => {
    mockFetch({ ...LOADED, 'DELETE /api/admin/team-members/other': { ok: false, error: 'No such team member' } })
    vi.stubGlobal('confirm', () => true)
    render(<Team />)

    const other = await row('other@example.com')
    fireEvent.click(other.getByRole('button', { name: 'révoquer' }))

    await waitFor(() => expect(other.getByRole('alert')).toHaveTextContent("L'accès n'a pas pu être révoqué : No such team member"))
    // In case the list is out of date, e.g. another team member revoked them already.
    await waitFor(() => expect(requestsTo('GET', '/api/admin/team-members')).toHaveLength(2))
  })

  it('says why an invite could not be revoked', async () => {
    mockFetch({ ...LOADED, 'DELETE /api/admin/team-members/invited': { ok: false, error: 'No such team member' } })
    vi.stubGlobal('confirm', () => true)
    render(<Team />)

    const invited = await row('invited@example.com')
    fireEvent.click(invited.getByRole('button', { name: 'révoquer' }))

    await waitFor(() => expect(invited.getByRole('alert')).toHaveTextContent("L'invitation n'a pas pu être révoquée : No such team member"))
  })

  it('invites again a team member who has not accepted their invite, with their role', async () => {
    mockFetch({ ...LOADED, 'POST /api/admin/invite': { ok: true } })
    render(<Team />)

    const expired = await row('expired@example.com')
    fireEvent.click(expired.getByRole('button', { name: 'renvoyer' }))

    await waitFor(() => expect(expired.getByText('Invitation renvoyée.')).toBeInTheDocument())
    expect(requestsTo('POST', '/api/admin/invite').map(jsonBody)).toEqual([{ email: 'expired@example.com', role: 'staff' }])
    await waitFor(() => expect(requestsTo('GET', '/api/admin/team-members')).toHaveLength(2))
  })

  it("says so when the team members can't be loaded", async () => {
    mockFetch({ ...LOADED, '/api/admin/team-members': { ok: false, error: 'Boom' } })
    render(<Team />)

    expect(await screen.findByRole('alert')).toHaveTextContent("L'équipe n'a pas pu être chargée : Boom")
  })
})
