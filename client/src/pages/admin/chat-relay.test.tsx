import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Schema } from '../../api/client'
import { expectBusy, held, jsonBody, mockFetch, requestsTo, withStatus } from '../../test-utils'
import { ChatRelay } from './chat-relay'

const URL = '/api/admin/chat/relay'
type Relay = Schema<'ChatRelay'>
const NEVER_CONNECTED: Relay = { ok: true, connected: false, updatedBy: null, updatedAt: null, state: 'disconnected', pausedUntil: null, error: null }
const CONNECTED: Relay = { ...NEVER_CONNECTED, connected: true, updatedBy: 'staff@example.com', updatedAt: '2027-01-05T19:30:00-05:00', state: 'waiting' }
const DISCONNECTED: Relay = { ...CONNECTED, connected: false, state: 'disconnected' }

const button = (name: string) => screen.findByRole('button', { name })
// The chip, which screen readers announce the changes of.
const chip = () => screen.getByRole('status')

describe('the relay of the chat, on « En direct »', () => {
  it('says that it is disconnected, and nothing of who changed it, until it is first connected', async () => {
    mockFetch({ [URL]: NEVER_CONNECTED })
    render(<ChatRelay pollMs={30_000} />)

    expect(await button('connecter le relais')).toBeInTheDocument()
    expect(chip()).toHaveTextContent(/^Le relais est déconnecté$/)
    expect(screen.queryByText(/ par /)).not.toBeInTheDocument()
  })

  const WHAT = 'Pendant un direct, le site copie les messages du chat YouTube dans #chat, sur Discord, et ceux de #chat dans le chat YouTube.'

  it.each<[Relay['state'], Partial<Relay>, string, string[]]>([
    ['waiting', {}, 'en attente', ['Il copiera les messages dès le prochain direct.']],
    ['active', {}, 'actif', []],
    ['limited', {}, 'actif en partie', ["Seuls les messages de YouTube sont copiés pour l'instant, puisqu'il ne reste plus assez de quota YouTube aujourd'hui pour y écrire ceux de #chat."]],
    [
      'paused',
      { pausedUntil: '2027-01-06T03:00:00-05:00' },
      'en pause',
      ["Il ne reste presque plus de quota YouTube pour aujourd'hui. Le relais reprendra tout seul, au plus tard le 6 janvier 2027 à 3 h. Les messages écrits d'ici là ne seront pas copiés."],
    ],
    ['failing', { error: 'The live has no chat on YouTube' }, 'en erreur', ["Le relais ne copie pas tous les messages, et réessaie tout seul : The live has no chat on YouTube"]],
  ])('says what it is doing, and explains it if need be, who connected it and when, with a button to disconnect it: %s', async (state, fields, text, explained) => {
    mockFetch({ [URL]: { ...CONNECTED, ...fields, state } })
    const { container } = render(<ChatRelay pollMs={30_000} />)

    expect(await button('déconnecter le relais')).toBeInTheDocument()
    expect(chip()).toHaveTextContent(`Le relais est ${text}`)
    const sentences = [...container.querySelectorAll('p:not(.admin-meta)')].map((sentence) => sentence.textContent!.replaceAll('\u00a0', ' '))
    expect(sentences).toEqual([...explained, WHAT])
    expect(screen.getByText('Connecté par staff@example.com le 5 janvier 2027 à 19 h 30.')).toBeInTheDocument()
  })

  it('connects it, then disconnects it, showing what the server answers', async () => {
    const saving = held()
    mockFetch({ [`GET ${URL}`]: NEVER_CONNECTED, [`PUT ${URL}`]: saving.body })
    render(<ChatRelay pollMs={30_000} />)
    fireEvent.click(await button('connecter le relais'))
    expectBusy(screen.getByRole('button'))
    fireEvent.click(screen.getByRole('button'))
    // Clicking it again meanwhile did nothing.
    await waitFor(() => expect(requestsTo('PUT', URL).map(jsonBody)).toEqual([{ connected: true }]))
    mockFetch({ [URL]: CONNECTED })
    await saving.answer(CONNECTED)
    expect(await button('déconnecter le relais')).toBeInTheDocument()
    expect(chip()).toHaveTextContent('en attente')

    mockFetch({ [URL]: DISCONNECTED })
    fireEvent.click(screen.getByRole('button'))
    expect(await button('connecter le relais')).toBeInTheDocument()
    expect(chip()).toHaveTextContent('déconnecté')
    expect(screen.getByText(/^Déconnecté par staff@example.com/)).toBeInTheDocument()
    expect(requestsTo('PUT', URL).map(jsonBody)).toEqual([{ connected: false }])
  })

  it("says why it couldn't be connected, and stays as it is, until it is", async () => {
    mockFetch({ [`GET ${URL}`]: NEVER_CONNECTED, [`PUT ${URL}`]: withStatus(409, { ok: false, error: "The bot can't write" }) })
    render(<ChatRelay pollMs={30_000} />)
    fireEvent.click(await button('connecter le relais'))
    expect(await screen.findByRole('alert')).toHaveTextContent("Le relais n'a pas pu être connecté : The bot can't write")
    expect(await button('connecter le relais')).toBeInTheDocument()

    mockFetch({ [URL]: CONNECTED })
    fireEvent.click(screen.getByRole('button'))
    expect(await button('déconnecter le relais')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    mockFetch({ [`GET ${URL}`]: CONNECTED, [`PUT ${URL}`]: { ok: false, error: 'Internal server error' } })
    fireEvent.click(screen.getByRole('button'))
    expect(await screen.findByRole('alert')).toHaveTextContent("Le relais n'a pas pu être déconnecté : Internal server error")
    expect(await button('déconnecter le relais')).toBeInTheDocument()
  })

  it("says why it can't be loaded, without its state, nor a button, since it isn't known what it would do", async () => {
    mockFetch({ [URL]: { ok: false, error: 'Internal server error' } })
    render(<ChatRelay pollMs={30_000} />)
    expect(await screen.findByRole('alert')).toHaveTextContent("L'état du relais n'a pas pu être chargé : Internal server error")
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  describe('asking again', () => {
    beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true }))
    afterEach(() => vi.useRealTimers())

    it('asks again 30 seconds after each answer, and keeps what it shows when that fails, saying why', async () => {
      mockFetch({ [URL]: CONNECTED })
      render(<ChatRelay pollMs={30_000} />)
      await button('déconnecter le relais')
      const shown = chip()

      mockFetch({ [URL]: { ...CONNECTED, state: 'active' } })
      await act(() => vi.advanceTimersByTimeAsync(30_000))
      await waitFor(() => expect(chip()).toHaveTextContent('actif'))
      // Still the same element, or screen readers wouldn't announce the change.
      expect(chip()).toBe(shown)

      mockFetch({ [URL]: { ok: false, error: 'Internal server error' } })
      await act(() => vi.advanceTimersByTimeAsync(30_000))
      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("L'état du relais n'a pas pu être chargé"))
      expect(chip()).toHaveTextContent('actif')
    })

    it("doesn't show what a late answer from before it was connected says", async () => {
      mockFetch({ [URL]: NEVER_CONNECTED })
      render(<ChatRelay pollMs={30_000} />)
      await button('connecter le relais')
      const [late, saving] = [held(), held()]
      mockFetch({ [`GET ${URL}`]: late.body, [`PUT ${URL}`]: saving.body })
      await act(() => vi.advanceTimersByTimeAsync(30_000))
      await waitFor(() => expect(requestsTo('GET', URL)).toHaveLength(1))

      fireEvent.click(screen.getByRole('button'))
      await waitFor(() => expect(requestsTo('PUT', URL)).toHaveLength(1))
      mockFetch({ [URL]: CONNECTED })
      await saving.answer(CONNECTED)
      await waitFor(() => expect(requestsTo('GET', URL)).toHaveLength(1))
      await late.answer(NEVER_CONNECTED)
      expect(await button('déconnecter le relais')).toBeInTheDocument()
      expect(chip()).toHaveTextContent('en attente')
    })
  })
})
