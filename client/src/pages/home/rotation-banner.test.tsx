import { StrictMode } from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Schema } from '../../api/client'
import { OFF_AIR, ON_AIR_SET, mockFetch, requestsTo } from '../../test-utils'
import { RotationBanner } from './rotation-banner'

// A set of the rotation of sets of guest mixes, played by `performers`.
const set = (id: string, ...performers: string[]): Schema<'PublicSet'> => ({ ...ON_AIR_SET, id, performers: performers.map((name) => ({ id: name, name })) })
const aired = (onAir: Schema<'PublicSet'>) => ({ set: onAir, startsAt: '2026-10-23T21:00:00.000Z', durationMs: 3_600_000 })

function renderBanner() {
  return render(
    <StrictMode>
      <RotationBanner />
    </StrictMode>,
  )
}

describe('RotationBanner', () => {
  it('lists the artists of the rotation of sets from the set on air, for one round, once per set, and how wide they are', async () => {
    // The width of the names, twice, in a 20px font.
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(1200)
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({ fontSize: '20px' } as CSSStyleDeclaration)
    mockFetch({
      '/api/on-air': {
        ok: true,
        current: { set: set('2', 'Brume', 'Cyan'), startedAt: '2026-10-23T20:00:00.000Z', durationMs: 3_600_000 },
        upcoming: [aired(set('3', 'Aurore')), aired(set('1'))],
      },
    })
    renderBanner()

    // Twice, so that it loops without a gap, but only read once by screen readers. A set without performers anymore goes
    // by its session's title.
    const [names, again] = await screen.findAllByText('Brume / Cyan · Aurore · GUEST MIXES ·')
    expect(names).not.toHaveAttribute('aria-hidden')
    expect(again).toHaveAttribute('aria-hidden', 'true')
    // In ems, which the stylesheet turns into how long they take to scroll by.
    expect(names.parentElement!.style.getPropertyValue('--width')).toBe('30')
    // Asked for without `upcoming`, so with one round of the rotation, and without a body.
    const [request] = requestsTo('GET', '/api/on-air')
    expect(new Headers(request.headers).has('Content-Type')).toBe(false)
  })

  it('shows its band while it reads the rotation', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
    const { container } = renderBanner()

    expect(container.querySelector('.rotation-banner')).toBeInTheDocument()
    expect(container.querySelector('.rotation-banner-track')).not.toBeInTheDocument()
  })

  it.each([
    ['the radio is off air', () => mockFetch({ '/api/on-air': OFF_AIR })],
    ["the rotation can't be read", () => mockFetch({ '/api/on-air': { ok: false, error: 'Boom' } })],
    ['the server is unreachable', () => vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed'))))],
  ])("doesn't show when %s", async (_, stub) => {
    stub()
    const { container } = renderBanner()

    await waitFor(() => expect(container.querySelector('.rotation-banner')).not.toBeInTheDocument())
  })
})
