import { StrictMode } from 'react'
import { render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router'
import { ConfigContext } from '../config-context'
import type { ConfigState } from '../config-context'
import { PlayerProvider } from '../player/player'
import { CONFIG, configWith, spaced } from '../test-utils'
import { PictureProvider } from '../video/picture-provider'
import { Home } from './home'

const LOADING: ConfigState = { kind: 'loading' }
const ON = configWith({ 'nouvel-accueil': true })
const OFF = configWith({})

// The page, with the configuration `config`, which `rerender` changes, e.g. once it's read.
function renderHome(config: ConfigState) {
  const page = (config: ConfigState) => (
    <StrictMode>
      <ConfigContext value={config}>
        <MemoryRouter>
          <PlayerProvider>
            <PictureProvider bar={null}>
              <Home />
            </PictureProvider>
          </PlayerProvider>
        </MemoryRouter>
      </ConfigContext>
    </StrictMode>
  )
  const rendered = render(page(config))
  return { ...rendered, rerender: (config: ConfigState) => rendered.rerender(page(config)) }
}

describe('Home', () => {
  // The band and the player, whose knowledge of what's on air the radio's picture shows, ask for what they show (see their
  // own tests): here, they wait for it.
  beforeEach(() => vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {}))))

  it("shows the band, then the radio's picture and the chat, side by side, then « Aujourd'hui », then ℗picks, then the links to À propos and Appliquer, while the `nouvel-accueil` flag is on", () => {
    const { container } = renderHome(ON)

    const home = container.querySelector('.home')!
    expect(home.firstElementChild).toHaveClass('band')
    const row = home.querySelector('.home-row')!
    expect(row.children[0].querySelector('.youtube-player')).toBeInTheDocument()
    const chat = screen.getByRole('complementary', { name: 'chat Discord' })
    expect(row.children[1]).toBe(chat)
    expect(within(chat).getByTitle('Parking Radio Discord')).toHaveAttribute('src', CONFIG.chatAddress)
    // What « Aujourd'hui » and ℗picks show is checked by their own tests (home/today.test.tsx and home/picks.test.tsx).
    const today = row.nextElementSibling!
    expect(today).toHaveClass('today')
    const picks = today.nextElementSibling!
    expect(picks).toBe(screen.getByRole('region', { name: '℗picks' }))
    const links = picks.nextElementSibling as HTMLElement
    expect(within(links).getAllByRole('link').map((link) => [spaced(link.textContent), link.getAttribute('href')])).toEqual([
      ['À propos → le projet parking.radio', '/a-propos'],
      ['Appliquer → jouer à parking.radio', '/appliquer'],
    ])
    expect(links).toBe(home.lastElementChild)
    expect(container.querySelector('.rotation-banner')).not.toBeInTheDocument()
  })

  it("says that the chat isn't available, in its place, when there's none", () => {
    renderHome(configWith({ 'nouvel-accueil': true }, { chatAddress: null }))

    expect(screen.getByRole('complementary', { name: 'chat Discord' })).toHaveTextContent("Le chat n'est pas disponible pour le moment.")
    expect(screen.queryByTitle('Parking Radio Discord')).not.toBeInTheDocument()
  })

  it('shows the legacy page while the flag is off', () => {
    const { container } = renderHome(OFF)

    // What it shows is checked by its own tests (home-legacy.test.tsx).
    expect(container.querySelector('.rotation-banner')).toBeInTheDocument()
    expect(container.querySelector('.band')).not.toBeInTheDocument()
    expect(container.querySelector('.home-links')).not.toBeInTheDocument()
    expect(screen.queryByRole('complementary', { name: 'chat Discord' })).not.toBeInTheDocument()
  })

  it("shows nothing until it knows whether the flag is on, in the element that then wraps the band and the picture's box", () => {
    const page = renderHome(LOADING)
    const home = page.container.querySelector('.home')!
    expect(home).toBeEmptyDOMElement()

    page.rerender(ON)
    expect(page.container.querySelector('.home')).toBe(home)
    expect(home.querySelector('.band')).toBeInTheDocument()
    expect(home.querySelector('.youtube-player')).toBeInTheDocument()
  })

  it('shows the legacy page, without the chat, when the configuration can’t be read', () => {
    const { container } = renderHome({ kind: 'failed' })

    expect(container.querySelector('.rotation-banner')).toBeInTheDocument()
    expect(screen.getByText("Le chat n'est pas disponible pour le moment.")).toBeInTheDocument()
  })
})
