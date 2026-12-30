import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { expectBusy, expectUnavailable, expectUsable, held, jsonBody, mockFetch, requestsTo } from '../../../test-utils'
import { SoundCloudCredentials } from './soundcloud'

describe('The SoundCloud app', () => {
  const URL = '/api/admin/radio/credentials'
  const CHECK_URL = `${URL}/check`
  // No credentials yet, as on a new server.
  const NONE = { [URL]: { ok: true, credentials: null } }
  const LINK = 'https://soundcloud.com/parkingdotradio'
  const ENTERED = { ok: true, credentials: { clientId: 'client-id', account: LINK, updatedBy: 'admin@example.com', updatedAt: '2026-10-07T16:30:00.000Z' } }
  const ACCEPTED = { [`POST ${CHECK_URL}`]: { ok: true } }

  const clientId = () => screen.getByRole('textbox', { name: 'Client ID' })
  const clientSecret = () => screen.getByLabelText('Client secret')
  const account = () => screen.getByRole('textbox', { name: 'Compte' })
  const verifyButton = () => screen.getByRole('button', { name: 'vérifier' })
  const saveButton = () => screen.getByRole('button', { name: 'enregistrer' })
  const verified = () => screen.queryByRole('status', { name: 'Identifiants acceptés par SoundCloud' })
  const saved = () => screen.queryByRole('status', { name: 'Identifiants enregistrés' })
  const VERIFY_FIRST = "Vérifiez d'abord les identifiants."
  const ENTER_SECRET = 'Entrez le Client secret pour vérifier les identifiants.'
  const type = (id: string, secret: string, typedAccount = 'parkingdotradio') => {
    fireEvent.change(clientId(), { target: { value: id } })
    fireEvent.change(clientSecret(), { target: { value: secret } })
    fireEvent.change(account(), { target: { value: typedAccount } })
  }

  it("shows who entered the credentials, the client ID, the account's link, and dots for the secret, which is never sent back", async () => {
    mockFetch({ [URL]: ENTERED })
    render(<SoundCloudCredentials />)

    await waitFor(() => expect(clientId()).toHaveValue('client-id'))
    expect(account()).toHaveValue(LINK)
    expect(screen.getByText(/^Changés par admin@example.com le 7 octobre 2026/)).toBeInTheDocument()
    expect(screen.queryByText(/Aucun identifiant/)).not.toBeInTheDocument()
    // Only in the field.
    expect(screen.queryByText('client-id')).not.toBeInTheDocument()
    expect(clientSecret()).toHaveValue('')
    expect(clientSecret()).toHaveAttribute('type', 'password')
    expect(clientSecret()).toHaveAttribute('placeholder', '•'.repeat(32))
    // They were verified when they were saved, so there's nothing to do until another secret is typed.
    expectUnavailable(verifyButton(), ENTER_SECRET)
    expectUnavailable(saveButton(), VERIFY_FIRST)
  })

  it('says that the radio is off air until the credentials are entered', async () => {
    mockFetch(NONE)
    render(<SoundCloudCredentials />)

    await waitFor(() => expect(screen.getByText(/Aucun identifiant/)).toBeInTheDocument())
    expect(clientId()).toHaveValue('')
    expect(account()).toHaveValue('')
    expect(clientSecret()).not.toHaveAttribute('placeholder')
    expect(screen.queryByText(/^Changés par/)).not.toBeInTheDocument()
  })

  it('starts without an account for credentials saved without one', async () => {
    mockFetch({ [URL]: { ok: true, credentials: { ...ENTERED.credentials, account: null } } })
    render(<SoundCloudCredentials />)

    await waitFor(() => expect(clientId()).toHaveValue('client-id'))
    expect(account()).toHaveValue('')
    expectUnavailable(verifyButton(), 'Entrez le Client secret et le compte pour vérifier les identifiants.')
  })

  it('verifies the credentials and the account once all three are typed, and only then lets them be saved', async () => {
    mockFetch({ ...NONE, ...ACCEPTED })
    render(<SoundCloudCredentials />)

    await waitFor(() => expect(clientId()).toBeInTheDocument())
    expectUnavailable(verifyButton(), 'Entrez le Client ID, le Client secret et le compte pour vérifier les identifiants.')
    fireEvent.change(account(), { target: { value: 'parkingdotradio' } })
    expectUnavailable(verifyButton(), 'Entrez le Client ID et le Client secret pour vérifier les identifiants.')
    fireEvent.change(clientSecret(), { target: { value: 'client-secret' } })
    expectUnavailable(verifyButton(), 'Entrez le Client ID pour vérifier les identifiants.')
    fireEvent.change(clientSecret(), { target: { value: '' } })
    fireEvent.change(clientId(), { target: { value: 'client-id' } })
    expectUnavailable(verifyButton(), ENTER_SECRET)
    fireEvent.change(clientSecret(), { target: { value: 'client-secret' } })
    expectUsable(verifyButton())
    expectUnavailable(saveButton(), VERIFY_FIRST)

    fireEvent.click(verifyButton())

    await waitFor(() => expect(verified()).toHaveTextContent('✓'))
    expect(requestsTo('POST', CHECK_URL).map(jsonBody)).toEqual([{ clientId: 'client-id', clientSecret: 'client-secret', account: 'parkingdotradio' }])
    expect(requestsTo('PUT', URL)).toEqual([])
    // Its check mark says why it can't be used, so it's only greyed out, and keeps the focus.
    expectBusy(verifyButton())
    expectUsable(saveButton())
  })

  it('has to verify the credentials again once they are changed', async () => {
    mockFetch({ ...NONE, ...ACCEPTED })
    render(<SoundCloudCredentials />)

    await waitFor(() => expect(clientId()).toBeInTheDocument())
    type('client-id', 'client-secret')
    fireEvent.click(verifyButton())
    await waitFor(() => expectUsable(saveButton()))

    fireEvent.change(clientSecret(), { target: { value: 'other-secret' } })

    expect(verified()).not.toBeInTheDocument()
    expectUnavailable(saveButton(), VERIFY_FIRST)
    expectUsable(verifyButton())

    // The account too.
    fireEvent.change(clientSecret(), { target: { value: 'client-secret' } })
    fireEvent.click(verifyButton())
    await waitFor(() => expectUsable(saveButton()))
    fireEvent.change(account(), { target: { value: 'someone-else' } })
    expect(verified()).not.toBeInTheDocument()
    expectUnavailable(saveButton(), VERIFY_FIRST)
  })

  it('saves verified credentials, and says so until they are changed again', async () => {
    mockFetch({ ...NONE, ...ACCEPTED, [`PUT ${URL}`]: ENTERED })
    render(<SoundCloudCredentials />)

    await waitFor(() => expect(clientId()).toBeInTheDocument())
    type('client-id', 'client-secret')
    fireEvent.click(verifyButton())
    await waitFor(() => expectUsable(saveButton()))
    fireEvent.click(saveButton())
    // Nothing can be sent again while they're being saved.
    expectBusy(saveButton())

    await waitFor(() => expect(saved()).toHaveTextContent('✓'))
    expect(requestsTo('PUT', URL).map(jsonBody)).toEqual([{ clientId: 'client-id', clientSecret: 'client-secret', account: 'parkingdotradio' }])
    // As SoundCloud gives its link.
    expect(account()).toHaveValue(LINK)
    expect(screen.getByText(/^Changés par admin@example.com le 7 octobre 2026/)).toBeInTheDocument()
    expect(screen.queryByText(/Aucun identifiant/)).not.toBeInTheDocument()
    expect(clientId()).toHaveValue('client-id')
    expect(clientSecret()).toHaveValue('')
    expect(clientSecret()).toHaveAttribute('placeholder', '•'.repeat(32))
    // The check marks say why neither can be used, even though the secret's field is empty again.
    expect(verified()).toBeInTheDocument()
    expectBusy(verifyButton())
    expectBusy(saveButton())

    fireEvent.change(clientId(), { target: { value: 'other-id' } })
    expect(verified()).not.toBeInTheDocument()
    expect(saved()).not.toBeInTheDocument()
    expectUnavailable(verifyButton(), ENTER_SECRET)
    expectUnavailable(saveButton(), VERIFY_FIRST)
    fireEvent.change(clientSecret(), { target: { value: 'other-secret' } })
    expectUsable(verifyButton())
    expectUnavailable(saveButton(), VERIFY_FIRST)
  })

  it('shows the credentials that were saved, whatever was typed while they were being saved', async () => {
    const answered = held()
    mockFetch({ ...NONE, ...ACCEPTED, [`PUT ${URL}`]: answered.body })
    render(<SoundCloudCredentials />)

    await waitFor(() => expect(clientId()).toBeInTheDocument())
    type('client-id', 'client-secret')
    fireEvent.click(verifyButton())
    await waitFor(() => expectUsable(saveButton()))
    fireEvent.click(saveButton())
    type('other-id', 'other-secret', 'someone-else')
    await answered.answer(ENTERED)

    expect(saved()).toBeInTheDocument()
    expect(clientId()).toHaveValue('client-id')
    expect(clientSecret()).toHaveValue('')
    expect(account()).toHaveValue(LINK)
  })

  it('says why the credentials could not be verified, and keeps what was typed', async () => {
    mockFetch({ [URL]: ENTERED, [`POST ${CHECK_URL}`]: { ok: false, error: 'SoundCloud refused these credentials' } })
    render(<SoundCloudCredentials />)

    await waitFor(() => expect(clientId()).toBeInTheDocument())
    type('wrong-id', 'wrong-secret')
    fireEvent.click(verifyButton())

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent("Les identifiants n'ont pas pu être vérifiés : SoundCloud refused these credentials"),
    )
    expect(clientId()).toHaveValue('wrong-id')
    expect(clientSecret()).toHaveValue('wrong-secret')
    expect(verified()).not.toBeInTheDocument()
    expectUnavailable(saveButton(), VERIFY_FIRST)
    // The ones that were saved stay.
    expect(screen.getByText(/^Changés par admin@example.com le 7 octobre 2026/)).toBeInTheDocument()
  })

  it('no longer says why the credentials could not be verified once they are, e.g. after fixing them on the service', async () => {
    mockFetch({ ...NONE, [`POST ${CHECK_URL}`]: { ok: false, error: 'SoundCloud refused these credentials' } })
    render(<SoundCloudCredentials />)

    await waitFor(() => expect(clientId()).toBeInTheDocument())
    type('client-id', 'the-secret')
    fireEvent.click(verifyButton())
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('SoundCloud refused these credentials'))

    // The same credentials, verified again.
    mockFetch({ ...NONE, ...ACCEPTED })
    fireEvent.click(verifyButton())

    await waitFor(() => expect(verified()).toHaveTextContent('✓'))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expectUsable(saveButton())
  })

  it('says why verified credentials could not be saved', async () => {
    mockFetch({ ...NONE, ...ACCEPTED, [`PUT ${URL}`]: { ok: false, error: 'The credentials cannot be checked with SoundCloud' } })
    render(<SoundCloudCredentials />)

    await waitFor(() => expect(clientId()).toBeInTheDocument())
    type('client-id', 'client-secret')
    fireEvent.click(verifyButton())
    await waitFor(() => expectUsable(saveButton()))
    fireEvent.click(saveButton())

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent("Les identifiants n'ont pas pu être enregistrés : The credentials cannot be checked with SoundCloud"),
    )
    expect(saved()).not.toBeInTheDocument()
    expect(clientSecret()).toHaveValue('client-secret')
    // They can be saved again.
    expectUsable(saveButton())
  })

  it('says when the credentials could not be loaded', async () => {
    mockFetch({ [URL]: { ok: false, error: 'Boom' } })
    render(<SoundCloudCredentials />)

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Les identifiants SoundCloud n'ont pas pu être chargés : Boom"))
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })
})
