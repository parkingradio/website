import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { APropos } from './a-propos'

it('says what Parking Radio is', () => {
  render(<APropos />)

  expect(screen.getByRole('heading', { level: 1, name: 'À propos' })).toBeInTheDocument()
  expect(screen.getByText(/^Parking Radio est une plateforme indépendante/)).toBeInTheDocument()
  expect(screen.getByText(/^Notre pratique prend vie/)).toBeInTheDocument()
})
