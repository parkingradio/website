import type { Page } from '@playwright/test'
import { test, expect, isOnAirRequest } from './fixtures.ts'
import type { Schemas } from './fixtures.ts'

// The home page's radio's picture (see docs/design/client/home.md), through the stand-in for YouTube's IFrame Player API
// (see `stubYouTube` in fixtures.ts). How it goes from one way of being heard to another is tested by the client's own
// tests (client/src/player/player.test.tsx and client/src/video/youtube-picture.test.ts): these check that it works in a
// browser, once.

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

test('the radio’s picture fits between the navigation bar and the player’s bar, under the rotation banner', async ({ page }) => {
  await page.goto('/')
  const bar = page.getByRole('region', { name: 'lecteur' })
  await expect(bar).toBeVisible()
  await expect(page.locator('.rotation-banner')).toBeVisible()
  const box = (await page.locator('.youtube-player').boundingBox())!
  const navbar = (await page.locator('.navbar').boundingBox())!
  expect(box.y).toBeGreaterThanOrEqual(navbar.y + navbar.height)
  expect(box.y + box.height).toBeLessThanOrEqual((await bar.boundingBox())!.y)
  expect(box.height).toBeGreaterThanOrEqual(200)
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

test('the radio is heard from the picture’s video, where the radio is, while it’s on, and from its stream while the page is away', async ({ page, hasDrawer }) => {
  await page.clock.setFixedTime(NOW)
  await page.addInitScript(standInMedia)
  await page.route(isOnAirRequest, (route) =>
    route.fulfill({ json: { ok: true, current: { set: SET, startedAt: new Date(NOW.getTime() - 60 * 1000).toISOString(), durationMs: 60 * 60 * 1000 }, upcoming: [] } }),
  )
  await page.route(`/api/radio/sets/${SET.id}/stream`, (route) =>
    route.fulfill({ json: { ok: true, url: 'https://cdn.test/aurore.m3u8', expiresAt: new Date(NOW.getTime() + 60 * 60 * 1000).toISOString() } }),
  )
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
  await page.evaluate(() => (window as unknown as { youtubeStandIn: { plays(): void } }).youtubeStandIn.plays())
  await expect.poll(streamSilent(page)).toBe(true)
  await expect(picture).toHaveAttribute('data-volume', '100')

  if (hasDrawer) await page.getByRole('button', { name: 'menu' }).click()
  await page.locator('#nav-links').getByRole('link', { name: 'contribuer', exact: true }).click()
  await expect(picture).toHaveCount(0)
  await expect.poll(streamSilent(page)).toBe(false)
  await expect(bar.getByRole('button', { name: 'pause' })).toBeVisible()

  // Back home, the picture comes back by itself, while the radio still plays.
  if (hasDrawer) await page.getByRole('button', { name: 'menu' }).click()
  await page.locator('#nav-links').getByRole('link', { name: 'parking.radio', exact: true }).click()
  await expect(picture).toHaveAttribute('data-video', VIDEO)
  await page.evaluate(() => (window as unknown as { youtubeStandIn: { plays(): void } }).youtubeStandIn.plays())
  await expect.poll(streamSilent(page)).toBe(true)
})
