import type { Locator, Page } from '@playwright/test'
import { canMoveFinger, centerOf, drag, swipe } from './drag.ts'
import { test, expect, admin, adminMenu, boxOf, holdBack, logIn, NARROW, outOfView, scrollsSideways, scrollToPlayerBar, submitLogin, tabToNext, PHOTO, menuButton, navLink, openAdminMenu, withFeature } from './fixtures.ts'
import type { Schemas } from './fixtures.ts'

// The admin pages: logging in and out, managing artists and collectives, which goes through every layer: a form with a
// photo, the database, the private bucket and back, then removing the photo, searching the seeded artists and
// collectives, and the applications of collectives.

const INVITED = 'invited@example.com'
const UNUSABLE_INVITE = "Ce lien d'invitation n'est pas valide, ou ne l'est plus. Demandez une nouvelle invitation à un admin."

// Has the page's lookup of any invite say that it can be used, for INVITED, since the tests can't make real invites: the
// server only emails them, or gives them to whoever runs create-admin where it runs.
function usableInvite(page: Page) {
  return page.route(
    (url) => url.pathname === '/api/auth/invite',
    (route) => route.fulfill({ json: { ok: true, email: INVITED } }),
  )
}

test.describe('logging in', () => {
  test('a wrong password is refused, and the login form stays', async ({ page }) => {
    await logIn(page, { password: 'not-the-password' })
    await expect(page.getByRole('alert')).toHaveText('Invalid email or password')
    await expect(page.getByRole('heading', { name: 'Connexion' })).toBeVisible()
    await expect(adminMenu(page)).not.toBeAttached()
  })

  test("the login form says what's missing in French, under its fields, rather than with the browser's bubbles", async ({ page }) => {
    await page.goto('/admin')
    await page.getByRole('button', { name: 'se connecter' }).click()
    await expect(page.getByText('Indiquez votre adresse e-mail.')).toBeVisible()
    await expect(page.getByText('Indiquez votre mot de passe.')).toBeVisible()
    await expect(page.getByLabel('Courriel')).toBeFocused()
  })

  test("a password that's too short to accept an invite is said so in French, under it, and nothing is sent", async ({ page }) => {
    const sent: string[] = []
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/auth/accept-invite') sent.push(request.url())
    })
    // The made-up invite can be used, as far as the page knows, so that it shows its form.
    await usableInvite(page)
    await page.goto('/accept-invite?token=unused')
    await expect(page.getByText(`Ce mot de passe vous connectera en tant que ${INVITED}.`)).toBeVisible()
    await page.getByLabel('Mot de passe', { exact: true }).fill('short')
    await page.getByLabel('Confirmer le mot de passe').fill('short')
    await page.keyboard.press('Enter')
    await expect(page.getByText('Le mot de passe doit contenir au moins 8 caractères.')).toBeVisible()
    await expect(page.getByLabel('Mot de passe', { exact: true })).toBeFocused()
    expect(sent).toEqual([])
  })

  test("an invite link the server can't find is said so in French as the page opens, with what to do, and no form", async ({ page }) => {
    const sent: string[] = []
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/auth/accept-invite') sent.push(request.url())
    })
    await page.goto('/accept-invite?token=not-a-real-invite')
    await expect(page.getByRole('alert')).toHaveText(UNUSABLE_INVITE)
    await expect(page.getByLabel('Mot de passe', { exact: true })).toBeHidden()
    expect(sent).toEqual([])

    await page.getByRole('link', { name: 'connectez-vous' }).click()
    await expect(page.getByRole('heading', { name: 'Connexion' })).toBeVisible()
  })

  test("an invite the server refuses once its form is sent, e.g. used meanwhile, is said so in place of the form", async ({ page }) => {
    // The page's lookup says that the made-up invite can be used, and the server then refuses it.
    await usableInvite(page)
    await page.goto('/accept-invite?token=not-a-real-invite')
    await page.getByLabel('Mot de passe', { exact: true }).fill('new-password-123')
    await page.getByLabel('Confirmer le mot de passe').fill('new-password-123')
    await page.getByRole('button', { name: 'enregistrer le mot de passe' }).click()
    await expect(page.getByRole('alert')).toHaveText(UNUSABLE_INVITE)
    await expect(page.getByRole('alert')).toBeFocused()
    await expect(page.getByLabel('Mot de passe', { exact: true })).toBeHidden()
  })

  test('the session lasts until logging out', async ({ page, hasDrawer }) => {
    await logIn(page)
    // `/admin` shows its first section.
    await expect(page).toHaveURL('/admin/calendrier')
    await expect((await openAdminMenu(page, hasDrawer)).getByText(admin.email)).toBeVisible()

    await page.reload()
    await expect(adminMenu(page)).toBeAttached()

    await (await openAdminMenu(page, hasDrawer)).getByRole('button', { name: 'se déconnecter' }).click()
    await expect(page.getByRole('heading', { name: 'Connexion' })).toBeVisible()
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Connexion' })).toBeVisible()
  })

  test('logging in shows the page that was asked for', async ({ page }) => {
    await logIn(page, { at: '/admin/artistes' })
    await expect(page.getByRole('heading', { name: 'Artistes' })).toBeVisible()
    await expect(page).toHaveURL('/admin/artistes')
  })

  test('a session that ends while a page is open leads back to the login form, then to the page', async ({ page, hasDrawer }) => {
    await logIn(page, { at: '/admin/artistes' })
    await expect(page.getByRole('heading', { name: 'Artistes' })).toBeVisible()

    // Logging out in another tab ends the session of both.
    const other = await page.context().newPage()
    await other.goto('/admin')
    await (await openAdminMenu(other, hasDrawer)).getByRole('button', { name: 'se déconnecter' }).click()
    await expect(other.getByRole('heading', { name: 'Connexion' })).toBeVisible()

    await (await openAdminMenu(page, hasDrawer)).getByRole('link', { name: 'candidatures' }).click()
    await expect(page.getByRole('heading', { name: 'Connexion' })).toBeVisible()
    await expect(page.getByText('La session a pris fin. Connectez-vous à nouveau pour continuer.')).toBeVisible()
    await expect(page).toHaveURL('/admin/candidatures')

    await submitLogin(page)
    await expect(page.getByRole('heading', { level: 1, name: 'Candidatures' })).toBeVisible()
    await expect(page).toHaveURL('/admin/candidatures')
    // Once the applications and the artists are loaded.
    await expect(page.getByRole('group', { name: 'Statut' })).toBeVisible()
    await expect(page.getByRole('alert')).toBeHidden()
  })
})

test('the admin menu stays in place as the page scrolls, to its end too, and scrolls on its own in a short window', async ({ page, hasDrawer }) => {
  test.skip(hasDrawer, "it's a column on wide screens only")
  // As short as a laptop's window gets, where the column takes almost all the room between the bars.
  await page.setViewportSize({ width: 1280, height: 600 })
  await logIn(page, { at: '/admin/artistes' })
  // The page is several screens long once its artists are listed.
  await expect(page.getByRole('link', { name: 'Mélisande', exact: true })).toBeVisible()
  const menu = adminMenu(page)
  const logout = menu.getByRole('button', { name: 'se déconnecter' })
  const place = await menu.boundingBox()
  for (const top of [700, 1e6]) {
    await page.evaluate((top) => window.scrollTo(0, top), top)
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(600)
    expect(await menu.boundingBox()).toEqual(place)
    expect(await outOfView(menu)).toBe(0)
    await expect(logout).toBeInViewport({ ratio: 1 })
  }

  // Shorter than the menu, then so short that the navigation bar scrolls away, at the top of the page too. Its last
  // control is reached without the page moving.
  for (const height of [520, 480]) {
    await page.setViewportSize({ width: 1280, height })
    for (const top of [0, 700]) {
      await page.evaluate((top) => window.scrollTo(0, top), top)
      await logout.blur()
      await menu.evaluate((menu) => (menu.scrollTop = 0))
      await logout.focus()
      expect(await outOfView(logout)).toBe(0)
      expect(await outOfView(menu)).toBe(0)
      expect(await page.evaluate(() => window.scrollY)).toBe(top)
    }
  }
})

// In the drawer of either navigation bar: the new one's full-screen menu, while the `nouveau-menu` flag is on, and the
// legacy bar's drawer.
for (const { bar, flag } of [
  { bar: 'the new bar', flag: true },
  { bar: 'the legacy bar', flag: false },
]) {
  test(`on phones, the admin menu is in the drawer, above the public pages, and the section starts with its title, with ${bar}`, async ({ page, hasDrawer }) => {
    test.skip(!hasDrawer, "it's a column on wide screens")
    if (flag) await withFeature(page, 'nouveau-menu')
    await logIn(page, { at: '/admin/artistes' })
    const title = page.getByRole('heading', { level: 1 })
    await expect(title).toHaveText('Artistes')
    await expect(adminMenu(page)).toBeAttached()
    await expect(adminMenu(page)).toBeHidden()
    // Right under the navigation bar, but for the page's padding.
    expect((await title.boundingBox())!.y).toBeLessThan(100)

    // On the smallest phones, where an admin's sections and the public pages don't all fit, the last link is scrolled to.
    await page.setViewportSize({ width: 320, height: 480 })
    const menu = await openAdminMenu(page, hasDrawer)
    await expect(menu.getByRole('link', { name: /^calendrier/ })).toBeInViewport({ ratio: 1 })
    await expect(menu.getByRole('button', { name: 'se déconnecter' })).toBeInViewport({ ratio: 1 })
    const merch = navLink(page, 'merch')
    await expect(merch).not.toBeInViewport()
    // Above the public pages' links.
    expect((await menu.boundingBox())!.y).toBeLessThan((await navLink(page, 'parking.radio').boundingBox())!.y)
    await merch.focus()
    await expect(merch).toBeInViewport({ ratio: 1 })
    // Its links are large enough to tap.
    const heights = await menu.getByRole('link').evaluateAll((links) => links.map((link) => link.getBoundingClientRect().height))
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(24)

    await menu.getByRole('link', { name: 'équipe' }).click()
    await expect(title).toHaveText('Équipe')
    await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false')
    await expect(menu).toBeHidden()
  })
}

test('an artist is added, shown, has their photo removed, and is deleted', async ({ page, hasDrawer }, testInfo) => {
  // Tests run side by side on the same database, where artists' emails must be unique. Their names are too, so that the
  // test finds its own artist.
  const unique = `${testInfo.project.name}-${testInfo.workerIndex}-${Date.now()}`
  const name = `Artiste e2e ${unique}`

  await logIn(page)
  await (await openAdminMenu(page, hasDrawer)).getByRole('link', { name: 'artistes' }).click()
  await page.getByRole('link', { name: 'ajouter un artiste' }).click()
  await expect(page.getByRole('heading', { name: 'Nouvel artiste' })).toBeVisible()

  await page.getByLabel("Nom d'artiste").fill(name)
  await page.getByLabel('Ville').fill('Montréal')
  await page.getByRole('group', { name: 'Tous les genres' }).getByRole('button', { name: 'house', exact: true }).click()
  await page.getByLabel('Bio', { exact: true }).fill('Une bio.')
  await page.getByLabel('SoundCloud').fill(`e2e-${unique}`)
  await page.getByLabel('Adresse e-mail').fill(`e2e-${unique}@example.com`)
  await page.getByLabel('Téléphone').fill('514 555 0100')
  await page.getByLabel('Photo').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: PHOTO })
  await page.getByRole('button', { name: "ajouter l'artiste" }).click()

  // Their page, with their photo as the server keeps it.
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
  const photo = page.getByRole('img', { name: `Photo de ${name}`, exact: true })
  await expect(photo).toBeVisible()
  await expect(photo).toHaveJSProperty('naturalWidth', 1)
  await expect(page.getByText('Montréal')).toBeVisible()

  // The form shows the photo, with an × that removes it once the artist is saved.
  await page.getByRole('button', { name: 'modifier' }).click()
  await page.getByRole('button', { name: 'retirer la photo', exact: true }).click()
  await page.getByRole('button', { name: 'enregistrer' }).click()
  await expect(page.getByText('Pas de photo')).toBeVisible()

  // It's still gone once the artist is loaded again.
  await page.getByRole('link', { name: '← tous les artistes' }).click()
  await page.getByRole('link', { name, exact: true }).click()
  await expect(page.getByText('Pas de photo')).toBeVisible()
  await expect(photo).toBeHidden()

  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('button', { name: "supprimer l'artiste" }).click()
  await expect(page).toHaveURL('/admin/artistes')
  // Once the list is loaded, rather than while it's loading.
  await expect(page.getByRole('table').or(page.getByText('Aucun artiste ni collectif.'))).toBeVisible()
  await expect(page.getByRole('link', { name, exact: true })).toBeHidden()
})

test("Tab in « Pays » picks the country found, while a click elsewhere keeps what's typed, which the form says, and doesn't send", async ({
  page,
}) => {
  const sent: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/admin/artists') sent.push(request.url())
  })
  await logIn(page, { at: '/admin/artistes/nouveau' })
  const country = page.getByRole('combobox', { name: 'Pays' })
  await expect(country).toHaveValue('Canada')
  await page.getByLabel("Nom d'artiste").fill('Pas envoyé')
  await country.fill('etats')
  await expect(page.getByRole('option', { name: 'États-Unis', exact: true })).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Tab')
  await expect(country).toHaveValue('États-Unis')
  await expect(page.getByLabel('Ville', { exact: true })).toBeFocused()
  await expect(page.getByText('Choisissez un pays dans la liste.')).toBeHidden()

  await country.fill('zz')
  await page.getByRole('heading', { level: 1 }).click()
  await expect(country).toHaveValue('zz')
  await expect(page.getByText('Choisissez un pays dans la liste.')).toBeVisible()
  await page.getByRole('button', { name: "ajouter l'artiste" }).click()
  await expect(country).toBeFocused()
  expect(sent).toEqual([])
  await page.keyboard.press('Escape')
  await expect(country).toHaveValue('États-Unis')
  await expect(page.getByText('Choisissez un pays dans la liste.')).toBeHidden()
})

// With Kwame Asante, a seeded artist (see seed-data.ts), who isn't changed: saving them, with a city that's never saved,
// fails without reaching the server.
test("a button that can't be used for a moment, e.g. an artist's « enregistrer » while it's saved, keeps the focus, and sends nothing more", async ({
  page,
}) => {
  const sent: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'PATCH' && /^\/api\/admin\/artists\/[^/]+$/.test(new URL(request.url()).pathname)) sent.push(request.url())
  })
  await logIn(page, { at: '/admin/artistes' })
  await page.getByRole('searchbox', { name: 'Rechercher' }).fill('Kwame Asante')
  await page.getByRole('link', { name: 'Kwame Asante', exact: true }).click()
  await page.getByRole('button', { name: 'modifier' }).click()
  // A change, since saving without one sends nothing.
  await page.getByLabel('Ville', { exact: true }).fill('Ailleurs')
  const save = page.getByRole('button', { name: 'enregistrer' })
  // With the keyboard, from the field before it, since WebKit, like Safari, doesn't focus a button that's clicked.
  const toSave = async () => {
    await page.getByLabel('Photo', { exact: true }).focus()
    await tabToNext(page)
    await expect(save).toBeFocused()
  }

  const answer = await holdBack(page, '**/api/admin/artists/*')
  await toSave()
  await page.keyboard.press('Enter')
  await expect(save).toHaveAttribute('aria-disabled', 'true')
  await expect(save).toBeFocused()
  // Neither pressing it again, nor Enter in the form, sends it again meanwhile.
  await page.keyboard.press('Enter')
  await page.getByLabel('Ville', { exact: true }).press('Enter')
  // It can still be tabbed to meanwhile, and keeps the focus once the answer comes.
  await toSave()
  await answer('Boom')
  await expect(page.getByRole('alert')).toContainText('Boom')
  expect(sent).toHaveLength(1)
  await expect(save).not.toHaveAttribute('aria-disabled')
  await expect(save).toBeFocused()
})

// With the seeded artists, of whom two have close names.
test('artists are searched whatever the accents and a typo, and the search is still there when coming back', async ({ page }) => {
  const searched = page.getByRole('link', { name: 'Clémentine Brûlée', exact: true })
  const other = page.getByRole('link', { name: 'Clément Brûlé', exact: true })
  await logIn(page, { at: '/admin/artistes' })
  await expect(other).toBeVisible()

  const search = page.getByRole('searchbox', { name: 'Rechercher' })
  await search.fill('clementime brulee')
  await expect(searched).toBeVisible()
  await expect(other).toBeHidden()

  await searched.click()
  await expect(page.getByRole('heading', { name: 'Clémentine Brûlée', exact: true })).toBeVisible()
  await page.goBack()
  await expect(search).toHaveValue('clementime brulee')
  await expect(searched).toBeVisible()
  await expect(other).toBeHidden()
})

// With the seeded collectives (see seed-data.ts): Onde Commune, whose genres are its artists', and Les Nuits Basses, one of
// whose artists the server created with it.
test('collectives are listed and searched with the artists, and lead to their artists, who lead back to them', async ({ page }) => {
  await logIn(page, { at: '/admin/artistes' })
  const onde = page.getByRole('row').filter({ has: page.getByRole('link', { name: 'Onde Commune', exact: true }) })
  // Each artist's first genre, then each one's second, and so on.
  await expect(onde).toContainText('collectif')
  await expect(onde).toContainText('techno, deep house, afrobeat, acid, afro house, minimal, amapiano')

  // A collective is found by its artists' names, along with the artist.
  await page.getByRole('searchbox', { name: 'Rechercher' }).fill('sable mouvant')
  await expect(page.getByRole('link', { name: 'Sable Mouvant', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Les Nuits Basses', exact: true })).toBeVisible()
  await expect(onde).toBeHidden()

  await page.getByRole('searchbox', { name: 'Rechercher' }).fill('')
  await onde.getByRole('link').click()
  await expect(page.getByRole('heading', { name: 'Onde Commune', exact: true })).toBeVisible()
  // At the server's 1280-pixel size, which doesn't enlarge it.
  await expect(page.getByRole('img', { name: 'Photo de Onde Commune', exact: true })).toHaveJSProperty('naturalWidth', 640)
  const members = page.locator('dt', { hasText: 'Artistes du collectif' }).locator('+ dd').getByRole('link')
  await expect(members).toHaveText(['Clémentine Brûlée', 'Fréquence Boréale', 'Kwame Asante'])

  await members.getByText('Kwame Asante').click()
  await expect(page.getByRole('heading', { name: 'Kwame Asante', exact: true })).toBeVisible()
  const collectives = page.locator('dt', { hasText: 'Collectifs' }).locator('+ dd').getByRole('link')
  await expect(collectives).toHaveText(['Les Nuits Basses', 'Onde Commune'])
})

// With the seeded applications of Onde Commune, of Les Nuits Basses and of Kwame Asante, who's in both, and whom searching
// for finds them (see seed-data.ts).
test("a collective's application is listed with its city and its artists' genres, and on its page, which goes through the list and leads to another one", async ({
  page,
}) => {
  await logIn(page, { at: '/admin/candidatures?status=all' })
  await page.getByRole('searchbox', { name: 'Rechercher' }).fill('kwame asante')
  const row = page.getByRole('row').filter({ has: page.getByRole('link', { name: 'Onde Commune', exact: true }) })
  await expect(row).toContainText('Onde Commune (collectif)')
  await expect(row).toContainText('Montréal, Canada')
  await expect(row).toContainText('techno, deep house, afrobeat, acid, afro house, minimal, amapiano')
  await expect(row).toContainText('DJ, autre : B2B2B')

  await row.getByRole('link').first().click()
  await expect(page.getByRole('heading', { name: 'Candidature de Onde Commune', exact: true })).toBeVisible()
  await expect(page.getByText('Nous aimerions jouer toute la soirée, chacun son tour.')).toBeVisible()
  const genres = page.locator('dt', { hasText: 'Genres de ses artistes' }).locator('+ dd')
  await expect(genres).toHaveText('techno, deep house, afrobeat, acid, afro house, minimal, amapiano')

  // The most recently received first: Kwame's own, sent through the form as it was seeded, Les Nuits Basses', then this one.
  await expect(page.getByText('3 / 3')).toBeVisible()
  await page.getByRole('link', { name: '← précédente' }).click()
  await expect(page.getByRole('heading', { name: 'Candidature de Les Nuits Basses', exact: true })).toBeVisible()
  await expect(page.getByText('2 / 3')).toBeVisible()
  await page.getByRole('link', { name: '← candidatures' }).click()
  await expect(page.getByRole('searchbox', { name: 'Rechercher' })).toHaveValue('kwame asante')
  await page.goBack()
  await page.getByRole('link', { name: 'suivante →' }).click()
  await expect(page.getByRole('heading', { name: 'Candidature de Onde Commune', exact: true })).toBeVisible()

  await page.getByRole('link', { name: 'Onde Commune', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Onde Commune', exact: true })).toBeVisible()
  const applications = page.getByRole('table', { name: 'Candidatures' })
  await expect(applications.getByRole('row')).toHaveCount(2)
  await expect(applications).toContainText('DJ, autre : B2B2B')

  await page.getByRole('link', { name: 'nouvelle candidature' }).click()
  await expect(page.getByRole('heading', { name: 'Nouvelle candidature' })).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Artiste ou collectif' })).toHaveValue('Onde Commune')
})

test("an application's notes are saved, and shown as they were written, with who wrote them, and its status changes while its form is open, both kept after a reload", async ({
  page,
}, testInfo) => {
  // An artist and an application of the test's own, so that it doesn't change the seeded ones, which every project shares.
  const unique = `${testInfo.project.name}-${testInfo.workerIndex}-${Date.now()}`
  const name = `Artiste e2e ${unique}`
  await logIn(page)
  await expect(adminMenu(page)).toBeAttached()
  const artist = await page.request.post('/api/admin/artists', { multipart: { artist: JSON.stringify({ name }) } })
  expect(artist.ok()).toBe(true)
  const artistId: string = (await artist.json()).artist.id
  const fields = { artistId, dates: ['2026-12-10'], timeSlots: [], performanceTypes: ['dj'], otherPerformanceType: '', details: '' }
  const created = await page.request.post('/api/admin/applications', { data: fields })
  expect(created.ok()).toBe(true)

  await page.goto(`/admin/candidatures/${(await created.json()).application.id}`)
  await expect(page.getByRole('heading', { name: `Candidature de ${name}`, exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'ajouter une note' }).click()
  await page.getByRole('textbox', { name: 'Notes' }).fill('Venu par courriel.\nÀ rappeler aux giboulées.')
  await page.getByRole('button', { name: 'enregistrer' }).click()
  await expect(page.getByRole('button', { name: 'modifier les notes' })).toBeFocused()

  await page.reload()
  await expect(page.getByText(/^Venu par courriel\./)).toHaveText('Venu par courriel.\nÀ rappeler aux giboulées.', { useInnerText: true })
  await expect(page.getByText(/^Notes modifiées par/)).toContainText(`Notes modifiées par ${admin.email}`)
  // What's typed once « modifier » opens them goes after them.
  await page.getByRole('button', { name: 'modifier les notes' }).click()
  const notes = page.getByRole('textbox', { name: 'Notes' })
  await notes.pressSequentially(' Ajout.')
  await expect(notes).toHaveValue('Venu par courriel.\nÀ rappeler aux giboulées. Ajout.')
  await page.getByRole('button', { name: 'annuler' }).click()

  // The form opens in place of « Candidature », and the status, above it, can be changed while it's open.
  await page.getByRole('button', { name: 'modifier', exact: true }).click()
  await page.getByLabel('Questions ou détails').fill('Corrigé.')
  await page.getByRole('button', { name: 'retenue' }).click()
  await expect(page.getByRole('button', { name: 'retenue' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('link', { name, exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'enregistrer' }).click()
  // Once it's saved, which closes the form, whose own field has the text too.
  await expect(page.getByRole('button', { name: 'modifier', exact: true })).toBeVisible()
  await expect(page.getByText('Corrigé.')).toBeVisible()
  await page.reload()
  await expect(page.getByText('Corrigé.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'retenue' })).toHaveAttribute('aria-pressed', 'true')

  // Deleting the artist deletes their application.
  expect((await page.request.delete(`/api/admin/artists/${artistId}`)).ok()).toBe(true)
})

test('saving an application without changes sends nothing, and only closes its form', async ({ page }, testInfo) => {
  // An application of the test's own, never changed, so that it has no « Modifiée par ».
  const unique = `${testInfo.project.name}-${testInfo.workerIndex}-${Date.now()}`
  const name = `Artiste e2e ${unique}`
  await logIn(page)
  await expect(adminMenu(page)).toBeAttached()
  const artist = await page.request.post('/api/admin/artists', { multipart: { artist: JSON.stringify({ name }) } })
  expect(artist.ok()).toBe(true)
  const artistId: string = (await artist.json()).artist.id
  const fields = {
    artistId,
    dates: ['2026-12-10', '2026-12-17'],
    timeSlots: [{ start: '18:00', end: '22:00' }],
    performanceTypes: ['dj', 'vinyl'],
    otherPerformanceType: 'B2B',
    details: 'Une question ?\nUne autre.',
  }
  const created = await page.request.post('/api/admin/applications', { data: fields })
  expect(created.ok()).toBe(true)
  const patched: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'PATCH') patched.push(request.url())
  })

  await page.goto(`/admin/candidatures/${(await created.json()).application.id}`)
  await expect(page.getByRole('heading', { name: `Candidature de ${name}`, exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'modifier', exact: true }).click()
  // A time slot left empty, which is dropped, isn't a change either.
  await page.getByRole('button', { name: 'ajouter une plage horaire' }).click()
  await page.getByRole('button', { name: 'enregistrer' }).click()
  await expect(page.getByRole('button', { name: 'modifier', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'enregistrer' })).toBeHidden()
  await page.reload()
  await expect(page.getByText(/^Créée par/)).toBeVisible()
  await expect(page.getByText(/^Modifiée par/)).toBeHidden()
  expect(patched).toEqual([])

  // Deleting the artist deletes their application.
  expect((await page.request.delete(`/api/admin/artists/${artistId}`)).ok()).toBe(true)
})

// With Kwame Asante, a seeded artist (see seed-data.ts). The application isn't added, since its form isn't sent.
test("a date that's only partly typed is wrong, rather than empty, once it's left, and even when Enter sends the form at once", async ({
  page,
  isMobile,
  browserName,
}) => {
  test.skip(isMobile && browserName === 'chromium', "Chromium's emulated phone takes nothing typed in a date field")
  const sent: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/admin/applications') sent.push(request.url())
  })
  await logIn(page, { at: '/admin/candidatures/nouvelle' })
  const received = page.getByLabel('Reçue le')
  const error = page.getByText('La date de réception est invalide.')
  const fillIn = async () => {
    await page.getByRole('combobox', { name: 'Artiste ou collectif' }).fill('Kwame Asante')
    await page.getByRole('option', { name: /^Kwame Asante/ }).click()
    await page.getByLabel('Date 1').fill('2100-07-01')
  }

  // Its first part only, whichever the browser's language puts first.
  await fillIn()
  await received.focus()
  await page.keyboard.type('1')
  await expect(error).toHaveCount(0)
  await page.getByRole('heading', { name: 'Nouvelle candidature' }).click()
  await expect(error).toBeVisible()
  await expect(received).toHaveAttribute('aria-invalid', 'true')

  // Enter pressed while the digit's key is still down, which the browser takes as sending the form.
  await page.reload()
  await fillIn()
  await received.focus()
  await page.keyboard.down('1')
  await page.keyboard.press('Enter')
  await page.keyboard.up('1')
  await expect(error).toBeVisible()
  await expect(received).toBeFocused()
  expect(sent).toHaveLength(0)
})

// With Collectif Béton, which applied through the "Appliquer" form (see seed-data.ts), which created its artists, with
// their profiles and the photo of the second one.
test('a collective that applied through the form has its artists, with their profiles, and its applications, whose status links to its takeover', async ({
  page,
}) => {
  await logIn(page, { at: '/admin/artistes' })
  await page.getByRole('searchbox', { name: 'Rechercher' }).fill('collectif beton')
  await page.getByRole('link', { name: 'Collectif Béton', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Collectif Béton', exact: true })).toBeVisible()
  await expect(page.getByText(/^collectif, inscrit par le formulaire/)).toBeVisible()
  const members = page.locator('dt', { hasText: 'Artistes du collectif' }).locator('+ dd').getByRole('link')
  await expect(members).toHaveText(['Mathis', 'Rosalie', 'Kofi', 'Yasmine'])
  await expect(page.locator('dt', { hasText: 'Genres de ses artistes' }).locator('+ dd')).toHaveText('hard techno, EBM / industriel')
  // The one it sent, and the one a team member added.
  const applications = page.getByRole('table', { name: 'Candidatures' })
  await expect(applications.getByRole('row')).toHaveCount(3)
  // The one a team member added is done, through its takeover, BÉTON 140, which its status leads to.
  await applications.getByRole('link', { name: /^jouée : BÉTON 140, / }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'BÉTON 140' })).toBeVisible()
  await page.goBack()

  await members.getByText('Rosalie').click()
  await expect(page.getByRole('heading', { name: 'Rosalie', exact: true })).toBeVisible()
  await expect(page.getByText(/^artiste, inscrit par le formulaire/)).toBeVisible()
  await expect(page.getByText('EBM, industriel et basses saturées.')).toBeVisible()
  await expect(page.getByRole('img', { name: 'Photo de Rosalie' })).toBeVisible()
})

test('a collective is added with an artist picked and one added by name, shown, changed, and deleted without its artists', async ({
  page,
  hasDrawer,
  hasTouch,
}, testInfo) => {
  // Like the artist above, everything the test creates has a name of its own, and so do its artists, so that the test
  // doesn't change the seeded artists, and finds its own.
  const unique = `${testInfo.project.name}-${testInfo.workerIndex}-${Date.now()}`
  const name = `Collectif e2e ${unique}`
  const known = `Membre connu e2e ${unique}`
  const added = `Membre ajouté e2e ${unique}`

  await logIn(page)
  // The test's own artist is added through the API, with the session, once there's one.
  await expect(adminMenu(page)).toBeAttached()
  const created = await page.request.post('/api/admin/artists', { multipart: { artist: JSON.stringify({ name: known }) } })
  expect(created.ok()).toBe(true)
  const knownId: string = (await created.json()).artist.id

  await (await openAdminMenu(page, hasDrawer)).getByRole('link', { name: 'artistes' }).click()
  await page.getByRole('link', { name: 'ajouter un collectif' }).click()
  await expect(page.getByRole('heading', { name: 'Nouveau collectif' })).toBeVisible()
  await page.getByLabel('Nom du collectif').fill(name)
  await page.getByRole('combobox', { name: 'Ajouter un artiste connu' }).fill(known)
  await page.getByRole('option', { name: known, exact: true }).click()
  // Once added, they're no longer offered, and leaving the field with their name typed doesn't add them again (see its
  // artists below): it keeps what's typed, which is wrong, until Escape drops it.
  const picker = page.getByRole('combobox', { name: 'Ajouter un artiste connu' })
  await picker.fill(known)
  await expect(page.getByRole('listbox')).toHaveText('aucun résultat')
  await page.getByLabel('Ajouter un nouvel artiste').fill(added)
  await expect(picker).toHaveAttribute('aria-invalid', 'true')
  await picker.press('Escape')
  await expect(picker).toHaveValue('')
  await expect(picker).not.toHaveAttribute('aria-invalid')
  await page.getByRole('button', { name: 'ajouter ce nouvel artiste au collectif' }).click()
  // Dragged first by its handle, with a finger on touch screens, where swiping from an artist's name scrolls the page
  // instead, which only Chromium can check, since Playwright can't move a finger in other browsers (see drag.ts).
  const membersList = page.getByRole('group', { name: 'Artistes du collectif' }).getByRole('listitem')
  await expect(membersList).toHaveText([new RegExp(known), new RegExp(added)])
  if (hasTouch && canMoveFinger(page)) {
    await membersList.first().scrollIntoViewIfNeeded()
    const from = await centerOf(membersList.first().getByText(known))
    const scrolled = await page.evaluate(() => window.scrollY)
    await swipe(page, from, { x: from.x, y: from.y - 150 })
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scrolled)
    await expect(membersList).toHaveText([new RegExp(known), new RegExp(added)])
  }
  await drag(page, page.getByRole('button', { name: `réordonner ${added}` }), membersList.first(), { touch: hasTouch })
  await expect(membersList).toHaveText([new RegExp(added), new RegExp(known)])
  await page.getByLabel('Adresse e-mail du contact').fill(`e2e-${unique}@example.com`)
  await page.getByLabel('Photo').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: PHOTO })
  await page.getByRole('button', { name: 'ajouter le collectif' }).click()

  // Its page, with its artists in order, the one added by name created by the server.
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
  await expect(page.getByRole('img', { name: `Photo de ${name}`, exact: true })).toHaveJSProperty('naturalWidth', 1)
  const members = page.locator('dt', { hasText: 'Artistes du collectif' }).locator('+ dd').getByRole('link')
  await expect(members).toHaveText([added, known])
  const addedId = (await members.first().getAttribute('href'))!.split('/').pop()!
  const collectivePage = page.url()

  // Their pages lead back to it.
  await members.getByText(known).click()
  await expect(page.getByRole('heading', { name: known, exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name, exact: true })).toHaveAttribute('href', new URL(collectivePage).pathname)
  await page.goBack()

  await page.getByRole('button', { name: 'modifier' }).click()
  await page.getByRole('button', { name: `retirer ${added}` }).click()
  await page.getByRole('button', { name: 'enregistrer' }).click()
  await expect(members).toHaveText([known])

  // An application for it, from its page, which Candidatures lists until the collective is deleted.
  await page.getByRole('link', { name: 'nouvelle candidature' }).click()
  await expect(page.getByRole('combobox', { name: 'Artiste ou collectif' })).toHaveValue(name)
  await page.getByLabel('Date 1').fill('2027-01-15')
  await page.getByRole('button', { name: 'créer la candidature' }).click()
  await expect(page.getByRole('heading', { name: `Candidature de ${name}`, exact: true })).toBeVisible()
  const applicationPage = new URL(page.url()).pathname
  // Whatever the list's parameters, which its links keep.
  const listed = page.locator(`a[href^="${applicationPage}?"]`)
  await (await openAdminMenu(page, hasDrawer)).getByRole('link', { name: 'candidatures' }).click()
  const row = page.getByRole('row').filter({ has: listed })
  await expect(row).toContainText(`${name} (collectif)`)
  // Accepted from the list, which then no longer shows it, since it shows the new ones.
  await row.getByRole('combobox').selectOption({ label: 'retenue' })
  await expect(listed).toHaveCount(0)
  await page.goBack()
  await page.getByRole('link', { name, exact: true }).click()
  await expect(page.getByRole('table', { name: 'Candidatures' })).toContainText('15 janv. 2027')

  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('button', { name: 'supprimer le collectif' }).click()
  await expect(page).toHaveURL('/admin/artistes')
  await expect(page.getByRole('table')).toBeVisible()
  await expect(page.getByRole('link', { name, exact: true })).toBeHidden()

  // Its application is gone with it.
  await page.goto('/admin/candidatures?status=all')
  await expect(page.getByRole('table')).toBeVisible()
  await expect(listed).toHaveCount(0)

  // Its artists stay, out of it.
  await page.goto(`/admin/artistes/${addedId}`)
  await expect(page.getByRole('heading', { name: added, exact: true })).toBeVisible()
  await page.goto(`/admin/artistes/${knownId}`)
  await expect(page.getByRole('heading', { name: known, exact: true })).toBeVisible()
  await expect(page.getByText('Collectifs', { exact: true })).toBeHidden()

  for (const id of [knownId, addedId]) expect((await page.request.delete(`/api/admin/artists/${id}`)).ok()).toBe(true)
})

// With the stand-in for Discord, which accepts any credentials in the right format (see "The chat" in the README). Tests
// side by side save the same ones, so that each finds what it saved whatever the order.
test("Discord's credentials are verified, then saved, and the token is never shown again", async ({ page }) => {
  const token = 'MTA5ODc2NTQzMjEwOTg3NjU0Mw.Gabc12.e2e-secret'
  await logIn(page, { at: '/admin/configuration' })
  await expect(page.getByRole('heading', { level: 2, name: 'Chat' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 3, name: 'Connexion Discord' })).toBeVisible()
  // Among the forms of the other services' credentials, which have the same buttons.
  const form = page.locator('form').filter({ has: page.getByRole('textbox', { name: 'ID du salon Discord' }) })
  const channelId = form.getByRole('textbox', { name: 'ID du salon Discord' })
  const botToken = form.getByLabel('Token du bot Discord')

  await channelId.fill('1234567890123456789')
  await botToken.fill(token)
  await form.getByRole('button', { name: 'vérifier' }).click()
  await expect(form.getByRole('status', { name: 'Identifiants acceptés par Discord' })).toBeVisible()
  await form.getByRole('button', { name: 'enregistrer' }).click()
  await expect(form.getByRole('status', { name: 'Identifiants enregistrés' })).toBeVisible()
  await expect(page.getByText(`Salon #chat du serveur « serveur simulé », avec le bot « stand-in ». Changés par ${admin.email}`)).toBeVisible()

  await page.reload()
  await expect(channelId).toHaveValue('1234567890123456789')
  await expect(botToken).toHaveValue('')
  await expect(page.getByText(`Salon #chat du serveur « serveur simulé », avec le bot « stand-in ». Changés par ${admin.email}`)).toBeVisible()
  await expect(page.locator('body')).not.toContainText(token)
})

// With a live of the page's own, since one of the stand-in's would be on every page's radio (see stand-in-lives.spec.ts).
// Its chat is on YouTube, which the browser doesn't reach in these tests.
test('« En direct » has the live’s chat and #chat side by side, or on phones #chat under a link to the live, which YouTube has the chat of', async ({ page, isMobile }) => {
  const live: Schemas['VideoLive']['live'] = { id: 'e2eLive0001', title: 'NUIT EN DIRECT', startedAt: '2026-11-30T21:04:00-05:00', chatPage: 'https://www.youtube.com/live_chat?v=e2eLive0001' }
  await page.route('/api/admin/video/live', (route) => route.fulfill({ json: { ok: true, connected: true, live, scheduled: [], error: null } }))
  await logIn(page, { at: '/admin/direct' })
  const discord = page.getByTitle('Parking Radio Discord')
  await expect(discord).toBeVisible()
  const youtube = page.getByTitle('Chat du direct sur YouTube')
  const link = page.getByRole('link', { name: /^ouvrir le chat sur YouTube/ })
  const relay = page.getByRole('button', { name: /connecter le relais$/ })
  expect(await scrollsSideways(page)).toBe(false)
  // Why it can't be connected, which nothing is saved of: right under the relay on phones, where it's in view.
  await page.route('/api/admin/chat/relay', (route) => (route.request().method() === 'PUT' ? route.fulfill({ status: 409, json: { ok: false, error: "The bot can't write" } }) : route.fallback()))
  await relay.click()
  const error = page.getByRole('alert').filter({ hasText: "The bot can't write" })
  await expect(error).toBeVisible()
  if (isMobile) {
    await expect(error).toBeInViewport({ ratio: 1 })
    expect((await boxOf(error)).top).toBeGreaterThanOrEqual((await boxOf(relay)).bottom)
    expect((await boxOf(error)).bottom).toBeLessThanOrEqual((await boxOf(discord)).top)
    await expect(youtube).toHaveCount(0)
    await expect(link).toHaveAttribute('href', 'https://www.youtube.com/watch?v=e2eLive0001')
    const [above, between, under] = [await boxOf(link), await boxOf(relay), await boxOf(discord)]
    expect(between.top).toBeGreaterThanOrEqual(above.bottom)
    expect(under.top).toBeGreaterThanOrEqual(between.bottom)
    return
  }
  await expect(youtube).toHaveAttribute('src', `https://www.youtube.com/live_chat?v=e2eLive0001&embed_domain=${new URL(page.url()).hostname}`)
  await expect(link).toHaveAttribute('href', live!.chatPage!)
  const [left, between, right] = [await boxOf(youtube), await boxOf(relay), await boxOf(discord)]
  expect(right).toMatchObject({ top: left.top, height: left.height, width: left.width })
  expect(between.left).toBeGreaterThanOrEqual(left.right)
  expect((await boxOf(error)).top).toBeGreaterThanOrEqual((await boxOf(link)).bottom)
  expect(right.left).toBeGreaterThanOrEqual(between.right)

  // One under the other once the window is too narrow, without loading YouTube's chat again.
  await youtube.evaluate((frame) => (frame.dataset.kept = ''))
  await page.setViewportSize({ width: 768, height: 1024 })
  await expect.poll(async () => (await boxOf(discord)).top).toBeGreaterThan((await boxOf(youtube)).bottom)
  await expect(youtube).toHaveAttribute('data-kept', '')
  expect(await scrollsSideways(page)).toBe(false)
})

// With the stand-in for SoundCloud, which accepts any credentials and finds an account at any name (see "SoundCloud" in
// the README). Tests side by side save the seed's, so that each finds them.
test("The SoundCloud app's credentials are saved with Parking Radio's account, as SoundCloud finds it from a link", async ({ page }) => {
  await logIn(page, { at: '/admin/configuration' })
  const form = page.locator('form').filter({ has: page.getByRole('textbox', { name: 'Client ID' }) })
  const account = form.getByRole('textbox', { name: 'Compte' })
  await expect(account).toHaveValue('https://soundcloud.com/parkingdotradio')

  await form.getByLabel('Client secret').fill('stand-in')
  await account.fill('https://m.soundcloud.com/ParkingDotRadio/3tons')
  await form.getByRole('button', { name: 'vérifier' }).click()
  await expect(form.getByRole('status', { name: 'Identifiants acceptés par SoundCloud' })).toBeVisible()
  await form.getByRole('button', { name: 'enregistrer' }).click()
  await expect(form.getByRole('status', { name: 'Identifiants enregistrés' })).toBeVisible()
  await expect(account).toHaveValue('https://soundcloud.com/parkingdotradio')

  await page.reload()
  await expect(account).toHaveValue('https://soundcloud.com/parkingdotradio')
})

// How many lines `element`'s text takes.
const linesOf = (element: Locator) =>
  element.evaluate((element) => {
    const range = document.createRange()
    range.selectNodeContents(element)
    return new Set([...range.getClientRects()].map(({ top }) => Math.round(top))).size
  })

// Whether `element` is within the screen's width.
const withinScreen = (element: Locator) =>
  element.evaluate((element) => {
    const { left, right } = element.getBoundingClientRect()
    return left >= 0 && right <= document.documentElement.clientWidth
  })

// Whether `element`'s focus ring, 3px around it (see `.admin-form input:focus-visible` in admin.css), is within its table,
// which would cut it off, give or take a fraction of a pixel, which a table scrolled to its end can be off by.
const ringWithinTable = (element: Locator) =>
  element.evaluate((element) => {
    const { left, right } = element.getBoundingClientRect()
    const table = element.closest('table')!.getBoundingClientRect()
    return left - 3 > table.left - 0.5 && right + 3 < table.right + 0.5
  })

// Configuration, with calendar feeds, which the server under test has none of, since it can't read a feed of the tests'
// own (see `withCalendar`): the page is given three, one read, one whose last read failed, with a long message, and one
// not read yet, which leaves the server as it is for other tests. Gives their table, and the line under the failed one.
async function withFeeds(page: Page) {
  const added = { createdBy: admin.email, createdAt: '2026-11-07T16:30:00-05:00', updatedBy: null, updatedAt: null }
  const read = '2026-11-22T09:00:00-05:00'
  const feeds: Schemas['CalendarFeed'][] = [
    { ...added, id: 'e2e-team', name: "Calendrier de l'équipe", kind: 'unavailabilities', readAt: read, error: null },
    {
      ...added,
      id: 'e2e-stays',
      name: 'Séjours',
      kind: 'holds',
      readAt: read,
      error: `The link can't be read: ${'its server fails (503), '.repeat(12)}and gives up`,
    },
    { ...added, id: 'e2e-rehearsals', name: 'Répétitions', kind: 'unavailabilities', readAt: null, error: null },
  ]
  await page.route(
    (url) => url.pathname === '/api/admin/calendar/feeds',
    (route) => (route.request().method() === 'GET' ? route.fulfill({ json: { ok: true, total: feeds.length, feeds } }) : route.fallback()),
  )
  await logIn(page, { at: '/admin/configuration' })
  const table = page.getByRole('table', { name: 'Calendriers externes' })
  const line = table.getByText(/^La dernière lecture a échoué/)
  await expect(line).toHaveText(/Dernière lecture réussie le 22 novembre 2026 à 9\sh\.$/)
  return { table, line }
}

test("a calendar feed's failed read, and its form, don't widen the columns of Configuration's table", async ({ page, isMobile }) => {
  test.skip(isMobile, 'On phones, the columns are as narrow as they get, and the table scrolls sideways.')
  const { table } = await withFeeds(page)
  const lastRead = table.getByRole('row').filter({ has: page.getByRole('rowheader', { name: "Calendrier de l'équipe" }) }).getByRole('cell').nth(1)
  await expect(lastRead).toHaveText('22 novembre 2026 à 9 h')

  // Squeezed by a wider column, it would take several lines.
  expect(await linesOf(lastRead)).toBe(1)
  await page.getByRole('button', { name: 'modifier : Séjours' }).click()
  await expect(table.getByRole('textbox', { name: 'Nom' })).toBeFocused()
  expect(await linesOf(lastRead)).toBe(1)
  expect(await table.evaluate((table) => table.getBoundingClientRect().right <= table.parentElement!.getBoundingClientRect().right)).toBe(true)
})

test("Configuration's table of calendar feeds scrolls sideways on phones, with a failed read's line and the form within the screen", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'Only phones are too narrow for the table.')
  await page.setViewportSize(NARROW)
  const { table, line } = await withFeeds(page)

  // The table is too wide for the screen, and scrolls sideways on its own, rather than the page, while what's across it
  // stays within the screen, wherever it's scrolled to, with room in the table for the focus ring of the form's fields
  // and buttons.
  expect(await table.evaluate((table) => table.scrollWidth > table.clientWidth)).toBe(true)
  const fitInScreen = async (elements: Locator[], focusable: Locator[] = []) => {
    // To its end, which the browser stops it at, then back to its start.
    for (const scrollLeft of [Number.MAX_SAFE_INTEGER, 0]) {
      await table.evaluate((table, scrollLeft) => (table.scrollLeft = scrollLeft), scrollLeft)
      const all = [...elements, ...focusable]
      expect(await Promise.all(all.map(withinScreen))).toEqual(all.map(() => true))
      expect(await Promise.all(focusable.map(ringWithinTable))).toEqual(focusable.map(() => true))
    }
    expect(await scrollsSideways(page)).toBe(false)
  }
  await fitInScreen([line])

  await page.getByRole('button', { name: 'modifier : Séjours' }).click()
  await expect(table.getByRole('textbox', { name: 'Nom' })).toBeFocused()
  await fitInScreen(
    [line],
    [table.getByRole('textbox', { name: 'Nom' }), table.getByRole('textbox', { name: 'Lien' }), table.getByRole('button', { name: 'enregistrer' }), table.getByRole('button', { name: 'annuler' })],
  )
})

// With the seeded sessions, which stay as they are, since nothing that changes them reaches the server.
test("why a session's status can't be changed from the list, or why it can't be deleted, shows where that was done, clear of the player's bar", async ({ page, isMobile }) => {
  // Narrower than the list, which makes the page scroll sideways, unlike on phones, where the list does on its own.
  if (!isMobile) await page.setViewportSize({ width: 768, height: 900 })
  await page.route('**/api/admin/sessions/**', (route) =>
    route.request().method() === 'GET' ? route.fallback() : route.fulfill({ status: 500, json: { ok: false, error: 'Boom' } }),
  )
  page.on('dialog', (dialog) => dialog.accept())
  await logIn(page, { at: '/admin/sessions?status=all' })
  const links = page.getByRole('table').locator('tbody td:first-child a')
  await expect(links.first()).toBeVisible()
  const paths = await links.evaluateAll((links) => links.map((link) => link.getAttribute('href')!))
  const [last, middle] = [paths.at(-1)!, paths[Math.floor(paths.length / 2)]]
  const rowOf = (path: string) => page.getByRole('row').filter({ has: page.locator(`a[href="${path}"]`) })
  const error = page.getByRole('alert')
  // How far sideways the page is scrolled.
  const scrolledBy = () => page.evaluate(() => window.scrollX)

  // The last one, below the screen as the list opens, whose announcement is in the last column, then one in the middle,
  // whose status is tried twice, each right above the player's bar.
  await expect(rowOf(last)).not.toBeInViewport()
  const tried = [[last, 'Annonce'], [middle, 'Statut'], [middle, 'Statut']]
  for (const [path, label] of tried) {
    const changed = rowOf(path).getByRole('combobox', { name: new RegExp(`^${label} : `) })
    await changed.scrollIntoViewIfNeeded()
    await scrollToPlayerBar(changed)
    await changed.focus()
    const before = await scrolledBy()
    await changed.selectOption(await changed.evaluate((select: HTMLSelectElement) => [...select.options].find((option) => !option.selected)!.value))
    await expect(error).toContainText(`n'a pas pu être ${label === 'Annonce' ? 'changée' : 'changé'} : Boom`)
    await expect.poll(() => outOfView(error)).toBeLessThan(1)
    expect(await withinScreen(error)).toBe(true)
    expect(await outOfView(changed)).toBeLessThan(1)
    await expect(changed).toBeFocused()
    expect(await scrolledBy()).toBe(before)
  }

  await page.goto(last)
  const remove = page.getByRole('button', { name: 'supprimer la session' })
  await remove.press('Enter')
  await expect(error).toHaveText("La session n'a pas pu être supprimée : Boom")
  await expect.poll(() => outOfView(error)).toBeLessThan(1)
  await expect(remove).toBeFocused()
})
