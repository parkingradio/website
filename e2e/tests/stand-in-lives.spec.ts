import type { Page } from '@playwright/test'
import { test, expect, admin, dayInput, fillTime, logIn, openAdminMenu, own, radioPlayer, timeField } from './fixtures.ts'
import type { Schemas } from './fixtures.ts'

// The lives of the stand-in for YouTube that the server uses (see "YouTube" in the README), which these tests schedule,
// start and end, once the channel is connected on the Configuration page: « En direct » shows them, and the site plays
// them. The channel's login and the stand-in's lives are the server's, and a live is on the radio, which every page would
// show, so these tests run one after the other, on desktop only, once every other test has run (see the `lives` project in
// playwright.config.ts).

test.describe.configure({ mode: 'serial' })

type Video = { id: string; title: string }

// Has the stand-in schedule, start or end a live, which the server has read once it responds, and gives its video: the
// live it starts can be the one with the video `videoId`.
async function standIn(page: Page, method: 'post' | 'delete', what: 'scheduled' | 'live', videoId?: string): Promise<Video | undefined> {
  const response = await page.request[method](`/api/youtube-stand-in/${what}`, { data: videoId === undefined ? undefined : { videoId } })
  expect(response.ok()).toBe(true)
  return ((await response.json()) as { video?: Video }).video
}

const watch = ({ id }: Video) => `https://www.youtube.com/watch?v=${id}`

// With the stand-in for Google, which comes straight back, always with Parking Radio's channel.
test('the YouTube channel is connected with a Google login, on the Configuration page', async ({ page, hasDrawer }) => {
  const secret = 'GOCSPX-e2e-stand-in'
  await logIn(page, { at: '/admin/direct' })
  await expect(page.getByText(/^Les directs ne peuvent pas être détectés/)).toBeVisible()
  await (await openAdminMenu(page, hasDrawer)).getByRole('link', { name: 'configuration' }).click()
  await expect(page.getByText(/^Aucune chaîne connectée/)).toBeVisible()

  const form = page.locator('form').filter({ has: page.getByLabel('ID du client OAuth') })
  await form.getByLabel('ID du client OAuth').fill('e2e.apps.googleusercontent.com')
  await form.getByLabel('Secret du client OAuth').fill(secret)
  await form.getByRole('button', { name: 'vérifier' }).click()
  await expect(form.getByRole('status', { name: 'Identifiants acceptés par Google' })).toBeVisible()
  await form.getByRole('button', { name: 'enregistrer' }).click()
  await expect(page.getByText(`Client changé par ${admin.email}`)).toBeVisible()

  await page.getByRole('button', { name: 'connecter', exact: true }).click()
  await expect(page.getByText('La chaîne YouTube est connectée.')).toBeVisible()
  await expect(page).toHaveURL('/admin/configuration/youtube')
  await page.getByRole('link', { name: 'Configuration', exact: true }).click()
  await expect(page).toHaveURL('/admin/configuration')
  await expect(page.getByText(/^Chaîne connectée/).getByRole('link', { name: '@parkingdotradio' })).toHaveAttribute('href', 'https://www.youtube.com/@parkingdotradio')
  await expect(page.getByText(`Connectée par ${admin.email}`)).toBeVisible()
  await expect(page.locator('body')).not.toContainText(secret)
})

test('« En direct » shows the live the server detects, and the scheduled ones', async ({ page }) => {
  await logIn(page, { at: '/admin/direct' })
  await expect(page.getByRole('heading', { level: 1, name: 'En direct' })).toBeVisible()
  // In case a live was left under way, e.g. by an earlier try of this test.
  await standIn(page, 'delete', 'live')
  await page.reload()
  await expect(page.getByText('Aucun direct détecté.')).toBeVisible()

  const scheduled = (await standIn(page, 'post', 'scheduled'))!
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Prochains directs' })).toBeVisible()
  await expect(page.getByRole('link', { name: scheduled.title, exact: true })).toHaveAttribute('href', watch(scheduled))

  const live = (await standIn(page, 'post', 'live'))!
  await page.reload()
  await expect(page.getByText(/^La chaîne est en direct depuis le /)).toBeVisible()
  await expect(page.getByRole('link', { name: live.title, exact: true })).toHaveAttribute('href', watch(live))
  await expect(page.getByTitle(live.title, { exact: true })).toHaveAttribute('src', `https://www.youtube.com/embed/${live.id}?mute=1&rel=0&modestbranding=1`)

  await standIn(page, 'delete', 'live')
  await page.reload()
  await expect(page.getByText('Aucun direct détecté.')).toBeVisible()
  // Only #chat is left.
  await expect(page.getByTitle('Parking Radio Discord')).toBeVisible()
  await expect(page.locator('iframe')).toHaveCount(1)
})

// The relay reads YouTube's chat every 10 seconds, and the stand-ins' pages are loaded again every 3 seconds.
test('« En direct » shows the live’s chat and #chat, between which the relay copies what’s written, once connected', async ({ page }, testInfo) => {
  test.setTimeout(90_000)
  const { unique } = own(testInfo)
  await standIn(page, 'post', 'live')
  try {
    await logIn(page, { at: '/admin/direct' })
    await page.getByRole('button', { name: 'connecter le relais', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Le relais est' })).toContainText('actif')

    const write = async (where: 'youtube' | 'chat', path: string, author: string) =>
      expect((await page.request.post(`/api/${where}-stand-in/${path}`, { data: { author, text: unique } })).ok()).toBe(true)
    const youtube = page.getByTitle('Chat du direct sur YouTube').contentFrame().getByRole('listitem').filter({ hasText: unique })
    const discord = page.getByTitle('Parking Radio Discord').contentFrame().getByRole('listitem').filter({ hasText: unique })
    await write('youtube', 'chat', 'Léa')
    await write('chat', 'messages', 'marc')
    // Whatever the order, which depends on when the relay reads each side.
    await expect(discord.getByText(`**[YouTube] Léa** : ${unique}`)).toBeAttached({ timeout: 30_000 })
    await expect(youtube.getByText(`[Discord] marc : ${unique}`)).toBeAttached({ timeout: 30_000 })
    await expect(discord).toHaveCount(2)
    await expect(youtube).toHaveCount(2)
  } finally {
    expect((await page.request.put('/api/admin/chat/relay', { data: { connected: false } })).ok()).toBe(true)
    await standIn(page, 'delete', 'live')
  }
})

test('a live the server detects is on the radio, on every page, until it ends', async ({ page }) => {
  const live = (await standIn(page, 'post', 'live'))!
  try {
    await page.goto('/contribuer')
    const bar = page.getByRole('region', { name: 'lecteur' })
    await expect(bar.locator('.player-label')).toHaveText('live')
    await expect(bar.locator('.player-artist')).toHaveText(live.title)
    await bar.getByRole('button', { name: 'écouter la radio' }).click()
    await expect(radioPlayer(page)).toHaveAttribute('data-calls', `cue ${live.id}, play`)
    await expect(page.getByRole('region', { name: 'image de la radio' })).toBeVisible()
  } finally {
    await standIn(page, 'delete', 'live')
  }
  await page.reload()
  // The rotation may be on or off air, depending on the tests that ran before.
  await expect(page.getByRole('region', { name: 'lecteur' }).locator('.player-label')).toHaveText(/^(rediffusion|hors ondes)$/)
})

test("a set's live, created from its page, can be deleted, or becomes its video once it starts, which only then is public", async ({ page }, testInfo) => {
  const { unique, day } = own(testInfo)
  await logIn(page, { at: '/admin/sets' })
  await expect(page.getByRole('heading', { level: 1, name: 'Sets' })).toBeVisible()
  const performer = `Artiste ${unique}`
  const { artist } = await (await page.request.post('/api/admin/artists', { multipart: { artist: JSON.stringify({ name: performer }) } })).json()
  const set = { performers: [{ id: artist.id }], durationMinutes: 60, performanceTypes: [], otherPerformanceType: '', genres: [], soundcloudTrack: null, youtubeVideo: null, applications: [] }
  const fields = { start: `${day}T20:00-04:00`, durationMinutes: 60, type: 'guest-mixes', takeover: null, application: null, name: '', raEvent: null, description: '', assignees: [], sets: [set] }
  const { session } = await (await page.request.post('/api/admin/sessions', { multipart: { session: JSON.stringify(fields) } })).json()
  const setId: string = session.sets[0].id
  try {
    expect((await page.request.put(`/api/admin/sessions/${session.id}/announced`, { data: { announced: true } })).ok()).toBe(true)
    const publicVideo = async () => ((await (await page.request.get(`/api/sets/${setId}`)).json()).set as Schemas['PublicSet']).youtubeVideo

    await page.goto(`/admin/sets/${setId}`)
    await page.getByRole('button', { name: 'créer le direct' }).click()
    await expect(page.getByLabel('Titre')).toBeFocused()
    await expect(page.getByLabel('Titre')).toHaveValue(`${performer.toUpperCase()} | parking.radio | ${day.replaceAll('-', '.')}`)
    await expect(dayInput(page, 'Début prévu')).toHaveValue(day)
    await expect(timeField(page, 'Début prévu')).toHaveText(/20\s*h\s*00/)
    await expect(page.getByRole('textbox', { name: 'Description' })).toHaveValue(/contact@parking\.radio$/)
    await page.getByRole('button', { name: 'créer le direct' }).click()
    const link = page.getByRole('link', { name: /^https:\/\/www\.youtube\.com\/watch/ })
    await expect(link).toBeFocused()
    await expect(page.getByText(/^Pas encore commencé\./)).toBeVisible()
    expect(await publicVideo()).toBeNull()

    // The set can't be cancelled until it's deleted, on YouTube too, where another one is then the only one.
    const cancel = page.getByRole('group', { name: 'Statut' }).getByRole('button', { name: 'annulé' })
    await expect(cancel).toHaveAttribute('aria-disabled', 'true')
    page.once('dialog', (dialog) => dialog.accept())
    await page.getByRole('button', { name: 'supprimer le direct' }).click()
    await expect(page.getByRole('button', { name: 'créer le direct' })).toBeFocused()
    await expect(cancel).not.toHaveAttribute('aria-disabled')
    await page.getByRole('button', { name: 'créer le direct' }).click()
    await fillTime(timeField(page, 'Début prévu'), '21:30')
    const creation = page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/youtube-broadcast'))
    await page.getByRole('button', { name: 'créer le direct' }).click()
    expect((await creation).postDataJSON().start).toBe(`${day}T21:30-04:00`)
    await expect(link).toBeFocused()

    const address = (await link.getAttribute('href'))!
    const videoId = new URL(address).searchParams.get('v')!
    await standIn(page, 'post', 'live', videoId)
    await page.reload()
    await expect(link).toHaveAttribute('href', address)
    await expect(page.getByRole('button', { name: 'supprimer le direct' })).toHaveCount(0)
    expect(await publicVideo()).toEqual({ id: videoId, url: address })
    // The one that was deleted isn't among those that « En direct » lists.
    await page.goto('/admin/direct')
    await expect(page.getByText(/^La chaîne est en direct depuis le /)).toBeVisible()
    await expect(page.getByRole('link', { name: new RegExp(performer, 'i') })).toHaveCount(1)
  } finally {
    await standIn(page, 'delete', 'live')
    // In case the test failed before its live started, which would keep the session from being deleted.
    const { youtubeBroadcast } = ((await (await page.request.get(`/api/admin/sets/${setId}`)).json()) as { set: Schemas['Set'] }).set
    if (youtubeBroadcast) await page.request.delete(`/api/admin/sets/${setId}/youtube-broadcast/${youtubeBroadcast.id}`)
    expect((await page.request.delete(`/api/admin/sessions/${session.id}`)).ok()).toBe(true)
    expect((await page.request.delete(`/api/admin/artists/${artist.id}`)).ok()).toBe(true)
  }
})

test('the live leaves the radio once the YouTube channel is disconnected', async ({ page }) => {
  const live = (await standIn(page, 'post', 'live'))!
  try {
    await logIn(page, { at: '/admin/configuration' })
    const bar = page.getByRole('region', { name: 'lecteur' })
    await expect(bar.locator('.player-artist')).toHaveText(live.title)
    page.once('dialog', (dialog) => dialog.accept())
    await page.getByRole('button', { name: 'déconnecter', exact: true }).click()
    await expect(page.getByText(/^Aucune chaîne connectée/)).toBeVisible()
    await page.reload()
    await expect(bar.locator('.player-label')).toHaveText(/^(rediffusion|hors ondes)$/)
  } finally {
    await standIn(page, 'delete', 'live')
  }
})
