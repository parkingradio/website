import { StrictMode } from 'react'
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfigContext } from '../config-context'
import { PlayerProvider } from '../player/player'
import { MemoryRouter } from 'react-router'
import { CONFIG, configWith } from '../test-utils'
import { PictureProvider } from '../video/picture-provider'
import { HomeLegacy } from './home-legacy'

// The home page as it was, which shows while the `nouvel-accueil` flag is off (see docs/design/client/home-legacy.md).
describe('HomeLegacy', () => {
  // The rotation banner and the player, whose knowledge of what's on air the radio's picture shows, ask for what they show
  // (see their own tests): here, they wait for it.
  beforeEach(() => vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {}))))

  it("shows the rotation banner, the radio's picture and the Discord chat", () => {
    const { container } = render(
      <StrictMode>
        <ConfigContext value={configWith({})}>
          <MemoryRouter>
            <PlayerProvider>
              <PictureProvider bar={null}>
                <HomeLegacy />
              </PictureProvider>
            </PlayerProvider>
          </MemoryRouter>
        </ConfigContext>
      </StrictMode>,
    )
    expect(container.querySelector('.rotation-banner')).toBeInTheDocument()
    expect(container.querySelector('.youtube-player')).toBeInTheDocument()
    expect(screen.getByTitle('Parking Radio Discord')).toHaveAttribute('src', CONFIG.chatAddress)
  })
})
