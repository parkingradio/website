import { StrictMode } from 'react'
import { render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router'
import type { Schema } from '../../api/client'
import { PlayerProvider } from '../../player/player'
import { OFF_AIR, PLAYER_ON_AIR_URL, held, mockFetch, named, recordedSet, spaced } from '../../test-utils'
import { Today } from './today'

// Tuesday, December 22, 2026, at 19 h 50 in Québec.
const NOW = new Date('2026-12-23T00:50:00Z')
const MINUTE = 60 * 1000

// A set of a takeover, by `names`, of a session on `day`, in Québec.
const set = (id: string, names: string[], day: string, takeover: string | null = null): Schema<'PublicSet'> =>
  recordedSet(id, names, `${day}T20:00:00-05:00`, {
    session: { id: `${id}-session`, title: takeover ?? 'GUEST MIXES', start: `${day}T20:00:00-05:00`, takeover: takeover ? { id: takeover, name: takeover } : null },
  })

// The rotation from 19 h 37, on air, until past midnight in Québec, as the player asks for it.
const ROTATION = {
  ok: true,
  live: null,
  current: { set: set('rivet', ['Gaspard Rivet'], '2026-10-27', 'PANKRAT TAKEOVER'), startedAt: '2026-12-22T19:37:00-05:00', durationMs: 63 * MINUTE },
  upcoming: [
    { set: set('brulee', ['Clémentine Brûlée'], '2026-10-30'), startsAt: '2026-12-22T20:40:00-05:00', durationMs: 20 * MINUTE },
    { set: set('velane', ['Miro Velane', 'Nox Brumal'], '2026-09-10'), startsAt: '2026-12-22T21:00:00-05:00', durationMs: 120 * MINUTE + 20_000 },
    { set: set('sirene', ['Sirène'], '2026-10-08'), startsAt: '2026-12-22T23:00:20-05:00', durationMs: 100 * MINUTE },
    { set: set('boumix', ['Boumix'], '2026-10-08'), startsAt: '2026-12-23T00:40:20-05:00', durationMs: 55 * MINUTE },
    { set: set('rivet', ['Gaspard Rivet'], '2026-10-27', 'PANKRAT TAKEOVER'), startsAt: '2026-12-23T01:35:20-05:00', durationMs: 63 * MINUTE },
  ],
}
const LIVE = { id: 'liveVideo01', title: 'NUIT EN DIRECT', startedAt: '2026-12-22T19:04:00-05:00' }

function renderToday() {
  return render(
    <StrictMode>
      <MemoryRouter>
        <PlayerProvider>
          <Today />
        </PlayerProvider>
      </MemoryRouter>
    </StrictMode>,
  )
}

// The rows, as they read, once there are some.
async function rows() {
  const list = await screen.findByRole('list', { name: "Aujourd'hui" })
  return within(list).getAllByRole('listitem')
}

describe("Aujourd'hui", () => {
  beforeEach(() => vi.useFakeTimers({ now: NOW, toFake: ['Date'] }))
  afterEach(() => vi.useRealTimers())

  it("lists the rotation's sets as the player knows them, from the set on air, with when each starts, its artist, event, date and length", async () => {
    mockFetch({ [PLAYER_ON_AIR_URL]: ROTATION })
    renderToday()

    expect(screen.getByRole('heading', { level: 2, name: "Aujourd'hui" })).toBeInTheDocument()
    const all = await rows()
    expect(all.map((row) => spaced(row.textContent))).toEqual([
      'rediffusionGaspard RivetPANKRAT TAKEOVER27 oct. 20261 h 03 min',
      '20 h 40Clémentine Brûlée30 oct. 202620 min',
      '21 hMiro Velane / Nox Brumal10 sept. 20262 h 00 min',
      '23 hSirène8 oct. 20261 h 40 min',
      // The first set of tomorrow has its day.
      'mer. 0 h 40Boumix8 oct. 202655 min',
      '1 h 35Gaspard RivetPANKRAT TAKEOVER27 oct. 20261 h 03 min',
    ])
    // The set on air, without a time, but with when it started for what reads it.
    expect(all[0]).toHaveAttribute('aria-current', 'true')
    expect(all[0].querySelector('time')).toBeNull()
    expect(all[0].querySelector('.on-air-dot')).toHaveAttribute('aria-hidden', 'true')
    expect(all.slice(1).every((row) => !row.hasAttribute('aria-current'))).toBe(true)
    expect(all[1].querySelector('time')).toHaveAttribute('dateTime', '2026-12-22T20:40:00-05:00')
    expect(all.map((row) => row.classList.contains('new-day'))).toEqual([false, false, false, false, true, false])
    // Only the takeovers have their event, and what's cut short when it doesn't fit can be read whole.
    expect(all[0].querySelector('.today-event span')).toHaveAttribute('title', 'PANKRAT TAKEOVER')
    expect(all[1].querySelector('.today-event')).toBeEmptyDOMElement()
    expect(all[2].querySelector('.today-artist')).toHaveAttribute('title', 'Miro Velane / Nox Brumal')
    // It can be focused, so that it scrolls with the keyboard.
    expect(screen.getByRole('list', { name: "Aujourd'hui" })).toHaveAttribute('tabIndex', '0')
  })

  it('shows the frame with its list empty until the player knows what’s on air', () => {
    mockFetch({ [PLAYER_ON_AIR_URL]: held().body })
    renderToday()

    const list = screen.getByRole('list', { name: "Aujourd'hui" })
    expect(list).toBeEmptyDOMElement()
    // Nothing to scroll yet.
    expect(list).not.toHaveAttribute('tabIndex')
  })

  it('lists the rotation as it goes on underneath during a live, from the set on air, with when it started', async () => {
    mockFetch({ [PLAYER_ON_AIR_URL]: { ...ROTATION, live: LIVE } })
    renderToday()

    const [first, second] = await rows()
    expect(first).not.toHaveAttribute('aria-current')
    expect(spaced(first.textContent)).toMatch(/^19 h 37Gaspard Rivet/)
    expect(spaced(second.textContent)).toMatch(/^20 h 40/)
  })

  it('never shows the day of the first row, e.g. the set on air since yesterday, during a live just after midnight', async () => {
    // Wednesday, at 0 h 20 in Québec, with the set on air since 23 h 37 on Tuesday.
    vi.setSystemTime(new Date('2026-12-23T05:20:00Z'))
    mockFetch({
      [PLAYER_ON_AIR_URL]: {
        ok: true,
        live: LIVE,
        current: { ...ROTATION.current, startedAt: '2026-12-22T23:37:00-05:00' },
        upcoming: [{ ...ROTATION.upcoming[0], startsAt: '2026-12-23T00:40:00-05:00' }],
      },
    })
    renderToday()

    const all = await rows()
    expect(all.map((row) => spaced(row.querySelector('.today-start')!.textContent))).toEqual(['23 h 37', '0 h 40'])
    expect(all.some((row) => row.classList.contains('new-day'))).toBe(false)
  })

  it('says the radio is off air, with a link to Archives, and has no list', async () => {
    mockFetch({ [PLAYER_ON_AIR_URL]: OFF_AIR })
    renderToday()

    expect(await screen.findByText('La radio est hors ondes pour le moment.', { exact: false })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: named('écouter les archives →') })).toHaveAttribute('href', '/archives')
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
  })

  it("doesn't show during a live while the rotation is off air", async () => {
    mockFetch({ [PLAYER_ON_AIR_URL]: { ...OFF_AIR, live: LIVE } })
    const { container } = renderToday()

    await vi.waitFor(() => expect(container.querySelector('.today')).not.toBeInTheDocument())
  })
})
