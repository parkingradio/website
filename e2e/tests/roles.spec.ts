import { test, expect, adminMenu, logIn, resident } from './fixtures.ts'

// What each role sees of the admin pages, as the server gives it to the client: the role the team member logs in with.
// The tests only look, since the staff member and the resident are every test's.

test('a resident sees the sections that are for them, and is told that the others are reserved', async ({ page }) => {
  await logIn(page, resident)
  await expect(adminMenu(page).getByRole('link')).toHaveText([/^calendrier/, 'candidatures', 'sessions', 'artistes', 'intégrations'])

  await page.goto('/admin/configuration')
  await expect(page.getByRole('heading', { level: 1, name: 'Configuration' })).toBeVisible()
  await expect(page.getByText('Cette page est réservée au staff et aux admins.')).toBeVisible()
})
