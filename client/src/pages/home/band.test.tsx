import { StrictMode } from 'react'
import { render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Schema } from '../../api/client'
import { OFF_AIR, ON_AIR_SET, mockFetch, requestsTo } from '../../test-utils'
import { Band } from './band'

// A set of the rotation of sets of guest mixes, played by `performers`.
const set = (id: string, ...performers: string[]): Schema<'PublicSet'> => ({ ...ON_AIR_SET, id, performers: performers.map((name) => ({ id: name, name })) })
const aired = (onAir: Schema<'PublicSet'>) => ({ set: onAir, startsAt: '2026-10-23T21:00:00.000Z', durationMs: 3_600_000 })

function renderBand() {
  return render(
    <StrictMode>
      <Band />
    </StrictMode>,
  )
}

describe('Band', () => {
  it('lists the artists of the rotation of sets from the set on air, for one round, once per set, apart, scrolling at 45 px per second', async () => {
    // The width of the names, twice.
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(1800)
    mockFetch({
      '/api/on-air': {
        ok: true,
        current: { set: set('2', 'Brume', 'Cyan'), startedAt: '2026-10-23T20:00:00.000Z', durationMs: 3_600_000 },
        upcoming: [aired(set('3', 'Aurore')), aired(set('1'))],
      },
    })
    renderBand()

    // A list, so that screen readers and what's copied keep the names apart, without anything else between them. A set
    // without performers anymore goes by its session's title.
    const names = await screen.findByRole('list', { name: 'rotation' })
    expect(within(names).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Brume / Cyan', 'Aurore', 'GUEST MIXES'])
    // Twice, so that it loops without a gap, but only read once by screen readers.
    const [, again] = document.querySelectorAll('.band ul')
    expect(again).toHaveAttribute('aria-hidden', 'true')
    expect(again.textContent).toBe(names.textContent)
    // How long one copy of the names takes to scroll by.
    expect((names.parentElement as HTMLElement).style.getPropertyValue('--duration')).toBe('20s')
    // Asked for without `upcoming`, so with one round of the rotation, and without a body.
    const [request] = requestsTo('GET', '/api/on-air')
    expect(new Headers(request.headers).has('Content-Type')).toBe(false)
  })

  it('goes on during a live, since the rotation goes on underneath', async () => {
    mockFetch({
      '/api/on-air': {
        ok: true,
        live: { id: 'liveVideo01', title: 'NUIT EN DIRECT', startedAt: '2026-10-23T20:30:00.000Z' },
        current: { set: set('2', 'Brume'), startedAt: '2026-10-23T20:00:00.000Z', durationMs: 3_600_000 },
        upcoming: [aired(set('3', 'Aurore'))],
      },
    })
    renderBand()

    const names = await screen.findByRole('list', { name: 'rotation' })
    expect(within(names).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Brume', 'Aurore'])
  })

  it('reads the rotation again each time it shows', async () => {
    const answer = (name: string) => ({
      ok: true,
      current: { set: set('2', name), startedAt: '2026-10-23T20:00:00.000Z', durationMs: 3_600_000 },
      upcoming: [],
    })
    mockFetch({ '/api/on-air': answer('Brume') })
    const { unmount } = renderBand()
    expect(await screen.findByText('Brume', { selector: '[aria-label="rotation"] li' })).toBeInTheDocument()
    unmount()

    mockFetch({ '/api/on-air': answer('Aurore') })
    renderBand()
    expect(await screen.findByText('Aurore', { selector: '[aria-label="rotation"] li' })).toBeInTheDocument()
  })

  it('shows, empty, while it reads the rotation', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
    const { container } = renderBand()

    expect(container.querySelector('.band')).toBeEmptyDOMElement()
  })

  it.each([
    ['the radio is off air', () => mockFetch({ '/api/on-air': OFF_AIR })],
    ["the rotation can't be read", () => mockFetch({ '/api/on-air': { ok: false, error: 'Boom' } })],
    ['the server is unreachable', () => vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed'))))],
  ])("doesn't show when %s", async (_, stub) => {
    stub()
    const { container } = renderBand()

    await waitFor(() => expect(container.querySelector('.band')).not.toBeInTheDocument())
  })
})
