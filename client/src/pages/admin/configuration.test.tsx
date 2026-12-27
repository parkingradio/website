import { render, screen, waitFor } from '@testing-library/react'
import { beforeAll, describe, expect, it } from 'vitest'
import { MemoryRouter } from 'react-router'
import App from '../../app'
import { held, loggedInAs, mockFetch } from '../../test-utils'

// The admin pages load on demand (see AdminPage in shell.tsx): load them up front, so that no test waits for them.
beforeAll(() => import('./admin-pages'))

// Each part of the section has its own tests, in configuration/: these are for the section that gathers them.

const LOGGED_IN = { '/api/admin/me': loggedInAs('admin') }
// No flags, so that these tests don't depend on flags that are bound to be retired.
const NO_FEATURES = { '/api/admin/features': { ok: true, features: [] } }
// Nobody gets applications by email yet, as on a new server.
const NO_RECIPIENTS = { '/api/admin/applications/recipients': { ok: true, recipients: [], updatedBy: null, updatedAt: null } }
// No SoundCloud, YouTube or Discord credentials yet either.
const NO_CREDENTIALS = {
  '/api/admin/radio/credentials': { ok: true, credentials: null },
  '/api/admin/video/credentials': { ok: true, credentials: null },
  '/api/admin/video/google-login': { ok: true, redirectAddress: 'https://radio.example/admin/configuration/youtube', client: null, login: null },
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
    expect(screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)).toEqual(["Clé d'API", 'Connexion Google', 'Connexion Discord'])
    await screen.findByText('Aucune feature pour le moment.')
    await screen.findByRole('textbox', { name: "Adresse e-mail d'un destinataire" })
    await screen.findByRole('textbox', { name: 'Client ID' })
    await screen.findByRole('textbox', { name: 'ID de la chaîne' })
    await screen.findByRole('textbox', { name: 'ID du client OAuth' })
    await screen.findByRole('textbox', { name: 'ID du salon Discord' })
    await screen.findByText('Aucun calendrier externe pour le moment.')
  })

  it("doesn't wait for the YouTube channel's login, which the server checks with Google", async () => {
    mockFetch({ ...PAGE, '/api/admin/video/google-login': held().body })
    renderAt('/admin/configuration')

    expect(await screen.findByText('Vérification auprès de Google…')).toBeInTheDocument()
    await screen.findByText('Aucune feature pour le moment.')
    await screen.findByText('Aucun calendrier externe pour le moment.')
    await screen.findByRole('textbox', { name: 'ID de la chaîne' })
  })

  it('says when the recipients could not be loaded, and still shows the features', async () => {
    mockFetch({ ...PAGE, '/api/admin/applications/recipients': { ok: false, error: 'Boom' } })
    renderAt('/admin/configuration')

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Les destinataires n'ont pas pu être chargés : Boom"))
    await screen.findByText('Aucune feature pour le moment.')
    await screen.findByRole('textbox', { name: 'Client ID' })
    expect(screen.queryByRole('textbox', { name: "Adresse e-mail d'un destinataire" })).not.toBeInTheDocument()
  })
})
