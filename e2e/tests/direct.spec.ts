import type { Page } from '@playwright/test'
import { test, expect, adminMenu, logIn } from './fixtures.ts'

// « En direct », with the stand-in for YouTube that the server uses (see "YouTube" in the README), whose lives the test
// schedules, starts and ends, after entering credentials for it on the Configuration page. The credentials and the
// stand-in's lives are the server's, which every test shares, so this only runs on desktop: the mobile project's would
// run alongside it. Other tests don't depend on them, e.g. the home page's video, which the browser doesn't load anyway
// (see `context` in fixtures.ts).

type Video = { id: string; title: string }

// Has the stand-in schedule, start or end a live, which the server has read once it responds, and gives its video.
async function standIn(page: Page, method: 'post' | 'delete', what: 'scheduled' | 'live'): Promise<Video | undefined> {
  const response = await page.request[method](`/api/youtube-stand-in/${what}`)
  expect(response.ok()).toBe(true)
  return ((await response.json()) as { video?: Video }).video
}

const watch = ({ id }: Video) => `https://www.youtube.com/watch?v=${id}`

test('« En direct » shows the live the server detects, and the scheduled ones, once the YouTube credentials are entered', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', "the YouTube credentials and the stand-in's lives are shared by every test")

  await logIn(page, { at: '/admin/configuration' })
  const form = page.locator('form').filter({ has: page.getByLabel('ID de la chaîne') })
  await form.getByLabel('ID de la chaîne').fill('UCvMw4qUIPPwkcZmBRRS0vNA')
  await form.getByLabel("Clé d'API").fill('AIza-e2e-stand-in-key')
  await form.getByRole('button', { name: 'vérifier' }).click()
  await expect(form.getByRole('status', { name: 'Identifiants acceptés par YouTube' })).toBeVisible()
  await form.getByRole('button', { name: 'enregistrer' }).click()
  await expect(form.getByRole('status', { name: 'Identifiants enregistrés' })).toBeVisible()

  // In case a live was left under way, e.g. by an earlier try of this test.
  await standIn(page, 'delete', 'live')
  await adminMenu(page).getByRole('link', { name: 'en direct' }).click()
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
