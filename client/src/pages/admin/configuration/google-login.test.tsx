import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Schema } from '../../../api/client'
import { browser } from '../../../browser'
import { expectBusy, expectUnavailable, expectUsable, held, jsonBody, mockFetch, requestsTo } from '../../../test-utils'
import { GoogleLogin } from './google-login'
import { YouTube } from './youtube'

// The form of the client is shared with the other credentials' (see soundcloud.test.tsx): these are for what's the Google
// login's own.

const URL = '/api/admin/video/google-login'
const CLIENT_URL = '/api/admin/video/google-client'
const CREDENTIALS_URL = '/api/admin/video/credentials'
const CHANNEL_ID = 'UCvMw4qUIPPwkcZmBRRS0vNA'
const REDIRECT = 'https://radio.example/admin/configuration/youtube'

type Login = Schema<'GoogleLogin'>
const client: Login['client'] = { clientId: 'one.apps.googleusercontent.com', updatedBy: 'admin@example.com', updatedAt: '2026-12-20T12:00:00-05:00' }
const login: NonNullable<Login['login']> = {
  channelId: CHANNEL_ID,
  handle: '@parkingdotradio',
  connectedBy: 'someone@example.com',
  connectedAt: '2026-12-21T12:00:00-05:00',
  error: null,
}
const NOTHING: Login = { ok: true, redirectAddress: REDIRECT, client: null, login: null }
const UNCONNECTED: Login = { ...NOTHING, client }
const CONNECTED: Login = { ...UNCONNECTED, login }

const button = (name: string) => screen.getByRole('button', { name })
const renderLogin = (channelEntered = true) => render(<GoogleLogin channelEntered={channelEntered} version={0} onChanged={() => {}} />)

describe('The Google login of the YouTube channel', () => {
  let go: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    go = vi.spyOn(browser, 'go').mockImplementation(() => {})
  })

  it('says that nothing is connected, with the redirect address to enter for the client, and what connecting needs first', async () => {
    mockFetch({ [URL]: NOTHING })
    renderLogin(false)

    expect(await screen.findByText('Aucune chaîne connectée.')).toBeInTheDocument()
    expect(screen.getByText(REDIRECT)).toBeInTheDocument()
    expect(button('copier')).toBeInTheDocument()
    expect(screen.getByText('Aucun client OAuth pour le moment.')).toBeInTheDocument()
    expectUnavailable(button('connecter'), "Entrez d'abord le client OAuth, l'ID de la chaîne et la clé d'API.")
    expect(screen.queryByRole('button', { name: 'déconnecter' })).not.toBeInTheDocument()
  })

  it.each([
    { state: 'not connected', shown: UNCONNECTED, says: /^Aucune chaîne connectée/, buttons: ['connecter'] },
    { state: 'connected', shown: CONNECTED, says: /^Chaîne connectée/, buttons: ['reconnecter', 'déconnecter'] },
    { state: 'not working', shown: { ...CONNECTED, login: { ...login, error: 'Boom' } }, says: /ne fonctionne plus/, buttons: ['reconnecter', 'déconnecter'] },
  ])('has the channel after the client that connecting it needs: $state', async ({ shown, says, buttons }) => {
    mockFetch({ [URL]: shown })
    renderLogin()

    const channel = await screen.findByText(says)
    expect(button('enregistrer').compareDocumentPosition(channel)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['copier', 'vérifier', 'enregistrer', ...buttons])
  })

  it("sends the browser to Google's page, and can be used again if the browser comes back", async () => {
    const started = held()
    mockFetch({ [URL]: UNCONNECTED, [`POST ${URL}/start`]: started.body })
    renderLogin()
    fireEvent.click(await screen.findByRole('button', { name: 'connecter' }))
    await waitFor(() => expectBusy(button('connecter')))

    await started.answer({ ok: true, address: 'https://google.example/login' })

    expect(go).toHaveBeenCalledExactlyOnceWith('https://google.example/login')
    expectUsable(button('connecter'))
  })

  it("says why connecting couldn't start", async () => {
    mockFetch({ [URL]: UNCONNECTED, [`POST ${URL}/start`]: { ok: false, error: 'Boom' } })
    renderLogin()
    fireEvent.click(await screen.findByRole('button', { name: 'connecter' }))

    expect(await screen.findByRole('alert')).toHaveTextContent("La connexion n'a pas pu être lancée : Boom")
    expect(go).not.toHaveBeenCalled()
  })

  it('shows the channel, and who connected it, which can be connected again', async () => {
    mockFetch({ [URL]: CONNECTED, [`POST ${URL}/start`]: { ok: true, address: 'https://google.example/login' } })
    renderLogin()

    expect(await screen.findByRole('link', { name: '@parkingdotradio' })).toHaveAttribute('href', 'https://www.youtube.com/@parkingdotradio')
    expect(screen.getByText(/^Connectée par someone@example.com le 21 décembre 2026/)).toBeInTheDocument()
    expect(screen.queryByText(/ne fonctionne plus/)).not.toBeInTheDocument()
    fireEvent.click(button('reconnecter'))
    await waitFor(() => expect(go).toHaveBeenCalledOnce())
  })

  it("shows a channel without a handle by its id, and why the login doesn't work anymore", async () => {
    mockFetch({ [URL]: { ...CONNECTED, login: { ...login, handle: null, error: 'Google ended the login' } } })
    renderLogin()

    expect(await screen.findByText('La connexion ne fonctionne plus : Google ended the login')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: CHANNEL_ID })).toHaveAttribute('href', `https://www.youtube.com/channel/${CHANNEL_ID}`)
    expectUsable(button('reconnecter'))
  })

  it('disconnects the channel once the admin confirms', async () => {
    mockFetch({ [URL]: CONNECTED, [`DELETE ${URL}`]: UNCONNECTED })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    renderLogin()

    fireEvent.click(await screen.findByRole('button', { name: 'déconnecter' }))
    expect(confirm).toHaveBeenCalledWith("Déconnecter la chaîne\u00a0? L'accès du site sera aussi retiré chez Google. Pour la reconnecter, il faudra se connecter à nouveau avec son compte Google.")
    expect(requestsTo('DELETE', URL)).toHaveLength(0)
    fireEvent.click(button('déconnecter'))

    expect(await screen.findByText('Aucune chaîne connectée.')).toBeInTheDocument()
    expectUsable(button('connecter'))
  })

  it("says why the channel couldn't be disconnected, and still shows it", async () => {
    mockFetch({ [URL]: CONNECTED, [`DELETE ${URL}`]: { ok: false, error: 'Google cannot be reached' } })
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderLogin()
    fireEvent.click(await screen.findByRole('button', { name: 'déconnecter' }))

    expect(await screen.findByRole('alert')).toHaveTextContent("La chaîne n'a pas pu être déconnectée : Google cannot be reached")
    expect(screen.getByRole('link', { name: '@parkingdotradio' })).toBeInTheDocument()
  })

  it('verifies the client with Google, then saves it, after which the channel can be connected', async () => {
    mockFetch({ [URL]: NOTHING, [`POST ${CLIENT_URL}/check`]: { ok: true }, [`PUT ${CLIENT_URL}`]: UNCONNECTED })
    renderLogin()
    fireEvent.change(await screen.findByRole('textbox', { name: 'ID du client OAuth' }), { target: { value: client!.clientId } })
    fireEvent.change(screen.getByLabelText('Secret du client OAuth'), { target: { value: 'the-secret' } })
    fireEvent.click(button('vérifier'))
    expect(await screen.findByRole('status', { name: 'Identifiants acceptés par Google' })).toBeInTheDocument()
    expectUnavailable(button('connecter'), "Entrez d'abord le client OAuth.")
    fireEvent.click(button('enregistrer'))

    expect(await screen.findByText(/^Client changé par admin@example.com le 20 décembre 2026/)).toBeInTheDocument()
    expectUsable(button('connecter'))
    const sent = [{ clientId: client!.clientId, clientSecret: 'the-secret' }]
    expect(requestsTo('POST', `${CLIENT_URL}/check`).map(jsonBody)).toEqual(sent)
    expect(requestsTo('PUT', CLIENT_URL).map(jsonBody)).toEqual(sent)
    expect(screen.getByLabelText('Secret du client OAuth')).toHaveValue('')
  })

  it("says when it can't be loaded", async () => {
    mockFetch({ [URL]: { ok: false, error: 'Boom' } })
    renderLogin()

    expect(await screen.findByRole('alert')).toHaveTextContent("La connexion Google n'a pas pu être chargée : Boom")
  })

  it("is loaded again once the channel's key is saved, which connecting needs", async () => {
    const credentials = { channelId: CHANNEL_ID, handle: null, updatedBy: 'admin@example.com', updatedAt: '2026-12-20T12:00:00-05:00', error: null }
    mockFetch({
      [URL]: UNCONNECTED,
      [CREDENTIALS_URL]: { ok: true, credentials: null },
      [`POST ${CREDENTIALS_URL}/check`]: { ok: true },
      [`PUT ${CREDENTIALS_URL}`]: { ok: true, credentials },
    })
    render(<YouTube onChanged={() => {}} />)
    await waitFor(() => expectUnavailable(button('connecter'), "Entrez d'abord l'ID de la chaîne et la clé d'API."))
    expect(requestsTo('GET', URL)).toHaveLength(1)

    fireEvent.change(screen.getByRole('textbox', { name: 'ID de la chaîne' }), { target: { value: CHANNEL_ID } })
    fireEvent.change(screen.getByLabelText("Clé d'API"), { target: { value: 'the-key' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'vérifier' })[0])
    await screen.findByRole('status', { name: 'Identifiants acceptés par YouTube' })
    fireEvent.click(screen.getAllByRole('button', { name: 'enregistrer' })[0])

    await waitFor(() => expect(requestsTo('GET', URL)).toHaveLength(2))
    expectUsable(button('connecter'))
  })

  it("shows the last answer to arrive, when the login is changed while it's loaded again", async () => {
    const [reload, disconnected, saved] = [held(), held(), held()]
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const other = { [`POST ${CLIENT_URL}/check`]: { ok: true }, [`PUT ${CLIENT_URL}`]: saved.body }
    mockFetch({ [URL]: CONNECTED, ...other })
    const { rerender } = renderLogin()
    await screen.findByRole('link', { name: '@parkingdotradio' })

    // As once the key is saved.
    mockFetch({ [URL]: reload.body, [`DELETE ${URL}`]: disconnected.body, ...other })
    rerender(<GoogleLogin channelEntered version={1} onChanged={() => {}} />)
    fireEvent.click(button('déconnecter'))
    await reload.answer(CONNECTED)
    await disconnected.answer(NOTHING)
    expect(await screen.findByText('Aucune chaîne connectée.')).toBeInTheDocument()
    expectUnavailable(button('connecter'), "Entrez d'abord le client OAuth.")

    const again = held()
    mockFetch({ [URL]: again.body, ...other })
    rerender(<GoogleLogin channelEntered version={2} onChanged={() => {}} />)
    fireEvent.change(screen.getByLabelText('Secret du client OAuth'), { target: { value: 'the-secret' } })
    fireEvent.click(button('vérifier'))
    await screen.findByRole('status', { name: 'Identifiants acceptés par Google' })
    fireEvent.click(button('enregistrer'))
    await again.answer(NOTHING)
    await saved.answer(UNCONNECTED)
    await waitFor(() => expectUsable(button('connecter')))
  })

  it('ignores the answer of a load that a newer one replaced', async () => {
    const [older, newer] = [held(), held()]
    mockFetch({ [URL]: older.body })
    const { rerender } = renderLogin()
    await waitFor(() => expect(requestsTo('GET', URL)).toHaveLength(1))
    mockFetch({ [URL]: newer.body })
    rerender(<GoogleLogin channelEntered version={1} onChanged={() => {}} />)

    await newer.answer(UNCONNECTED)
    await older.answer(CONNECTED)

    expect(screen.getByText('Aucune chaîne connectée.')).toBeInTheDocument()
  })
})
