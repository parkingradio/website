import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router'
import App from '../../app'
import { loggedInAs, mockFetch } from '../../test-utils'

// The admin pages load on demand (see AdminPage in shell.tsx): load them up front, so that no test waits for them.
beforeAll(() => import('./admin-pages'))

// Who applications are emailed to, the SoundCloud app, the YouTube channel, the Discord bot, the calendar feeds and the
// feature flags have their own tests, in configuration/recipients.test.tsx, configuration/soundcloud.test.tsx,
// configuration/youtube.test.tsx, configuration/discord.test.tsx, configuration/calendar-feeds.test.tsx and
// configuration/features.test.tsx: these are for the section that gathers them.

const LOGGED_IN = { '/api/admin/me': loggedInAs('admin') }
// No flags, so that these tests don't depend on flags that are bound to be retired.
const NO_FEATURES = { '/api/admin/features': { ok: true, features: [] } }
// Nobody gets applications by email yet, as on a new server.
const NO_RECIPIENTS = { '/api/admin/applications/recipients': { ok: true, recipients: [], updatedBy: null, updatedAt: null } }
// No SoundCloud, YouTube or Discord credentials yet either.
const NO_CREDENTIALS = {
  '/api/admin/radio/credentials': { ok: true, credentials: null },
  '/api/admin/video/credentials': { ok: true, credentials: null },
  '/api/admin/chat/discord': { ok: true, credentials: null },
}
// No calendar feeds either.
const NO_FEEDS = { '/api/admin/calendar/feeds': { ok: true, total: 0, feeds: [] } }
const PAGE = { ...LOGGED_IN, ...NO_FEATURES, ...NO_RECIPIENTS, ...NO_CREDENTIALS, ...NO_FEEDS }

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  )
}

describe('The configuration section', () => {
  it('shows who applications are emailed to, then the SoundCloud app, the YouTube channel, the chat, the calendar feeds and the feature flags', async () => {
    mockFetch(PAGE)
    renderAt('/admin/configuration')

    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Configuration' })).toBeInTheDocument())
    expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toEqual([
      'Envoi des candidatures par e-mail',
      'Connexion SoundCloud',
      'Connexion YouTube',
      'Chat',
      'Calendriers externes',
      'Features',
    ])
    expect(screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)).toEqual(['Connexion Discord'])
    await screen.findByText('Aucune feature pour le moment.')
    await screen.findByRole('textbox', { name: "Adresse e-mail d'un destinataire" })
    await screen.findByRole('textbox', { name: 'Client ID' })
    await screen.findByRole('textbox', { name: 'ID de la chaîne' })
    await screen.findByRole('textbox', { name: 'ID du salon Discord' })
    await screen.findByText('Aucun calendrier externe pour le moment.')
  })

  it('says when the recipients could not be loaded, and still shows the features', async () => {
    mockFetch({ ...PAGE, '/api/admin/applications/recipients': { ok: false, error: 'Boom' } })
    renderAt('/admin/configuration')

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Les destinataires n'ont pas pu être chargés : Boom"))
    await screen.findByText('Aucune feature pour le moment.')
    await screen.findByRole('textbox', { name: 'Client ID' })
    expect(screen.queryByRole('textbox', { name: "Adresse e-mail d'un destinataire" })).not.toBeInTheDocument()
  })

  it('shows staff the whole configuration, without letting them change any of it, which it says once', async () => {
    const feed = {
      id: 'feed-1',
      name: 'Séjours',
      kind: 'unavailabilities',
      createdBy: 'admin@example.com',
      createdAt: '2026-11-07T16:30:00-05:00',
      updatedBy: null,
      updatedAt: null,
      readAt: null,
      error: null,
    }
    mockFetch({
      ...PAGE,
      '/api/admin/me': loggedInAs('staff'),
      '/api/admin/applications/recipients': { ok: true, recipients: ['team@example.com'], updatedBy: null, updatedAt: null },
      '/api/admin/radio/credentials': { ok: true, credentials: { clientId: 'client-id', updatedBy: 'admin@example.com', updatedAt: '2026-10-07T16:30:00.000Z' } },
      // Without its link, which only admins get.
      '/api/admin/calendar/feeds': { ok: true, total: 1, feeds: [feed] },
    })
    renderAt('/admin/configuration')

    await waitFor(() => expect(screen.getByText('Seuls les admins peuvent modifier la configuration.')).toBeInTheDocument())
    await screen.findByRole('rowheader', { name: 'Séjours' })
    await screen.findByText('Aucune feature pour le moment.')
    expect(await screen.findByRole('textbox', { name: 'Client ID' })).toHaveValue('client-id')
    await screen.findByRole('textbox', { name: 'ID de la chaîne' })
    await screen.findByRole('textbox', { name: 'ID du salon Discord' })

    // Its fields can be read, and focused, but not changed, and its buttons are only greyed out, without a tooltip, since
    // the page says why, in a sentence that describes them.
    const section = screen.getByRole('heading', { level: 1, name: 'Configuration' }).parentElement!
    const fields = [...section.querySelectorAll('input')]
    expect(fields).toHaveLength(7)
    for (const field of fields) {
      expect(field).toHaveAttribute('readonly')
      expect(field).toBeEnabled()
    }
    expect(screen.getByLabelText('Client secret')).toHaveAttribute('placeholder', '•'.repeat(32))
    const buttons = within(section).getAllByRole('button')
    expect(buttons.map((button) => button.getAttribute('aria-label') ?? button.textContent)).toEqual([
      'retirer team@example.com',
      'ajouter ce destinataire',
      'vérifier',
      'enregistrer',
      'vérifier',
      'enregistrer',
      'vérifier',
      'enregistrer',
      'modifier : Séjours',
      'retirer : Séjours',
      'ajouter un calendrier',
    ])
    for (const button of buttons) {
      expect(button).toHaveAttribute('aria-disabled', 'true')
      expect(button).toHaveAccessibleDescription('Seuls les admins peuvent modifier la configuration.')
    }
    expect(screen.queryByRole('tooltip', { hidden: true })).not.toBeInTheDocument()

    const confirm = vi.spyOn(window, 'confirm')
    buttons.forEach((button) => fireEvent.click(button))
    expect(confirm).not.toHaveBeenCalled()
    expect(screen.queryByRole('textbox', { name: 'Nom' })).not.toBeInTheDocument()
    // Nothing but what the page reads.
    expect(vi.mocked(fetch).mock.calls.filter(([request]) => (request as Request).method !== 'GET')).toEqual([])
  })

  it("doesn't say that admins can't change it", async () => {
    mockFetch(PAGE)
    renderAt('/admin/configuration')
    await screen.findByText('Aucune feature pour le moment.')
    expect(screen.queryByText('Seuls les admins peuvent modifier la configuration.')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'ajouter un calendrier' })).not.toHaveAttribute('aria-describedby')
  })
})
