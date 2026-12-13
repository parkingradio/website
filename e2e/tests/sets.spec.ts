import type { Page, TestInfo } from '@playwright/test'
import { test, expect, adminMenu, logIn, own, resident, setFormLoaded } from './fixtures.ts'

// The sets on their own: their list, and each one's page, where it's changed, moved and deleted, with sessions and sets of
// the tests' own (see `own`), which the list's search finds. What the list shows, and in which order, is checked by the
// unit tests: these check what the server gives it.

type Created = { id: string; sets: { id: string }[] }

// An artist of the test's own, and what adds sessions of the test's own with sets they play, an hour each.
async function ownArtist(page: Page, testInfo: TestInfo) {
  const { unique } = own(testInfo)
  const performer = `Artiste e2e ${unique}`
  const artist = await page.request.post('/api/admin/artists', { multipart: { artist: JSON.stringify({ name: performer }) } })
  expect(artist.ok()).toBe(true)
  const artistId: string = (await artist.json()).artist.id
  const set = { performers: [{ id: artistId }], durationMinutes: 60, performanceTypes: ['dj'], otherPerformanceType: '', genres: [], soundcloudTrack: null, youtubeVideo: null, applications: [] }
  const addSession = async (name: string, start: string, durationMinutes: number, sets: number, assignees: string[] = []) => {
    const fields = { start, durationMinutes, type: 'other', takeover: null, application: null, name, raEvent: null, description: '', assignees, sets: Array(sets).fill(set) }
    const created = await page.request.post('/api/admin/sessions', { multipart: { session: JSON.stringify(fields) } })
    expect(created.ok()).toBe(true)
    return (await created.json()).session as Created
  }
  return { performer, artistId, addSession }
}

test("a set's page, opened from the list, goes through it, then moves the set to another session, changes it, and deletes it", async ({ page }, testInfo) => {
  const { unique, day, otherDay } = own(testInfo)
  await logIn(page)
  await expect(adminMenu(page)).toBeVisible()
  const { performer, artistId, addSession } = await ownArtist(page, testInfo)
  const leaving = await addSession(`E2E ${unique} DÉPART`, `${day}T20:00-04:00`, 120, 2)
  const joined = await addSession(`E2E ${unique} ARRIVÉE`, `${otherDay}T21:00-04:00`, 60, 1)

  try {
    await adminMenu(page).getByRole('link', { name: 'sets', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Sets' })).toBeVisible()
    await page.getByRole('searchbox', { name: 'Rechercher' }).fill(`${unique} DÉPART`)
    const rows = page.getByRole('table').getByRole('row').filter({ hasText: `E2E ${unique} DÉPART` })
    await expect(rows).toHaveCount(2)

    // The first one's page, then the next one, its session's second set.
    await rows.first().locator('a[href^="/admin/sets/"]').click()
    // Titled by its session, without its day, then its performers.
    await expect(page.getByRole('heading', { level: 1, name: `E2E ${unique} DÉPART : ${performer}`, exact: true })).toBeVisible()
    await expect(page.getByText('1 / 2')).toBeVisible()
    await page.getByRole('link', { name: 'suivante →' }).click()
    await expect(page.getByText('2 / 2')).toBeVisible()
    expect(new URL(page.url()).pathname).toBe(`/admin/sets/${leaving.sets[1].id}`)

    // Moved to the other session, whose sets then add up to more than it.
    await page.getByRole('button', { name: 'déplacer', exact: true }).click()
    const picker = page.getByRole('combobox', { name: 'Session' })
    await expect(picker).toBeFocused()
    // Typed once the field has its sessions (see the same in sessions.spec.ts).
    await expect(picker).toHaveAttribute('placeholder', 'choisir une session…')
    await picker.fill(`${unique} ARRIVÉE`)
    await page.getByRole('option', { name: new RegExp(`^E2E ${unique} ARRIVÉE, `) }).click()
    await page.getByRole('region', { name: `Déplacer le set de ${performer}` }).getByRole('button', { name: 'déplacer', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1, name: `E2E ${unique} ARRIVÉE : ${performer}`, exact: true })).toBeVisible()
    await expect(page.getByText(/a été déplacé de la session/)).toContainText(`E2E ${unique} DÉPART`)
    await expect(page.getByText(new RegExp(`^\\u26a0\\ufe0e Les sets de E2E ${unique} ARRIVÉE, .* durent 2\\sh, plus que la session \\(1\\sh\\)\\.$`))).toBeVisible()
    const moved = await page.request.get(`/api/admin/sets/${leaving.sets[1].id}`)
    expect((await moved.json()).set.session.id).toBe(joined.id)

    // Half an hour long, which is all that's sent.
    await page.getByRole('button', { name: 'modifier', exact: true }).click()
    // Typed once the form has what it picks from: what's typed while it arrives sometimes never reaches its field in
    // WebKit (#491).
    await setFormLoaded(page)
    const hours = page.getByRole('group', { name: 'Durée' }).getByLabel('heures')
    await hours.fill('0')
    await expect(hours).toHaveValue('0')
    const minutes = page.getByRole('group', { name: 'Durée' }).getByLabel('minutes')
    await minutes.fill('30')
    await expect(minutes).toHaveValue('30')
    await page.getByRole('button', { name: 'enregistrer' }).click()
    await expect(page.getByLabel('Set', { exact: true }).locator(':scope > dt', { hasText: /^Durée$/ }).locator('+ dd')).toHaveText('30 min')
    await expect(page.getByText(/^\u26a0\ufe0e Les sets de .* durent 1\sh\s30, plus que la session \(1\sh\)\.$/)).toBeVisible()

    // Deleted, after confirming, which leads back to the list as it was.
    page.once('dialog', (dialog) => dialog.accept())
    await page.getByRole('button', { name: 'supprimer le set' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Sets' })).toBeVisible()
    await expect(page.getByRole('searchbox', { name: 'Rechercher' })).toHaveValue(`${unique} DÉPART`)
    expect((await page.request.get(`/api/admin/sets/${leaving.sets[1].id}`)).status()).toBe(404)
  } finally {
    for (const { id } of [leaving, joined]) expect((await page.request.delete(`/api/admin/sessions/${id}`)).ok()).toBe(true)
    expect((await page.request.delete(`/api/admin/artists/${artistId}`)).ok()).toBe(true)
  }
})

test("a resident changes the sets of the sessions assigned to them, from the list or their pages, but not the others'", async ({ page }, testInfo) => {
  const { unique, day } = own(testInfo)
  await logIn(page)
  await expect(adminMenu(page)).toBeVisible()
  const team = (await (await page.request.get('/api/admin/team-members')).json()).teamMembers as { id: string; email: string }[]
  const theirs = team.find((member) => member.email === resident.email)!.id
  const { artistId, addSession } = await ownArtist(page, testInfo)
  const session = await addSession(`RÉSIDENT ${unique}`, `${day}T21:00-04:00`, 60, 1, [theirs])
  const other = await addSession(`AUTRE ${unique}`, `${day}T23:00-04:00`, 60, 1)
  await adminMenu(page).getByRole('button', { name: 'se déconnecter' }).click()
  await expect(page.getByRole('heading', { name: 'Connexion' })).toBeVisible()

  try {
    await logIn(page, { ...resident, at: '/admin/sets?status=all' })
    const why = 'Les résidents ne peuvent modifier que les sessions qui leur sont attribuées.'
    const search = page.getByRole('searchbox', { name: 'Rechercher' })
    const status = (session: string) => page.getByRole('row').filter({ hasText: session }).getByRole('combobox', { name: /^Statut : / })
    await search.fill(`${unique} AUTRE`)
    await expect(status(`AUTRE ${unique}`)).toHaveAccessibleDescription(why)
    await search.fill(`${unique} RÉSIDENT`)
    await expect(status(`RÉSIDENT ${unique}`)).toBeEnabled()
    await status(`RÉSIDENT ${unique}`).selectOption('done')
    await expect.poll(async () => (await (await page.request.get(`/api/admin/sets/${session.sets[0].id}`)).json()).set.status).toBe('done')

    // Their set's page, whose controls they can use, and the other one's, whose controls they can't.
    await page.goto(`/admin/sets/${session.sets[0].id}`)
    await expect(page.getByRole('button', { name: 'modifier', exact: true })).not.toHaveAttribute('aria-disabled')
    await page.goto(`/admin/sets/${other.sets[0].id}`)
    for (const name of ['modifier', 'déplacer', 'supprimer le set']) {
      await expect(page.getByRole('button', { name, exact: true })).toHaveAccessibleDescription(why)
    }
  } finally {
    // As an admin again, whatever the test got to.
    await page.context().clearCookies()
    await logIn(page)
    await expect(adminMenu(page)).toBeVisible()
    for (const { id } of [session, other]) expect((await page.request.delete(`/api/admin/sessions/${id}`)).ok()).toBe(true)
    expect((await page.request.delete(`/api/admin/artists/${artistId}`)).ok()).toBe(true)
  }
})
