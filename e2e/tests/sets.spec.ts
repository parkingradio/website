import type { Page, TestInfo } from '@playwright/test'
import { test, expect, admin, adminMenu, logIn, own, resident, openSetForm, scrollsSideways, openAdminMenu } from './fixtures.ts'
import type { Schemas } from './fixtures.ts'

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

test("a set's page, opened from the list, goes through it, then moves the set to another session, changes it, and deletes it", async ({ page, hasDrawer }, testInfo) => {
  const { unique, day, otherDay } = own(testInfo)
  await logIn(page)
  await expect(adminMenu(page)).toBeAttached()
  const { performer, artistId, addSession } = await ownArtist(page, testInfo)
  const leaving = await addSession(`E2E ${unique} DÉPART`, `${day}T20:00-04:00`, 120, 2)
  const joined = await addSession(`E2E ${unique} ARRIVÉE`, `${otherDay}T21:00-04:00`, 60, 1)

  try {
    await (await openAdminMenu(page, hasDrawer)).getByRole('link', { name: 'sets', exact: true }).click()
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
    // Typed once the form has what it picks from (see `openSetForm`).
    await openSetForm(page, () => page.getByRole('button', { name: 'modifier', exact: true }).click())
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

// With BÉTON 140's set of Mathis and Rosalie, which has a video but no track (see seed-data.ts). Its form isn't sent.
test("a set's form has its video's offset beside its video, on phones too, without scrolling sideways", async ({ page }, testInfo) => {
  await logIn(page)
  await expect(adminMenu(page)).toBeAttached()
  const { sets } = await (await page.request.get('/api/admin/sets?status=done')).json()
  const filmed = (sets as Schemas['SetWithSession'][]).find((set) => set.youtubeVideo?.id === 'bEtOn140aaa')!
  await page.goto(`/admin/sets/${filmed.id}`)
  await openSetForm(page, () => page.getByRole('button', { name: 'modifier', exact: true }).click())
  await expect(page.getByRole('button', { name: 'ajouter une piste SoundCloud' })).toBeVisible()
  const field = page.getByRole('textbox', { name: 'Décalage de la vidéo, en secondes' })
  const video = (await page.getByRole('combobox', { name: 'YouTube' }).boundingBox())!
  const offset = (await field.boundingBox())!
  // On the same row, to its right, as wide as « -12,345 ».
  expect(offset.y).toBeCloseTo(video.y, 0)
  expect(offset.x).toBeGreaterThan(video.x + video.width)
  expect(offset.width).toBeCloseTo(108, 0)
  expect(await scrollsSideways(page)).toBe(false)
  // Its tooltip shows while it has the focus, tapped or clicked.
  await (testInfo.project.name.endsWith('-mobile') ? field.tap() : field.click())
  await expect(page.getByRole('tooltip')).toHaveText('Où la piste commence dans la vidéo, en secondes. Négatif quand la vidéo commence après la piste.')
})

test("a set's tracklist is pasted in its form, without its numbers, then shown on its page, numbered, without scrolling sideways", async ({ page }, testInfo) => {
  const { unique, day } = own(testInfo)
  await logIn(page)
  await expect(adminMenu(page)).toBeAttached()
  const { artistId, addSession } = await ownArtist(page, testInfo)
  const session = await addSession(`E2E ${unique} PISTES`, `${day}T20:00-04:00`, 60, 1)
  const [{ id }] = session.sets

  try {
    await page.goto(`/admin/sets/${id}`)
    await openSetForm(page, () => page.getByRole('button', { name: 'modifier', exact: true }).click())
    const tracks = ['Aurore - Aube', '808 State - Pacific', 'x'.repeat(300), ...Array.from({ length: 97 }, () => 'ID - ID')]
    await page.getByRole('textbox', { name: 'Tracklist' }).fill(tracks.map((track, i) => `${i + 1}. ${track}`).join('\n\n'))
    await page.getByRole('button', { name: 'enregistrer' }).click()

    const items = page.getByLabel('Set', { exact: true }).locator('ol > li')
    await expect(items).toHaveText(tracks)
    expect(await scrollsSideways(page)).toBe(false)
    expect((await (await page.request.get(`/api/admin/sets/${id}`)).json()).set.tracklist).toEqual(tracks)
  } finally {
    expect((await page.request.delete(`/api/admin/sessions/${session.id}`)).ok()).toBe(true)
    expect((await page.request.delete(`/api/admin/artists/${artistId}`)).ok()).toBe(true)
  }
})

test("a set's page makes it a ℗pick, which the list then shows, marked, among the ℗picks only, and goes through them", async ({ page }, testInfo) => {
  const { unique, day, youtubeVideo } = own(testInfo)
  await logIn(page)
  await expect(adminMenu(page)).toBeAttached()
  const { artistId, addSession } = await ownArtist(page, testInfo)
  const session = await addSession(`E2E ${unique} PICKS`, `${day}T20:00-04:00`, 180, 3)

  try {
    // Only the second one has both a track and a video, which a ℗pick needs.
    const linked = await page.request.patch(`/api/admin/sets/${session.sets[1].id}`, {
      data: { soundcloudTrack: `https://soundcloud.com/e2e/${unique}`, youtubeVideo },
    })
    expect(linked.ok()).toBe(true)
    const { updatedAt } = (await linked.json()).session.sets[1]
    await page.goto(`/admin/sets?status=all&search=${encodeURIComponent(`${unique} PICKS`)}`)
    const rows = page.getByRole('table').getByRole('row').filter({ hasText: `E2E ${unique} PICKS` })
    await expect(rows).toHaveCount(3)
    await expect(page.locator('.admin-staff-pick-badge')).toHaveCount(0)

    // The second one's page, which makes it a ℗pick, without changing it.
    await rows.nth(1).locator('a[href^="/admin/sets/"]').click()
    await expect(page.getByText('2 / 3')).toBeVisible()
    const staffPick = page.getByRole('button', { name: '℗pick', exact: true })
    await expect(staffPick).toHaveAttribute('aria-pressed', 'false')
    await staffPick.click()
    await expect(staffPick).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText(`℗pick changé par ${admin.email} le `, { exact: false })).toBeVisible()
    const saved = (await (await page.request.get(`/api/admin/sets/${session.sets[1].id}`)).json()).set
    expect(saved).toMatchObject({ staffPick: true, staffPickUpdatedBy: admin.email, updatedAt })

    // Back in the list, marked, and the only one among the ℗picks, which the list's address and its links keep.
    await page.getByRole('link', { name: '← sets' }).click()
    await expect(rows).toHaveCount(3)
    await expect(rows.nth(1).locator('.admin-staff-pick-badge')).toBeVisible()
    await expect(rows.nth(1).getByRole('link', { name: /, ℗pick$/ })).toBeVisible()
    const picks = page.getByRole('button', { name: '℗picks (1)' })
    await expect(picks).toHaveAttribute('aria-pressed', 'false')
    await picks.click()
    await expect(picks).toHaveAttribute('aria-pressed', 'true')
    await expect(rows).toHaveCount(1)
    expect(new URL(page.url()).searchParams.get('staffPick')).toBe('true')
    await rows.first().locator('a[href^="/admin/sets/"]').click()
    await expect(page.getByText('1 / 1')).toBeVisible()
    expect(new URL(page.url()).pathname).toBe(`/admin/sets/${session.sets[1].id}`)
  } finally {
    expect((await page.request.delete(`/api/admin/sessions/${session.id}`)).ok()).toBe(true)
    expect((await page.request.delete(`/api/admin/artists/${artistId}`)).ok()).toBe(true)
  }
})

test("a set's page unlists it, which the list then shows, among the unlisted sets only, and its event only has it without its recording", async ({ page }, testInfo) => {
  const { unique, day, youtubeVideo } = own(testInfo)
  await logIn(page)
  await expect(adminMenu(page)).toBeAttached()
  const { performer, artistId, addSession } = await ownArtist(page, testInfo)
  const session = await addSession(`E2E ${unique} UNLISTÉ`, `${day}T20:00-04:00`, 120, 2)
  const [{ id }] = session.sets

  try {
    expect((await page.request.patch(`/api/admin/sets/${id}`, { data: { youtubeVideo } })).ok()).toBe(true)
    expect((await page.request.put(`/api/admin/sessions/${session.id}/announced`, { data: { announced: true } })).ok()).toBe(true)
    expect((await page.request.get(`/api/sets/${id}`)).status()).toBe(200)
    await page.goto(`/admin/sets?status=all&search=${encodeURIComponent(`${unique} UNLISTÉ`)}`)
    const rows = page.getByRole('table').getByRole('row').filter({ hasText: `E2E ${unique} UNLISTÉ` })
    await expect(rows).toHaveCount(2)
    await rows.first().locator('a[href^="/admin/sets/"]').click()

    // Only once it's confirmed.
    const unlisted = page.getByRole('button', { name: 'unlisté', exact: true })
    page.once('dialog', (dialog) => dialog.dismiss())
    await unlisted.click()
    await expect(unlisted).toHaveAttribute('aria-pressed', 'false')
    page.once('dialog', (dialog) => dialog.accept())
    await unlisted.click()
    await expect(unlisted).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText(`Visibilité sur le site changée par ${admin.email} le `, { exact: false })).toBeVisible()

    expect((await page.request.get(`/api/sets/${id}`)).status()).toBe(404)
    const events = await (await page.request.get(`/api/events?from=${encodeURIComponent(`${day}T20:00-04:00`)}`)).json()
    const event = ([...events.upcoming, ...events.past] as Schemas['Event'][]).find((event) => event.id === session.id)!
    expect(event.lineup).toEqual([{ id: artistId, name: performer }])
    expect(event.sets[0]).toMatchObject({ id, performers: [{ id: artistId }], youtubeVideo: null })

    // Back in the list, labelled, and the only one among the unlisted sets.
    await page.getByRole('link', { name: '← sets' }).click()
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(0).getByText('unlisté', { exact: true })).toBeVisible()
    await expect(rows.nth(1).getByText('unlisté', { exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: 'unlistés (1)' }).click()
    await expect(rows).toHaveCount(1)
    expect(new URL(page.url()).searchParams.get('unlisted')).toBe('true')

    // Listed again without confirming: a dialog would be dismissed.
    await rows.first().locator('a[href^="/admin/sets/"]').click()
    await unlisted.click()
    await expect(unlisted).toHaveAttribute('aria-pressed', 'false')
    expect((await page.request.get(`/api/sets/${id}`)).status()).toBe(200)
  } finally {
    expect((await page.request.delete(`/api/admin/sessions/${session.id}`)).ok()).toBe(true)
    expect((await page.request.delete(`/api/admin/artists/${artistId}`)).ok()).toBe(true)
  }
})

test("a resident changes the sets of the sessions assigned to them, from the list or their pages, but not the others'", async ({ page, hasDrawer }, testInfo) => {
  const { unique, day } = own(testInfo)
  await logIn(page)
  await expect(adminMenu(page)).toBeAttached()
  const team = (await (await page.request.get('/api/admin/team-members')).json()).teamMembers as { id: string; email: string }[]
  const theirs = team.find((member) => member.email === resident.email)!.id
  const { artistId, addSession } = await ownArtist(page, testInfo)
  const session = await addSession(`RÉSIDENT ${unique}`, `${day}T21:00-04:00`, 60, 1, [theirs])
  const other = await addSession(`AUTRE ${unique}`, `${day}T23:00-04:00`, 60, 1)
  await (await openAdminMenu(page, hasDrawer)).getByRole('button', { name: 'se déconnecter' }).click()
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
    for (const name of ['modifier', 'unlisté']) await expect(page.getByRole('button', { name, exact: true })).not.toHaveAttribute('aria-disabled')
    // But they don't choose the ℗picks, even among their own sets.
    await expect(page.getByRole('button', { name: '℗pick', exact: true })).toHaveAccessibleDescription('Les résidents ne peuvent pas choisir les ℗picks.')
    await page.goto(`/admin/sets/${other.sets[0].id}`)
    for (const name of ['unlisté', 'modifier', 'déplacer', 'supprimer le set']) {
      await expect(page.getByRole('button', { name, exact: true })).toHaveAccessibleDescription(why)
    }
  } finally {
    // As an admin again, whatever the test got to.
    await page.context().clearCookies()
    await logIn(page)
    await expect(adminMenu(page)).toBeAttached()
    for (const { id } of [session, other]) expect((await page.request.delete(`/api/admin/sessions/${id}`)).ok()).toBe(true)
    expect((await page.request.delete(`/api/admin/artists/${artistId}`)).ok()).toBe(true)
  }
})
