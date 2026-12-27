import type { Page } from '@playwright/test'
import { test, expect, admin, logIn, openAdminMenu } from './fixtures.ts'

// The lives of the stand-in for YouTube that the server uses (see "YouTube" in the README), which these tests schedule,
// start and end, after entering credentials for it on the Configuration page: « En direct » shows them, and the site
// plays them. And the channel's Google login, which only works for the channel entered with these credentials. The
// credentials, the login and the stand-in's lives are the server's, and a live is on the radio, which every page would
// show, so these tests run one after the other, on desktop only, once every other test has run (see the `lives` project
// in playwright.config.ts).

test.describe.configure({ mode: 'serial' })

type Video = { id: string; title: string }

// Has the stand-in schedule, start or end a live, which the server has read once it responds, and gives its video.
async function standIn(page: Page, method: 'post' | 'delete', what: 'scheduled' | 'live'): Promise<Video | undefined> {
  const response = await page.request[method](`/api/youtube-stand-in/${what}`)
  expect(response.ok()).toBe(true)
  return ((await response.json()) as { video?: Video }).video
}

const watch = ({ id }: Video) => `https://www.youtube.com/watch?v=${id}`

test('« En direct » shows the live the server detects, and the scheduled ones, once the YouTube credentials are entered', async ({ page, hasDrawer }) => {
  await logIn(page, { at: '/admin/configuration' })
  const form = page.locator('form').filter({ has: page.getByLabel('ID de la chaîne') })
  await form.getByLabel('ID de la chaîne').fill('UCvMw4qUIPPwkcZmBRRS0vNA')
  await form.getByLabel("Clé d'API").fill('AIza-e2e-stand-in-key')
  await form.getByRole('button', { name: 'vérifier' }).click()
  await expect(form.getByRole('status', { name: 'Identifiants acceptés par YouTube' })).toBeVisible()
  await form.getByRole('button', { name: 'enregistrer' }).click()
  await expect(form.getByRole('status', { name: 'Identifiants enregistrés' })).toBeVisible()
  // The channel, by the handle the stand-in gives it.
  await expect(form.getByRole('link', { name: '@parkingdotradio' })).toHaveAttribute('href', 'https://www.youtube.com/@parkingdotradio')

  // In case a live was left under way, e.g. by an earlier try of this test.
  await standIn(page, 'delete', 'live')
  await (await openAdminMenu(page, hasDrawer)).getByRole('link', { name: 'en direct' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'En direct' })).toBeVisible()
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
  await expect(page.locator('iframe')).toHaveCount(0)
})

test('a live the server detects is on the radio, on every page, until it ends', async ({ page }) => {
  // The credentials the test above entered.
  const live = (await standIn(page, 'post', 'live'))!
  try {
    await page.goto('/contribuer')
    const bar = page.getByRole('region', { name: 'lecteur' })
    await expect(bar.locator('.player-label')).toHaveText('live')
    await expect(bar.locator('.player-artist')).toHaveText(live.title)
    await bar.getByRole('button', { name: 'écouter la radio' }).click()
    await expect(page.locator('.youtube-stand-in')).toHaveAttribute('data-calls', `cue ${live.id}, play`)
    await expect(page.getByRole('region', { name: 'image de la radio' })).toBeVisible()
  } finally {
    await standIn(page, 'delete', 'live')
  }
  await page.reload()
  // The rotation may be on or off air, depending on the tests that ran before.
  await expect(page.getByRole('region', { name: 'lecteur' }).locator('.player-label')).toHaveText(/^(rediffusion|hors ondes)$/)
})

// With the stand-in for Google, which comes straight back, always with Parking Radio's channel.
test('the YouTube channel is connected with a Google login, which only works for the channel entered, then disconnected', async ({ page }) => {
  const channel = 'UCvMw4qUIPPwkcZmBRRS0vNA'
  const secret = 'GOCSPX-e2e-stand-in'
  const enterChannel = async (channelId: string) => {
    const response = await page.request.put('/api/admin/video/credentials', { data: { channelId, apiKey: 'AIza-e2e-stand-in-key' } })
    expect(response.ok()).toBe(true)
  }
  await logIn(page, { at: '/admin/configuration' })
  const connect = page.getByRole('button', { name: 'connecter', exact: true })
  await expect(page.getByText('Aucune chaîne connectée.')).toBeVisible()
  // In case an earlier try of this test left another channel.
  await enterChannel(channel)

  const form = page.locator('form').filter({ has: page.getByLabel('ID du client OAuth') })
  await form.getByLabel('ID du client OAuth').fill('e2e.apps.googleusercontent.com')
  await form.getByLabel('Secret du client OAuth').fill(secret)
  await form.getByRole('button', { name: 'vérifier' }).click()
  await expect(form.getByRole('status', { name: 'Identifiants acceptés par Google' })).toBeVisible()
  await form.getByRole('button', { name: 'enregistrer' }).click()
  await expect(page.getByText(`Client changé par ${admin.email}`)).toBeVisible()

  await connect.click()
  await expect(page.getByText('La chaîne YouTube est connectée.')).toBeVisible()
  await expect(page).toHaveURL('/admin/configuration')
  const connected = page.getByText(/^Chaîne connectée/)
  await expect(connected.getByRole('link', { name: '@parkingdotradio' })).toBeVisible()
  await expect(page.getByText(`Connectée par ${admin.email}`)).toBeVisible()
  await expect(page.locator('body')).not.toContainText(secret)

  // Another channel is entered: the login doesn't work anymore, and its account can't be connected again.
  await enterChannel('UC_other-channel-0123456')
  try {
    await page.reload()
    await expect(page.getByText(/^La connexion ne fonctionne plus/)).toBeVisible()
    await expect(page.getByText('La chaîne YouTube est connectée.')).toBeHidden()
    await page.getByRole('button', { name: 'reconnecter' }).click()
    await expect(page.getByRole('alert')).toContainText(`La chaîne n'a pas pu être connectée\u00a0: This Google account's channel is @parkingdotradio (${channel})`)
    await expect(page).toHaveURL('/admin/configuration/youtube')
  } finally {
    await enterChannel(channel)
  }

  // Which leaves the login as it was, and it works again.
  await page.getByRole('link', { name: 'Configuration', exact: true }).click()
  await expect(connected).toBeVisible()
  await expect(page.getByText(/^La connexion ne fonctionne plus/)).toBeHidden()
  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('button', { name: 'déconnecter', exact: true }).click()
  await expect(page.getByText('Aucune chaîne connectée.')).toBeVisible()
})
