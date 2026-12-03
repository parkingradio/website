import { describe, expect, it, vi } from 'vitest'
import { createAdmin, inviteLink, teamMemberStatus } from './store.js'
import type { InviteOutcome, TeamStore } from './store.js'
import type { Role } from './roles.js'

function storeInviting(outcome: InviteOutcome) {
  return { invite: vi.fn<TeamStore['invite']>(async () => outcome) }
}

describe('teamMemberStatus', () => {
  const now = new Date('2026-10-14T12:00:00Z')
  const later = new Date('2026-10-15T12:00:00Z')
  const earlier = new Date('2026-10-13T12:00:00Z')

  it('is active once the team member has chosen their password, whatever their invites', () => {
    expect(teamMemberStatus({ active: true, inviteExpiresAt: null }, now)).toBe('active')
    expect(teamMemberStatus({ active: true, inviteExpiresAt: later }, now)).toBe('active')
  })

  it('is invited while their invite lasts, and expired after, or once it was cleaned up', () => {
    expect(teamMemberStatus({ active: false, inviteExpiresAt: later }, now)).toBe('invited')
    expect(teamMemberStatus({ active: false, inviteExpiresAt: earlier }, now)).toBe('expired')
    expect(teamMemberStatus({ active: false, inviteExpiresAt: now }, now)).toBe('expired')
    expect(teamMemberStatus({ active: false, inviteExpiresAt: null }, now)).toBe('expired')
  })
})

describe('inviteLink', () => {
  it('leads to the page where team members choose their password', () => {
    expect(inviteLink('https://parking.radio', 'abc')).toBe('https://parking.radio/accept-invite?token=abc')
  })
})

describe('createAdmin', () => {
  it('invites new team members as admins, and active team members too, as invited by nobody', async () => {
    const store = storeInviting({ kind: 'invited', token: 'abc', invitee: 'new', role: 'admin' })
    await createAdmin(store, 'new@example.com', 'https://parking.radio')
    expect(store.invite).toHaveBeenCalledWith('new@example.com', { active: 'reinvite', invitedBy: null, role: 'admin' })
  })

  it('says who the invite is for, with the role they keep, and gives its link', async () => {
    const said = async (invitee: 'new' | 'pending' | 'active', role: Role = 'admin') =>
      createAdmin(storeInviting({ kind: 'invited', token: 'abc', invitee, role }), 'x@example.com', 'https://parking.radio')

    expect(await said('new')).toMatch(/^Created admin x@example\.com\./)
    expect(await said('pending', 'staff')).toMatch(/^x@example\.com hadn't accepted their invite yet: earlier links no longer work\. They stay staff\./)
    expect(await said('active', 'resident')).toMatch(
      /^x@example\.com is already on the team, as a resident: this link resets their password.*logs them out everywhere, and doesn't change their role\./,
    )
    expect(await said('active')).toMatch(/^x@example\.com is already on the team, as an admin:/)
    expect(await said('new')).toMatch(/\nhttps:\/\/parking\.radio\/accept-invite\?token=abc$/)
  })
})
