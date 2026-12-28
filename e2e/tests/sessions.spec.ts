import type { Locator, Page, Request } from '@playwright/test'
import { addDays, quebecInstant } from '../../client/src/quebec-time.ts'
import { drag, moveWithKeyboard, pickUp } from './drag.ts'
import { test, expect, admin, adminMenu, colleague, dayInput, fillTime, holdBack, logIn, longDay, NARROW, own, openSessionForm, openSetForm, scrollsSideways, tabToNext, timeField, unfoldRecording, openAdminMenu } from './fixtures.ts'

// The sessions and their sets: the seeded ones (see seed-data.ts), searched and listed on their artists' and collectives'
// pages, and sessions that tests add, change and delete, in Québec time, whatever the browser's time zone.

// The rows of a page or a table that have `text`, and what a page says of `label`.
const rowsOf = (within: Page | Locator, text: string) => within.getByRole('row').filter({ hasText: text })
// A set's duration and its status, in its row on a session's page, whose first cells have the handle that reorders the
// sets, then the link to the set's page.
const durationOf = (row: Locator) => row.getByRole('cell').nth(2)
const statusOf = (row: Locator) => row.getByRole('cell').nth(7)
// The hours of a set's duration, in its form.
const hours = (form: Locator) => form.getByRole('group', { name: 'Durée' }).getByLabel('heures')
// What the session's record says for `label`, or the set's, on its page.
const value = (page: Page, label: string, record: 'Session' | 'Set' = 'Session') =>
  page.getByLabel(record, { exact: true }).locator(':scope > dt', { hasText: new RegExp(`^${label}$`) }).locator('+ dd')

test('the seeded sessions are listed, searched and filtered, and on the pages of their artists and collectives', async ({ page }) => {
  await logIn(page, { at: '/admin/sessions?status=all' })
  const search = page.getByRole('searchbox', { name: 'Rechercher' })
  await search.fill('onde commune takeover')
  // Its name is the one its type gives it.
  const row = rowsOf(page, 'ONDE COMMUNE TAKEOVER')
  await expect(row.getByRole('link', { name: 'Takeover', exact: true })).toBeVisible()
  await expect(row).toContainText('20 h – 23 h')
  await expect(row).toContainText('Clémentine Brûlée · Fréquence Boréale · Kwame Asante')
  await expect(row.getByRole('combobox', { name: /^Statut : / })).toHaveValue('done')

  // The one whose date isn't known yet.
  await search.fill('ondine')
  const undated = rowsOf(page, 'LES SŒURS ONDES TAKEOVER')
  await expect(undated).toContainText('date à déterminer')
  await expect(undated).toContainText('3 h 00 min')
  // Which can't be announced, which its greyed-out dropdown says.
  const undatedAnnounced = undated.getByRole('combobox', { name: /^Annonce : / })
  await expect(undatedAnnounced).toHaveText('non annoncée')
  await expect(undatedAnnounced).toHaveAttribute('aria-disabled', 'true')
  await expect(undatedAnnounced).toHaveAccessibleDescription("La session n'a pas de date.")
  await undated.getByRole('link', { name: 'date à déterminer' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'LES SŒURS ONDES TAKEOVER' })).toBeVisible()
  const sets = page.getByRole('table', { name: 'Sets' })
  // In their order, by their durations.
  await expect(sets.getByRole('row').nth(1)).toContainText('Ondine')
  await expect(durationOf(rowsOf(sets, 'Ondine'))).toHaveText('1 h')
  await expect(durationOf(rowsOf(sets, 'Écume'))).toHaveText('à déterminer')
  await page.goBack()

  // The one over three days, which says the day it ends on, in the list and on its page.
  await search.fill('marathon modulaire')
  const marathon = rowsOf(page, 'MARATHON MODULAIRE')
  await expect(marathon).toContainText(/18\sh\s– \S+\.\s\d+\s\S+, \d+\sh/)
  await marathon.getByRole('link').first().click()
  await expect(value(page, 'Quand')).toHaveText(/^du .+ à 18\sh au .+ à \d+\sh$/)
  await expect(value(page, 'Durée')).toHaveText('31 h')
  await page.goBack()

  // The cancelled one.
  await search.fill('sable mouvant')
  await page.getByRole('group', { name: 'Statut' }).getByRole('button', { name: /^annulées/ }).click()
  await expect(rowsOf(page, 'Les Nuits Basses').getByRole('combobox', { name: /^Statut : / })).toHaveValue('cancelled')
  // Which stays announced.
  await expect(rowsOf(page, 'Les Nuits Basses').getByRole('combobox', { name: /^Annonce : / })).toHaveValue('true')

  // Those of the other types, among which a synth meetup, which has no sets: the one that's been played.
  await page.getByRole('group', { name: 'Statut' }).getByRole('button', { name: /^jouées/ }).click()
  await search.fill('synth meetup')
  const meetup = rowsOf(page, 'SYNTH MEETUPS')
  await expect(meetup).toContainText('Synth meetup')
  // Which has the description its type gives it, and a flyer.
  await meetup.getByRole('link').first().click()
  await expect(value(page, 'Description')).toContainText('Rencontres hebdomadaires de création sonore et audiovisuelle')
  // At the server's 1280-pixel size, which doesn't enlarge it.
  await expect(value(page, 'Flyer').getByRole('img', { name: 'Flyer de SYNTH MEETUPS' })).toHaveJSProperty('naturalWidth', 640)
  // The form shows the same one, from the client's copy of the server's.
  const described = await value(page, 'Description').textContent()
  await page.getByRole('button', { name: 'modifier' }).click()
  await expect(page.getByLabel('Description', { exact: true })).toHaveAttribute('placeholder', described!)
  await page.getByRole('button', { name: 'annuler' }).click()
  await page.goBack()
  await page.getByRole('group', { name: 'Statut' }).getByRole('button', { name: /^toutes/ }).click()
  await search.fill('live performance')
  await expect(rowsOf(page, 'LIVE PERFORMANCE')).toContainText('Ondine')

  await search.fill('onde commune takeover')
  await row.getByRole('link').first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'ONDE COMMUNE TAKEOVER' })).toBeVisible()
  await expect(value(page, 'Nom')).toHaveText('ONDE COMMUNE TAKEOVER')
  // With its own description, and its flyer.
  await expect(value(page, 'Description')).toContainText('Trois artistes, trois heures')
  await expect(value(page, 'Flyer').getByRole('img', { name: 'Flyer de ONDE COMMUNE TAKEOVER' })).toHaveJSProperty('naturalWidth', 640)
  const sessionPage = new URL(page.url()).pathname
  await expect(durationOf(rowsOf(sets, 'Kwame Asante'))).toHaveText('1 h')

  // His page lists his set, but not the session's other sets.
  await sets.getByRole('link', { name: 'Kwame Asante', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Kwame Asante', exact: true })).toBeVisible()
  const his = page.getByRole('table', { name: 'Sets' })
  // After its cover, its day and its session.
  await expect(rowsOf(his, 'ONDE COMMUNE TAKEOVER').getByRole('cell').nth(3)).toHaveText('1 h')
  await expect(his.locator(`a[href="${sessionPage}"]`)).toHaveCount(1)
  // Whose day leads to the set's own page.
  await rowsOf(his, 'ONDE COMMUNE TAKEOVER').locator('a[href^="/admin/sets/"]').click()
  await expect(page.getByRole('heading', { level: 1, name: 'ONDE COMMUNE TAKEOVER : Kwame Asante', exact: true })).toBeVisible()
  await page.goBack()
  await expect(his).not.toContainText('Clémentine Brûlée')

  // And so does the page of the collective whose takeover it is.
  await page.goto(sessionPage)
  await value(page, 'Takeover de').getByRole('link').click()
  await expect(page.getByRole('heading', { name: 'Onde Commune', exact: true })).toBeVisible()
  await expect(page.getByRole('table', { name: 'Sessions' }).locator(`a[href="${sessionPage}"]`)).toBeVisible()
  // Which keeps it from being deleted.
  await expect(page.getByRole('button', { name: 'supprimer le collectif' })).toHaveAttribute('aria-disabled', 'true')
})

// With the seeded sessions of Ondine: the planned ones that aren't announced, two of which are the colleague's and one no
// one's, and the live performance, which is.
test("a session's page goes through the list it was opened from, with its status, its announcement, its assignee, its search and its order", async ({ page, isMobile }) => {
  await logIn(page, { at: '/admin/sessions' })
  const search = page.getByRole('searchbox', { name: 'Rechercher' })
  await search.fill('ondine')
  await page.getByRole('group', { name: 'Annonce' }).getByRole('button', { name: /^non annoncées/ }).click()
  await page.getByRole('button', { name: 'Nom', exact: true }).click()
  const names = page.getByRole('row').locator('td:nth-child(3)')
  const listed = ['LES SŒURS ONDES TAKEOVER', 'MARATHON MODULAIRE', 'SOIRÉE À REVOIR']
  await expect(names).toHaveText(listed)

  const title = (name: string) => expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible()
  await rowsOf(page, 'MARATHON MODULAIRE').getByRole('link').first().click()
  await title('MARATHON MODULAIRE')
  await expect(page.getByText('2 / 3')).toBeVisible()
  // With the keyboard, one key for each session: the focus stays on the arrow used, or goes to the other one at an end.
  await page.getByRole('link', { name: '← précédente' }).focus()
  await page.keyboard.press('Enter')
  await title('LES SŒURS ONDES TAKEOVER')
  await expect(page.getByText('1 / 3')).toBeVisible()
  // The ends are only greyed out, without a tooltip, since the session's place says why.
  await expect(page.getByRole('button', { name: '← précédente' })).toBeDisabled()
  await expect(page.getByRole('button', { name: '← précédente' })).not.toHaveAccessibleDescription(/./)
  await expect(page.getByRole('link', { name: 'suivante →' })).toBeFocused()
  await page.keyboard.press('Enter')
  await title('MARATHON MODULAIRE')
  await expect(page.getByRole('link', { name: 'suivante →' })).toBeFocused()
  await page.keyboard.press('Enter')
  await title('SOIRÉE À REVOIR')
  await expect(page.getByText('3 / 3')).toBeVisible()
  await expect(page.getByRole('button', { name: 'suivante →' })).toBeDisabled()
  await expect(page.getByRole('link', { name: '← précédente' })).toBeFocused()
  const sessionPage = new URL(page.url()).pathname

  // Back to the list as it was.
  await page.getByRole('link', { name: '← sessions' }).click()
  await expect(search).toHaveValue('ondine')
  await expect(names).toHaveText(listed)

  // Only the colleague's, then those without an assignee.
  const assignee = page.getByRole('combobox', { name: 'Responsable' })
  await assignee.selectOption(colleague)
  await expect(names).toHaveText(['LES SŒURS ONDES TAKEOVER', 'SOIRÉE À REVOIR'])
  await rowsOf(page, 'LES SŒURS ONDES TAKEOVER').getByRole('link').first().click()
  await title('LES SŒURS ONDES TAKEOVER')
  await expect(page.getByText('1 / 2')).toBeVisible()
  await page.getByRole('link', { name: 'suivante →' }).click()
  await title('SOIRÉE À REVOIR')
  await page.getByRole('link', { name: '← sessions' }).click()
  await expect(assignee.locator('option:checked')).toHaveText(colleague)
  await expect(names).toHaveText(['LES SŒURS ONDES TAKEOVER', 'SOIRÉE À REVOIR'])
  await assignee.selectOption('sans responsable')
  await expect(names).toHaveText(['MARATHON MODULAIRE'])
  // The dropdown, as wide as the longest email, stays within the screen of the narrowest phones.
  if (isMobile) {
    await page.setViewportSize(NARROW)
    expect(await scrollsSideways(page)).toBe(false)
  }

  // Without the list's parameters, e.g. from Calendrier, there's no list to go through.
  await page.goto(sessionPage)
  await title('SOIRÉE À REVOIR')
  await expect(page.getByRole('link', { name: '← sessions' })).toHaveAttribute('href', '/admin/sessions')
  await expect(page.getByRole('link', { name: /précédente|suivante/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /précédente|suivante/ })).toHaveCount(0)
})

test('a seeded session says when its sets add up to more than it', async ({ page }) => {
  await logIn(page, { at: '/admin/sessions' })
  await page.getByRole('searchbox', { name: 'Rechercher' }).fill('soirée à revoir')
  await rowsOf(page, 'SOIRÉE À REVOIR').getByRole('link').first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'SOIRÉE À REVOIR' })).toBeVisible()
  // As a warning.
  const warning = page.getByText(/Les sets durent /)
  await expect(warning).toHaveText('\u26a0\ufe0e Les sets durent 2 h 15, plus que la session (2 h).')
  await expect(warning).toHaveClass(/admin-warning/)
})

test("a control that can't be used says why in a tooltip, right under it, while hovered, focused or tapped", async ({ page, isMobile }) => {
  // Les Nuits Basses' takeover, which is cancelled, so sets can't be added to it.
  await logIn(page, { at: '/admin/sessions?status=cancelled' })
  await page.getByRole('searchbox', { name: 'Rechercher' }).fill('les nuits basses')
  await rowsOf(page, 'LES NUITS BASSES TAKEOVER').getByRole('link').first().click()
  const add = page.getByRole('button', { name: 'ajouter un set' })
  const why = 'La session est annulée\u00a0: on ne peut pas lui ajouter de set.'
  await expect(add).toHaveAccessibleDescription(why)
  const tooltip = page.getByRole('tooltip').filter({ visible: true })
  await expect(tooltip).toHaveCount(0)

  if (isMobile) {
    // Tapping it shows its tooltip, by force, since Playwright waits for an aria-disabled button to be enabled, and
    // tapping something else hides it.
    await add.tap({ force: true })
    await expect(tooltip).toHaveText(why)
    await page.getByRole('heading', { level: 1 }).tap()
    await expect(tooltip).toHaveCount(0)
    return
  }

  // Hovering it shows its tooltip, right under it, and so does the keyboard's focus, until Escape.
  await add.hover({ force: true })
  await expect(tooltip).toHaveText(why)
  const [addBox, tipBox] = [await add.boundingBox(), await tooltip.boundingBox()]
  expect(Math.abs(tipBox!.y - (addBox!.y + addBox!.height))).toBeLessThan(1)
  await page.mouse.move(0, 0)
  await expect(tooltip).toHaveCount(0)
  // Clicking it with the mouse doesn't keep it once the mouse is gone.
  await add.click({ force: true })
  await page.mouse.move(0, 0)
  await expect(tooltip).toHaveCount(0)
  // With the keyboard, from its event on RA, the last link before it (see seed-data.ts).
  await value(page, 'Événement RA').getByRole('link').focus()
  await tabToNext(page)
  await expect(add).toBeFocused()
  await expect(tooltip).toHaveText(why)
  await page.keyboard.press('Escape')
  await expect(tooltip).toHaveCount(0)
  await expect(add).toBeFocused()
})

// With Collectif Béton's takeover, BÉTON 140, which comes from its application (see seed-data.ts).
test("a seeded takeover links to the application it comes from, which it makes done, and whose page links back to it", async ({ page }) => {
  await logIn(page, { at: '/admin/sessions?status=all' })
  await page.getByRole('searchbox', { name: 'Rechercher' }).fill('béton 140')
  await rowsOf(page, 'BÉTON 140').getByRole('link').first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'BÉTON 140' })).toBeVisible()
  await value(page, 'Candidature').getByRole('link', { name: /^reçue le / }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Candidature de Collectif Béton' })).toBeVisible()
  // Which its takeover makes done, rather than what was decided, which can't be changed meanwhile.
  const status = page.getByRole('group', { name: 'Statut' })
  await expect(status.getByRole('button', { name: 'jouée' })).toHaveAttribute('aria-pressed', 'true')
  for (const name of ['nouvelle', 'retenue', 'planifiée', 'jouée', 'refusée']) await expect(status.getByRole('button', { name })).toHaveAttribute('aria-disabled', 'true')
  const sessions = page.getByRole('table', { name: 'Sessions' })
  await expect(rowsOf(sessions, 'BÉTON 140')).toContainText('jouée')
  await rowsOf(sessions, 'BÉTON 140').getByRole('link').click()
  await expect(page.getByRole('heading', { level: 1, name: 'BÉTON 140' })).toBeVisible()
})

// With Collectif Béton's takeover, BÉTON 140, whose artists are Mathis, Rosalie, Kofi and Yasmine, in that order, and whose
// second set is Mathis and Rosalie's (see seed-data.ts). Nothing is saved.
test("a takeover's set form offers its collective's artists first, in its order, but not its performers, on its page and on « nouvelle session »", async ({ page }) => {
  // The first options of the open combobox of `form`, each its name then what it's marked with.
  const firstOptions = (form: Locator, count: number) => async () => (await form.getByRole('option').allTextContents()).slice(0, count)

  await logIn(page, { at: '/admin/sessions?status=all' })
  await page.getByRole('searchbox', { name: 'Rechercher' }).fill('béton 140')
  await rowsOf(page, 'BÉTON 140').getByRole('link').first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'BÉTON 140' })).toBeVisible()
  // On the set's page, which its row links to.
  await page.getByRole('link', { name: 'ouvrir : Set de Mathis et Rosalie' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'BÉTON 140 : Mathis et Rosalie', exact: true })).toBeVisible()
  const set = page.getByRole('region', { name: 'Set de Mathis et Rosalie' })
  // Typed in once it has what it picks from (see `openSetForm`).
  await openSetForm(set, () => page.getByRole('button', { name: 'modifier', exact: true }).click())
  const picker = set.getByRole('combobox', { name: 'Ajouter un artiste' })
  await picker.click()
  // Not Mathis and Rosalie, who are in the set.
  await expect.poll(firstOptions(set, 2)).toEqual(['KofiCollectif Béton', 'YasmineCollectif Béton'])
  // The guest of its first set is offered as in other sets.
  await expect(set.getByRole('option', { name: /^DJ Poutine/ })).toHaveCount(1)
  await expect(set.getByRole('option', { name: /^DJ Poutine/ })).not.toContainText('Collectif Béton')
  // Its artists whose names have an « o » come first, ahead of those whose names start with one, e.g. Ondine.
  await picker.fill('o')
  await expect.poll(firstOptions(set, 1)).toEqual(['KofiCollectif Béton'])
  await expect(set.getByRole('option', { name: /^Ondine/ })).toHaveCount(1)
  await picker.press('Escape')
  await set.getByRole('button', { name: 'annuler' }).click()

  // As its collective is picked on « nouvelle session », typed in once the form has what it picks from (see
  // `openSessionForm`).
  await openSessionForm(page, () => page.goto('/admin/sessions/nouvelle'))
  await page.getByRole('radio', { name: 'Takeover' }).check()
  await page.getByRole('combobox', { name: 'Collectif' }).fill('Collectif Béton')
  await page.getByRole('option', { name: /^Collectif Béton/ }).click()
  await page.getByRole('button', { name: 'ajouter un set' }).click()
  const newSet = page.getByRole('region', { name: 'Nouveau set' })
  await newSet.getByRole('combobox', { name: 'Ajouter un artiste' }).click()
  await expect.poll(firstOptions(newSet, 4)).toEqual(['MathisCollectif Béton', 'RosalieCollectif Béton', 'KofiCollectif Béton', 'YasmineCollectif Béton'])
})

test('a takeover and its set are given the applications they come from in their forms, which link to them, until they are taken away', async ({ page }, testInfo) => {
  const { unique, day } = own(testInfo)
  await logIn(page)
  const mine = await addOwnCollective(page, unique)
  const collectives = await addOwnApplication(page, { collectiveId: mine.collective.id, dates: [day] })
  const artists = await addOwnApplication(page, { artistId: mine.artist.id, dates: [day] })
  const fields = { start: `${day}T21:00-04:00`, durationMinutes: 120, type: 'takeover', takeover: mine.collective.id, application: null, name: `E2E ${unique}`, raEvent: null, description: '', assignees: [] }
  const created = await page.request.post('/api/admin/sessions', { multipart: { session: JSON.stringify(fields) } })
  expect(created.ok()).toBe(true)
  const id: string = (await created.json()).session.id
  const set = { performers: [{ id: mine.artist.id }], durationMinutes: 60, performanceTypes: [], otherPerformanceType: '', genres: [], soundcloudTrack: null, youtubeVideo: null, applications: [] }
  expect((await page.request.post(`/api/admin/sessions/${id}/sets`, { data: set })).ok()).toBe(true)
  await mockRaEvents(page)

  // The takeover's, among its collective's.
  await page.goto(`/admin/sessions/${id}`)
  await expect(value(page, 'Candidature')).toHaveText('-')
  await page.getByRole('button', { name: 'modifier', exact: true }).click()
  const picker = page.getByRole('combobox', { name: 'Candidature', exact: true })
  await expect(picker).toHaveValue('Aucune candidature')
  await picker.click()
  await page.getByRole('option', { name: /^Reçue le / }).click()
  await page.getByRole('button', { name: 'enregistrer' }).click()
  await expect(value(page, 'Candidature').getByRole('link')).toHaveAttribute('href', `/admin/candidatures/${collectives}`)

  // The set's, on its page, among its performer's, on their line, named in short, which the page then links to.
  await page.getByRole('table', { name: 'Sets' }).getByRole('link', { name: /^ouvrir : / }).click()
  const edit = page.getByRole('button', { name: 'modifier', exact: true })
  const setPicker = page.getByRole('combobox', { name: `Candidature de ${mine.artist.name}` })
  const applications = value(page, 'Candidatures', 'Set')
  await edit.click()
  await setPicker.click()
  await page.getByRole('option', { name: /^reçue le / }).click()
  await page.getByRole('button', { name: 'enregistrer' }).click()
  await applications.getByRole('link').click()
  await expect(page).toHaveURL(`/admin/candidatures/${artists}`)
  const listed = page.getByRole('table', { name: 'Sets' })
  await expect(listed.getByRole('row')).toHaveCount(2)
  await expect(listed).toContainText('1 h')
  await expect(page.getByText(/^La candidature sera supprimée/)).toContainText('Les sets associés restent.')
  // Back to the set's page, which its day leads to.
  await listed.locator('a[href^="/admin/sets/"]').click()

  // Taken away.
  await edit.click()
  await setPicker.click()
  await page.getByRole('option', { name: 'aucune candidature', exact: true }).click()
  await page.getByRole('button', { name: 'enregistrer' }).click()
  await expect(applications).toHaveText('-')

  // Picked again, as the set's only one, once its performer is taken out and added back, though not as its form opens.
  // Once the form has loaded what it picks from, until which its performers can't be taken out, and before typing in it
  // (see `openSetForm`).
  await openSetForm(page, () => edit.click())
  await expect(setPicker).toHaveValue('aucune candidature')
  await page.getByRole('button', { name: `retirer ${mine.artist.name}` }).click()
  await page.getByRole('combobox', { name: 'Ajouter un artiste' }).fill(mine.artist.name)
  await page.getByRole('option', { name: mine.artist.name }).click()
  await expect(setPicker).toHaveValue(/^reçue le /)
  await page.getByRole('button', { name: 'annuler' }).click()

  expect((await page.request.delete(`/api/admin/sessions/${id}`)).ok()).toBe(true)
  await deleteOwn(page, mine)
})

// The stand-in for SoundCloud lists Parking Radio's tracks, some of which are the seeded sets' (see seed-data.ts), while
// the YouTube channel's videos can't be read, without YouTube credentials (see global-setup.ts). The set is given links
// of its own, since tests run side by side against the same server, and must leave the seeded tracks as they are.
test("a set's track is picked among Parking Radio's, or given by its link, and so is its video while YouTube can't be read", async ({ page }, testInfo) => {
  const { unique, day, youtubeVideo } = own(testInfo)
  await logIn(page)
  const mine = await addOwnCollective(page, unique)
  const fields = { start: `${day}T21:00-04:00`, durationMinutes: 120, type: 'other', takeover: null, application: null, name: `E2E ${unique}`, raEvent: null, description: '', assignees: [] }
  const created = await page.request.post('/api/admin/sessions', { multipart: { session: JSON.stringify(fields) } })
  expect(created.ok()).toBe(true)
  const id: string = (await created.json()).session.id
  const set = { performers: [{ id: mine.artist.id }], durationMinutes: 60, performanceTypes: [], otherPerformanceType: '', genres: [], soundcloudTrack: null, youtubeVideo: null, applications: [] }
  const added = await page.request.post(`/api/admin/sessions/${id}/sets`, { data: set })
  expect(added.ok()).toBe(true)

  // On the set's page.
  await page.goto(`/admin/sets/${(await added.json()).session.sets[0].id}`)
  const edit = page.getByRole('button', { name: 'modifier', exact: true })
  // Typed in once it has what it picks from (see `openSetForm`).
  await openSetForm(page, () => edit.click())
  // Both folded, since the set has neither.
  const track = await unfoldRecording(page, 'SoundCloud')
  const video = page.getByRole('combobox', { name: 'YouTube' })
  await expect(track).toHaveValue('Aucune piste SoundCloud')
  await track.click()
  const options = page.getByRole('listbox').getByRole('option')
  // The most recent first, by title and the day it was uploaded.
  await expect(options.nth(1)).toHaveText(/^CECH \| parking\.radio \| 2026\.12\.10, jeu\.\s10\sdéc\.\s2026$/)
  // A seeded set's, greyed out, with its name.
  const taken = options.filter({ hasText: /^CHVCK / })
  await expect(taken).toHaveAttribute('aria-disabled', 'true')
  await expect(taken).toContainText(/Set de BRVCK, GUEST MIXES, \S+\.\s\d+\s\S+\s\d{4}$/)
  // Searched by day.
  await track.fill('7 déc')
  await expect(options).toHaveText([/^ALEX MORIN /, /^SCHUMPF /, /^MAYB /])
  await options.filter({ hasText: /^SCHUMPF / }).click()
  await expect(page.getByRole('link', { name: 'https://soundcloud.com/parkingdotradio/schumpf' })).toBeVisible()
  // A link to a seeded set's track, which the field says is that set's once it's left.
  await track.fill('soundcloud.com/parkingdotradio/chvck')
  await track.press('Tab')
  await expect(page.getByText(/^Cette piste est celle d'un autre set \(Set de BRVCK, GUEST MIXES, /)).toBeVisible()
  await track.press('Escape')
  await expect(track).toHaveValue(/^SCHUMPF /)

  // Its own links, the video's while the channel's videos can't be read, which the field says, and the track's pasted
  // right before « enregistrer » is clicked, which picks it as the field is left.
  await unfoldRecording(page, 'YouTube')
  await expect(page.getByText(/^Les vidéos n'ont pas pu être lues sur YouTube/)).toContainText('Collez le lien de la vidéo.')
  await video.fill(`https://youtu.be/${youtubeVideo}`)
  const link = `https://soundcloud.com/e2e/${unique}`
  await track.fill(`${link}?si=e2e`)
  await page.getByRole('button', { name: 'enregistrer' }).click()
  await expect(value(page, 'SoundCloud', 'Set').getByRole('link')).toHaveAttribute('href', link)
  await expect(value(page, 'YouTube', 'Set').getByRole('link')).toHaveAttribute('href', `https://www.youtube.com/watch?v=${youtubeVideo}`)

  // Kept as they are, shown as their links.
  await edit.click()
  await expect(track).toHaveValue(link)
  await expect(video).toHaveValue(`https://www.youtube.com/watch?v=${youtubeVideo}`)
  await page.getByRole('button', { name: 'annuler' }).click()

  expect((await page.request.delete(`/api/admin/sessions/${id}`)).ok()).toBe(true)
  await deleteOwn(page, mine)
})

test("an artist's sets, and a collective's takeover, are added from the pages of the applications they come from", async ({ page, hasTouch }, testInfo) => {
  const { unique, day, otherDay } = own(testInfo)
  await logIn(page)
  const mine = await addOwnCollective(page, unique)
  const fields = { dates: [day], timeSlots: [{ start: '20:00', end: '23:00' }], otherPerformanceType: 'Synthé' }
  const artists = await addOwnApplication(page, { artistId: mine.artist.id, ...fields })
  const collectives = await addOwnApplication(page, { collectiveId: mine.collective.id, ...fields })
  await mockRaEvents(page)
  const name = `E2E ${unique}`
  const sets = page.getByRole('table', { name: 'Sets' })
  const sessionPicker = page.getByRole('combobox', { name: 'Session' })

  // A new session, with the artist's set, whose duration isn't known yet, under when they'd like to play.
  await page.goto(`/admin/candidatures/${artists}`)
  await page.getByRole('button', { name: 'créer un set' }).click()
  await sessionPicker.click()
  await page.getByRole('option', { name: 'nouvelle session' }).click()
  await page.getByRole('button', { name: 'créer le set' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Nouvelle session' })).toBeVisible()
  const reminder = page.getByRole('region', { name: 'Candidature' })
  await expect(reminder.getByRole('listitem')).toHaveText([longDay(day)])
  await expect(reminder).toContainText('20 h – 23 h')
  // Right after its handle, since a new session's sets have no link to their pages.
  await expect(rowsOf(sets, mine.artist.name).getByRole('cell').nth(1)).toHaveText('à déterminer')
  await expect(rowsOf(sets, mine.artist.name)).toContainText('DJ, autre : Synthé')
  await dayInput(page, 'Début').fill(day)
  await fillTime(timeField(page, 'Début'), '20:00')
  await fillTime(timeField(page, 'Fin'), '23:00')
  await page.getByRole('radio', { name: 'Autre' }).check()
  await page.getByLabel('Nom').fill(name)
  await page.getByRole('button', { name: 'ajouter la session' }).click()
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
  const sessionPage = new URL(page.url()).pathname
  await expect(durationOf(rowsOf(sets, mine.artist.name))).toHaveText('à déterminer')
  await expect(sets.getByRole('link', { name: /^Candidature reçue le / })).toHaveAttribute('href', `/admin/candidatures/${artists}`)

  // Another one, in that session, which is on the day the artist would like to play.
  await page.goto(`/admin/candidatures/${artists}`)
  await page.getByRole('button', { name: 'créer un set' }).click()
  // Typed once the field has its sessions: what's typed while they load sometimes never reaches it in WebKit on CI
  // (#491).
  await expect(sessionPicker).toHaveAttribute('placeholder', 'choisir une session…')
  await sessionPicker.fill(unique)
  const option = page.getByRole('option', { name: new RegExp(`^${name},`) })
  await expect(option).toContainText('20 h – 23 h · date souhaitée')
  await option.click()
  await page.getByRole('button', { name: 'créer le set' }).click()
  await expect(page).toHaveURL(`${sessionPage}?application=${artists}`)
  const newSet = page.getByRole('region', { name: 'Nouveau set' })
  await expect(newSet.getByRole('heading', { name: 'Nouveau set' })).toBeFocused()
  await expect(newSet.getByRole('heading', { name: 'Nouveau set' })).toBeInViewport()
  await expect(newSet.getByRole('combobox', { name: `Candidature de ${mine.artist.name}` })).toHaveValue(/^reçue le /)
  // An hour, after the first one, whose duration doesn't count.
  await expect(hours(newSet)).toHaveValue('1')
  await newSet.getByRole('button', { name: 'ajouter le set' }).click()
  await expect(page).toHaveURL(sessionPage)
  await expect(sets.getByRole('row')).toHaveCount(3)
  // Their third cells, after their handles and their links to their pages (see `durationOf`).
  const durations = sets.getByRole('row').locator('td:nth-child(3)')
  await expect(durations).toHaveText(['à déterminer', '1 h'])
  // The first one moved down with the keyboard, where it shows as soon as it's dropped, while that's saved: the server's
  // answer is held back meanwhile. Its handle, greyed out until then, keeps the focus throughout, though the row is put
  // back in the page.
  const handleOf = (row: number) => sets.getByRole('row').nth(row).getByRole('button', { name: /^réordonner : / })
  const answerMove = await holdBack(page, '**/api/admin/sets/*/position')
  await moveWithKeyboard(page, handleOf(1), 1)
  await expect(durations).toHaveText(['1 h', 'à déterminer'])
  await expect(handleOf(2)).toHaveAttribute('aria-disabled', 'true')
  await expect(handleOf(2)).toBeFocused()
  await answerMove()
  await expect(handleOf(2)).not.toHaveAttribute('aria-disabled')
  await expect(handleOf(2)).toBeFocused()
  // Which the session keeps, and which the page doesn't open again.
  await page.reload()
  await expect(sets.getByRole('row')).toHaveCount(3)
  await expect(durations).toHaveText(['1 h', 'à déterminer'])
  await expect(page.getByRole('heading', { name: 'Nouveau set' })).toHaveCount(0)
  // Moved back up by dragging it, with the mouse, or with a finger on touch screens, with a single request.
  const moves: unknown[] = []
  const recordMove = (request: Request) => {
    if (request.method() === 'PUT' && request.url().endsWith('/position')) moves.push(request.postDataJSON())
  }
  page.on('request', recordMove)
  await drag(page, handleOf(2), sets.getByRole('row').nth(1), { touch: hasTouch })
  await expect(durations).toHaveText(['à déterminer', '1 h'])
  await expect(handleOf(1)).not.toHaveAttribute('aria-disabled')
  page.off('request', recordMove)
  expect(moves).toEqual([{ position: 0 }])
  await page.goto(`/admin/candidatures/${artists}`)
  await expect(page.getByRole('table', { name: 'Sets' }).getByRole('row')).toHaveCount(3)

  // The collective's takeover, from its application.
  await page.goto(`/admin/candidatures/${collectives}`)
  await page.getByRole('link', { name: 'créer une session' }).click()
  await expect(page.getByRole('combobox', { name: 'Collectif' })).toHaveValue(mine.collective.name)
  await expect(page.getByRole('combobox', { name: 'Candidature', exact: true })).toHaveValue(/^Reçue le /)
  await dayInput(page, 'Début').fill(otherDay)
  await fillTime(timeField(page, 'Début'), '20:00')
  await fillTime(timeField(page, 'Fin'), '23:00')
  await page.getByLabel('Nom').fill(`${name} TAKEOVER`)
  await page.getByRole('button', { name: 'ajouter la session' }).click()
  await expect(page.getByRole('heading', { level: 1, name: `${name} TAKEOVER` })).toBeVisible()
  await expect(value(page, 'Candidature').getByRole('link')).toHaveAttribute('href', `/admin/candidatures/${collectives}`)
  const takeoverPage = new URL(page.url()).pathname

  for (const path of [sessionPage, takeoverPage]) expect((await page.request.delete(`/api${path}`)).ok()).toBe(true)
  await deleteOwn(page, mine)
})

test("a set of two artists who applied separately comes from both their applications, which it links to, and which can be linked to it, and takes what they'd do", async ({ page, isMobile }, testInfo) => {
  const { unique, day } = own(testInfo)
  // On a phone, each one's "Candidature" goes under their name, within their row.
  if (isMobile) await page.setViewportSize(NARROW)
  await logIn(page)
  await expect(adminMenu(page)).toBeAttached()
  const [first, second] = await Promise.all(
    ['A', 'B'].map(async (letter) => {
      const name = `Artiste ${letter} e2e ${unique}`
      const created = await page.request.post('/api/admin/artists', { multipart: { artist: JSON.stringify({ name }) } })
      expect(created.ok()).toBe(true)
      return { name, id: (await created.json()).artist.id as string }
    }),
  )
  const firsts = await addOwnApplication(page, { artistId: first.id, dates: [day], performanceTypes: ['dj', 'vinyl'] })
  const seconds = await addOwnApplication(page, { artistId: second.id, dates: [day], performanceTypes: ['live-performance'], otherPerformanceType: 'Chant' })
  const fields = { start: `${day}T21:00-04:00`, durationMinutes: 120, type: 'other', takeover: null, application: null, name: `E2E ${unique}`, raEvent: null, description: '', assignees: [] }
  const created = await page.request.post('/api/admin/sessions', { multipart: { session: JSON.stringify(fields) } })
  expect(created.ok()).toBe(true)
  const id: string = (await created.json()).session.id

  // Each one's is picked as they're added, on their line.
  await page.goto(`/admin/sessions/${id}`)
  await page.getByRole('button', { name: 'ajouter un set' }).click()
  const newSet = page.getByRole('region', { name: 'Nouveau set' })
  const artistPicker = newSet.getByRole('combobox', { name: 'Ajouter un artiste' })
  for (const { name } of [first, second]) {
    await artistPicker.fill(name)
    await newSet.getByRole('option', { name: new RegExp(`^${name}`) }).click()
    // On their line.
    const picker = page.getByRole('combobox', { name: `Candidature de ${name}` })
    await expect(newSet.getByRole('listitem').filter({ has: picker })).toContainText(name)
    await expect(picker).toHaveValue(/^reçue le /)
  }
  expect(await scrollsSideways(page)).toBe(false)
  // What both their applications say they'd do.
  const performance = newSet.getByRole('group', { name: 'Prestation' })
  for (const type of ['DJ', 'Vinyl', 'Performance Live']) await expect(performance.getByLabel(type)).toBeChecked()
  await expect(performance.getByLabel('Autre')).toHaveValue('Chant')
  await newSet.getByRole('button', { name: 'ajouter le set' }).click()
  const sets = page.getByRole('table', { name: 'Sets' })
  await expect(sets.getByRole('row').nth(1)).toContainText('DJ, Vinyl, Performance Live, autre : Chant')
  for (const [{ name }, application] of [[first, firsts], [second, seconds]] as const) {
    // Named after its artist, then by when it was received for screen readers.
    const link = sets.getByRole('link', { name: new RegExp(`^Candidature de ${name}, reçue le `) })
    await expect(link).toHaveText(`Candidature de ${name}`)
    await expect(link).toHaveAttribute('href', `/admin/candidatures/${application}`)
  }

  // Its form, opened on its page, has their rows close together, as in other lists: each one's box, within its item.
  await sets.getByRole('link', { name: /^ouvrir : / }).click()
  await page.getByRole('button', { name: 'modifier', exact: true }).click()
  const form = page.getByRole('region', { name: `Set de ${first.name} et ${second.name}` })
  await expect(form.getByRole('combobox', { name: `Candidature de ${second.name}` })).toBeEnabled()
  const rows = form.getByRole('group', { name: 'Artistes' }).getByRole('listitem').locator(':scope > div')
  const [above, below] = await Promise.all((await rows.all()).map((row) => row.boundingBox()))
  expect(below!.y - (above!.y + above!.height)).toBeLessThan(12)
  await form.getByRole('button', { name: 'annuler' }).click()

  // Both are planned by it.
  await page.goto(`/admin/candidatures/${seconds}`)
  await expect(page.getByRole('button', { name: 'planifiée' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('table', { name: 'Sets' }).getByRole('row')).toHaveCount(2)

  // Another of the second artist's, linked to the set from its page, takes that artist's place in it, once confirmed, and
  // the first artist's stays.
  const other = await addOwnApplication(page, { artistId: second.id, dates: [day] })
  await page.goto(`/admin/candidatures/${other}`)
  await page.getByRole('button', { name: 'lier un set existant' }).click()
  const setPicker = page.getByRole('combobox', { name: 'Set' })
  await expect(setPicker).toHaveAttribute('placeholder', 'choisir un set…')
  await setPicker.click()
  await page.getByRole('option', { name: new RegExp(`^Set de ${first.name} et ${second.name}`) }).click()
  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('button', { name: 'lier le set' }).click()
  await expect(page.getByRole('table', { name: 'Sets' }).getByRole('row')).toHaveCount(2)
  const { session } = await (await page.request.get(`/api/admin/sessions/${id}`)).json()
  expect(session.sets[0].applications.map(({ id }: { id: string }) => id)).toEqual([firsts, other])

  expect((await page.request.delete(`/api/admin/sessions/${id}`)).ok()).toBe(true)
  for (const { id } of [first, second]) expect((await page.request.delete(`/api/admin/artists/${id}`)).ok()).toBe(true)
})

// Adds a collective of the test's own, with an artist of its own whom the server creates with it, through the API, with
// the session, once there's one, and returns their names and ids.
async function addOwnCollective(page: Page, unique: string) {
  await expect(adminMenu(page)).toBeAttached()
  const name = `Collectif e2e ${unique}`
  const artist = `Artiste e2e ${unique}`
  const collective = { name, members: [{ name: artist }], email: `e2e-${unique}@example.com` }
  const created = await page.request.post('/api/admin/collectives', { multipart: { collective: JSON.stringify(collective) } })
  expect(created.ok()).toBe(true)
  const { id, members } = (await created.json()).collective
  return { collective: { name, id: id as string }, artist: { name: artist, id: members[0].id as string } }
}

// Adds an application, as a DJ, for an artist or a collective of the test's own, through the API, with `fields` (its
// owner's id, its days, and those that change), and returns its id. It's deleted with its owner.
async function addOwnApplication(page: Page, fields: ({ artistId: string } | { collectiveId: string }) & { dates: string[] } & Record<string, unknown>) {
  const application = { timeSlots: [], performanceTypes: ['dj'], otherPerformanceType: '', details: '', ...fields }
  const created = await page.request.post('/api/admin/applications', { data: application })
  expect(created.ok()).toBe(true)
  return (await created.json()).application.id as string
}

async function deleteOwn(page: Page, { collective, artist }: Awaited<ReturnType<typeof addOwnCollective>>) {
  expect((await page.request.delete(`/api/admin/collectives/${collective.id}`)).ok()).toBe(true)
  expect((await page.request.delete(`/api/admin/artists/${artist.id}`)).ok()).toBe(true)
}

// Parking Radio's events on RA, as the server would read them, which the session form is given instead, so that it
// doesn't depend on RA. Their numbers are close to each other, as Parking Radio's often are.
async function mockRaEvents(page: Page) {
  const event = (id: string, start: string) => ({
    id,
    title: 'GUEST MIXES',
    start,
    end: null,
    lineup: [],
    url: `https://ra.co/events/${id}`,
    flyer: null,
  })
  const events = { ok: true, upcoming: [], past: [event('1234568', '2026-10-17T21:00:00-04:00'), event('1234567', '2026-10-10T21:00:00-04:00')] }
  await page.route((url) => url.pathname === '/api/admin/ra-events', (route) => route.fulfill({ json: events }))
}

test("a collective's takeover is added from its page, overnight, with its sets", async ({ page, hasTouch }, testInfo) => {
  const { unique, day, youtubeVideo } = own(testInfo)
  await logIn(page)
  const mine = await addOwnCollective(page, unique)
  const name = `E2E ${unique}`
  await mockRaEvents(page)

  // From the collective's page, as its takeover already, whose name it gives.
  await page.goto(`/admin/artistes/collectifs/${mine.collective.id}`)
  await page.getByRole('link', { name: 'nouvelle session' }).click()
  await expect(page.getByRole('heading', { name: 'Nouvelle session' })).toBeVisible()
  await expect(page.getByRole('radio', { name: 'Takeover' })).toBeChecked()
  await expect(page.getByRole('combobox', { name: 'Collectif' })).toHaveValue(mine.collective.name)
  await expect(page.getByLabel('Nom')).toHaveAttribute('placeholder', `${mine.collective.name.toUpperCase()} TAKEOVER`)
  await dayInput(page, 'Début').fill(day)
  await fillTime(timeField(page, 'Début'), '23:00')
  // The end's date starts as the start's.
  await expect(dayInput(page, 'Fin')).toHaveValue(day)
  await fillTime(timeField(page, 'Fin'), '01:30')
  // The form's, since the player's bar has one too, on every page.
  const hint = page.getByRole('main').getByRole('status')
  await expect(hint).toHaveCount(0)
  await dayInput(page, 'Fin').fill(addDays(day, 1))
  await expect(hint).toHaveText('Dure 2 h 30.')
  await page.getByLabel('Nom').fill(name)
  // Its event on RA, found by its number, exactly.
  await page.getByRole('combobox', { name: 'Événement RA' }).fill('1234567')
  await expect(page.getByRole('option', { name: /n°/ })).toHaveCount(1)
  await page.getByRole('option', { name: /^GUEST MIXES, sam\.\s10\soct\.\s2026/ }).click()
  await expect(page.getByRole('link', { name: 'https://ra.co/events/1234567' })).toBeVisible()

  // Its sets, listed in its form until it's added, each for an hour, of the 2 h 30 the session lasts, unless it's changed,
  // the second with the same video. Both are called by their performer, the same one, so they're told apart by their rows.
  const listed = page.getByRole('table', { name: 'Sets' })
  const newSet = page.getByRole('region', { name: 'Nouveau set' })
  await openSetForm(newSet, () => page.getByRole('button', { name: 'ajouter un set' }).click())
  await expect(hours(newSet)).toHaveValue('1')
  await newSet.getByRole('combobox', { name: 'Ajouter un artiste' }).fill(mine.artist.name)
  await newSet.getByRole('option', { name: mine.artist.name }).click()
  await newSet.getByLabel('DJ').check()
  await (await unfoldRecording(newSet, 'YouTube')).fill(`https://youtu.be/${youtubeVideo}`)
  await newSet.getByRole('button', { name: 'ajouter le set' }).click()
  await expect(listed.getByRole('row')).toHaveCount(2)
  await openSetForm(newSet, () => page.getByRole('button', { name: 'ajouter un set' }).click())
  await expect(hours(newSet)).toHaveValue('1')
  await newSet.getByRole('combobox', { name: 'Ajouter un artiste' }).fill(mine.artist.name)
  await newSet.getByRole('option', { name: mine.artist.name }).click()
  await (await unfoldRecording(newSet, 'YouTube')).fill(`youtube.com/watch?v=${youtubeVideo}`)
  await newSet.getByRole('button', { name: 'ajouter le set' }).click()
  await expect(listed.getByRole('row')).toHaveCount(3)
  // The first one moved after the second one with the keyboard, its handle keeping the focus, though the browser loses
  // it as the row is put back in the page. They're told apart by what the first one's performer does, in the cell after
  // the handle's, the duration's and the performers'.
  const performance = (row: number) => listed.getByRole('row').nth(row).getByRole('cell').nth(3)
  await expect(performance(1)).toHaveText('DJ')
  // On touch screens, the handles, big enough for a finger, stay within their rows, so that they never overlap, and are
  // about as high as the rows' first lines.
  if (hasTouch) {
    const handles = await listed.locator('tbody tr').evaluateAll((rows) =>
      rows.map((row) => {
        const handle = row.querySelector('.admin-handle')!.getBoundingClientRect()
        const { top, bottom } = row.getBoundingClientRect()
        const text = document.createRange()
        text.selectNodeContents(row.querySelectorAll('td')[1])
        const line = text.getClientRects()[0]
        const offset = Math.abs((handle.top + handle.bottom) / 2 - (line.top + line.bottom) / 2)
        return { within: handle.top >= top - 0.5 && handle.bottom <= bottom + 0.5, offset }
      }),
    )
    for (const { within, offset } of handles) {
      expect(within).toBe(true)
      expect(offset).toBeLessThan(6)
    }
  }
  await moveWithKeyboard(page, listed.getByRole('row').nth(1).getByRole('button', { name: /^réordonner : / }), 1)
  await expect(performance(2)).toHaveText('DJ')
  await expect(listed.getByRole('row').nth(2).getByRole('button', { name: /^réordonner : / })).toBeFocused()

  // The server refuses the set it can't add, which the error names, and nothing is saved until it can add them all.
  await page.getByRole('button', { name: 'ajouter la session' }).click()
  await expect(page.getByRole('alert')).toHaveText(
    `Le set de ${mine.artist.name} n'a pas pu être ajouté : This YouTube video is another set's (Set de ${mine.artist.name})`,
  )
  await listed.getByRole('row').nth(1).getByRole('button', { name: /^retirer : / }).click()
  await expect(listed.getByRole('row')).toHaveCount(2)
  await page.getByRole('button', { name: 'ajouter la session' }).click()

  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
  await expect(value(page, 'Quand')).toHaveText(`${longDay(day)}, de 23 h à 1 h 30 le lendemain`)
  // Its assignee is the team member who added it.
  await expect(value(page, 'Responsable')).toHaveText(`${admin.email} (vous)`)
  await expect(value(page, 'Événement RA').getByRole('link')).toHaveAttribute('href', 'https://ra.co/events/1234567')
  // Named as the form named it, with a warning, since it isn't on the session's day.
  await expect(value(page, 'Événement RA').getByRole('link')).toHaveText(/^GUEST MIXES, sam\.\s10\soct\.\s2026$/)
  await expect(value(page, 'Événement RA')).toContainText("L'événement RA n'a pas lieu le jour de la session.")
  const sessionPage = new URL(page.url()).pathname
  await expect(listed.getByRole('row')).toHaveCount(2)
  await expect(durationOf(listed.getByRole('row').nth(1))).toHaveText('1 h')
  await expect(listed.getByRole('row').nth(1)).toContainText('DJ')

  expect((await page.request.delete(`/api${sessionPage}`)).ok()).toBe(true)
  await deleteOwn(page, mine)
})

// Added through the API, like the one the test above adds from the collective's page, but without an assignee: overnight,
// with its event on RA, and a set with a video.
test("a takeover is given another set, moved, announced, listed, one of its sets deleted, then cancelled and deleted", async ({ page, hasDrawer, isMobile }, testInfo) => {
  const { unique, day, otherDay, youtubeVideo } = own(testInfo)
  await logIn(page)
  const mine = await addOwnCollective(page, unique)
  const fields = { start: `${day}T23:00-04:00`, durationMinutes: 150, type: 'takeover', takeover: mine.collective.id, application: null, name: `E2E ${unique}`, raEvent: '1234567', description: '', assignees: [] }
  const created = await page.request.post('/api/admin/sessions', { multipart: { session: JSON.stringify(fields) } })
  expect(created.ok()).toBe(true)
  const sessionPage = `/admin/sessions/${(await created.json()).session.id}`
  const set = { performers: [{ id: mine.artist.id }], durationMinutes: 60, performanceTypes: ['dj'], otherPerformanceType: '', genres: [], soundcloudTrack: null, youtubeVideo, applications: [] }
  expect((await page.request.post(`/api${sessionPage}/sets`, { data: set })).ok()).toBe(true)
  await mockRaEvents(page)
  await page.goto(sessionPage)
  const sets = page.getByRole('table', { name: 'Sets' })
  await expect(sets.getByRole('row')).toHaveCount(2)

  // The next one, added from its page, for an hour, after it, and the server refuses another set's video, naming that set.
  const newSet = page.getByRole('region', { name: 'Nouveau set' })
  await openSetForm(newSet, () => page.getByRole('button', { name: 'ajouter un set' }).click())
  await expect(hours(newSet)).toHaveValue('1')
  await page.getByRole('combobox', { name: 'Ajouter un artiste' }).fill(mine.artist.name)
  await page.getByRole('option', { name: mine.artist.name }).click()
  const video = await unfoldRecording(page, 'YouTube')
  await video.fill(`https://youtu.be/${youtubeVideo}`)
  await page.getByRole('button', { name: 'ajouter le set' }).click()
  await expect(page.getByRole('alert')).toContainText(`(Set de ${mine.artist.name})`)
  await video.click()
  await page.getByRole('option', { name: 'Aucune vidéo YouTube' }).click()
  await page.getByRole('button', { name: 'ajouter le set' }).click()
  await expect(sets.getByRole('row')).toHaveCount(3)
  await expect(durationOf(sets.getByRole('row').nth(2))).toHaveText('1 h')

  // The first one marked joué from its dropdown, which gets the focus back once it's saved: the server's answer is held
  // back until the browser has taken the focus away, while the dropdown is disabled.
  const first = sets.getByRole('row').nth(1).getByRole('combobox', { name: /^Statut : / })
  const answerStatus = await holdBack(page, '**/api/admin/sets/*/status')
  await first.focus()
  await first.selectOption({ label: 'joué' })
  await expect(first).toBeDisabled()
  await expect(first).not.toBeFocused()
  await answerStatus()
  await expect(first).toBeEnabled()
  await expect(first).toHaveValue('done')
  await expect(first).toBeFocused()
  // Picked up, its row keeps the color of its status, and is put back.
  const pickedUp = sets.getByRole('row').nth(1)
  await pickUp(page, pickedUp.getByRole('button', { name: /^réordonner : / }))
  await expect(pickedUp).toHaveAttribute('data-dragging')
  await expect(pickedUp).toHaveCSS('background-color', 'rgb(245, 245, 245)')
  await page.keyboard.press('Escape')
  await expect(pickedUp).not.toHaveAttribute('data-dragging')

  // Moved to another day, its end with it, its sets in their order.
  await page.getByRole('button', { name: 'modifier', exact: true }).click()
  await expect(page.getByRole('combobox', { name: 'Événement RA' })).toHaveValue(/^GUEST MIXES, sam\.\s10\soct\.\s2026$/)
  await dayInput(page, 'Début').fill(otherDay)
  await expect(dayInput(page, 'Fin')).toHaveValue(addDays(otherDay, 1))
  await page.getByRole('button', { name: 'enregistrer' }).click()
  await expect(value(page, 'Quand')).toHaveText(`${longDay(otherDay)}, de 23 h à 1 h 30 le lendemain`)
  // Its event on RA kept.
  await expect(value(page, 'Événement RA').getByRole('link')).toHaveAttribute('href', 'https://ra.co/events/1234567')
  await expect(first).toHaveValue('done')

  // Announced, which says who announced it.
  const announcement = page.getByRole('group', { name: 'Annonce' })
  await announcement.getByRole('button', { name: 'annoncée', exact: true }).click()
  await expect(announcement.getByRole('button', { name: 'annoncée', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText(/^Annonce changée par /)).toBeVisible()

  // Listed in the section, found by its name, among the announced sessions, and on the artist's page.
  await (await openAdminMenu(page, hasDrawer)).getByRole('link', { name: 'sessions' }).click()
  await page.getByRole('searchbox', { name: 'Rechercher' }).fill(unique)
  // Whatever the list's parameters, which its links keep.
  const row = page.getByRole('row').filter({ has: page.locator(`a[href^="${sessionPage}?"]`) })
  const rowAnnounced = row.getByRole('combobox', { name: /^Annonce : / })
  await expect(row).toContainText(mine.artist.name)
  await expect(rowAnnounced).toHaveValue('true')
  const announced = page.getByRole('group', { name: 'Annonce' })
  await announced.getByRole('button', { name: /^non annoncées/ }).click()
  await expect(row).toHaveCount(0)
  await announced.getByRole('button', { name: /^annoncées/ }).click()
  await expect(row).toHaveCount(1)
  // Un-announced from its row, once confirmed, since it has an event on RA: not confirmed, its row keeps its value. That
  // takes it out of the announced sessions, then it's announced again from its row among those that aren't.
  page.once('dialog', (dialog) => dialog.dismiss())
  await rowAnnounced.selectOption('false')
  await expect(rowAnnounced).toBeEnabled()
  await expect(rowAnnounced).toHaveValue('true')
  await expect(row).toHaveCount(1)
  page.once('dialog', (dialog) => dialog.accept())
  await rowAnnounced.selectOption('false')
  await expect(row).toHaveCount(0)
  await announced.getByRole('button', { name: /^non annoncées/ }).click()
  await expect(rowAnnounced).toHaveValue('false')
  await rowAnnounced.selectOption('true')
  await expect(row).toHaveCount(0)
  await announced.getByRole('button', { name: /^annoncées/ }).click()
  await expect(rowAnnounced).toHaveValue('true')
  // Marked jouée from its row, once confirmed, since that marks its planned set joué: not confirmed, its row keeps its
  // value. That takes it out of the planned sessions, then it's planned again from its row among the played ones, which
  // leaves its second set joué.
  const rowStatus = row.getByRole('combobox', { name: /^Statut : / })
  const statuses = page.getByRole('group', { name: 'Statut' })
  await expect(rowStatus).toHaveValue('planned')
  page.once('dialog', (dialog) => dialog.dismiss())
  await rowStatus.selectOption('done')
  await expect(rowStatus).toBeEnabled()
  await expect(rowStatus).toHaveValue('planned')
  page.once('dialog', (dialog) => dialog.accept())
  await rowStatus.selectOption('done')
  await expect(row).toHaveCount(0)
  await statuses.getByRole('button', { name: /^jouées/ }).click()
  await expect(rowStatus).toHaveValue('done')
  await rowStatus.selectOption('planned')
  await expect(row).toHaveCount(0)
  await statuses.getByRole('button', { name: /^planifiées/ }).click()
  await expect(rowStatus).toHaveValue('planned')
  await page.goto(`/admin/artistes/${mine.artist.id}`)
  await expect(page.getByRole('table', { name: 'Sets' }).getByRole('row')).toHaveCount(3)

  // The second set deleted from its page, which its row links to, once confirmed, which leads back to the session, now
  // jouée, since its other set is joué.
  await page.goto(sessionPage)
  await sets.getByRole('row').nth(2).getByRole('link', { name: /^ouvrir : / }).click()
  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('button', { name: 'supprimer le set' }).click()
  await expect(page).toHaveURL(sessionPage)
  await expect(sets.getByRole('row')).toHaveCount(2)
  await expect(page.getByRole('group', { name: 'Statut', exact: true }).getByRole('button', { name: 'jouée' })).toHaveAttribute('aria-pressed', 'true')

  // Cancelled, with its set, once confirmed.
  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('group', { name: 'Statut', exact: true }).getByRole('button', { name: 'annulée' }).click()
  await expect(page.getByRole('group', { name: 'Statut', exact: true }).getByRole('button', { name: 'annulée' })).toHaveAttribute('aria-pressed', 'true')
  await expect(statusOf(sets.getByRole('row').nth(1))).toHaveText('annulé')
  // It stays announced, until it's un-announced, once confirmed.
  await expect(announcement.getByRole('button', { name: 'annoncée', exact: true })).toHaveAttribute('aria-pressed', 'true')
  // Tapped on phones, since clicking leaves the mouse where it was, over what the page later scrolls under it.
  const unannounce = announcement.getByRole('button', { name: 'non annoncée' })
  await Promise.all([page.waitForEvent('dialog').then((dialog) => dialog.accept()), isMobile ? unannounce.tap() : unannounce.click()])
  await expect(announcement.getByRole('button', { name: 'non annoncée' })).toHaveAttribute('aria-pressed', 'true')
  // Its set can't be un-cancelled, which the page says above the sets, its status written out, and sets can't be added
  // to it, which the button says, greyed out.
  await expect(page.getByText('La session est annulée\u00a0: on ne peut pas rétablir ses sets.')).toBeVisible()
  await expect(sets.getByRole('combobox')).toHaveCount(0)
  const add = page.getByRole('button', { name: 'ajouter un set' })
  await expect(add).toHaveAttribute('aria-disabled', 'true')
  // By force, since Playwright waits for an aria-disabled button to be enabled before clicking or tapping it. Tapping it
  // shows its tooltip, while clicking it with the mouse only shows it while the mouse hovers it.
  const tooltip = page.getByRole('tooltip').filter({ visible: true })
  if (isMobile) {
    await add.tap({ force: true })
    await expect(tooltip).toHaveText('La session est annulée\u00a0: on ne peut pas lui ajouter de set.')
  } else {
    await add.click({ force: true })
    await expect(tooltip).toHaveText('La session est annulée\u00a0: on ne peut pas lui ajouter de set.')
    await page.mouse.move(0, 0)
    await expect(tooltip).toHaveCount(0)
  }
  await expect(page.getByRole('heading', { name: 'Nouveau set' })).toHaveCount(0)

  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('button', { name: 'supprimer la session' }).click()
  await expect(page).toHaveURL('/admin/sessions')
  await expect(page.locator(`a[href^="${sessionPage}?"]`)).toHaveCount(0)

  await deleteOwn(page, mine)
})

test.describe('in another time zone', () => {
  test.use({ timezoneId: 'Asia/Tokyo' })

  test("a session's times are entered and shown in Québec time", async ({ page }, testInfo) => {
    const { day } = own(testInfo)
    await logIn(page, { at: '/admin/sessions/nouvelle' })
    expect(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)).toBe('Asia/Tokyo')

    await dayInput(page, 'Début').fill(day)
    await fillTime(timeField(page, 'Début'), '21:00')
    await fillTime(timeField(page, 'Fin'), '22:00')
    await page.getByRole('radio', { name: 'Guest mixes' }).check()
    await page.getByRole('button', { name: 'ajouter la session' }).click()

    await expect(page.getByRole('heading', { level: 1, name: 'GUEST MIXES' })).toBeVisible()
    await expect(value(page, 'Quand')).toHaveText(`${longDay(day)}, de 21 h à 22 h`)
    const id = new URL(page.url()).pathname.split('/').pop()
    const { session } = await (await page.request.get(`/api/admin/sessions/${id}`)).json()
    // The API gives it in Québec time too, with its offset.
    expect(session.start).toMatch(new RegExp(`^${day}T21:00:00[+-]\\d{2}:\\d{2}$`))
    expect(Date.parse(session.start)).toBe(quebecInstant(day, '21:00')!.getTime())

    expect((await page.request.delete(`/api/admin/sessions/${id}`)).ok()).toBe(true)
  })
})

test("a session's notes are saved, and shown as they were written, with who wrote them, and what's typed goes after them, kept after a reload", async ({
  page,
}, testInfo) => {
  // A session of the test's own, without a date, so that it doesn't change the seeded ones, which every project shares.
  const { unique } = own(testInfo)
  await logIn(page)
  await expect(adminMenu(page)).toBeAttached()
  const fields = { start: null, durationMinutes: 120, type: 'other', takeover: null, application: null, name: `E2E ${unique}`, raEvent: null, description: '', assignees: [] }
  const created = await page.request.post('/api/admin/sessions', { multipart: { session: JSON.stringify(fields) } })
  expect(created.ok()).toBe(true)
  const id: string = (await created.json()).session.id

  await page.goto(`/admin/sessions/${id}`)
  await expect(page.getByRole('heading', { level: 1, name: `E2E ${unique}` })).toBeVisible()
  await page.getByRole('button', { name: 'ajouter une note' }).click()
  await page.getByRole('textbox', { name: 'Notes' }).fill('Prévoir le modulaire.\nDeux micros.')
  await page.getByRole('button', { name: 'enregistrer' }).click()
  await expect(page.getByRole('button', { name: 'modifier les notes' })).toBeFocused()

  await page.reload()
  await expect(page.getByText(/^Prévoir le modulaire\./)).toHaveText('Prévoir le modulaire.\nDeux micros.', { useInnerText: true })
  await expect(page.getByText(/^Notes modifiées par/)).toContainText(`Notes modifiées par ${admin.email}`)
  // Not as a change to the session.
  await expect(page.getByText(/^Modifiée par/)).toHaveCount(0)
  // What's typed once « modifier » opens them goes after them.
  await page.getByRole('button', { name: 'modifier les notes' }).click()
  const notes = page.getByRole('textbox', { name: 'Notes' })
  await notes.pressSequentially(' Et un câble.')
  await expect(notes).toHaveValue('Prévoir le modulaire.\nDeux micros. Et un câble.')
  await page.getByRole('button', { name: 'annuler' }).click()

  expect((await page.request.delete(`/api/admin/sessions/${id}`)).ok()).toBe(true)
})

test("a session's event on RA is published from the panel « Publier sur RA » opens, then saved by the bookmarklet with its token", async ({ page }, testInfo) => {
  const { unique, day } = own(testInfo)
  await logIn(page)
  await expect(adminMenu(page)).toBeAttached()
  const fields = { start: `${day}T21:00-04:00`, durationMinutes: 120, type: 'other', takeover: null, application: null, name: `E2E ${unique}`, raEvent: null, description: 'Une soirée.', assignees: [] }
  const created = await page.request.post('/api/admin/sessions', { multipart: { session: JSON.stringify(fields) } })
  expect(created.ok()).toBe(true)
  const id: string = (await created.json()).session.id
  await mockRaEvents(page)

  // The server under test isn't production, so publishing warns that the event will be created on RA all the same.
  const publishButton = () => value(page, 'Événement RA').getByRole('button', { name: 'Publier sur RA' })
  await page.goto(`/admin/sessions/${id}`)
  await publishButton().click()
  await expect(page.getByText("Attention : l'événement sera vraiment créé sur RA, à partir d'une session de DEV.")).toBeVisible()
  // RA's form opens in a new tab, with a token in its fragment, which these tests only read, since they never reach RA.
  await page.evaluate(() => {
    window.open = () => {
      const location = { replace: (url: string) => (document.body.dataset.opened = url) }
      return { closed: false, opener: window, close: () => {}, location } as unknown as Window
    }
  })
  await page.getByRole('button', { name: 'Ouvrir RA' }).click()
  await expect(page.locator('body')).toHaveAttribute('data-opened', /^https:\/\/ra\.co\/pro\/event\/create#parking-radio=/)
  const opened = new URL((await page.locator('body').getAttribute('data-opened'))!)
  const token = opened.hash.slice('#parking-radio='.length)
  // Which gives the event to RA's pages, as the bookmarklet asks for it.
  const publication = await page.request.get('/api/ra-publication', { headers: { Authorization: `Bearer ${token}`, Origin: 'https://ra.co' } })
  expect(publication.status()).toBe(200)
  expect(publication.headers()['access-control-allow-origin']).toBe('https://ra.co')
  expect(await publication.json()).toMatchObject({
    environment: 'development',
    session: id,
    hasFlyer: false,
    event: { title: `E2E ${unique}`, startTime: `${day}T21:00:00.000`, lineup: `E2E ${unique}`, content: 'Une soirée.' },
  })

  // The bookmarklet then saves the event it created, with the same token, from RA's page, which the session's page shows
  // once it's loaded again.
  const saved = await page.request.put('/api/ra-publication/ra-event', {
    headers: { Authorization: `Bearer ${token}`, Origin: 'https://ra.co' },
    data: { raEvent: '2400123' },
  })
  expect(saved.status()).toBe(200)
  await page.reload()
  await expect(value(page, 'Événement RA').getByRole('link')).toHaveAttribute('href', 'https://ra.co/events/2400123')
  await expect(publishButton()).toHaveCount(0)

  expect((await page.request.delete(`/api/admin/sessions/${id}`)).ok()).toBe(true)
})

test("a session is taken with « m'attribuer », then given to another team member too in its form, and left to them", async ({ page }, testInfo) => {
  const { unique, day } = own(testInfo)
  await logIn(page)
  await expect(adminMenu(page)).toBeAttached()
  const fields = { start: `${day}T21:00-04:00`, durationMinutes: 120, type: 'other', takeover: null, application: null, name: `E2E ${unique}`, raEvent: null, description: '', assignees: [] }
  const created = await page.request.post('/api/admin/sessions', { multipart: { session: JSON.stringify(fields) } })
  expect(created.ok()).toBe(true)
  const id: string = (await created.json()).session.id

  await page.goto(`/admin/sessions/${id}`)
  await expect(value(page, 'Responsable')).toHaveText("-\u00a0m'attribuer")
  await value(page, 'Responsable').getByRole('button', { name: "m'attribuer" }).click()
  await expect(value(page, 'Responsable')).toHaveText(`${admin.email} (vous)`)

  // Given to another team member too, in its form, typed in once it has what it picks from (see `openSessionForm`).
  await openSessionForm(page, () => page.getByRole('button', { name: 'modifier' }).click())
  const assignees = page.getByRole('group', { name: 'Responsables' })
  await assignees.getByRole('combobox', { name: 'Ajouter un responsable' }).fill(colleague)
  await page.getByRole('option', { name: colleague, exact: true }).click()
  await expect(assignees.getByRole('listitem')).toHaveText([`${admin.email} (vous)×`, `${colleague}×`])
  await page.getByRole('button', { name: 'enregistrer' }).click()
  await expect(value(page, 'Responsables')).toHaveText(`${admin.email} (vous), ${colleague}`)
  await expect(value(page, 'Responsables').getByRole('button')).toHaveCount(0)

  // Then left to them.
  await page.getByRole('button', { name: 'modifier' }).click()
  await assignees.getByRole('button', { name: `retirer ${admin.email} (vous)` }).click()
  await expect(assignees.getByRole('button', { name: `retirer ${colleague}` })).toBeFocused()
  await page.getByRole('button', { name: 'enregistrer' }).click()
  await expect(value(page, 'Responsable')).toHaveText(`${colleague}\u00a0m'attribuer`)

  expect((await page.request.delete(`/api/admin/sessions/${id}`)).ok()).toBe(true)
})

// With Kwame Asante, a seeded artist (see seed-data.ts). The session isn't added, since its form isn't sent.
test("a set's duration that can't be read is wrong, rather than unknown, once it's left, and the set isn't listed", async ({ page }) => {
  // Typed in once both forms have what they pick from (see `openSessionForm` and `openSetForm`).
  await openSessionForm(page, () => logIn(page, { at: '/admin/sessions/nouvelle' }))
  const newSet = page.getByRole('region', { name: 'Nouveau set' })
  await openSetForm(newSet, () => page.getByRole('button', { name: 'ajouter un set' }).click())
  await newSet.getByRole('combobox', { name: 'Ajouter un artiste' }).fill('Kwame Asante')
  await newSet.getByRole('option', { name: /^Kwame Asante/ }).click()
  const duration = newSet.getByRole('group', { name: 'Durée' })
  await duration.getByLabel('minutes').fill('')
  await hours(newSet).fill('')
  // The browser gives no value for it, as for none.
  await hours(newSet).pressSequentially('-')
  await newSet.getByRole('button', { name: 'ajouter une vidéo YouTube' }).click()
  await expect(newSet.getByText('La durée est invalide.')).toBeVisible()
  await newSet.getByRole('button', { name: 'ajouter le set' }).click()
  await expect(hours(newSet)).toBeFocused()
  await expect(page.getByText('Aucun set.')).toBeVisible()
})

// The session isn't added, since its form isn't sent.
test("an error under the start of « Quand » doesn't push the end away from its « à »", async ({ page, isMobile }) => {
  test.skip(isMobile, 'On phones, the end goes under the start anyway.')
  await logIn(page, { at: '/admin/sessions/nouvelle' })
  // A time that doesn't exist that night, as the clocks go forward, whose error is wider than the start's fields.
  await dayInput(page, 'Début').fill('2027-03-14')
  await fillTime(timeField(page, 'Début'), '02:30')
  await fillTime(timeField(page, 'Fin'), '04:00')
  await page.getByRole('heading', { level: 1 }).click()
  const error = page.getByText("Cette heure n'existe pas cette nuit-là, au passage à l'heure d'été.")
  await expect(error).toBeVisible()

  const [start, to, end, errorBox] = await Promise.all(
    [dayInput(page, 'Début'), page.locator('.admin-times-to'), dayInput(page, 'Fin'), error].map((locator) => locator.boundingBox()),
  )
  // On the same line, in that order, with the error under the start only.
  expect(Math.abs(end!.y - start!.y)).toBeLessThan(1)
  expect(start!.x).toBeLessThan(to!.x)
  expect(to!.x).toBeLessThan(end!.x)
  expect(errorBox!.x + errorBox!.width).toBeLessThan(to!.x)
})
