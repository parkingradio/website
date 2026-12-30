import { act, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Schema } from '../../api/client'
import { asRole, mockFetch, requestsTo } from '../../test-utils'
import { Direct } from './direct'

const URL = '/api/admin/video/live'
const RELAY_URL = '/api/admin/chat/relay'
const RELAY = { ok: true, connected: false, updatedBy: null, updatedAt: null, state: 'disconnected', pausedUntil: null, error: null, chatAddress: null }
const LIVE = { id: 'liveVideo01', title: 'NUIT EN DIRECT', startedAt: '2026-11-28T21:00:12-05:00', chatPage: 'https://www.youtube.com/live_chat?v=liveVideo01' }
const SCHEDULED = [
  { id: 'scheduled01', title: 'KATAMINA', scheduledStart: '2026-11-29T20:00:00-05:00' },
  { id: 'scheduled02', title: 'PROCHAINE NUIT', scheduledStart: '2026-11-30T21:30:00-05:00' },
]

function answer(fields: Partial<Schema<'VideoLive'>> | 'failure') {
  mockFetch({
    // Tested on its own (see chat-relay.test.tsx).
    [RELAY_URL]: RELAY,
    [URL]: fields === 'failure' ? { ok: false, error: 'Internal server error' } : { ok: true, connected: true, live: null, scheduled: [], error: null, ...fields },
  })
}

function renderPage(role: Schema<'TeamRole'> = 'admin') {
  return render(<MemoryRouter>{asRole(role, <Direct />)}</MemoryRouter>)
}

const video = (container: HTMLElement) => container.querySelector('iframe.live-video')
const chat = () => screen.queryByTitle('Chat du direct sur YouTube')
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

  it('has the chats and their relay after the live, and before the scheduled ones', async () => {
    answer({ live: LIVE, scheduled: SCHEDULED })
    renderPage()

    await screen.findByRole('button', { name: 'connecter le relais' })
    await screen.findByRole('link', { name: 'KATAMINA' })
    const shown = document.body.textContent!
    const places = ['La chaîne est en direct', 'Relais du chat', 'Prochains directs'].map((text) => shown.indexOf(text))
    expect(places).toEqual(places.toSorted((a, b) => a - b))
    expect(places).not.toContain(-1)
  })

  it('says why the last read of YouTube failed', async () => {
    answer({ live: LIVE, error: 'Google refuses requests for now: quotaExceeded' })
    renderPage()

    expect(
      await screen.findByText("La dernière lecture de YouTube a échoué, la page montre ce qui a été lu avant, sauf un direct, au-delà d'environ 5 minutes : Google refuses requests for now: quotaExceeded"),
    ).toBeInTheDocument()
  })

  it('says that lives need the channel, linking to the configuration, until it is connected', async () => {
    answer({ connected: false })
    renderPage()

    expect(await screen.findByText(/^Les directs ne peuvent pas être détectés/)).toHaveTextContent(
      "Les directs ne peuvent pas être détectés tant que la chaîne YouTube n'est pas connectée dans la configuration.",
    )
    // Not an error: a state the page is in until then.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'configuration' })).toHaveAttribute('href', '/admin/configuration')
  })

  it("says it to staff without the link, since Configuration isn't for them", async () => {
    answer({ connected: false })
    renderPage('staff')

    expect(await screen.findByText(/^Les directs ne peuvent pas être détectés/)).toHaveTextContent(/dans la configuration\.$/)
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it("only says why when it can't be loaded", async () => {
    answer('failure')
    renderPage()

    expect(await screen.findByRole('alert')).toHaveTextContent("Le direct n'a pas pu être chargé : Internal server error")
    expect(screen.queryByText('Aucun direct détecté.')).not.toBeInTheDocument()
  })

  describe('asking again', () => {
    beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true }))

    it('asks again 30 seconds after each answer, without loading the video or the chat again while it is the same live', async () => {
      answer({ live: LIVE })
      const { container } = renderPage()
      await waitFor(() => expect(video(container)).not.toBeNull())
      const [shown, shownChat] = [video(container), chat()]
      expect(shownChat).toHaveAttribute('src', expect.stringContaining('/live_chat?v=liveVideo01&'))

      await answered()
      expect(video(container)).toBe(shown)
      expect(chat()).toBe(shownChat)

      // Even with the same page of the chat, as the stand-in for YouTube has.
      answer({ live: { ...LIVE, id: 'liveVideo02', title: 'AUTRE DIRECT' } })
      await answered()
      expect(video(container)).not.toBe(shown)
      expect(chat()).not.toBe(shownChat)
      expect(video(container)).toHaveAttribute('src', expect.stringContaining('/embed/liveVideo02?'))

      answer({})
      await answered()
      expect(screen.getByText('Aucun direct détecté.')).toBeInTheDocument()
      expect(video(container)).toBeNull()
      expect(chat()).toBeNull()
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
