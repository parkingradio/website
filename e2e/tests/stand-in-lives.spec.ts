import type { Page } from '@playwright/test'
import { test, expect, admin, logIn, openAdminMenu, radioPlayer } from './fixtures.ts'

// The lives of the stand-in for YouTube that the server uses (see "YouTube" in the README), which these tests schedule,
// start and end, once the channel is connected on the Configuration page: « En direct » shows them, and the site plays
// them. The channel's login and the stand-in's lives are the server's, and a live is on the radio, which every page would
// show, so these tests run one after the other, on desktop only, once every other test has run (see the `lives` project in
// playwright.config.ts).

test.describe.configure({ mode: 'serial' })

type Video = { id: string; title: string }

// Has the stand-in schedule, start or end a live, which the server has read once it responds, and gives its video.
async function standIn(page: Page, method: 'post' | 'delete', what: 'scheduled' | 'live'): Promise<Video | undefined> {
  const response = await page.request[method](`/api/youtube-stand-in/${what}`)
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
  await expect(page.locator('iframe')).toHaveCount(0)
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
