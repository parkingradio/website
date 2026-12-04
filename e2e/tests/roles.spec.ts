import { test, expect, adminMenu, logIn, resident } from './fixtures.ts'

// What a role sees of the admin pages, as the server gives it to the client: the role the team member logs in with. The
// unit tests check what each role sees. It changes nothing, since every test and project shares the resident.

test("a resident sees the sections that are for them, doesn't find the others, and can't delete an artist", async ({ page }) => {
  await logIn(page, resident)
  await expect(adminMenu(page).getByRole('link')).toHaveText([/^calendrier/, 'candidatures', 'sessions', 'artistes', 'intégrations'])

  await page.goto('/admin/configuration')
  await expect(page.getByRole('heading', { level: 1, name: 'Page introuvable' })).toBeVisible()
  await expect(adminMenu(page)).toBeVisible()

  // A seeded artist, whom they can't delete, which the button says.
  await adminMenu(page).getByRole('link', { name: 'artistes' }).click()
  await page.getByRole('link', { name: 'DJ Poutine', exact: true }).click()
  const remove = page.getByRole('button', { name: "supprimer l'artiste" })
  await expect(remove).toHaveAttribute('aria-disabled', 'true')
  await expect(remove).toHaveAccessibleDescription('Seuls le staff et les admins peuvent supprimer un artiste.')
})
