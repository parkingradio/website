import type { Locator, Page } from '@playwright/test'
import { dragBy } from './drag.ts'
import { test, expect, follow, isOnAirRequest, NARROW } from './fixtures.ts'
import type { Schemas } from './fixtures.ts'

// The radio's picture (see docs/design/client/home.md), through the stand-in for YouTube's IFrame Player API (see
// `stubYouTube` in fixtures.ts). How it goes from one way of being heard to another is tested by the client's own tests
// (client/src/player/player.test.tsx and client/src/video/youtube-picture.test.ts): these check that it works in a
// browser, once, and that it's laid out as it should, which they can't check.

test('the radio’s picture shows the cover of the video of the set on air', async ({ page }) => {
  // What the page itself was told, since the set on air moves along with time, and other tests change it.
  const answered = page.waitForResponse((response) => isOnAirRequest(response.url()))
  await page.goto('/')
  const { current }: Schemas['OnAirNow'] = await (await answered).json()
  // The sets of the rotation all have a video.
  const video = current!.set.youtubeVideo!.id
  await expect(page.locator('.youtube-cover img')).toHaveAttribute('src', `https://i.ytimg.com/vi/${video}/maxresdefault.jpg`)
  await expect(page.getByRole('button', { name: "voir l'image" })).toBeVisible()
})

// A set of its own on air, rather than the rotation's, which other tests change: it started a minute before NOW, and its
// track starts 4.5 seconds into its video.
const NOW = new Date('2026-11-29T20:00:00Z')
const VIDEO = 'e2eVideo001'
const SET: Schemas['OnAirSet'] = {
  id: '00000000-0000-4000-8000-0000000e2e01',
  performers: [{ id: '00000000-0000-4000-8000-0000000e2e02', name: 'Aurore' }],
  durationMinutes: 60,
  performanceTypes: ['dj'],
  otherPerformanceType: '',
  genres: [],
  cancelled: false,
  soundcloudTrack: { id: '1', url: null },
  youtubeVideo: { id: VIDEO, url: `https://www.youtube.com/watch?v=${VIDEO}` },
  youtubeVideoOffsetMs: 4500,
  session: { id: '00000000-0000-4000-8000-0000000e2e03', title: 'GUEST MIXES', start: '2026-10-01T21:00:00-04:00', takeover: null },
}

// The browser doesn't play the stream, which the stand-in for SoundCloud doesn't give: its audio elements only say what
// they were asked, and the player's are kept in `window.audios`, since they aren't in the page.
function standInMedia() {
  const media = HTMLMediaElement.prototype
  const audios: HTMLAudioElement[] = []
  Object.assign(window, { audios })
  const PageAudio = window.Audio
  window.Audio = function (src?: string) {
    const audio = new PageAudio(src)
    audios.push(audio)
    return audio
  } as unknown as typeof Audio
  window.Audio.prototype = PageAudio.prototype
  const playing = new WeakSet<HTMLMediaElement>()
  media.canPlayType = () => 'maybe'
  Object.defineProperty(media, 'src', {
    get(this: HTMLMediaElement) {
      return this.dataset.src ?? ''
    },
    set(this: HTMLMediaElement, url: string) {
      this.dataset.src = url
    },
  })
  Object.defineProperty(media, 'paused', {
    get(this: HTMLMediaElement) {
      return !playing.has(this)
    },
  })
  media.play = function (this: HTMLMediaElement) {
    playing.add(this)
    setTimeout(() => this.dispatchEvent(new Event('playing')))
    return Promise.resolve()
  }
  media.pause = function (this: HTMLMediaElement) {
    playing.delete(this)
  }
  media.load = () => {}
}

// Whether the stream the player plays is silent: at volume 0, or muted.
const streamSilent = (page: Page) => () =>
  page.evaluate(() => {
    const audio = (window as unknown as { audios: HTMLAudioElement[] }).audios.at(-1)
    return audio && (audio.muted || audio.volume === 0)
  })

// Has SET on air, which the browser plays as `standInMedia` has it.
async function filmedOnAir(page: Page) {
  await page.clock.setFixedTime(NOW)
  await page.addInitScript(standInMedia)
  await page.route(isOnAirRequest, (route) =>
    route.fulfill({ json: { ok: true, current: { set: SET, startedAt: new Date(NOW.getTime() - 60 * 1000).toISOString(), durationMs: 60 * 60 * 1000 }, upcoming: [] } }),
  )
  await page.route(`/api/radio/sets/${SET.id}/stream`, (route) =>
    route.fulfill({ json: { ok: true, url: 'https://cdn.test/aurore.m3u8', expiresAt: new Date(NOW.getTime() + 60 * 60 * 1000).toISOString() } }),
  )
}

// YouTube's stand-in reports that the video plays.
const videoPlays = (page: Page) => page.evaluate(() => (window as unknown as { youtubeStandIn: { plays(): void } }).youtubeStandIn.plays())

// Turns the picture on, from the home page, until its video plays.
async function pictureOn(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: "voir l'image" }).click()
  await expect(page.locator('.youtube-stand-in')).toHaveAttribute('data-video', VIDEO)
  await videoPlays(page)
  await expect.poll(streamSilent(page)).toBe(true)
}

const floatingPicture = (page: Page) => page.getByRole('region', { name: 'image de la radio' })

// Where `locator` is on the screen, to the nearest pixel, since the floating picture is placed a fraction of the way
// along its room.
async function boxOf(locator: Locator) {
  const { x, y, width, height } = (await locator.boundingBox())!
  const [left, top, right, bottom] = [x, y, x + width, y + height].map(Math.round)
  return { left, top, right, bottom, width: right - left, height: bottom - top }
}

// Checks that YouTube's player is laid over the home page's box, once it has followed it, and nothing floats.
async function expectDocked(page: Page) {
  await expect(floatingPicture(page)).toHaveCount(0)
  await expect(page.locator('.picture')).toHaveClass(/\bdocked\b/)
  const box = await boxOf(page.locator('.youtube-player'))
  await expect.poll(() => boxOf(page.locator('.youtube-stand-in'))).toEqual(box)
}

// How far the floating picture stays from the screen's edges and from the bars, and how high the bars are.
const GUTTER = 8
async function bars(page: Page) {
  return { navbar: (await boxOf(page.locator('.navbar'))).height, player: (await boxOf(page.getByRole('region', { name: 'lecteur' }))).height }
}

test('the radio is heard from the picture’s video, where the radio is, while it’s on, and from its stream once it’s off', async ({ page, hasDrawer }) => {
  await filmedOnAir(page)
  await page.goto('/')

  await page.getByRole('button', { name: "voir l'image" }).click()
  const picture = page.locator('.youtube-stand-in')
  // A minute in, plus 4.5 seconds, as a stream, from YouTube's player without its cookies.
  await expect(picture).toHaveAttribute('data-video', VIDEO)
  await expect(picture).toHaveAttribute('data-time', '64.5')
  await expect(picture).toHaveAttribute('data-host', 'https://www.youtube-nocookie.com')
  expect(JSON.parse((await picture.getAttribute('data-player-vars'))!)).toMatchObject({ controls: 0, disablekb: 1, fs: 0, playsinline: 1 })
  // The radio plays from its stream until the video does.
  const bar = page.getByRole('region', { name: 'lecteur' })
  await expect(bar.getByRole('button', { name: 'pause' })).toBeVisible()
  await expect.poll(streamSilent(page)).toBe(false)

  // Silent until it plays, then at the radio's volume.
  await expect(picture).toHaveAttribute('data-volume', '0')
  await videoPlays(page)
  await expect.poll(streamSilent(page)).toBe(true)
  await expect(picture).toHaveAttribute('data-volume', '100')
  await expectDocked(page)

  // It floats on other pages, as it was, until its « × » turns it off, and the radio goes on from its stream.
  await follow(page, hasDrawer, 'contribuer')
  await expect(floatingPicture(page)).toBeVisible()
  await expect(picture).toHaveAttribute('data-loads', '1')
  await expect.poll(streamSilent(page)).toBe(true)
  await floatingPicture(page).getByRole('button', { name: "masquer l'image" }).click()
  await expect(floatingPicture(page)).toHaveCount(0)
  await expect(picture).toHaveCount(0)
  await expect.poll(streamSilent(page)).toBe(false)
  await expect(bar.getByRole('button', { name: 'pause' })).toBeVisible()

  await follow(page, hasDrawer, 'parking.radio')
  await expect(page.getByRole('button', { name: "voir l'image" })).toBeVisible()
})

test('the picture floats at the bottom right, above the player’s bar, from page to page, and back in its box on the home page, without loading again', async ({ page, hasDrawer }) => {
  await filmedOnAir(page)
  await pictureOn(page)
  const picture = page.locator('.youtube-stand-in')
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

  // It floats while less than half of the box is on screen, between the bars, and goes back in it once more than half
  // of it is. The page is made taller, so that it can scroll that far.
  await page.evaluate(() => document.querySelector('.home')!.append(Object.assign(document.createElement('div'), { style: 'height: 3000px' })))
  const home = await boxOf(page.locator('.youtube-player'))
  await page.evaluate((y) => window.scrollTo(0, y), home.bottom - navbar - home.height * 0.4)
  await expect(floating).toBeVisible()
  await page.evaluate((y) => window.scrollTo(0, y), home.bottom - navbar - home.height * 0.6)
  await expectDocked(page)
  await page.evaluate(() => window.scrollTo(0, 0))
  await expectDocked(page)

  await expect(picture).toHaveAttribute('data-loads', '1')
  await expect.poll(streamSilent(page)).toBe(true)
})

test('the picture stays over the home page’s box when the box moves, e.g. once the rotation banner goes away', async ({ page, hasDrawer }) => {
  await filmedOnAir(page)
  await pictureOn(page)
  await follow(page, hasDrawer, 'contribuer')

  // Back home, the banner's band shows while what's on air is read for it, then goes away when it can't be, which moves
  // the box up. On phones, the page is shorter than the screen, so nothing else changes size.
  let fail = () => {}
  const failed = new Promise<void>((resolve) => (fail = resolve))
  await page.route(
    (url) => url.pathname === '/api/on-air' && !url.searchParams.has('upcoming'),
    async (route) => {
      await failed
      await route.fulfill({ status: 500, json: { ok: false, error: 'Boom' } })
    },
  )
  await follow(page, hasDrawer, 'parking.radio')
  await expect(page.locator('.rotation-banner')).toBeVisible()
  await expectDocked(page)
  fail()
  await expect(page.locator('.rotation-banner')).toHaveCount(0)
  await expectDocked(page)
})

test('the floating picture is dragged by its bar anywhere clear of the bars, and is put back where it was left', async ({ page, hasDrawer }) => {
  await filmedOnAir(page)
  await pictureOn(page)
  await follow(page, hasDrawer, 'contribuer')
  const floating = floatingPicture(page)
  const bar = floating.locator('.picture-bar')
  const touch = hasDrawer
  const { navbar, player } = await bars(page)
  const grip = async () => {
    const box = await boxOf(bar)
    return { x: box.left + 12, y: box.top + box.height / 2 }
  }

  // Up and left, as far as it goes, with the pointer at the screen's corner: clear of its edges and of the navigation
  // bar. Chrome drops the moves of a finger off the screen.
  const screen = page.viewportSize()!
  let from = await grip()
  await dragBy(page, from, { x: 1 - from.x, y: 1 - from.y }, { touch })
  expect(await boxOf(floating)).toMatchObject({ left: GUTTER, top: navbar + GUTTER })

  // Down, in one move that takes the pointer over YouTube's player, where it was, which doesn't take the move.
  await dragBy(page, await grip(), { x: 0, y: 100 }, { touch })
  expect(await boxOf(floating)).toMatchObject({ left: GUTTER, top: navbar + GUTTER + 100 })
  await expect(page.locator('.youtube-stand-in')).toHaveAttribute('data-loads', '1')

  // Down, as far as it goes: clear of the player's bar.
  from = await grip()
  await dragBy(page, from, { x: 0, y: screen.height - 1 - from.y }, { touch })
  expect((await boxOf(floating)).bottom).toBe(screen.height - player - GUTTER)
  await dragBy(page, await grip(), { x: 0, y: -100 }, { touch })
  const left = await boxOf(floating)

  // The browser remembers where it was put.
  await page.reload()
  await pictureOn(page)
  await follow(page, hasDrawer, 'contribuer')
  expect(await boxOf(floating)).toEqual(left)
})

test.describe('on a narrow screen', () => {
  test.use({ viewport: NARROW })

  test('the floating picture is as wide as the screen leaves room for, 8 px from its edges, and 200 px high', async ({ page }) => {
    await filmedOnAir(page)
    await pictureOn(page)
    // The navigation links are in the drawer on narrow screens.
    await follow(page, true, 'contribuer')
    await expect(floatingPicture(page)).toBeVisible()
    expect(await boxOf(page.locator('.youtube-stand-in'))).toMatchObject({ left: GUTTER, width: NARROW.width - 2 * GUTTER, height: 200 })
  })
})
