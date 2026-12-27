import { describe, expect, it } from 'vitest'
import { NOT_THEIRS, cantChangeApplication, isAtLeast, notForResidents, notTheirs, seesPage } from './roles'

describe('Roles', () => {
  it('lets each role do what the ones before it can', () => {
    expect(isAtLeast('resident', 'resident')).toBe(true)
    expect(isAtLeast('resident', 'staff')).toBe(false)
    expect(isAtLeast('staff', 'resident')).toBe(true)
    expect(isAtLeast('staff', 'admin')).toBe(false)
    expect(isAtLeast('admin', 'staff')).toBe(true)
  })

  it('tells residents what they can’t do, and no one else', () => {
    expect(notForResidents('resident', 'supprimer un artiste')).toBe('Les résidents ne peuvent pas supprimer un artiste.')
    expect(notForResidents('staff', 'supprimer un artiste')).toBeNull()
    expect(notForResidents('admin', 'supprimer un artiste')).toBeNull()
  })

  it('tells residents that they only change an application’s decision and notes, and no one else', () => {
    expect(cantChangeApplication('resident')).toBe("Les résidents ne peuvent modifier que le statut et les notes d'une candidature.")
    expect(cantChangeApplication('staff')).toBeNull()
    expect(cantChangeApplication('admin')).toBeNull()
  })

  it("tells residents that they only change the sessions they're among the assignees of, and no one else", () => {
    const resident = { id: 'resident-id', role: 'resident' as const }
    const assignees = (...ids: string[]) => ({ assignees: ids.map((id) => ({ id })) })
    expect(notTheirs(resident, assignees('resident-id'))).toBeNull()
    expect(notTheirs(resident, assignees('staff-id', 'resident-id'))).toBeNull()
    expect(notTheirs(resident, assignees('staff-id'))).toBe(NOT_THEIRS)
    expect(notTheirs(resident, assignees())).toBe(NOT_THEIRS)
    expect(notTheirs({ id: 'staff-id', role: 'staff' }, assignees())).toBeNull()
  })

  it('shows the pages that add sessions, artists, collectives and applications to staff and admins, but not to residents, and the one that connects YouTube to admins', () => {
    for (const page of ['NewSessionPage', 'NewArtistPage', 'NewCollectivePage', 'NewApplicationPage'] as const) {
      expect(seesPage('admin', page), page).toBe(true)
      expect(seesPage('staff', page), page).toBe(true)
      expect(seesPage('resident', page), page).toBe(false)
    }
    // The end of connecting the YouTube channel is Configuration's.
    expect(seesPage('admin', 'ConnectYouTube')).toBe(true)
    expect(seesPage('staff', 'ConnectYouTube')).toBe(false)
    // Their sections are for every role.
    expect(seesPage('resident', 'ArtistsPage')).toBe(true)
  })
})
