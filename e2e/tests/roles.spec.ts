import { test, expect, adminMenu, logIn, resident, staff } from './fixtures.ts'

// What each role sees of the admin pages, as the server gives it to the client: the role the team member logs in with.
// The tests only look, since the staff member and the resident are every test's.

test("a resident sees the sections that are for them, is told that the others are reserved, and can't delete", async ({ page }) => {
  await logIn(page, resident)
  await expect(adminMenu(page).getByRole('link')).toHaveText([/^calendrier/, 'candidatures', 'sessions', 'artistes', 'intégrations'])

  await page.goto('/admin/configuration')
  await expect(page.getByRole('heading', { level: 1, name: 'Configuration' })).toBeVisible()
  await expect(page.getByText('Cette page est réservée au staff et aux admins.')).toBeVisible()

  // A seeded artist, whom they can't delete, which the button says.
  await adminMenu(page).getByRole('link', { name: 'artistes' }).click()
  await page.getByRole('link', { name: 'DJ Poutine', exact: true }).click()
  const remove = page.getByRole('button', { name: "supprimer l'artiste" })
  await expect(remove).toHaveAttribute('aria-disabled', 'true')
  await expect(remove).toHaveAccessibleDescription('Seuls le staff et les admins peuvent supprimer un artiste.')
})

test('staff see the configuration, without being able to change it', async ({ page }) => {
  await logIn(page, { ...staff, at: '/admin/configuration' })
  await expect(page.getByText('Seuls les admins peuvent modifier la configuration.')).toBeVisible()
  await expect(adminMenu(page).getByRole('link')).toHaveText([/^calendrier/, 'candidatures', 'sessions', 'artistes', 'rotation radio', 'en direct', 'intégrations', 'configuration'])

  await expect(page.getByRole('textbox', { name: 'Client ID' })).not.toBeEditable()
  await expect(page.getByRole('textbox', { name: "Adresse e-mail d'un destinataire" })).not.toBeEditable()
  for (const name of ['ajouter ce destinataire', 'ajouter un calendrier']) {
    await expect(page.getByRole('button', { name })).toHaveAttribute('aria-disabled', 'true')
  }
  for (const button of await page.getByRole('button', { name: 'enregistrer' }).all()) {
    await expect(button).toHaveAttribute('aria-disabled', 'true')
  }
})
