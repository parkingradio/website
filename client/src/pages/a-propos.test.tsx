import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { MemoryRouter } from 'react-router'
import { APropos } from './a-propos'

function renderAt(address: string) {
  render(
    <MemoryRouter initialEntries={[address]}>
      <APropos />
    </MemoryRouter>,
  )
}

// Expects the page to be in one language only, which its content declares, and the switch marks as the current one.
function expectLanguage(language: 'fr' | 'en') {
  const french = language === 'fr'
  const heading = screen.getByRole('heading', { level: 1, name: french ? 'À propos' : 'About' })
  expect(heading.closest('[lang]')).toHaveAttribute('lang', language)
  expect(screen.queryAllByText(/^Radio Parking, qui opère sous le nom parking\.radio/)).toHaveLength(french ? 1 : 0)
  expect(screen.queryAllByText(/^Radio Parking, operating as parking\.radio/)).toHaveLength(french ? 0 : 1)
  expect(screen.getByRole('link', { current: 'page' })).toHaveAccessibleName(french ? 'français' : 'English')
}

it.each(['/a-propos', '/a-propos?lang=de'])('says what Parking Radio is, in French, at %s', (address) => {
  renderAt(address)
  expectLanguage('fr')
})

it('is in English at ?lang=en', () => {
  renderAt('/a-propos?lang=en')
  expectLanguage('en')
})

it('switches to the other language, at its own address', () => {
  renderAt('/a-propos')
  const english = screen.getByRole('link', { name: 'English' })
  expect(english).toHaveAttribute('href', '/a-propos?lang=en')
  fireEvent.click(english)
  expectLanguage('en')
})
