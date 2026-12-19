import { test, expect, admin, adminMenu, logIn, own, resident, openAdminMenu } from './fixtures.ts'

// What a role sees of the admin pages, as the server gives it to the client: the role the team member logs in with. The
// unit tests check what each role sees. They don't change the resident, whom every test and project shares.

test("a resident sees the sections that are for them, doesn't find the others, and doesn't add or change artists or applications", async ({ page, hasDrawer }) => {
  await logIn(page, resident)
  await expect((await openAdminMenu(page, hasDrawer)).getByRole('link')).toHaveText([/^calendrier/, 'candidatures', 'sessions', 'sets', 'artistes', 'intégrations'])

  await page.goto('/admin/configuration')
  await expect(page.getByRole('heading', { level: 1, name: 'Page introuvable' })).toBeVisible()
  await expect(adminMenu(page)).toBeAttached()

  // They don't add artists, which the button says, nor find the page that adds them.
  await (await openAdminMenu(page, hasDrawer)).getByRole('link', { name: 'artistes' }).click()
  const add = page.getByRole('button', { name: 'ajouter un artiste' })
  await expect(add).toHaveAttribute('aria-disabled', 'true')
  await expect(add).toHaveAccessibleDescription("Les résidents ne peuvent pas ajouter d'artiste.")
  await page.goto('/admin/artistes/nouveau')
  await expect(page.getByRole('heading', { level: 1, name: 'Page introuvable' })).toBeVisible()

  // Mélisande's seeded application, which is new, and which they don't change, but decide on.
  await page.goto('/admin/candidatures?status=all')
  await page.getByRole('searchbox', { name: 'Rechercher' }).fill('mélisande')
  await page.getByRole('row').filter({ has: page.getByRole('link', { name: 'Mélisande', exact: true }) }).getByRole('link').first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Candidature de Mélisande', exact: true })).toBeVisible()
  const edit = page.getByRole('button', { name: 'modifier', exact: true })
  await expect(edit).toHaveAttribute('aria-disabled', 'true')
  await expect(edit).toHaveAccessibleDescription("Les résidents ne peuvent modifier que le statut et les notes d'une candidature.")
  await expect(page.getByRole('group', { name: 'Statut' }).getByRole('button', { name: 'retenue' })).not.toHaveAttribute('aria-disabled')
})

test("a resident changes the sessions assigned to them, along with others, but not the others, nor any session's assignees", async ({ page, hasDrawer }, testInfo) => {
  // A session of the test's own, which an admin assigns to the resident and themselves, then deletes.
  const { unique, day } = own(testInfo)
  await logIn(page)
  await expect(adminMenu(page)).toBeAttached()
  const team = (await (await page.request.get('/api/admin/team-members')).json()).teamMembers as { id: string; email: string }[]
  const assignees = [resident.email, admin.email].map((email) => team.find((member) => member.email === email)!.id)
  const name = `RÉSIDENT ${unique}`
  const fields = { start: `${day}T21:00-04:00`, durationMinutes: 60, type: 'other', takeover: null, application: null, name, raEvent: null, description: '', assignees }
  const created = await page.request.post('/api/admin/sessions', { multipart: { session: JSON.stringify(fields) } })
  expect(created.ok()).toBe(true)
  const id: string = (await created.json()).session.id
  await (await openAdminMenu(page, hasDrawer)).getByRole('button', { name: 'se déconnecter' }).click()
  // Once logged out, rather than while it's sent.
  await expect(page.getByRole('heading', { name: 'Connexion' })).toBeVisible()

  try {
    await logIn(page, { ...resident, at: '/admin/sessions' })
    const why = 'Les résidents ne peuvent modifier que les sessions qui leur sont attribuées.'
    const add = page.getByRole('button', { name: 'nouvelle session' })
    await expect(add).toHaveAttribute('aria-disabled', 'true')
    await expect(add).toHaveAccessibleDescription('Les résidents ne peuvent pas créer de session.')

    // A seeded session without an assignee, which they can't change, nor take.
    const search = page.getByRole('searchbox', { name: 'Rechercher' })
    await search.fill('marathon modulaire')
    const marathon = page.getByRole('row').filter({ hasText: 'MARATHON MODULAIRE' })
    await expect(marathon.getByRole('combobox', { name: /^Statut : / })).toHaveAccessibleDescription(why)
    await marathon.getByRole('link').first().click()
    await expect(page.getByRole('heading', { level: 1, name: 'MARATHON MODULAIRE' })).toBeVisible()
    const edit = page.getByRole('button', { name: 'modifier', exact: true })
    await expect(edit).toHaveAttribute('aria-disabled', 'true')
    await expect(edit).toHaveAccessibleDescription(why)
    const cant = "Les résidents ne peuvent pas changer les responsables d'une session."
    await expect(page.getByRole('button', { name: "m'attribuer" })).toHaveAccessibleDescription(cant)

    // Theirs, along with the admin, whose form shows its assignees, which they can't change, and which they leave without
    // changing anything.
    await page.goto(`/admin/sessions/${id}`)
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
    await expect(page.getByRole('button', { name: 'supprimer la session' })).toHaveAccessibleDescription('Les résidents ne peuvent pas supprimer une session.')
    await page.getByRole('button', { name: 'modifier', exact: true }).click()
    const responsible = page.getByRole('group', { name: 'Responsables' })
    for (const name of [`retirer ${admin.email}`, `retirer ${resident.email} (vous)`]) {
      const remove = responsible.getByRole('button', { name, exact: true })
      await expect(remove).toHaveAttribute('aria-disabled', 'true')
      await expect(remove).toHaveAccessibleDescription(cant)
    }
    const picker = responsible.getByRole('combobox', { name: 'Ajouter un responsable' })
    await expect(picker).toHaveAttribute('aria-disabled', 'true')
    await expect(picker).toHaveAccessibleDescription(cant)
    await page.getByRole('button', { name: 'annuler' }).click()
    await expect(page.getByRole('button', { name: 'modifier', exact: true })).toBeVisible()

    // Nor do they add sessions from Calendrier.
    await page.goto('/admin/calendrier')
    const plus = page.getByRole('button', { name: /^nouvelle session le / }).first()
    await expect(plus).toHaveAttribute('aria-disabled', 'true')
    await expect(plus).toHaveAccessibleDescription('Les résidents ne peuvent pas créer de session.')
  } finally {
    // As an admin again, whatever the test got to.
    await page.context().clearCookies()
    await logIn(page)
    await expect(adminMenu(page)).toBeAttached()
    expect((await page.request.delete(`/api/admin/sessions/${id}`)).ok()).toBe(true)
  }
})
