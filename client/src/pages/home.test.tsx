import { StrictMode } from 'react'
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PlayerProvider } from '../player/player'
import { MemoryRouter } from 'react-router'
import { PictureProvider } from '../video/picture-provider'
import { Home } from './home'

describe('Home', () => {
  // The rotation banner and the player, whose knowledge of what's on air the radio's picture shows, ask for what they show
  // (see their own tests): here, they wait for it.
  beforeEach(() => vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {}))))

  it("shows the rotation banner, the radio's picture and the Discord chat", () => {
    const { container } = render(
      <StrictMode>
        <MemoryRouter>
          <PlayerProvider>
            <PictureProvider bar={null}>
              <Home />
            </PictureProvider>
          </PlayerProvider>
        </MemoryRouter>
      </StrictMode>,
    )
    expect(container.querySelector('.rotation-banner')).toBeInTheDocument()
    expect(container.querySelector('.youtube-player')).toBeInTheDocument()
    expect(screen.getByTitle('Parking Radio Discord')).toHaveAttribute(
      'src',
      'https://e.widgetbot.io/channels/1516532918527328428/1516532918527328431',
    )
  })
})
