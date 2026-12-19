import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Schema } from '../../api/client'
import { held, jsonBody, lineUnder, mockFetch, requestsTo, trackScrolling } from '../../test-utils'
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

// Sends the invite form with this email, and this role, picked first, unless there's none.
function invite(email: string, role?: 'résident' | 'staff' | 'admin') {
  fireEvent.change(screen.getByLabelText('Courriel'), { target: { value: email } })
  if (role) fireEvent.click(screen.getByRole('radio', { name: role }))
  fireEvent.click(screen.getByRole('button', { name: "envoyer l'invitation" }))
}

const roleOf = async (email: string) => (await row(email)).getByRole('combobox', { name: `Rôle : ${email}` })

// The row of the team member with this email, once the list is loaded: the one that starts with it, since others can
// have it too, as who added them.
async function row(email: string) {
  return within(await screen.findByRole('row', { name: (name) => name.startsWith(email) }))
}

describe('Équipe', () => {
  it('shows a confirmation after inviting a new team member, with the role picked, and reloads the list', async () => {
    mockFetch({ ...LOADED, 'POST /api/admin/invite': { ok: true } })
    render(<Team />)
    await row('me@example.com')

    invite('new-staff@example.com', 'staff')

    await waitFor(() => expect(screen.getByText('Invitation envoyée.')).toBeInTheDocument())
    expect(requestsTo('POST', '/api/admin/invite').map(jsonBody)).toEqual([{ email: 'new-staff@example.com', role: 'staff' }])
    expect(screen.getByLabelText('Courriel')).toHaveValue('')
    // The next invite's role is chosen again.
    expect(screen.getAllByRole('radio').filter((radio) => (radio as HTMLInputElement).checked)).toEqual([])
    await waitFor(() => expect(requestsTo('GET', '/api/admin/team-members')).toHaveLength(2))
  })

  it('says what is wrong with an address that is not one, blank included, rather than sending it', async () => {
    mockFetch({ ...LOADED, 'POST /api/admin/invite': { ok: true } })
    render(<Team />)
    await row('me@example.com')
    invite('new-admin@example.com', 'admin')
    await screen.findByText('Invitation envoyée.')

    for (const address of ['foo', 'Admin <admin@example.com>', '']) {
      invite(address, 'admin')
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

  it('has no role picked at first, and only sends the invite once one is', async () => {
    mockFetch({ ...LOADED, 'POST /api/admin/invite': { ok: true } })
    render(<Team />)
    await row('me@example.com')

    const roles = within(screen.getByRole('group', { name: 'Rôle' })).getAllByRole('radio')
    expect(roles.map((radio) => radio.closest('label')!.textContent)).toEqual(['résident', 'staff', 'admin'])
    roles.forEach((radio) => expect(radio).not.toBeChecked())

    invite('new@example.com')
    expect(screen.getByText('Choisissez un rôle.')).toBeInTheDocument()
    expect(roles[0]).toHaveFocus()
    expect(requestsTo('POST', '/api/admin/invite')).toHaveLength(0)

    // Both errors, with the focus on the first field to fix.
    invite('foo')
    expect(screen.getByText('Adresse e-mail invalide.')).toBeInTheDocument()
    expect(screen.getByText('Choisissez un rôle.')).toBeInTheDocument()
    expect(screen.getByLabelText('Courriel')).toHaveFocus()

    fireEvent.click(roles[0])
    expect(screen.queryByText('Choisissez un rôle.')).not.toBeInTheDocument()
    invite('new@example.com')
    await screen.findByText('Invitation envoyée.')
    expect(requestsTo('POST', '/api/admin/invite').map(jsonBody)).toEqual([{ email: 'new@example.com', role: 'resident' }])
  })

  it('shows the error after a failed invite', async () => {
    mockFetch({
      ...LOADED,
      'POST /api/admin/invite': { ok: false, error: 'This email address is already that of a team member who accepted their invite' },
    })
    render(<Team />)

    invite('already-admin@example.com', 'admin')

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
    expect(screen.getAllByRole('columnheader').map((header) => header.textContent)).toEqual(['Courriel', 'Rôle', 'Statut', 'Ajouté', ''])
  })

  it('shows each team member’s role, which admins change for anyone but themselves', async () => {
    mockFetch({ ...LOADED })
    render(<Team />)

    const me = await row('me@example.com')
    expect(me.getByText('admin')).toBeInTheDocument()
    expect(me.queryByRole('combobox')).not.toBeInTheDocument()
    const other = await roleOf('other@example.com')
    expect(other).toHaveValue('admin')
    expect(within(other).getAllByRole('option').map((option) => option.textContent)).toEqual(['résident', 'staff', 'admin'])
    expect(await roleOf('expired@example.com')).toHaveValue('staff')
  })

  it('changes a role as soon as it is picked, and reloads the list', async () => {
    mockFetch({ ...LOADED, 'PUT /api/admin/team-members/other/role': { ok: true, teamMember: { ...ADMINS[1], role: 'staff' } } })
    const confirm = vi.fn(() => true)
    vi.stubGlobal('confirm', confirm)
    render(<Team />)

    const select = await roleOf('other@example.com')
    fireEvent.change(select, { target: { value: 'staff' } })
    // While it's saved, the role picked shows.
    expect(select).toHaveValue('staff')
    expect(select).toBeDisabled()

    await waitFor(() => expect(requestsTo('PUT', '/api/admin/team-members/other/role').map(jsonBody)).toEqual([{ role: 'staff' }]))
    await waitFor(() => expect(requestsTo('GET', '/api/admin/team-members')).toHaveLength(2))
    expect(confirm).not.toHaveBeenCalled()
  })

  it('shows the role the list has once it is loaded again, even when another admin changed it back meanwhile', async () => {
    const listing = (role: Admin['role']) => ({ '/api/admin/team-members': { ok: true, teamMembers: ADMINS.map((each) => (each.id === 'other' ? { ...each, role } : each)) } })
    mockFetch(listing('staff'))
    render(<Team />)
    const select = await roleOf('other@example.com')
    expect(select).toHaveValue('staff')

    mockFetch({ ...listing('admin'), 'PUT /api/admin/team-members/other/role': { ok: true, teamMember: { ...ADMINS[1], role: 'admin' } } })
    fireEvent.change(select, { target: { value: 'admin' } })
    await waitFor(() => expect(requestsTo('GET', '/api/admin/team-members')).toHaveLength(1))
    await waitFor(() => expect(select).toBeEnabled())
    expect(select).toHaveValue('admin')

    // Another admin makes them staff again, which the list has once it's loaded again, e.g. after an invite.
    mockFetch({ ...listing('staff'), 'POST /api/admin/invite': { ok: true } })
    invite('new@example.com', 'résident')
    await waitFor(() => expect(requestsTo('GET', '/api/admin/team-members')).toHaveLength(1))
    await waitFor(() => expect(select).toHaveValue('staff'))
  })

  it('confirms making an active team member a resident, which disconnects their apps, but not an invited one', async () => {
    mockFetch({
      ...LOADED,
      'PUT /api/admin/team-members/other/role': { ok: true, teamMember: { ...ADMINS[1], role: 'resident' } },
      'PUT /api/admin/team-members/invited/role': { ok: true, teamMember: { ...ADMINS[2], role: 'resident' } },
    })
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true)
    vi.stubGlobal('confirm', confirm)
    render(<Team />)

    const other = await roleOf('other@example.com')
    fireEvent.change(other, { target: { value: 'resident' } })
    expect(confirm).toHaveBeenLastCalledWith('other@example.com deviendra résident\u00a0: ses applications connectées, comme Claude, seront déconnectées.')
    await waitFor(() => expect(other).toHaveValue('admin'))
    expect(requestsTo('PUT', '/api/admin/team-members/other/role')).toHaveLength(0)

    fireEvent.change(other, { target: { value: 'resident' } })
    await waitFor(() => expect(requestsTo('PUT', '/api/admin/team-members/other/role').map(jsonBody)).toEqual([{ role: 'resident' }]))

    fireEvent.change(await roleOf('invited@example.com'), { target: { value: 'resident' } })
    await waitFor(() => expect(requestsTo('PUT', '/api/admin/team-members/invited/role').map(jsonBody)).toEqual([{ role: 'resident' }]))
    expect(confirm).toHaveBeenCalledTimes(2)
  })

  it('says why a role could not be changed, under their row, and shows the role they have', async () => {
    const scrolledTo = trackScrolling()
    mockFetch({ ...LOADED, 'PUT /api/admin/team-members/other/role': { ok: false, error: 'No such team member' } })
    render(<Team />)

    const select = await roleOf('other@example.com')
    fireEvent.change(select, { target: { value: 'staff' } })

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Le rôle n'a pas pu être changé : No such team member"))
    expect(lineUnder(select)).toContainElement(screen.getByRole('alert'))
    expect(scrolledTo).toEqual([lineUnder(select)!.querySelector('td > div')])
    expect(select).toHaveValue('admin')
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

    expect(confirm).toHaveBeenCalledWith("Révoquer l'accès de other@example.com ? Cette personne ne sera plus responsable d'aucune session.")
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

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("L'accès n'a pas pu être révoqué : No such team member"))
    expect(lineUnder(other.getByRole('button', { name: 'révoquer' }))).toContainElement(screen.getByRole('alert'))
    // In case the list is out of date, e.g. another team member revoked them already.
    await waitFor(() => expect(requestsTo('GET', '/api/admin/team-members')).toHaveLength(2))
  })

  it('says why an invite could not be revoked', async () => {
    mockFetch({ ...LOADED, 'DELETE /api/admin/team-members/invited': { ok: false, error: 'No such team member' } })
    vi.stubGlobal('confirm', () => true)
    render(<Team />)

    const invited = await row('invited@example.com')
    fireEvent.click(invited.getByRole('button', { name: 'révoquer' }))

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("L'invitation n'a pas pu être révoquée : No such team member"))
    expect(lineUnder(invited.getByRole('button', { name: 'révoquer' }))).toContainElement(screen.getByRole('alert'))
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

  it('invites again with the role just picked, before the list is loaded again', async () => {
    mockFetch(LOADED)
    render(<Team />)
    const invited = await row('invited@example.com')
    const select = await roleOf('invited@example.com')

    const list = held()
    mockFetch({
      '/api/admin/team-members': list.body,
      'PUT /api/admin/team-members/invited/role': { ok: true, teamMember: { ...ADMINS[2], role: 'resident' } },
      'POST /api/admin/invite': { ok: true },
    })
    fireEvent.change(select, { target: { value: 'resident' } })
    await waitFor(() => expect(requestsTo('GET', '/api/admin/team-members')).toHaveLength(1))
    await waitFor(() => expect(select).toBeEnabled())
    expect(select).toHaveValue('resident')

    fireEvent.click(invited.getByRole('button', { name: 'renvoyer' }))
    await waitFor(() => expect(requestsTo('POST', '/api/admin/invite').map(jsonBody)).toEqual([{ email: 'invited@example.com', role: 'resident' }]))
    await list.answer(LOADED['/api/admin/team-members'])
  })

  it("says so when the team members can't be loaded", async () => {
    mockFetch({ ...LOADED, '/api/admin/team-members': { ok: false, error: 'Boom' } })
    render(<Team />)

    expect(await screen.findByRole('alert')).toHaveTextContent("L'équipe n'a pas pu être chargée : Boom")
  })
})
