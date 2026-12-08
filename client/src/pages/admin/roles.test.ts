import { describe, expect, it } from 'vitest'
import { cantChangeApplication, isAtLeast, notForResidents, seesPage } from './roles'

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

  it('shows the pages that add sessions, artists, collectives and applications to staff and admins, but not to residents', () => {
    for (const page of ['NewSessionPage', 'NewArtistPage', 'NewCollectivePage', 'NewApplicationPage'] as const) {
      expect(seesPage('admin', page), page).toBe(true)
      expect(seesPage('staff', page), page).toBe(true)
      expect(seesPage('resident', page), page).toBe(false)
    }
    // Their sections are for every role.
    expect(seesPage('resident', 'ArtistsPage')).toBe(true)
  })
})
