import { describe, expect, it } from 'vitest'
import { isAtLeast, onlyFor } from './roles'

describe('Roles', () => {
  it('lets each role do what the ones before it can', () => {
    expect(isAtLeast('resident', 'resident')).toBe(true)
    expect(isAtLeast('resident', 'staff')).toBe(false)
    expect(isAtLeast('staff', 'resident')).toBe(true)
    expect(isAtLeast('staff', 'admin')).toBe(false)
    expect(isAtLeast('admin', 'staff')).toBe(true)
  })

  it('says why a role can’t do something, naming who can', () => {
    expect(onlyFor('resident', 'staff', 'supprimer un artiste')).toBe('Seuls le staff et les admins peuvent supprimer un artiste.')
    expect(onlyFor('staff', 'staff', 'supprimer un artiste')).toBeNull()
    expect(onlyFor('admin', 'staff', 'supprimer un artiste')).toBeNull()
    expect(onlyFor('staff', 'admin', 'modifier la configuration')).toBe('Seuls les admins peuvent modifier la configuration.')
    expect(onlyFor('admin', 'admin', 'modifier la configuration')).toBeNull()
  })
})
