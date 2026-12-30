import { test, expect, follow, menuButton, navLink, outOfView, scrollToPlayerBar, tabToNext, withFeature } from './fixtures.ts'
import type { Locator, Page } from '@playwright/test'
import { centerOf, nextFrames, pressInPlace } from './drag.ts'

// The site's navigation: the bar at the top of every page, whose links phones get in the drawer, whichever the bar's,
// and unknown URLs.

// The pages both navigation bars link to, with what shows that each one is there: their heading, or what they embed. The
// home page comes last, since the tests start there. The merch link opens another site, so it isn't here.
//
// What the pages embed from other sites is blocked (see fixtures.ts), but the frame is still there.
const PAGES: { link: string; path: string; content: (page: Page) => Locator }[] = [
  { link: 'archives', path: '/archives', content: (page) => page.getByTitle('Parking Radio Archives') },
  { link: 'programmation', path: '/programmation', content: (page) => page.getByRole('heading', { name: 'Programmation' }) },
  { link: 'synth meetups', path: '/synth-meetups', content: (page) => page.getByRole('heading', { name: 'dates à venir' }) },
  { link: 'appliquer', path: '/appliquer', content: (page) => page.getByRole('heading', { name: 'Appliquer' }) },
  { link: 'contribuer', path: '/contribuer', content: (page) => page.getByTitle('Parking Radio Contribuer') },
  { link: 'parking.radio', path: '/', content: (page) => page.getByTitle('Parking Radio Discord') },
]

// Only the new bar links to it.
const A_PROPOS: (typeof PAGES)[number] = {
  link: 'à propos',
  path: '/a-propos',
  content: (page) => page.getByRole('heading', { name: 'À propos' }),
}

// The two navigation bars: the new one, while the `nouveau-menu` flag is on, and the legacy one, while it's off (see
// docs/design/client/navigation-bar-legacy.md). The tests about the bar check both, and the others the legacy one.
const BARS = [
  { bar: 'the new bar', flag: true },
  { bar: 'the legacy bar', flag: false },
]

for (const { bar, flag } of BARS) {
  test.describe(`with ${bar}`, () => {
    if (flag) test.beforeEach(({ page }) => withFeature(page, 'nouveau-menu'))

    test('every page is reached from the navigation bar, without reloading the app', async ({ page, hasDrawer }) => {
      await page.goto('/')
      // Gone if the page reloads.
      await page.evaluate(() => Object.assign(window, { notReloaded: true }))

      for (const { link, path, content } of flag ? [A_PROPOS, ...PAGES] : PAGES) {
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
      // Opened with the mouse, from where the click leaves the focus, which is on the page in WebKit, then with the
      // keyboard, from the drawer's first link, which comes right after the button in the new bar, and after the logo in
      // the legacy one.
      for (const keyboard of [false, true]) {
        if (keyboard) await page.keyboard.press('Enter')
        else await pressInPlace(menu, { touch: false })
        await expect(menu).toHaveAttribute('aria-expanded', 'true')
        await expect(first).toBeVisible()
        if (keyboard) {
          for (let i = 0; i < (flag ? 1 : 2); i++) await tabToNext(page)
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
      // The new bar's row stays whole over its menu, at the top of the screen, even with the bar partly scrolled away.
      const scrolled = flag ? 20 : 0
      await page.evaluate((top) => window.scrollTo(0, top), scrolled)
      // Where it is, without the page scrolling to bring it whole into view.
      await pressInPlace(menu, { touch: false })
      await expect(navLink(page, 'parking.radio')).toBeInViewport()
      if (flag) {
        await expect.poll(async () => (await page.locator('nav').first().boundingBox())!.y).toBe(0)
        await expect(menu).toBeInViewport({ ratio: 1 })
      }
      const before = (await menu.boundingBox())!

      // Over the drawer, further than it scrolls, then over the page, or with the new bar, over the menu, which covers it.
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
      expect(await page.evaluate(() => window.scrollY)).toBe(scrolled)
      // Opened again, it's at its top.
      for (const expanded of ['false', 'true', 'false']) {
        await menu.click()
        await expect(menu).toHaveAttribute('aria-expanded', expanded)
        if (expanded === 'true') await expect(navLink(page, 'parking.radio')).toBeInViewport({ ratio: 1 })
      }
      if (!flag) expect(await menu.boundingBox()).toEqual(before)
      await page.mouse.move(350, 120)
      await page.mouse.wheel(0, 400)
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scrolled)
    })

    test('the navigation bar stays at the top of the screen, over the page, as it scrolls', async ({ page, hasDrawer }) => {
      await scrollDown(page, '/', page.getByTitle('Parking Radio Discord'))
      expect(await barOnTop(page)).toBe(true)

      // The drawer's backdrop, or the new bar's menu, still covers the whole screen, down to its bottom.
      if (hasDrawer) {
        await menuButton(page).click()
        await expect
          .poll(() => page.evaluate(() => document.elementFromPoint(innerWidth - 5, innerHeight - 5)?.closest('.menu-backdrop, #nav-links')?.className))
          .toBe(flag ? 'nav-links' : 'menu-backdrop')
      }
    })

    test('nothing on the page is drawn over the navigation bar, whatever its z-index', async ({ page }) => {
      await page.goto('/synth-meetups')
      await expect(page.getByRole('heading', { name: 'dates à venir' })).toBeVisible()
      // It only shows once the app has read its configuration, which the page doesn't wait for.
      await expect(page.locator('nav')).toBeVisible()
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

    // The stack doesn't say which environment the server is, so it's development (see `GET /api/config` in
    // docs/design/server/README.md).
    test('the navigation bar and the title say which environment this is', async ({ page }) => {
      await page.goto('/archives')
      const stamp = page.locator('nav').getByText('DEV', { exact: true })
      await expect(stamp).toBeVisible()
      await expect(page).toHaveTitle('[DEV] parking.radio')

      // The legacy bar's is over the logo: clicking it is clicking the logo, near its top left corner, which is well
      // inside it.
      if (flag) return
      const box = (await stamp.boundingBox())!
      await page.mouse.click(box.x + 3, box.y + 2)
      await expect(page).toHaveURL('/')
    })
  })
}

// The new bar's own (see "Navigation bar" in docs/design/client/architecture.md).
test.describe('with the new bar', () => {
  test.beforeEach(({ page }) => withFeature(page, 'nouveau-menu'))

  test('on computers, the bar is a single row, the P on the left and the links centred, the current one white on black', async ({ page, hasDrawer }) => {
    test.skip(hasDrawer, 'phones have the full-screen menu')
    // Down to the narrowest screens that have the links in the bar.
    for (const width of [1280, 901]) {
      await page.setViewportSize({ width, height: 700 })
      await page.goto('/archives')
      const bar = page.locator('nav').first()
      const links = page.locator('#nav-links')
      await expect(navLink(page, 'archives')).toBeVisible()
      await expect(menuButton(page)).toBeHidden()
      const barBox = (await bar.boundingBox())!
      const linksBox = (await links.boundingBox())!
      expect(barBox.height).toBe(55)
      expect(await bar.evaluate((bar) => getComputedStyle(bar).borderBottomColor)).toBe('rgb(0, 0, 0)')
      expect(Math.abs(linksBox.x + linksBox.width / 2 - (barBox.x + barBox.width / 2))).toBeLessThanOrEqual(1)
      // On a single line.
      const tops = await links.getByRole('link').evaluateAll((links) => links.map((link) => link.getBoundingClientRect().top))
      expect(new Set(tops).size).toBe(1)
      expect(tops).toHaveLength(8)
      const logo = (await bar.getByRole('link', { name: 'parking.radio' }).first().boundingBox())!
      expect(logo.x + logo.width).toBeLessThan(linksBox.x)
      const colors = (name: string) =>
        navLink(page, name).evaluate((link) => [getComputedStyle(link).backgroundColor, getComputedStyle(link).color])
      expect(await colors('archives')).toEqual(['rgb(0, 0, 0)', 'rgb(249, 249, 249)'])
      expect((await colors('appliquer'))[0]).toBe('rgba(0, 0, 0, 0)')
    }
  })

  test('on phones, the menu covers the whole screen, numbered, white on black, and the keyboard stays in it', async ({ page, hasDrawer }) => {
    test.skip(!hasDrawer, 'computers have the links in the bar')
    await page.goto('/appliquer')
    await expect(page.getByRole('heading', { name: 'Appliquer' })).toBeVisible()
    const menu = menuButton(page)
    await expect(menu).toHaveText('menu')
    await menu.click()
    await expect(menu).toHaveAccessibleName('fermer')
    const drawer = page.locator('#nav-links')
    await expect(drawer).toBeVisible()
    const screen = page.viewportSize()!
    // Once it has slid in.
    const box = async () => {
      const { x, y, width, height } = (await drawer.boundingBox())!
      return [x, y, width, height].map(Math.round)
    }
    await expect.poll(box).toEqual([0, 0, screen.width, screen.height])
    // Over the player's bar too.
    expect(await page.evaluate(() => !!document.elementFromPoint(innerWidth / 2, innerHeight - 10)?.closest('#nav-links'))).toBe(true)
    expect(await drawer.evaluate((drawer) => getComputedStyle(drawer).backgroundColor)).toBe('rgb(0, 0, 0)')
    // The links, numbered, one under the other, the current page's name black on white.
    const links = drawer.getByRole('link')
    await expect(links).toHaveText(['01parking.radio', '02programmation', '03archives', '04synth meetups', '05appliquer', '06contribuer', '07à propos', '08merch↗\ufe0e'])
    const tops = await links.evaluateAll((links) => links.map((link) => link.getBoundingClientRect().top))
    expect(tops).toEqual([...tops].sort((a, b) => a - b))
    expect(await navLink(page, 'appliquer').locator('.nav-name').evaluate((name) => getComputedStyle(name).backgroundColor)).toBe('rgb(249, 249, 249)')

    // From the button, the keyboard goes through the menu, and never to what it covers.
    await menu.focus()
    for (let i = 0; i < 10; i++) {
      await tabToNext(page)
      expect(await page.evaluate(() => !document.activeElement?.closest('.layout-content'))).toBe(true)
    }
    await menu.focus()
    await tabToNext(page)
    await expect(navLink(page, 'parking.radio')).toBeFocused()

    // The environment's stamp stays over the menu, next to « parking.radio ».
    const stamp = page.locator('.navbar').getByText('DEV', { exact: true })
    expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.navbar-logo'), await centerOf(stamp))).toBe(true)
    await expect(stamp).toBeInViewport({ ratio: 1 })

    await menu.click()
    await expect(menu).toHaveText('menu')
    await expect(drawer).toBeHidden()
  })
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
