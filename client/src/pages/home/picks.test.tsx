import { StrictMode } from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router'
import { PlayerProvider } from '../../player/player'
import { held, mockFetch, recordedSet, spaced } from '../../test-utils'
import type { Body } from '../../test-utils'
import { Picks } from './picks'

// The home page's ℗picks (see "℗picks" in docs/design/client/home.md), under the player, which plays them. What else a
// card shows and does is tested with Archives (../archives.test.tsx), and the arrows, which depend on the layout, in a
// browser (e2e/tests/home.spec.ts).

const HAUTE_RIVE = { id: 'haute-rive', title: 'HAUTE RIVE TAKEOVER', start: '2026-11-14T20:00:00-05:00', takeover: { id: 'haute-rive', name: 'Haute Rive' } }

// Not in the order of their dates. The first has no video: its cover plays it without one.
const SETS = [
  recordedSet('cyan', ['Cyan'], '2026-11-02T20:00:00-05:00', { genres: ['ambient'], youtubeVideo: null }),
  recordedSet('aurore', ['Aurore', 'Brume'], HAUTE_RIVE.start, { genres: ['techno', 'acid'], session: HAUTE_RIVE }),
]

function renderPicks(picks: Body | Promise<Body>) {
  mockFetch({
    '/api/weekly-staff-picks': picks,
    '/api/sets/cyan/stream': { ok: true, url: 'https://cdn.test/cyan.m3u8', format: 'aac', expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString() },
  })
  return render(
    <StrictMode>
      <MemoryRouter>
        <PlayerProvider>
          <Picks />
        </PlayerProvider>
      </MemoryRouter>
    </StrictMode>,
  )
}

const section = () => screen.queryByRole('region', { name: '℗picks' })
const cards = () => screen.getAllByRole('listitem')

describe('℗picks', () => {
  it("shows the week's staff picks, in the server's order, with their genres as tags only, and links to Archives", async () => {
    renderPicks({ ok: true, sets: SETS })
    await screen.findAllByRole('listitem')

    expect(cards().map((card) => card.querySelector('.artist')!.textContent)).toEqual(['Cyan', 'Aurore / Brume'])
    expect(cards().map((card) => spaced(card.querySelector('.date')!.textContent))).toEqual(['2 novembre 2026', '14 novembre 2026'])
    expect([...cards()[1].querySelectorAll('.tag, .genre')].map((tag) => tag.textContent)).toEqual(['HAUTE RIVE TAKEOVER', 'techno', 'acid'])
    // The only button of a card is its cover.
    expect(within(cards()[1]).getAllByRole('button')).toHaveLength(1)
    expect(within(section()!).getByRole('link', { name: /^archives\s→$/ })).toHaveAttribute('href', '/archives')
  })

  it('shows without cards, its arrows greyed out, while the picks are read', async () => {
    const { body, answer } = held()
    renderPicks(body)
    expect(within(section()!).getByRole('heading', { name: '℗picks' })).toBeInTheDocument()
    expect(within(section()!).getByRole('link', { name: /^archives\s→$/ })).toBeInTheDocument()
    for (const name of ['sets précédents', 'sets suivants']) {
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-disabled', 'true')
    }
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument()

    await answer({ ok: true, sets: SETS })
    expect(cards()).toHaveLength(2)
  })

  it.each([
    ['can’t be read', { ok: false, error: 'Boom' }],
    ['are none', { ok: true, sets: [] }],
  ])('goes away when the picks %s', async (_, answer) => {
    renderPicks(answer)
    expect(section()).toBeInTheDocument()
    await waitFor(() => expect(section()).not.toBeInTheDocument())
  })

  it('plays a set from its cover, then pauses it', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('maybe')
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
    renderPicks({ ok: true, sets: SETS })

    fireEvent.click(await screen.findByRole('button', { name: 'écouter : Cyan, lundi 2 novembre 2026' }))
    await waitFor(() => expect(play.mock.contexts.at(-1)).toHaveProperty('src', 'https://cdn.test/cyan.m3u8'))
    fireEvent.click(screen.getByRole('button', { name: 'pause : Cyan, lundi 2 novembre 2026' }))
    expect(screen.getByRole('button', { name: 'écouter : Cyan, lundi 2 novembre 2026' })).toBeInTheDocument()
  })
})
