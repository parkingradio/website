import type { Page } from '@playwright/test'
import { centerOf, dragBy, nextFrames } from './drag.ts'
import { test, expect, artistOf, boxOf, expectFades, expectFadesAsItScrolls, FILMED_SET, FILMED_VIDEO, floatingPicture, follow, GUTTER, hasFades, isOnAirRequest, isRotationRequest, menuButton, NARROW, own, radioPlayer, scrollsSideways, setPlayer, setVideo, standInMedia, tabToNext, videoPlays, wholeItems, withFeature } from './fixtures.ts'
import type { Schemas } from './fixtures.ts'

// The home page (see docs/design/client/home.md), and the radio's picture in it, through the stand-in for YouTube's
// IFrame Player API (see `stubYouTube` in fixtures.ts). How the radio goes from being heard from its stream to being
// heard from the video, and back, is tested by the client's own tests (client/src/player/player.test.tsx and
// client/src/video/youtube-picture.test.ts): these check that it works in a browser, once, and that it's laid out as it
// should, which they can't check.


// FILMED_SET is on air, rather than the rotation's set, which other tests change: it started a minute before NOW.
const NOW = new Date('2026-11-29T20:00:00Z')
const VIDEO = FILMED_VIDEO
const SET = FILMED_SET

// Whether the player's stream plays.
const streamPlays = (page: Page) => () =>
  page.evaluate(() => {
    const audio = (window as unknown as { audios: HTMLAudioElement[] }).audios.at(-1)
    return !!audio && audio.src !== '' && !audio.paused
  })

// Has SET on air, which the browser plays as `standInMedia` has it.
async function filmedOnAir(page: Page) {
  await page.clock.setFixedTime(NOW)
  await page.addInitScript(standInMedia)
  await page.route(isOnAirRequest, (route) =>
    route.fulfill({ json: { ok: true, current: { set: SET, startedAt: new Date(NOW.getTime() - 60 * 1000).toISOString(), durationMs: 60 * 60 * 1000 }, upcoming: [] } }),
  )
  await page.route(`/api/sets/${SET.id}/stream`, (route) =>
    route.fulfill({ json: { ok: true, url: 'https://cdn.test/aurore.m3u8', format: 'aac', expiresAt: new Date(NOW.getTime() + 60 * 60 * 1000).toISOString() } }),
  )
}

// Turns the picture on, from the home page, until its video plays.
async function pictureOn(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: "voir l'image" }).click()
  await expect(radioPlayer(page)).toHaveAttribute('data-calls', /, play$/)
  await videoPlays(radioPlayer(page))
}

// Has the page hidden, as when the phone locks, or shown again.
async function setHidden(page: Page, hidden: boolean) {
  await page.evaluate((hidden) => {
    Object.defineProperty(document, 'hidden', { value: hidden, configurable: true })
    Object.defineProperty(document, 'visibilityState', { value: hidden ? 'hidden' : 'visible', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
}

// Checks that YouTube's player is laid over the home page's box, once it has followed it, and nothing floats.
async function expectDocked(page: Page) {
  await expect(floatingPicture(page)).toHaveCount(0)
  await expect(page.locator('.picture.docked')).toHaveCount(1)
  const box = await boxOf(page.locator('.youtube-player'))
  await expect.poll(() => boxOf(radioPlayer(page))).toEqual(box)
}

// Checks that YouTube's player is laid over the home page's box before the cover is clicked, at least 200 px by 200 px,
// which YouTube's players have to be to play, but unseen, and that the click reaches the cover, under it.
async function expectReadyUnderTheCover(page: Page) {
  await filmedOnAir(page)
  await page.goto('/')
  const cover = page.getByRole('button', { name: "voir l'image" })
  const picture = radioPlayer(page)
  await expect(cover).toBeVisible()
  await expect(picture).toHaveAttribute('data-calls', `cue ${VIDEO} at 64.5`)
  await expectDocked(page)
  await expect(picture).toBeHidden()
  const { width, height } = await boxOf(picture)
  expect(width).toBeGreaterThanOrEqual(200)
  expect(height).toBeGreaterThanOrEqual(200)
  await cover.click()
  await expect(picture).toBeVisible()
  await expect(picture).toHaveAttribute('data-calls', `cue ${VIDEO} at 64.5, seek 64.5, play`)
}

// How high the bars are.
async function bars(page: Page) {
  return { navbar: (await boxOf(page.locator('.navbar'))).height, player: (await boxOf(page.getByRole('region', { name: 'lecteur' }))).height }
}

// The home page's two versions: the new one, which the tests see, and the legacy page, while the `nouvel-accueil` flag
// is off (see docs/design/client/home-legacy.md), each with what's above the radio's picture, which shows while what's
// on air is read. These tests check both, and the others only the new page.
const VERSIONS = [
  { version: 'the new page', above: '.band', flag: true },
  { version: 'the legacy page', above: '.rotation-banner', flag: false },
]

for (const { version, above, flag } of VERSIONS) {
  test.describe(`on ${version}`, () => {
    if (flag) test.beforeEach(({ page }) => withFeature(page, 'nouvel-accueil'))

    test('YouTube’s player waits under the cover, unseen, with the video cued, for a click on the cover', async ({ page }) => {
      await expectReadyUnderTheCover(page)
    })

    test('the picture floats at the bottom right, above the player’s bar, from page to page, and back in its box on the home page, without loading again', async ({ page, hasDrawer }) => {
      await filmedOnAir(page)
      await pictureOn(page)
      const picture = radioPlayer(page)
      await expect(picture).toHaveAttribute('data-loads', '1')
      await expectDocked(page)
      const screen = page.viewportSize()!

      await follow(page, hasDrawer, 'contribuer')
      const floating = floatingPicture(page)
      await expect(floating).toBeVisible()
      const box = await boxOf(floating)
      const { navbar, player } = await bars(page)
      expect(box.right).toBe(screen.width - GUTTER)
      expect(box.bottom).toBe(screen.height - player - GUTTER)
      expect((await boxOf(picture)).width).toBe(356)
      expect((await boxOf(picture)).height).toBe(200)
      // The bar is above the video.
      expect((await boxOf(picture)).bottom).toBe(box.bottom)

      await follow(page, hasDrawer, 'archives')
      await expect(floating).toBeVisible()
      await follow(page, hasDrawer, 'parking.radio')
      await expectDocked(page)

      // It floats while less than half of the box is on screen, between the bars, and goes back in it once more than
      // half of it is. The page is made taller, so that it can scroll that far.
      await page.evaluate(() => document.querySelector('.home')!.append(Object.assign(document.createElement('div'), { style: 'height: 3000px' })))
      const home = await boxOf(page.locator('.youtube-player'))
      await page.evaluate((y) => window.scrollTo(0, y), home.bottom - navbar - home.height * 0.4)
      await expect(floating).toBeVisible()
      await page.evaluate((y) => window.scrollTo(0, y), home.bottom - navbar - home.height * 0.6)
      await expectDocked(page)
      await page.evaluate(() => window.scrollTo(0, 0))
      await expectDocked(page)

      await expect(picture).toHaveAttribute('data-loads', '1')
      expect(await streamPlays(page)()).toBe(false)
    })

    test('the picture stays over the home page’s box when the box moves, e.g. once what’s above it goes away', async ({ page, hasDrawer }) => {
      await filmedOnAir(page)
      await pictureOn(page)
      await follow(page, hasDrawer, 'contribuer')

      // Back home, what's above the box shows while what's on air is read for it, then goes away when it can't be,
      // which moves the box up. On phones, the page is shorter than the screen, so nothing else changes size.
      let fail = () => {}
      const failed = new Promise<void>((resolve) => (fail = resolve))
      await page.route(isRotationRequest, async (route) => {
        await failed
        await route.fulfill({ status: 500, json: { ok: false, error: 'Boom' } })
      })
      await follow(page, hasDrawer, 'parking.radio')
      await expect(page.locator(above)).toBeVisible()
      await expectDocked(page)
      fail()
      await expect(page.locator(above)).toHaveCount(0)
      await expectDocked(page)
    })
  })
}

// With the new navigation bar (see "Navigation bar" in docs/design/client/architecture.md), which the tests above don't
// see, on each version of the page: the page starts right under it, the floating picture stays clear of it, and on
// phones, its menu covers the picture while it's open, which is checked once.
for (const { version, flag } of VERSIONS) {
  test(`with the new navigation bar, on ${version}, the page is under it and the floating picture stays clear of it, or under its menu`, async ({ page, hasDrawer, hasTouch }) => {
    await withFeature(page, 'nouveau-menu', ...(flag ? (['nouvel-accueil'] as const) : []))
    await filmedOnAir(page)
    await pictureOn(page)
    await expect(page.locator('.navbar-new')).toBeAttached()
    const { navbar } = await bars(page)
    expect(navbar).toBe(55)
    // Where it is in the page, which clicking the cover can have scrolled.
    expect(await page.getByRole('main').evaluate((main) => Math.round(main.getBoundingClientRect().top + scrollY))).toBe(navbar)

    await follow(page, hasDrawer, 'contribuer')
    const floating = floatingPicture(page)
    await expect(floating).toBeVisible()
    // Up, as far as it goes, with the pointer at the screen's top.
    const grip = await boxOf(floating.locator('.picture-bar'))
    const from = { x: grip.left + 12, y: grip.top + grip.height / 2 }
    await dragBy(page, from, { x: 0, y: 1 - from.y }, { touch: hasTouch })
    expect((await boxOf(floating)).top).toBe(navbar + GUTTER)

    if (!hasDrawer || !flag) return
    const center = await centerOf(radioPlayer(page))
    const shownAt = () => page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('#nav-links, .picture')?.className, center)
    await menuButton(page).click()
    await expect.poll(shownAt).toBe('nav-links')
    await menuButton(page).click()
    await expect.poll(shownAt).toMatch(/\bpicture\b/)
  })
}

test.describe('the new page', () => {
  test.beforeEach(({ page }) => withFeature(page, 'nouvel-accueil'))

  test('the radio’s picture shows the cover of the set on air, if it has one', async ({ page }) => {
    // What the page itself was told, since the set on air moves along with time, and other tests change it.
    const answered = page.waitForResponse((response) => isOnAirRequest(response.url()))
    await page.goto('/')
    const { current }: Schemas['OnAirNow'] = await (await answered).json()
    // The sets of the rotation all have a video, but only those whose thumbnail the stand-in for YouTube has, the real
    // ones, have a cover, which Onde Commune's, made up, don't.
    const { cover } = current!.set
    await expect(page.getByRole('button', { name: "voir l'image" })).toBeVisible()
    const image = page.locator('.youtube-cover img')
    await (cover ? expect(image).toHaveAttribute('src', cover) : expect(image).toHaveCount(0))
  })

  test('the radio is heard from the picture’s video, where the radio is, started by a click on the cover, until « × » stops it', async ({ page, hasDrawer }) => {
    await filmedOnAir(page)
    await page.goto('/')
    const picture = radioPlayer(page)
    // A minute in, plus 4.5 seconds, as a stream, from YouTube's player without its cookies.
    await expect(picture).toHaveAttribute('data-calls', `cue ${VIDEO} at 64.5`)
    await expect(picture).toHaveAttribute('data-host', 'https://www.youtube-nocookie.com')
    expect(JSON.parse((await picture.getAttribute('data-player-vars'))!)).toMatchObject({ controls: 0, disablekb: 1, fs: 0, playsinline: 1 })

    // The click puts the video where the radio is and plays it, at the radio's volume, and the stream doesn't play.
    await page.getByRole('button', { name: "voir l'image" }).click()
    await expect(picture).toHaveAttribute('data-calls', `cue ${VIDEO} at 64.5, seek 64.5, play`)
    await expect(picture).toHaveAttribute('data-volume', '100')
    const bar = page.getByRole('region', { name: 'lecteur' })
    await expect(bar.getByRole('button', { name: 'pause' })).toBeVisible()
    await videoPlays(radioPlayer(page))
    await expectDocked(page)
    expect(await streamPlays(page)()).toBe(false)

    // It floats on other pages, as it was, until its « × » stops the radio.
    await follow(page, hasDrawer, 'contribuer')
    await expect(floatingPicture(page)).toBeVisible()
    await floatingPicture(page).getByRole('button', { name: 'arrêter la radio' }).click()
    await expect(floatingPicture(page)).toHaveCount(0)
    await expect(bar.getByRole('button', { name: 'écouter la radio' })).toBeVisible()
    await expect(picture).toHaveAttribute('data-calls', `cue ${VIDEO} at 64.5, seek 64.5, play, cue ${VIDEO} at 64.5`)
    await expect(picture).toHaveAttribute('data-loads', '1')

    // Played again, it's heard from its stream.
    await bar.getByRole('button', { name: 'écouter la radio' }).click()
    await expect.poll(streamPlays(page)).toBe(true)
    await expect(floatingPicture(page)).toHaveCount(0)
    await follow(page, hasDrawer, 'parking.radio')
    await expect(page.getByRole('button', { name: "voir l'image" })).toBeVisible()
  })

  test('the radio goes on from its stream once the page is hidden, and the video can be started again once it’s shown', async ({ page }) => {
    await filmedOnAir(page)
    await pictureOn(page)
    await setHidden(page, true)
    await expect.poll(streamPlays(page)).toBe(true)
    // YouTube's player is destroyed once the stream plays, and made again once the page is shown, and nothing plays but
    // the stream.
    await expect(radioPlayer(page)).toHaveCount(0)
    await setHidden(page, false)
    await expect(radioPlayer(page)).toHaveAttribute('data-calls', `cue ${VIDEO} at 64.5`)
    await expect(page.getByRole('button', { name: "voir l'image" })).toBeVisible()
    expect(await streamPlays(page)()).toBe(true)
    await expect(page.getByRole('region', { name: 'lecteur' }).getByRole('button', { name: 'pause' })).toBeVisible()
  })

  test('the floating picture is dragged by its bar anywhere clear of the bars, and is put back where it was left', async ({ page, hasDrawer, hasTouch }) => {
    await filmedOnAir(page)
    await pictureOn(page)
    await follow(page, hasDrawer, 'contribuer')
    const floating = floatingPicture(page)
    const bar = floating.locator('.picture-bar')
    const { navbar, player } = await bars(page)
    const grip = async () => {
      const box = await boxOf(bar)
      return { x: box.left + 12, y: box.top + box.height / 2 }
    }

    // Up and left, as far as it goes, with the pointer at the screen's corner: clear of its edges and of the navigation
    // bar. Chrome drops the moves of a finger off the screen.
    const screen = page.viewportSize()!
    let from = await grip()
    await dragBy(page, from, { x: 1 - from.x, y: 1 - from.y }, { touch: hasTouch })
    expect(await boxOf(floating)).toMatchObject({ left: GUTTER, top: navbar + GUTTER })

    // Down, in one move that takes the pointer over YouTube's player, where it was, which doesn't take the move.
    await dragBy(page, await grip(), { x: 0, y: 100 }, { touch: hasTouch })
    expect(await boxOf(floating)).toMatchObject({ left: GUTTER, top: navbar + GUTTER + 100 })
    await expect(radioPlayer(page)).toHaveAttribute('data-loads', '1')

    // Down, as far as it goes: clear of the player's bar.
    from = await grip()
    await dragBy(page, from, { x: 0, y: screen.height - 1 - from.y }, { touch: hasTouch })
    expect((await boxOf(floating)).bottom).toBe(screen.height - player - GUTTER)
    await dragBy(page, await grip(), { x: 0, y: -100 }, { touch: hasTouch })
    const left = await boxOf(floating)

    // The browser remembers where it was put.
    await page.reload()
    await pictureOn(page)
    await follow(page, hasDrawer, 'contribuer')
    expect(await boxOf(floating)).toEqual(left)
  })

  test.describe('on a narrow screen', () => {
    test.use({ viewport: NARROW })

    test('YouTube’s player waits under the cover, unseen, with the video cued, for a click on the cover', async ({ page }) => {
      await expectReadyUnderTheCover(page)
    })

    test('the floating picture is as wide as the screen leaves room for, 8 px from its edges, and 200 px high', async ({ page }) => {
      await filmedOnAir(page)
      await pictureOn(page)
      // The navigation links are in the drawer on narrow screens, whichever the bar's.
      await follow(page, true, 'contribuer')
      await expect(floatingPicture(page)).toBeVisible()
      expect(await boxOf(radioPlayer(page))).toMatchObject({ left: GUTTER, width: NARROW.width - 2 * GUTTER, height: 200 })
    })
  })

  test('the band lists the artists of the rotation from the set on air, once per set, apart, edge to edge under the navigation bar', async ({ page }) => {
    // What the page itself was told, since the set on air moves along with time, and other tests change it.
    const answered = page.waitForResponse((response) => isRotationRequest(response.url()))
    await page.goto('/')
    const { current, upcoming }: Schemas['OnAirNow'] = await (await answered).json()
    const band = page.locator('.band')
    // Their copy, which follows them so that they loop, is hidden from screen readers.
    const names = band.getByRole('list', { name: 'rotation' }).getByRole('listitem')
    await expect(names).toHaveText([current!, ...upcoming].map(({ set }) => artistOf(set)))
    // Apart: there's room between the end of a name and the next one.
    const nameEnd = await names.nth(0).evaluate((name) => {
      const text = document.createRange()
      text.selectNodeContents(name)
      return text.getBoundingClientRect().right
    })
    expect((await names.nth(1).boundingBox())!.x - nameEnd).toBeGreaterThan(16)
    expect(await boxOf(band)).toMatchObject({ left: 0, top: (await boxOf(page.locator('.navbar'))).bottom, width: page.viewportSize()!.width })
  })

  test('the band goes away off air, and the picture is right under the navigation bar, or its margin', async ({ page, isMobile }) => {
    await page.route(isRotationRequest, (route) => route.fulfill({ json: { ok: true, current: null, upcoming: [] } }))
    await page.goto('/')
    await expect(page.locator('.youtube-player')).toBeVisible()
    await expect(page.locator('.band')).toHaveCount(0)
    // From edge to edge on phones, and within the page's margins on wider screens.
    const navbar = (await boxOf(page.locator('.navbar'))).bottom
    const top = (await boxOf(page.locator('.youtube-player'))).top
    if (isMobile) expect(top).toBe(navbar)
    else expect(top).toBeGreaterThan(navbar)
  })

  test('the picture and the chat are side by side, as high as each other, the picture at most 60 % of the screen’s height', async ({ page, isMobile }) => {
    test.skip(isMobile, 'phones have the chat under the picture, which the next test checks')
    await page.setViewportSize({ width: 1280, height: 720 })
    await page.goto('/')
    const picture = page.locator('.youtube-player')
    const chat = page.getByRole('complementary', { name: 'chat Discord' })
    await expect(chat.getByTitle('Parking Radio Discord')).toBeVisible()

    // At 1280 × 720, the picture is 60 % of the screen's height, and the chat takes the rest, more than its minimum.
    const screen = page.viewportSize()!
    let [box, beside] = [await boxOf(picture), await boxOf(chat)]
    expect(Math.abs(box.height - 0.6 * screen.height)).toBeLessThanOrEqual(1)
    expect(Math.abs(box.width - (box.height * 16) / 9)).toBeLessThanOrEqual(1)
    expect(beside).toMatchObject({ top: box.top, height: box.height })
    expect(beside.left).toBeGreaterThan(box.right)
    expect(beside.width).toBeGreaterThan(Math.max(320, 0.3 * (beside.right - box.left)))

    // At 1000 × 800, the chat takes its minimum, 320 px, and the picture the rest.
    await page.setViewportSize({ width: 1000, height: 800 })
    await expect.poll(async () => (await boxOf(chat)).width).toBe(320)
    ;[box, beside] = [await boxOf(picture), await boxOf(chat)]
    expect(Math.abs(box.height - (box.width * 9) / 16)).toBeLessThanOrEqual(1)
    expect(beside).toMatchObject({ top: box.top, height: box.height })
  })

  test('on narrow screens, like phones and tablets held upright, the picture is from edge to edge under the band, and the chat under it, 16:11', async ({ page, isMobile }) => {
    // An iPad held upright, on computers' projects.
    if (!isMobile) await page.setViewportSize({ width: 820, height: 1180 })
    await page.goto('/')
    const band = page.locator('.band')
    await expect(band.getByRole('list', { name: 'rotation' }).getByRole('listitem').first()).toBeVisible()
    const width = page.viewportSize()!.width
    const box = await boxOf(page.locator('.youtube-player'))
    expect(box).toMatchObject({ left: 0, top: (await boxOf(band)).bottom, width })
    const chat = page.getByRole('complementary', { name: 'chat Discord' })
    const below = await boxOf(chat)
    expect(below).toMatchObject({ left: 0, top: box.bottom, width })
    expect(Math.abs(below.height - (width * 11) / 16)).toBeLessThanOrEqual(1)
    expect((await boxOf(chat.getByTitle('Parking Radio Discord'))).bottom).toBe(below.bottom)
    expect((await boxOf(page.locator('.footer'))).top).toBeGreaterThanOrEqual(below.bottom)
  })

  // The server's stand-in for Discord serves the page it embeds (see "The chat" in the README).
  test('the chat shows what’s written in the channel, as text, as it’s written', async ({ page, oncePerServer }, testInfo) => {
    test.skip(!oncePerServer, 'the chat is the same whatever the screen')
    await page.goto('/')
    const chat = page.getByRole('complementary', { name: 'chat Discord' }).getByTitle('Parking Radio Discord').contentFrame()
    await expect(chat.getByRole('heading', { name: '#chat simulé' })).toBeVisible()

    const { unique } = own(testInfo)
    const text = `<b>${unique}</b>`
    expect((await page.request.post('/api/chat-stand-in/messages', { data: { author: 'marc', text } })).ok()).toBe(true)
    await expect(chat.getByRole('listitem').filter({ hasText: unique })).toHaveText(`marc ${text}`)
    await expect(chat.getByText(text)).toBeInViewport()
  })

  test.describe('« Aujourd’hui »', () => {
    // The browser is in another time zone than Québec's, whose days and times the page shows all the same.
    test.use({ timezoneId: 'Asia/Tokyo' })

    // Tuesday, December 22, 2026, at 19 h 50 in Québec, already Wednesday in Tokyo.
    const NOW = new Date('2026-12-23T00:50:00Z')
    const HOUR = 60 * 60 * 1000
    // FILMED_SET, by `name`, as one of the rotation's sets, of a takeover's session if it has `takeover`.
    const named = (i: number, name: string, takeover: string | null = null): Schemas['PublicSet'] => ({
      ...FILMED_SET,
      id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      performers: [{ id: FILMED_SET.performers[0].id, name }],
      session: { ...FILMED_SET.session, title: takeover ?? 'GUEST MIXES', takeover: takeover ? { id: FILMED_SET.session.id, name: takeover } : null },
    })
    // On air since 19 h 37, for 63 minutes, then 20 sets of an hour each, from 20 h 40 to past midnight.
    const STARTED = new Date('2026-12-23T00:37:00Z')
    const ROTATION = {
      current: { set: named(0, 'Gaspard Rivet', 'PANKRAT TAKEOVER'), startedAt: STARTED.toISOString(), durationMs: 63 * 60 * 1000 },
      upcoming: Array.from({ length: 20 }, (_, i) => ({
        set: named(i + 1, i === 0 ? 'Clémentine Brûlée' : `Artiste ${i + 1}`, i === 0 ? 'ONDE COMMUNE TAKEOVER' : null),
        startsAt: new Date(STARTED.getTime() + 63 * 60 * 1000 + i * HOUR).toISOString(),
        durationMs: HOUR,
      })),
    }

    // Has the player told `answer`, at NOW.
    async function answering(page: Page, answer: object) {
      await page.clock.setFixedTime(NOW)
      await page.route(isOnAirRequest, (route) => route.fulfill({ json: { ok: true, live: null, ...answer } }))
    }
    const list = (page: Page) => page.getByRole('list', { name: "Aujourd'hui" })
    const rows = (page: Page) => list(page).getByRole('listitem')

    test('lists the rotation’s sets of the next 24 hours from the set on air, in Québec time, in a list that scrolls in its frame', async ({ page, isMobile }) => {
      await answering(page, ROTATION)
      await page.goto('/')
      const today = page.locator('.today')
      await expect(today.getByRole('heading', { level: 2 })).toHaveText("Aujourd'hui")
      await expect(rows(page)).toHaveCount(21)

      // The set on air, then each with when it starts, and the first of tomorrow, Wednesday in Québec, with its day.
      const first = rows(page).nth(0)
      await expect(first.locator('.today-start')).toHaveText('rediffusion')
      await expect(first).toHaveAttribute('aria-current', 'true')
      await expect(first.locator('.today-artist')).toHaveText('Gaspard Rivet')
      await expect(rows(page).nth(1).locator('.today-start')).toHaveText('20 h 40')
      await expect(rows(page).nth(1).locator('.today-event')).toHaveText('ONDE COMMUNE TAKEOVER')
      await expect(rows(page).nth(1).locator('.today-length')).toHaveText('1 h 00 min')
      await expect(rows(page).nth(4).locator('.today-start')).toHaveText('23 h 40')
      await expect(rows(page).nth(5).locator('.today-start')).toHaveText('mer. 0 h 40')
      await expect(page.locator('.today-list li.new-day')).toHaveCount(1)
      await expect(rows(page).nth(6).locator('.today-start')).toHaveText('1 h 40')

      // Under the picture and the chat, within the page's margins, or from edge to edge on narrow screens.
      const frame = await boxOf(page.locator('.today-frame'))
      const chat = await boxOf(page.getByRole('complementary', { name: 'chat Discord' }))
      const width = page.viewportSize()!.width
      if (isMobile) expect(frame).toMatchObject({ left: 0, top: chat.bottom, width })
      else expect(frame.top).toBeGreaterThan(chat.bottom)
      // The date, except on phones.
      await expect(first.locator('.today-date')).toBeVisible({ visible: !isMobile })

      // 11 rows, or about 9 on phones, or half a row less without the fades, which scroll in the frame, without a scrollbar,
      // also with the keyboard.
      const scroller = list(page)
      const { clientHeight, scrollHeight, clientWidth, offsetWidth } = await scroller.evaluate((element) => ({
        clientHeight: element.clientHeight,
        scrollHeight: element.scrollHeight,
        clientWidth: element.clientWidth,
        offsetWidth: (element as HTMLElement).offsetWidth,
      }))
      expect(scrollHeight).toBeGreaterThan(clientHeight)
      expect(clientWidth).toBe(offsetWidth)
      const row = (await boxOf(rows(page).nth(2))).height
      expect(clientHeight / row).toBeCloseTo((isMobile ? 8.5 : 10.5) + ((await hasFades(page)) ? 0.5 : 0), 1)
      await scroller.focus()
      await page.keyboard.press('PageDown')
      await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
      await expectFadesAsItScrolls(scroller)
    })

    test('cuts the artist and the event short on one line on narrower screens, and goes edge to edge on tablets held upright', async ({ page, isMobile }) => {
      test.skip(isMobile, 'phones have the event under the artist, on as many lines as it takes')
      const [first, ...others] = ROTATION.upcoming
      const long = named(1, 'Clémentine Brûlée / Miro Velane / Nox Brumal', 'LES TRÈS LONGUES MARÉES DU FLEUVE TAKEOVER')
      await answering(page, { ...ROTATION, upcoming: [{ ...first, set: long }, ...others] })
      await page.setViewportSize({ width: 820, height: 1180 })
      await page.goto('/')
      await expect(page.locator('.today-frame')).toHaveCSS('border-left-width', '0px')
      expect((await boxOf(page.locator('.today-frame'))).width).toBe(820)
      await page.setViewportSize({ width: 761, height: 1000 })
      const row = rows(page).nth(1)
      // Cut short, on one line, so that the row is as high as the others.
      expect((await boxOf(row)).height).toBe((await boxOf(rows(page).nth(2))).height)
      for (const cut of [row.locator('.today-artist'), row.locator('.today-event span')]) {
        expect(await cut.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)
      }
    })

    test('lists the rotation as it goes on underneath during a live, from the set on air, with when it started', async ({ page }) => {
      await answering(page, { ...ROTATION, live: { id: FILMED_VIDEO, title: 'NUIT EN DIRECT', startedAt: STARTED.toISOString() } })
      await page.goto('/')
      await expect(page.getByRole('region', { name: 'lecteur' }).locator('.player-label')).toHaveText('live')
      await expect(rows(page).nth(0).locator('.today-start')).toHaveText('19 h 37')
      await expect(rows(page).nth(0)).not.toHaveAttribute('aria-current')
    })

    test('says the radio is off air, in a frame as high as that, with a link to Archives', async ({ page }) => {
      await answering(page, { current: null, upcoming: [] })
      await page.goto('/')
      const today = page.locator('.today')
      await expect(today).toContainText('La radio est hors ondes pour le moment.')
      await expect(list(page)).toHaveCount(0)
      expect((await boxOf(page.locator('.today-frame'))).height).toBeLessThan(150)
      await today.getByRole('link', { name: 'écouter les archives →' }).click()
      await expect(page).toHaveURL(/\/archives$/)
    })
  })

  test.describe('℗picks', () => {
    const picks = (page: Page) => page.getByRole('region', { name: '℗picks' })
    const row = (page: Page) => picks(page).locator('.picks-row')
    const card = (page: Page, which: 'first' | 'last') => picks(page).getByRole('listitem')[which]()

    test('are in a row that the arrows scroll to its ends, where the one that leads further is greyed out and keeps the focus, as both are when all the cards fit', async ({ page, isMobile }) => {
      test.skip(isMobile, 'phones have no arrows')
      await page.goto('/')
      const before = page.getByRole('button', { name: 'sets précédents' })
      const after = page.getByRole('button', { name: 'sets suivants' })
      await expect(before).toHaveAttribute('aria-disabled', 'true')
      await expect(after).not.toHaveAttribute('aria-disabled')
      await picks(page).getByRole('list').scrollIntoViewIfNeeded()
      await expect(card(page, 'first')).toBeInViewport({ ratio: 0.9 })
      await expect(card(page, 'last')).not.toBeInViewport()

      // The seed's 8 picks are about two screens of cards. Pressed with the keyboard, since Safari's buttons don't take
      // the focus when clicked.
      await after.focus()
      await page.keyboard.press('Enter')
      await expect(after).toHaveAttribute('aria-disabled', 'true')
      await expect(after).toBeFocused()
      await expect(card(page, 'last')).toBeInViewport({ ratio: 0.9 })
      await expect(card(page, 'first')).not.toBeInViewport()
      await expect(before).not.toHaveAttribute('aria-disabled')

      await before.click()
      await expect(before).toHaveAttribute('aria-disabled', 'true')
      await expect(card(page, 'first')).toBeInViewport({ ratio: 0.9 })
      await expect(after).not.toHaveAttribute('aria-disabled')

      // From the row's end, where the fades have to go away too.
      await expectFadesAsItScrolls(row(page))
      await page.setViewportSize({ width: 2560, height: 1300 })
      await expect(after).toHaveAttribute('aria-disabled', 'true')
      await expect(before).toHaveAttribute('aria-disabled', 'true')
      await expectFades(row(page), { start: false, end: false })
    })

    test('are all shown whole by the arrows, clear of the fades, from one end of the row to the other', async ({ page, isMobile }) => {
      test.skip(isMobile, 'phones have no arrows')
      await page.emulateMedia({ reducedMotion: 'reduce' })
      // Where « ← », from the row's end, used to go past a card.
      await page.setViewportSize({ width: 800, height: 1000 })
      await page.goto('/')
      await expect(card(page, 'first')).toBeVisible()
      const whole = () => wholeItems(row(page), '.card')
      const count = await picks(page).getByRole('listitem').count()
      for (const [name, last] of [['sets suivants', count - 1], ['sets précédents', 0]] as const) {
        const arrow = page.getByRole('button', { name })
        const seen = new Set(await whole())
        while (!seen.has(last)) {
          const scrolled = await row(page).evaluate((row) => row.scrollLeft)
          await arrow.click()
          await expect.poll(() => row(page).evaluate((row) => row.scrollLeft)).not.toBe(scrolled)
          await nextFrames(page)
          for (const i of await whole()) seen.add(i)
        }
        expect(seen.size).toBe(count)
      }
    })

    test('are whole, clear of the fades, once the keyboard focuses them', async ({ page, isMobile }) => {
      test.skip(isMobile, 'as on larger screens')
      await page.setViewportSize({ width: 800, height: 1000 })
      await page.goto('/')
      await expect(card(page, 'first')).toBeVisible()
      await picks(page).getByRole('link', { name: /^archives/ }).focus()
      for (let i = 0; i < (await picks(page).getByRole('listitem').count()); i++) {
        await tabToNext(page)
        await expect(picks(page).getByRole('listitem').nth(i).getByRole('button')).toBeFocused()
        // Once the row has stopped where one of its cards does, which could pull it back.
        await nextFrames(page, 10)
        expect(await wholeItems(row(page), '.card')).toContain(i)
      }
    })

    test('play their sets’ videos, which float over the picture’s box, and leave it its cover, which turns the picture on in their place', async ({ page, hasTouch }) => {
      await filmedOnAir(page)
      await page.goto('/')
      const radio = page.locator('.youtube-player')
      await expect(page.getByRole('button', { name: "voir l'image" })).toBeVisible()
      await card(page, 'first').getByRole('button', { name: /^voir la vidéo : / }).click()
      await expect(setVideo(page)).toBeVisible()
      await videoPlays(setPlayer(page))

      // Back at the top, where the radio's picture would dock.
      await page.evaluate(() => window.scrollTo(0, 0))
      await expect(radio).toBeInViewport()
      const placed = await boxOf(setVideo(page))
      const { player } = await bars(page)
      expect(placed.right).toBe(page.viewportSize()!.width - GUTTER)
      expect(placed.bottom).toBe(page.viewportSize()!.height - player - GUTTER)
      await expect(floatingPicture(page)).toHaveCount(0)

      // Moved over the box, it's drawn over the cover.
      const bar = await boxOf(setVideo(page).locator('.picture-bar'))
      const box = await boxOf(radio)
      await dragBy(page, { x: bar.left + 12, y: bar.top + bar.height / 2 }, { x: 0, y: box.top - bar.top + 20 }, { touch: hasTouch })
      const over = await boxOf(setPlayer(page))
      const at = { x: over.left + over.width / 2, y: over.top + 60 }
      expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.className, at)).toBe('youtube-stand-in')

      await setVideo(page).getByRole('button', { name: 'fermer la vidéo' }).click()
      await expect(setVideo(page)).toHaveCount(0)
      await page.getByRole('button', { name: "voir l'image" }).click()
      await expect(page.getByRole('region', { name: 'lecteur' })).not.toHaveClass(/\barchive\b/)
    })

    test('are swiped on phones, from edge to edge, without arrows, and the page doesn’t scroll sideways', async ({ page, isMobile }) => {
      test.skip(!isMobile, 'larger screens have arrows')
      await page.goto('/')
      await expect(card(page, 'first')).toBeVisible()
      await expect(picks(page).getByRole('button', { name: /^sets/ })).toHaveCount(0)
      expect(await boxOf(row(page))).toMatchObject({ left: 0, width: page.viewportSize()!.width })
      expect(await row(page).evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)
      expect(await scrollsSideways(page)).toBe(false)
    })
  })

  test('the links to À propos and Appliquer are side by side under ℗picks, within the page’s margins, from edge to edge on narrow screens, and one under the other on phones', async ({ page, isMobile }) => {
    await page.goto('/')
    const about = page.getByRole('link', { name: 'À propos → le projet parking.radio' })
    await expect(about).toBeVisible()
    await expect(page.getByRole('link', { name: 'Appliquer → jouer à parking.radio' })).toBeVisible()
    const lines = page.locator('.home-links')
    // Both at once, since the row moves down as ℗picks' cards arrive.
    const boxes = () =>
      lines.getByRole('link').evaluateAll((links) =>
        links.map((link) => {
          const { left, top, right, bottom } = link.getBoundingClientRect()
          return { left: Math.round(left), top: Math.round(top), right: Math.round(right), bottom: Math.round(bottom) }
        }),
      )

    if (isMobile) {
      const width = page.viewportSize()!.width
      const [first, second] = await boxes()
      expect(first).toMatchObject({ left: 0, right: width })
      expect(second).toMatchObject({ left: 0, right: width, top: first.bottom })
    } else {
      // Then on an iPad held upright.
      for (const viewport of [page.viewportSize()!, { width: 820, height: 1180 }]) {
        await page.setViewportSize(viewport)
        const { left, right } = await boxOf(page.locator('.today-frame'))
        await expect.poll(() => boxOf(lines)).toMatchObject({ left, right })
        const [first, second] = await boxes()
        expect(second).toMatchObject({ top: first.top, bottom: first.bottom, left: first.right })
        expect(Math.abs(first.right - first.left - (second.right - second.left))).toBeLessThanOrEqual(1)
      }
    }
    expect(await scrollsSideways(page)).toBe(false)

    await about.click()
    await expect(page).toHaveURL('/a-propos')
    await expect(page.getByRole('heading', { level: 1, name: 'À propos' })).toBeVisible()
  })
})
