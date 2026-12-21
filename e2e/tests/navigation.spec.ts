import { test, expect, follow, menuButton, navLink, outOfView, scrollToPlayerBar, tabToNext } from './fixtures.ts'
import type { Locator, Page } from '@playwright/test'
import { centerOf, nextFrames, pressInPlace } from './drag.ts'

// The site's navigation: the bar at the top of every page, which phones get as a drawer, and unknown URLs.

// The pages the navigation bar links to, with what shows that each one is there: their heading, or what they embed. The
// home page comes last, since the tests start there. The merch link opens another site, so it isn't here.
//
// What the pages embed is blocked (see fixtures.ts), but the frame is still there.
const PAGES: { link: string; path: string; content: (page: Page) => Locator }[] = [
  { link: 'archives', path: '/archives', content: (page) => page.getByTitle('Parking Radio Archives') },
  { link: 'programmation', path: '/programmation', content: (page) => page.getByRole('heading', { name: 'Programmation' }) },
  { link: 'synth meetups', path: '/synth-meetups', content: (page) => page.getByRole('heading', { name: 'dates à venir' }) },
  { link: 'appliquer', path: '/appliquer', content: (page) => page.getByRole('heading', { name: 'Appliquer' }) },
  { link: 'contribuer', path: '/contribuer', content: (page) => page.getByTitle('Parking Radio Contribuer') },
  { link: 'parking.radio', path: '/', content: (page) => page.getByTitle('Parking Radio Discord') },
]

test('every page is reached from the navigation bar, without reloading the app', async ({ page, hasDrawer }) => {
  await page.goto('/')
  // Gone if the page reloads.
  await page.evaluate(() => Object.assign(window, { notReloaded: true }))

  for (const { link, path, content } of PAGES) {
    await follow(page, hasDrawer, link)
    await expect(page).toHaveURL(path)
    await expect(navLink(page, link)).toHaveAttribute('aria-current', 'page')
    await expect(content(page)).toBeVisible()
    if (hasDrawer) {
      await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false')
      await expect(navLink(page, link)).toBeHidden()
    }
  }

  expect(await page.evaluate(() => 'notReloaded' in window)).toBe(true)
})

test('the drawer closes with Escape wherever the focus is, without the page moving, and stays closed when going back', async ({ page, hasDrawer }) => {
  test.skip(!hasDrawer, 'there is no drawer on wide screens')
  await scrollDown(page, '/appliquer', page.getByRole('heading', { name: 'Appliquer' }))
  const menu = menuButton(page)
  const first = navLink(page, 'parking.radio')
  const scrolled = await page.evaluate(() => window.scrollY)
  // Opened with the mouse, from where the click leaves the focus, which is on the page in WebKit, then with the keyboard,
  // from the drawer's first link, which comes after the logo.
  for (const keyboard of [false, true]) {
    if (keyboard) await page.keyboard.press('Enter')
    else await pressInPlace(menu, { touch: false })
    await expect(menu).toHaveAttribute('aria-expanded', 'true')
    await expect(first).toBeVisible()
    if (keyboard) {
      for (let i = 0; i < 2; i++) await tabToNext(page)
      await expect(first).toBeFocused()
    }
    expect(await page.evaluate(() => window.scrollY)).toBe(scrolled)
    await page.keyboard.press('Escape')
    await expect(menu).toHaveAttribute('aria-expanded', 'false')
    await expect(first).toBeHidden()
    await expect(menu).toBeFocused()
    expect(await page.evaluate(() => window.scrollY)).toBe(scrolled)
  }

  await follow(page, hasDrawer, 'contribuer')
  await expect(page).toHaveURL('/contribuer')
  await page.goBack()
  await expect(page).toHaveURL('/appliquer')
  await expect(navLink(page, 'appliquer')).toHaveAttribute('aria-current', 'page')
  await expect(menu).toHaveAttribute('aria-expanded', 'false')
})

test('the drawer scrolls on its own when it is taller than the screen, and the page stays in place behind it', async ({ page, hasDrawer }) => {
  test.skip(hasDrawer, "WebKit's phones have no wheel: a narrow window has the same drawer")
  // So short that the navigation bar, and the drawer's button with it, would scroll away with the page.
  await page.setViewportSize({ width: 390, height: 200 })
  await page.goto('/appliquer')
  await expect(page.getByRole('heading', { name: 'Appliquer' })).toBeVisible()
  const menu = menuButton(page)
  await menu.click()
  await expect(navLink(page, 'parking.radio')).toBeInViewport()
  const before = (await menu.boundingBox())!

  // Over the drawer, further than it scrolls, then over the page.
  const drawer = page.locator('#nav-links')
  await page.mouse.move(100, 120)
  for (let i = 0; i < 2; i++) await page.mouse.wheel(0, 400)
  await expect.poll(() => drawer.evaluate((drawer) => drawer.scrollTop + drawer.clientHeight >= drawer.scrollHeight - 1)).toBe(true)
  expect(await drawer.evaluate((drawer) => drawer.scrollTop)).toBeGreaterThan(0)
  await expect(navLink(page, 'merch')).toBeInViewport({ ratio: 1 })
  await page.mouse.move(350, 120)
  await page.mouse.wheel(0, 400)
  // Once a few frames have been drawn, which is when the page would have scrolled. It scrolls again once it's closed.
  await nextFrames(page, 10)
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  // Opened again, it's at its top.
  for (const expanded of ['false', 'true', 'false']) {
    await menu.click()
    await expect(menu).toHaveAttribute('aria-expanded', expanded)
    if (expanded === 'true') await expect(navLink(page, 'parking.radio')).toBeInViewport({ ratio: 1 })
  }
  expect(await menu.boundingBox()).toEqual(before)
  await page.mouse.move(350, 120)
  await page.mouse.wheel(0, 400)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
})

// Scrolls `path` down further than the navigation bar is high. Its content is made long enough for that whatever it
// shows, and stays so on the pages that follow, since they're shown in the same place. Returns the bar's height.
async function scrollDown(page: Page, path: string, content: Locator) {
  await page.goto(path)
  await expect(content).toBeVisible()
  await page.locator('main').evaluate((main) => (main.style.minHeight = '3000px'))
  await page.evaluate(() => window.scrollTo(0, 300))
  const barHeight = (await page.locator('nav').boundingBox())!.height
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(barHeight)
  return barHeight
}

// Whether what's at the top of the screen is the navigation bar, rather than the page scrolled under it, or drawn over it.
const barOnTop = (page: Page) => page.evaluate(() => !!document.elementFromPoint(innerWidth / 2, 10)?.closest('nav'))

test('the navigation bar stays at the top of the screen, over the page, as it scrolls', async ({ page, hasDrawer }) => {
  await scrollDown(page, '/', page.getByTitle('Parking Radio Discord'))
  expect(await barOnTop(page)).toBe(true)

  // The drawer's backdrop still covers the whole screen, down to its bottom.
  if (hasDrawer) {
    await menuButton(page).click()
    await expect
      .poll(() => page.evaluate(() => document.elementFromPoint(innerWidth - 5, innerHeight - 5)?.className))
      .toBe('menu-backdrop')
  }
})

test('nothing on the page is drawn over the navigation bar, whatever its z-index', async ({ page }) => {
  await page.goto('/synth-meetups')
  await expect(page.getByRole('heading', { name: 'dates à venir' })).toBeVisible()
  await page.locator('main').evaluate((main) => {
    const overlay = document.createElement('div')
    overlay.style.cssText = 'position: fixed; inset: 0; z-index: 2147483647'
    main.append(overlay)
  })
  expect(await barOnTop(page)).toBe(true)
})

test('the navigation bar scrolls away on very short screens', async ({ page }) => {
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 400 })
  await scrollDown(page, '/', page.getByTitle('Parking Radio Discord'))
  expect(await barOnTop(page)).toBe(false)
})

test("what gets the focus behind the player's bar is scrolled above it, but the bar's own controls don't scroll the page", async ({ page }) => {
  await page.goto('/appliquer')
  const send = page.getByRole('button', { name: 'envoyer ma candidature' })
  await expect(send).toBeVisible()
  const bar = page.locator('.player')
  await scrollToPlayerBar(send, 60)
  expect(await outOfView(send)).toBeGreaterThan(1)
  await send.focus()
  await expect.poll(() => outOfView(send)).toBeLessThan(1)

  // From the footer, right before the bar, whose first controls are its play button and the speaker, with the page where
  // it could scroll either way.
  await expect(bar.locator('.player-play')).toBeEnabled()
  await page.getByRole('contentinfo').getByRole('link', { name: 'confidentialité' }).evaluate((link) => link.focus({ preventScroll: true }))
  await page.evaluate(() => window.scrollTo(0, 400))
  const scrolled = await page.evaluate(() => window.scrollY)
  expect(scrolled).toBe(400)
  for (const control of ['.player-play', '.volume-button']) {
    await tabToNext(page)
    await expect(bar.locator(control)).toBeFocused()
    expect(await page.evaluate(() => window.scrollY)).toBe(scrolled)
  }
})

test('another page opens at its top', async ({ page, hasDrawer }) => {
  const barHeight = await scrollDown(page, '/', page.getByTitle('Parking Radio Discord'))

  await follow(page, hasDrawer, 'archives')
  await expect(page).toHaveURL('/archives')
  // It could have stayed scrolled down.
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeGreaterThan(barHeight)
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
})

test('pages are reached by their URL too', async ({ page }) => {
  for (const { link, path, content } of PAGES) {
    await page.goto(path)
    await expect(navLink(page, link)).toHaveAttribute('aria-current', 'page')
    await expect(content(page)).toBeVisible()
  }
})

// The stack doesn't say which environment the server is, so it's development (see `GET /api/config` in
// docs/design/server/README.md).
test('the navigation bar and the title say which environment this is', async ({ page }) => {
  await page.goto('/archives')
  const stamp = page.locator('nav').getByText('DEV', { exact: true })
  await expect(stamp).toBeVisible()
  await expect(page).toHaveTitle('[DEV] parking.radio')

  // Clicking it is clicking the logo, which it's over: near its top left corner, which is well inside the logo.
  const box = (await stamp.boundingBox())!
  await page.mouse.click(box.x + 3, box.y + 2)
  await expect(page).toHaveURL('/')
})

test('unknown URLs show that there is no such page', async ({ page }) => {
  for (const path of ['/nope', '/archives/nope']) {
    await page.goto(path)
    await expect(page.getByRole('heading', { name: 'Page introuvable' })).toBeVisible()
  }
  // Under /admin, only once logged in, like the pages a team member's role isn't for.
  await page.goto('/admin/nope')
  await expect(page.getByRole('button', { name: 'se connecter' })).toBeVisible()
})

// The footer, under every page: a long page, whose content doesn't load after it shows, and a page that fills the screen
// with what it embeds.
test('every page links to the privacy policy at its bottom, above the player’s bar', async ({ page }) => {
  for (const { path, content } of [
    { path: '/appliquer', content: page.getByRole('heading', { name: 'Appliquer' }) },
    { path: '/archives', content: page.getByTitle('Parking Radio Archives') },
  ]) {
    await page.goto(path)
    await expect(content).toBeVisible()
    // Gone if the page reloads.
    await page.evaluate(() => Object.assign(window, { notReloaded: true }))

    // Focused from the keyboard, it's scrolled into view clear of the player's bar, so that clicking where it is clicks it.
    const link = page.getByRole('contentinfo').getByRole('link', { name: 'confidentialité' })
    await link.focus()
    expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.textContent, await centerOf(link))).toBe('confidentialité')
    await link.click()

    await expect(page).toHaveURL('/confidentialite')
    await expect(page.getByRole('heading', { level: 1, name: 'Politique de confidentialité' })).toBeVisible()
    await expect(link).toHaveAttribute('aria-current', 'page')
    expect(await page.evaluate(() => 'notReloaded' in window)).toBe(true)
  }
})
