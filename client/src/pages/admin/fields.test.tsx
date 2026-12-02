import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { shownTime } from '../../test-utils'
import { TimeInput } from './fields'

describe('TimeInput', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('writes « h » between the hour and the minute, even where Intl writes French times « 21:00 », as Safari does', () => {
    const formatToParts = Intl.DateTimeFormat.prototype.formatToParts
    vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts').mockImplementation(function (this: Intl.DateTimeFormat, date) {
      return formatToParts.call(this, date).map((part) => (part.type === 'literal' && part.value === ' h ' ? { ...part, value: ':' } : part))
    })
    expect(new Intl.DateTimeFormat('fr-CA', { hour: 'numeric', minute: '2-digit' }).formatToParts(new Date()).map(({ value }) => value)).toContain(':')

    render(<TimeInput value="21:00" onChange={() => {}} aria-label="heure" />)
    expect(shownTime(screen.getByRole('group', { name: 'heure' }))).toBe('21 h 00')
  })
})
