import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { DiscordFrame } from './chat-frame'

// What it shows then is checked by the home page's tests, which shows nothing at all until then (see pages/home.test.tsx).
it('shows nothing until its address is known, rather than that the chat is not available', () => {
  const { container } = render(<DiscordFrame address={undefined} />)
  expect(container).toBeEmptyDOMElement()
})

it('keeps the same frame while the address is the same, and makes another one for another address', () => {
  const frame = () => screen.getByTitle('Parking Radio Discord')
  const { rerender } = render(<DiscordFrame address="/one" />)
  const first = frame()
  rerender(<DiscordFrame address="/one" />)
  expect(frame()).toBe(first)
  rerender(<DiscordFrame address="/two" />)
  expect(frame()).not.toBe(first)
  expect(frame()).toHaveAttribute('src', '/two')
})
