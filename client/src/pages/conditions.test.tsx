import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { Conditions } from './conditions'

describe('Conditions', () => {
  it("gives the date of its last update, and links to YouTube's terms in a new tab", () => {
    render(
      <MemoryRouter>
        <Conditions />
      </MemoryRouter>,
    )

    expect(screen.getByRole('heading', { level: 1, name: "Conditions d'utilisation" })).toBeInTheDocument()
    expect(screen.getByText(/Dernière mise à jour\s: \d{1,2} \S+ \d{4}/)).toBeInTheDocument()
    const youtube = screen.getByRole('link', { name: "conditions d'utilisation de YouTube" })
    expect(youtube).toHaveAttribute('href', 'https://www.youtube.com/t/terms')
    expect(youtube).toHaveAttribute('target', '_blank')
    expect(screen.getByRole('link', { name: 'contact@parking.radio' })).toHaveAttribute('href', 'mailto:contact@parking.radio')
  })
})
