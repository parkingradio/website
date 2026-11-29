import { StrictMode } from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Schema } from '../../api/client'
import { ConfigContext } from '../../config-context'
import type { ConfigState } from '../../config-context'
import { ON_AIR_SET, configWith, mockFetch, requestsTo } from '../../test-utils'
import { RotationBanner } from './rotation-banner'

const track = (id: string, artist: string): Schema<'RadioTrack'> => ({ id, artist, event: null, date: null, durationMs: 3_600_000 })

// A set of the rotation of sets of guest mixes, played by `performers`.
const set = (id: string, ...performers: string[]): Schema<'OnAirSet'> => ({ ...ON_AIR_SET, id, performers: performers.map((name) => ({ id: name, name })) })
const aired = (onAir: Schema<'OnAirSet'>) => ({ set: onAir, startsAt: '2026-10-23T21:00:00.000Z', durationMs: 3_600_000 })

const LOADING: ConfigState = { kind: 'loading' }
const PLAYLIST = configWith({})
const SETS = configWith({ 'rotation-de-sets': true })

function renderBanner(config: ConfigState = PLAYLIST) {
  return render(
    <StrictMode>
      <ConfigContext value={config}>
        <RotationBanner />
      </ConfigContext>
    </StrictMode>,
  )
}

describe('RotationBanner', () => {
  it('lists the artists of the playlist from the set on air, once per set, and how wide they are', async () => {
    // The width of the names, twice, in a 20px font.
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(1200)
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({ fontSize: '20px' } as CSSStyleDeclaration)
    mockFetch({
      '/api/radio': {
        current: { track: track('2', 'BRAVO'), startedAt: '2026-10-23T20:00:00.000Z' },
        upcoming: [track('3', 'Charlie'), track('1', 'ALPHA'), track('4', 'BRAVO')],
      },
    })
    renderBanner()

    // Twice, so that it loops without a gap, but only read once by screen readers.
    const [names, again] = await screen.findAllByText('BRAVO · Charlie · ALPHA · BRAVO ·')
    expect(names).not.toHaveAttribute('aria-hidden')
    expect(again).toHaveAttribute('aria-hidden', 'true')
    // In ems, which the stylesheet turns into how long they take to scroll by.
    expect(names.parentElement!.style.getPropertyValue('--width')).toBe('30')
    // Asked for without `upcoming`, so with every set that comes next, and without a body.
    const [request] = requestsTo('GET', '/api/radio')
    expect(new Headers(request.headers).has('Content-Type')).toBe(false)
  })

  it('lists the artists of the rotation of sets, from the set on air, for one round, once the flag is on', async () => {
    mockFetch({
      '/api/on-air': {
        ok: true,
        current: { set: set('2', 'Brume', 'Cyan'), startedAt: '2026-10-23T20:00:00.000Z', durationMs: 3_600_000 },
        upcoming: [aired(set('3', 'Aurore')), aired(set('1'))],
      },
    })
    renderBanner(SETS)

    // A set without performers anymore goes by its session's title.
    await screen.findAllByText('Brume / Cyan · Aurore · GUEST MIXES ·')
    // Without `upcoming`, so with one round of the rotation, and not the playlist.
    expect(requestsTo('GET', '/api/on-air')).not.toHaveLength(0)
    expect(requestsTo('GET', '/api/radio')).toHaveLength(0)
  })

  it('shows its band, and asks for nothing, until it knows whether the flag is on', async () => {
    mockFetch()
    const { container } = renderBanner(LOADING)

    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(container.querySelector('.rotation-banner')).toBeInTheDocument()
    expect(container.querySelector('.rotation-banner-track')).not.toBeInTheDocument()
    expect(vi.mocked(fetch)).not.toHaveBeenCalled()
  })

  it.each([PLAYLIST, SETS])('shows its band while it reads the rotation', (config) => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
    const { container } = renderBanner(config)

    expect(container.querySelector('.rotation-banner')).toBeInTheDocument()
    expect(container.querySelector('.rotation-banner-track')).not.toBeInTheDocument()
  })

  it.each([
    ['the playlist is off air', PLAYLIST, () => mockFetch({ '/api/radio': { ok: false, error: 'Off air' } })],
    ['the rotation of sets is off air', SETS, () => mockFetch({ '/api/on-air': { ok: true, current: null, upcoming: [] } })],
    ["the rotation of sets can't be read", SETS, () => mockFetch({ '/api/on-air': { ok: false, error: 'Boom' } })],
    ['the server is unreachable', PLAYLIST, () => vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed'))))],
  ])("doesn't show when %s", async (_, config, stub) => {
    stub()
    const { container } = renderBanner(config)

    await waitFor(() => expect(container.querySelector('.rotation-banner')).not.toBeInTheDocument())
  })
})
