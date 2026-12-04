import { describe, expect, it } from 'vitest'
import { isAtLeast, notForResidents } from './roles'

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
})
