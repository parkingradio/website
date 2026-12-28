import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Confidentialite } from './confidentialite'

describe('Confidentialite', () => {
  it('gives the date of its last update and the address that requests go to', () => {
    render(<Confidentialite />)

    expect(screen.getByRole('heading', { level: 1, name: 'Politique de confidentialité' })).toBeInTheDocument()
    expect(screen.getByText(/Dernière mise à jour\s: \d{1,2} \S+ \d{4}/)).toBeInTheDocument()
    for (const link of screen.getAllByRole('link', { name: 'contact@parking.radio' })) {
      expect(link).toHaveAttribute('href', 'mailto:contact@parking.radio')
    }
  })
})
