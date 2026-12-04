import { test, expect, adminMenu, logIn, resident } from './fixtures.ts'

// What a role sees of the admin pages, as the server gives it to the client: the role the team member logs in with. The
// unit tests check what each role sees. This one only looks, since the resident is every test's.

test("a resident sees the sections that are for them, is told that the others are reserved, and can't delete", async ({ page }) => {
  await logIn(page, resident)
  await expect(adminMenu(page).getByRole('link')).toHaveText([/^calendrier/, 'candidatures', 'sessions', 'artistes', 'intégrations'])

  await page.goto('/admin/configuration')
  await expect(page.getByRole('heading', { level: 1, name: 'Configuration' })).toBeVisible()
  await expect(page.getByText('Cette page est réservée aux admins.')).toBeVisible()

  // A seeded artist, whom they can't delete, which the button says.
  await adminMenu(page).getByRole('link', { name: 'artistes' }).click()
  await page.getByRole('link', { name: 'DJ Poutine', exact: true }).click()
  const remove = page.getByRole('button', { name: "supprimer l'artiste" })
  await expect(remove).toHaveAttribute('aria-disabled', 'true')
  await expect(remove).toHaveAccessibleDescription('Seuls le staff et les admins peuvent supprimer un artiste.')
})
