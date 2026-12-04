import { act, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Schema } from '../../api/client'
import { asRole, mockFetch, requestsTo } from '../../test-utils'
import { Direct } from './direct'

const URL = '/api/admin/video/live'
const LIVE = { id: 'liveVideo01', title: 'NUIT EN DIRECT', startedAt: '2026-11-28T21:00:12-05:00' }
const SCHEDULED = [
  { id: 'scheduled01', title: 'KATAMINA', scheduledStart: '2026-11-29T20:00:00-05:00' },
  { id: 'scheduled02', title: 'PROCHAINE NUIT', scheduledStart: '2026-11-30T21:30:00-05:00' },
]

function answer(fields: Partial<Schema<'VideoLive'>> | 'failure') {
  mockFetch({
    [URL]: fields === 'failure' ? { ok: false, error: 'The YouTube credentials cannot be loaded right now' } : { ok: true, credentialsEntered: true, live: null, scheduled: [], error: null, ...fields },
  })
}

function renderPage(role: Schema<'TeamRole'> = 'admin') {
  return render(<MemoryRouter>{asRole(role, <Direct />)}</MemoryRouter>)
}

const video = (container: HTMLElement) => container.querySelector('iframe')
const requests = () => requestsTo('GET', URL).length

// Lets 30 seconds pass, after which the page asks again, until it has had the server's next answer. Testing Library's
// waitFor can't be used, since its own timeout would pass with the time, unlike vitest's.
async function answered() {
  const before = requests()
  await vi.waitFor(async () => {
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    // Two more requests: the one answered, and the next, which is only sent once that answer is shown.
    expect(requests()).toBeGreaterThan(before + 1)
  })
}

afterEach(() => {
  vi.useRealTimers()
})

describe('En direct', () => {
  it('shows the live, since when, its title linking to YouTube, and its video, muted', async () => {
    answer({ live: LIVE })
    const { container } = renderPage()

    expect(await screen.findByText('La chaîne est en direct depuis le 28 novembre 2026 à 21 h.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'NUIT EN DIRECT' })).toHaveAttribute('href', 'https://www.youtube.com/watch?v=liveVideo01')
    expect(video(container)).toHaveAttribute('src', 'https://www.youtube.com/embed/liveVideo01?mute=1&rel=0&modestbranding=1')
    expect(video(container)?.getAttribute('src')).not.toContain('autoplay')
    expect(screen.queryByText('Aucun direct détecté.')).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Prochains directs' })).not.toBeInTheDocument()
  })

  it('says that no live is detected, and lists the scheduled lives, linking to YouTube, without their videos', async () => {
    answer({ scheduled: SCHEDULED })
    const { container } = renderPage()

    expect(await screen.findByText('Aucun direct détecté.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Prochains directs' })).toBeInTheDocument()
    // With non-breaking spaces, in the times, and before the colon.
    expect(screen.getAllByRole('listitem').map((item) => item.textContent!.replaceAll('\u00a0', ' '))).toEqual([
      '29 novembre 2026 à 20 h : KATAMINA',
      '30 novembre 2026 à 21 h 30 : PROCHAINE NUIT',
    ])
    expect(screen.getByRole('link', { name: 'KATAMINA' })).toHaveAttribute('href', 'https://www.youtube.com/watch?v=scheduled01')
    expect(video(container)).toBeNull()
  })

  it('says why the last read of YouTube failed', async () => {
    answer({ live: LIVE, error: 'YouTube refuses requests for now: Quota exceeded.' })
    renderPage()

    expect(
      await screen.findByText("La dernière lecture de YouTube a échoué, la page montre ce qui a été lu avant, sauf un direct, au-delà d'environ 5 minutes : YouTube refuses requests for now: Quota exceeded."),
    ).toBeInTheDocument()
  })

  it('says that lives need the credentials, linking to the configuration, until they are entered', async () => {
    answer({ credentialsEntered: false })
    renderPage()

    expect(await screen.findByText(/^Les directs ne peuvent pas être détectés/)).toHaveTextContent(
      "Les directs ne peuvent pas être détectés tant que les identifiants YouTube n'ont pas été entrés dans la configuration.",
    )
    // Not an error: a state the page is in until then.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'configuration' })).toHaveAttribute('href', '/admin/configuration')
  })

  it("says it to staff without the link, since Configuration isn't for them", async () => {
    answer({ credentialsEntered: false })
    renderPage('staff')

    expect(await screen.findByText(/^Les directs ne peuvent pas être détectés/)).toHaveTextContent(/dans la configuration\.$/)
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it("only says why when it can't be loaded", async () => {
    answer('failure')
    renderPage()

    expect(await screen.findByRole('alert')).toHaveTextContent("Le direct n'a pas pu être chargé : The YouTube credentials cannot be loaded right now")
    expect(screen.queryByText('Aucun direct détecté.')).not.toBeInTheDocument()
  })

  describe('asking again', () => {
    beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true }))

    it('asks again 30 seconds after each answer, without loading the video again while it is the same live', async () => {
      answer({ live: LIVE })
      const { container } = renderPage()
      await waitFor(() => expect(video(container)).not.toBeNull())
      const shown = video(container)

      await answered()
      expect(video(container)).toBe(shown)

      answer({ live: { ...LIVE, id: 'liveVideo02', title: 'AUTRE DIRECT' } })
      await answered()
      expect(video(container)).not.toBe(shown)
      expect(video(container)).toHaveAttribute('src', expect.stringContaining('/embed/liveVideo02?'))

      answer({})
      await answered()
      expect(screen.getByText('Aucun direct détecté.')).toBeInTheDocument()
      expect(video(container)).toBeNull()
    })

    it('keeps what it shows when asking fails, saying why, until an answer comes', async () => {
      answer({ live: LIVE })
      const { container } = renderPage()
      await waitFor(() => expect(video(container)).not.toBeNull())
      const shown = video(container)

      answer('failure')
      await answered()
      expect(video(container)).toBe(shown)
      expect(screen.getByRole('alert')).toHaveTextContent("Le direct n'a pas pu être chargé")

      answer({ live: LIVE })
      await answered()
      expect(video(container)).toBe(shown)
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })
  })
})
