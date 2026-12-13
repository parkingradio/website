import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { expectBusy, expectUnavailable, expectUsable, jsonBody, mockFetch, requestsTo } from '../../../test-utils'
import { SoundCloudCredentials } from './soundcloud'

const ACCOUNT_URL = '/api/admin/radio/soundcloud-account'
const NO_ACCOUNT = { ok: true, account: null }

// What the server answers, with no account, unless `bodies` say otherwise.
const mock = (bodies: Parameters<typeof mockFetch>[0]) => mockFetch({ [ACCOUNT_URL]: NO_ACCOUNT, ...bodies })

describe('The SoundCloud app', () => {
  const URL = '/api/admin/radio/credentials'
  const CHECK_URL = `${URL}/check`
  // No credentials yet, as on a new server.
  const NONE = { [URL]: { ok: true, credentials: null } }
  const ENTERED = { ok: true, credentials: { clientId: 'client-id', updatedBy: 'admin@example.com', updatedAt: '2026-10-07T16:30:00.000Z' } }
  const ACCEPTED = { [`POST ${CHECK_URL}`]: { ok: true } }

  const clientId = () => screen.getByRole('textbox', { name: 'Client ID' })
  const clientSecret = () => screen.getByLabelText('Client secret')
  const verifyButton = () => screen.getByRole('button', { name: 'vérifier' })
  // Of the credentials' form, rather than the account's.
  const saveButton = () => within(clientId().closest('form')!).getByRole('button', { name: 'enregistrer' })
  const verified = () => screen.queryByRole('status', { name: 'Identifiants acceptés par SoundCloud' })
  const saved = () => screen.queryByRole('status', { name: 'Identifiants enregistrés' })
  const VERIFY_FIRST = "Vérifiez d'abord les identifiants."
  const ENTER_SECRET = 'Entrez le Client secret pour vérifier les identifiants.'
  const type = (id: string, secret: string) => {
    fireEvent.change(clientId(), { target: { value: id } })
    fireEvent.change(clientSecret(), { target: { value: secret } })
  }

  it('shows who entered the credentials, the client ID, and dots for the secret, which is never sent back', async () => {
    mock({ [URL]: ENTERED })
    render(<SoundCloudCredentials />)

    await waitFor(() => expect(clientId()).toHaveValue('client-id'))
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
    mock(NONE)
    render(<SoundCloudCredentials />)

    await waitFor(() => expect(screen.getByText(/Aucun identifiant/)).toBeInTheDocument())
    expect(clientId()).toHaveValue('')
    expect(clientSecret()).not.toHaveAttribute('placeholder')
    expect(screen.queryByText(/^Changés par/)).not.toBeInTheDocument()
  })

  it('verifies the credentials once both are typed, and only then lets them be saved', async () => {
    mock({ ...NONE, ...ACCEPTED })
    render(<SoundCloudCredentials />)

    await waitFor(() => expect(clientId()).toBeInTheDocument())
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
    expect(requestsTo('POST', CHECK_URL).map(jsonBody)).toEqual([{ clientId: 'client-id', clientSecret: 'client-secret' }])
    expect(requestsTo('PUT', URL)).toEqual([])
    // Its check mark says why it can't be used, so it's only greyed out, and keeps the focus.
    expectBusy(verifyButton())
    expectUsable(saveButton())
  })

  it('has to verify the credentials again once they are changed', async () => {
    mock({ ...NONE, ...ACCEPTED })
    render(<SoundCloudCredentials />)

    await waitFor(() => expect(clientId()).toBeInTheDocument())
    type('client-id', 'client-secret')
    fireEvent.click(verifyButton())
    await waitFor(() => expectUsable(saveButton()))

    fireEvent.change(clientSecret(), { target: { value: 'other-secret' } })

    expect(verified()).not.toBeInTheDocument()
    expectUnavailable(saveButton(), VERIFY_FIRST)
    expectUsable(verifyButton())
  })

  it('saves verified credentials, and says so until they are changed again', async () => {
    mock({ ...NONE, ...ACCEPTED, [`PUT ${URL}`]: ENTERED })
    render(<SoundCloudCredentials />)

    await waitFor(() => expect(clientId()).toBeInTheDocument())
    type('client-id', 'client-secret')
    fireEvent.click(verifyButton())
    await waitFor(() => expectUsable(saveButton()))
    fireEvent.click(saveButton())
    // Nothing can be sent again while they're being saved.
    expectBusy(saveButton())

    await waitFor(() => expect(saved()).toHaveTextContent('✓'))
    expect(requestsTo('PUT', URL).map(jsonBody)).toEqual([{ clientId: 'client-id', clientSecret: 'client-secret' }])
    expect(screen.getByText(/^Changés par admin@example.com le 7 octobre 2026/)).toBeInTheDocument()
    expect(screen.queryByText(/Aucun identifiant/)).not.toBeInTheDocument()
    expect(clientId()).toHaveValue('client-id')
    expect(clientSecret()).toHaveValue('')
    expect(clientSecret()).toHaveAttribute('placeholder', '•'.repeat(32))
    expectUnavailable(saveButton(), VERIFY_FIRST)

    fireEvent.change(clientSecret(), { target: { value: 'other-secret' } })
    expect(saved()).not.toBeInTheDocument()
  })

  it('says why the credentials could not be verified, and keeps what was typed', async () => {
    mock({ [URL]: ENTERED, [`POST ${CHECK_URL}`]: { ok: false, error: 'SoundCloud refused these credentials' } })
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
    mock({ ...NONE, [`POST ${CHECK_URL}`]: { ok: false, error: 'SoundCloud refused these credentials' } })
    render(<SoundCloudCredentials />)

    await waitFor(() => expect(clientId()).toBeInTheDocument())
    type('client-id', 'the-secret')
    fireEvent.click(verifyButton())
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('SoundCloud refused these credentials'))

    // The same credentials, verified again.
    mock({ ...NONE, ...ACCEPTED })
    fireEvent.click(verifyButton())

    await waitFor(() => expect(verified()).toHaveTextContent('✓'))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expectUsable(saveButton())
  })

  it('says why verified credentials could not be saved', async () => {
    mock({ ...NONE, ...ACCEPTED, [`PUT ${URL}`]: { ok: false, error: 'The credentials cannot be checked with SoundCloud' } })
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
    mock({ [URL]: { ok: false, error: 'Boom' } })
    render(<SoundCloudCredentials />)

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Les identifiants SoundCloud n'ont pas pu être chargés : Boom"))
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })
})

describe("Parking Radio's account", () => {
  const CREDENTIALS = { '/api/admin/radio/credentials': { ok: true, credentials: { clientId: 'client-id', updatedBy: 'admin@example.com', updatedAt: '2026-10-07T16:30:00.000Z' } } }
  const ENTERED = { ok: true, account: { url: 'https://soundcloud.com/parkingdotradio', updatedBy: 'admin@example.com', updatedAt: '2026-10-08T16:30:00.000Z' } }

  const account = () => screen.getByRole('textbox', { name: 'Compte' })
  const saveButton = () => within(account().closest('form')!).getByRole('button', { name: 'enregistrer' })
  const saved = () => screen.queryByRole('status', { name: 'Compte enregistré' })
  const ENTER_CREDENTIALS = "Entrez d'abord les identifiants de l'application SoundCloud."

  it('shows the account, linking to it, and who entered it, under its own subheading', async () => {
    mockFetch({ ...CREDENTIALS, [ACCOUNT_URL]: ENTERED })
    render(<SoundCloudCredentials />)

    await waitFor(() => expect(account()).toHaveValue('https://soundcloud.com/parkingdotradio'))
    expect(screen.getByRole('heading', { level: 3, name: 'Compte Parking Radio' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'https://soundcloud.com/parkingdotradio' })).toHaveAttribute('href', 'https://soundcloud.com/parkingdotradio')
    expect(screen.getByText(/Changé par admin@example.com le 8 octobre 2026/)).toBeInTheDocument()
    expect(screen.queryByText(/^Aucun compte/)).not.toBeInTheDocument()
    expectUsable(saveButton())
  })

  it("says what's missing until it's entered", async () => {
    mockFetch({ ...CREDENTIALS, [ACCOUNT_URL]: NO_ACCOUNT })
    render(<SoundCloudCredentials />)

    await waitFor(() =>
      expect(screen.getByText(/^Aucun compte/)).toHaveTextContent(
        'Aucun compte : les pistes ne peuvent pas être proposées aux sets, et les événements créés sur RA ne lient pas à SoundCloud.',
      ),
    )
    expect(account()).toHaveValue('')
  })

  it('saves the name or link typed, then shows the account as SoundCloud gives it', async () => {
    mockFetch({ ...CREDENTIALS, [ACCOUNT_URL]: NO_ACCOUNT, [`PUT ${ACCOUNT_URL}`]: ENTERED })
    render(<SoundCloudCredentials />)

    await waitFor(() => expect(account()).toBeInTheDocument())
    fireEvent.change(account(), { target: { value: 'ParkingDotRadio' } })
    fireEvent.click(saveButton())
    expectBusy(saveButton())

    await waitFor(() => expect(saved()).toHaveTextContent('✓'))
    expect(requestsTo('PUT', ACCOUNT_URL).map(jsonBody)).toEqual([{ account: 'ParkingDotRadio' }])
    expect(account()).toHaveValue('https://soundcloud.com/parkingdotradio')
    expect(screen.getByRole('link', { name: 'https://soundcloud.com/parkingdotradio' })).toBeInTheDocument()

    fireEvent.change(account(), { target: { value: 'other' } })
    expect(saved()).not.toBeInTheDocument()
  })

  it('can only be saved once something is typed', async () => {
    mockFetch({ ...CREDENTIALS, [ACCOUNT_URL]: NO_ACCOUNT })
    render(<SoundCloudCredentials />)

    await waitFor(() => expect(account()).toBeInTheDocument())
    expectUnavailable(saveButton(), 'Entrez le compte.')
    fireEvent.change(account(), { target: { value: '  ' } })
    expectUnavailable(saveButton(), 'Entrez le compte.')
    fireEvent.submit(account().closest('form')!)
    expect(requestsTo('PUT', ACCOUNT_URL)).toEqual([])

    fireEvent.change(account(), { target: { value: 'parkingdotradio' } })
    expectUsable(saveButton())
  })

  it('says why it could not be saved, and keeps what was typed', async () => {
    mockFetch({ ...CREDENTIALS, [ACCOUNT_URL]: ENTERED, [`PUT ${ACCOUNT_URL}`]: { ok: false, error: 'SoundCloud shows no account there' } })
    render(<SoundCloudCredentials />)

    await waitFor(() => expect(account()).toBeInTheDocument())
    fireEvent.change(account(), { target: { value: 'nobody-here' } })
    fireEvent.click(saveButton())

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Le compte n'a pas pu être enregistré : SoundCloud shows no account there"))
    expect(account()).toHaveValue('nobody-here')
    expect(saved()).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'https://soundcloud.com/parkingdotradio' })).toBeInTheDocument()
  })

  it("can't be saved until the credentials are entered, which it's found through, and can be once they are", async () => {
    mockFetch({
      '/api/admin/radio/credentials': { ok: true, credentials: null },
      [ACCOUNT_URL]: NO_ACCOUNT,
      'POST /api/admin/radio/credentials/check': { ok: true },
      'PUT /api/admin/radio/credentials': CREDENTIALS['/api/admin/radio/credentials'],
    })
    render(<SoundCloudCredentials />)

    await waitFor(() => expect(account()).toBeInTheDocument())
    expectUnavailable(saveButton(), ENTER_CREDENTIALS)
    // Whatever is typed.
    fireEvent.change(account(), { target: { value: 'parkingdotradio' } })
    expectUnavailable(saveButton(), ENTER_CREDENTIALS)

    fireEvent.change(screen.getByRole('textbox', { name: 'Client ID' }), { target: { value: 'client-id' } })
    fireEvent.change(screen.getByLabelText('Client secret'), { target: { value: 'client-secret' } })
    fireEvent.click(screen.getByRole('button', { name: 'vérifier' }))
    const credentialsForm = screen.getByRole('textbox', { name: 'Client ID' }).closest('form')!
    await waitFor(() => expectUsable(within(credentialsForm).getByRole('button', { name: 'enregistrer' })))
    fireEvent.click(within(credentialsForm).getByRole('button', { name: 'enregistrer' }))

    await waitFor(() => expectUsable(saveButton()))
  })

  it('says when it could not be loaded', async () => {
    mockFetch({ ...CREDENTIALS, [ACCOUNT_URL]: { ok: false, error: 'Boom' } })
    render(<SoundCloudCredentials />)

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Le compte SoundCloud n'a pas pu être chargé : Boom"))
    expect(screen.queryByRole('textbox', { name: 'Compte' })).not.toBeInTheDocument()
  })
})
