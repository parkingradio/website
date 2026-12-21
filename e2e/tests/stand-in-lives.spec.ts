import type { Page } from '@playwright/test'
import { test, expect, logIn, openAdminMenu } from './fixtures.ts'

// The lives of the stand-in for YouTube that the server uses (see "YouTube" in the README), which these tests schedule,
// start and end, after entering credentials for it on the Configuration page: « En direct » shows them, and the site
// plays them. The credentials and the stand-in's lives are the server's, and a live is on the radio, which every page
// would show, so these tests run one after the other, on desktop only, once every other test has run (see the `lives`
// project in playwright.config.ts).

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
