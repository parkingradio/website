import { describe, expect, it, vi } from 'vitest'
import { createAdmin, inviteLink, teamMemberStatus } from './store.js'
import type { InviteOutcome, TeamStore } from './store.js'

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
  it('invites active team members too, as invited by nobody', async () => {
    const store = storeInviting({ kind: 'invited', token: 'abc', invitee: 'new' })
    await createAdmin(store, 'new@example.com', 'https://parking.radio')
    expect(store.invite).toHaveBeenCalledWith('new@example.com', { active: 'reinvite', invitedBy: null })
  })

  it('says who the invite is for, and gives its link', async () => {
    const said = async (invitee: 'new' | 'pending' | 'active') =>
      createAdmin(storeInviting({ kind: 'invited', token: 'abc', invitee }), 'x@example.com', 'https://parking.radio')

    expect(await said('new')).toMatch(/^Created admin x@example\.com\./)
    expect(await said('pending')).toMatch(/^x@example\.com hadn't accepted their invite yet: earlier links no longer work\./)
    expect(await said('active')).toMatch(/^x@example\.com is already an admin: this link resets their password.*logs them out everywhere\./)
    expect(await said('new')).toMatch(/\nhttps:\/\/parking\.radio\/accept-invite\?token=abc$/)
  })
})
