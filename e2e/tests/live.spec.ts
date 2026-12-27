import type { Page } from '@playwright/test'
import { test, expect, boxOf, FILMED_SET, FILMED_VIDEO, floatingPicture, follow, isOnAirRequest, radioPlayer, videoPlays, withFeature, withLive } from './fixtures.ts'
import type { Schemas } from './fixtures.ts'

// The live, which is on the radio while it lasts (see "The live" in docs/design/client/player.md), as the page sees it
// with `withLive`, through the stand-in for YouTube's IFrame Player API (see `stubYouTube` in fixtures.ts). How the radio
// goes from the rotation to the live, and back, is tested by the client's own tests (client/src/player/player.test.tsx
// and client/src/video/youtube-picture.test.ts): these check that it works in a browser, and that it's laid out as it
// should. stand-in-lives.spec.ts checks it with a live of the server's.

// A live that started at 21 h 04 in Québec, on November 30, 2026.
const LIVE: Schemas['LiveVideo'] = { id: 'e2eLive0001', title: 'NUIT EN DIRECT', startedAt: '2026-11-30T21:04:00-05:00' }

const bar = (page: Page) => page.getByRole('region', { name: 'lecteur' })
const youtube = radioPlayer

test('during a live, the bar says « ● live », with its title and since when, and plays it from any page, floating', async ({ page, hasDrawer }) => {
  await withLive(page, LIVE)
  await page.goto('/contribuer')
  await expect(bar(page).locator('.player-label')).toHaveText('live')
  await expect(bar(page).locator('.player-artist')).toHaveText('NUIT EN DIRECT')
  await expect(bar(page).locator('.player-meta')).toHaveText('depuis 21 h 04')
  // On phones, when it started is under its title.
  if (hasDrawer) {
    const title = (await bar(page).locator('.player-artist').boundingBox())!
    expect((await bar(page).locator('.player-meta').boundingBox())!.y).toBeGreaterThanOrEqual(title.y + title.height)
  }

  // YouTube's player waits, unseen, where the picture floats, with the live cued at its live point, which the bar's
  // button starts.
  await expect(youtube(page)).toHaveAttribute('data-calls', `cue ${LIVE.id}`)
  await expect(youtube(page)).toBeHidden()
  expect((await youtube(page).boundingBox())!.height).toBeGreaterThanOrEqual(200)
  await bar(page).getByRole('button', { name: 'écouter la radio' }).click()
  await expect(youtube(page)).toHaveAttribute('data-calls', `cue ${LIVE.id}, play`)
  await expect(floatingPicture(page)).toBeVisible()
  await videoPlays(youtube(page))

  // It goes on from page to page, until it's paused, which has it ready at its live point again.
  await follow(page, hasDrawer, 'archives')
  await expect(floatingPicture(page)).toBeVisible()
  await bar(page).getByRole('button', { name: 'pause' }).click()
  await expect(floatingPicture(page)).toHaveCount(0)
  await expect(youtube(page)).toHaveAttribute('data-calls', `cue ${LIVE.id}, play, cue ${LIVE.id}`)
  await expect(youtube(page)).toHaveAttribute('data-loads', '1')
})

test('during a live, « ● live » has the bar’s only dot, also with a set from Archives, which pulses unless the visitor asked for less motion', async ({ page }) => {
  await withFeature(page, 'nouvelles-archives')
  await withLive(page, LIVE)
  await page.goto('/archives')
  const dot = bar(page).locator('.live-dot')
  const pulses = async () => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await expect(dot).toHaveCSS('animation-name', 'live-pulse')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(dot).toHaveCSS('animation-name', 'none')
  }
  await expect(bar(page).locator('.player-label')).toHaveText('live')
  await pulses()

  await page.getByRole('button', { name: /^écouter : COMÈTE,/ }).click()
  await expect(bar(page).getByRole('button', { name: 'live : écouter le live' })).toHaveText('live')
  await pulses()
})

test('during a live, the home page starts it on its own, muted, in its box, and the bar’s speaker turns its sound on', async ({ page, hasDrawer }) => {
  await withLive(page, LIVE)
  await page.goto('/')
  await expect(youtube(page)).toHaveAttribute('data-calls', `cue ${LIVE.id}, load ${LIVE.id}`)
  await expect(youtube(page)).toHaveAttribute('data-muted', 'true')
  await expect(youtube(page)).toBeVisible()
  await expect(page.locator('.picture.docked')).toHaveCount(1)
  await expect(floatingPicture(page)).toHaveCount(0)
  await videoPlays(youtube(page))
  await expect(bar(page).getByRole('button', { name: 'pause' })).toBeVisible()

  // On phones, the bar shows the speaker, which is as easy to tap as the play button, without the slider.
  const speaker = bar(page).getByRole('button', { name: 'remettre le son' })
  const slider = bar(page).getByRole('slider', { name: 'volume' })
  if (hasDrawer) {
    await expect(slider).toBeHidden()
    expect((await speaker.boundingBox())!.width).toBeGreaterThanOrEqual(40)
  } else await expect(slider).toBeVisible()
  await speaker.click()
  await expect(youtube(page)).toHaveAttribute('data-muted', 'false')
  await expect(youtube(page)).toHaveAttribute('data-volume', '100')
  await expect(bar(page).getByRole('button', { name: 'couper le son' })).toBeVisible()
  await expect(bar(page).getByRole('button', { name: 'pause' })).toBeVisible()
})

test('during a live, the new home page starts it on its own, muted, over its box, once it knows it’s the new page', async ({ page }) => {
  await withFeature(page, 'nouvel-accueil')
  await withLive(page, LIVE)
  await page.goto('/')
  await expect(youtube(page)).toHaveAttribute('data-calls', `cue ${LIVE.id}, load ${LIVE.id}`)
  await expect(youtube(page)).toHaveAttribute('data-muted', 'true')
  await expect(youtube(page)).toBeVisible()
  await expect(page.locator('.picture.docked')).toHaveCount(1)
  const box = (await page.locator('.youtube-player').boundingBox())!
  await expect.poll(() => youtube(page).boundingBox()).toEqual(box)
  await expect(floatingPicture(page)).toHaveCount(0)
  await videoPlays(youtube(page))
})

test('during a live, the home page’s box shows its cover, which plays it there', async ({ page }) => {
  // Visitors who asked for less motion don't get the live started on its own.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await withLive(page, LIVE)
  await page.goto('/')
  await expect(page.locator('.youtube-cover img')).toHaveAttribute('src', `https://i.ytimg.com/vi/${LIVE.id}/hqdefault_live.jpg`)
  await page.getByRole('button', { name: "voir l'image" }).click()
  await expect(youtube(page)).toHaveAttribute('data-calls', `cue ${LIVE.id}, play`)
  await expect(youtube(page)).toBeVisible()
  await expect(page.locator('.picture.docked')).toHaveCount(1)
  await expect(floatingPicture(page)).toHaveCount(0)
})

test('a live that starts takes over the set’s video without a click, and the set’s video comes back once it ends', async ({ page }) => {
  // FILMED_SET is on air, rather than the rotation's set, which other tests change, since a minute before NOW.
  const NOW = new Date('2026-11-29T20:00:00Z')
  // Of a takeover, whose event the bar shows too, on larger screens than phones.
  const ON_AIR = { ...FILMED_SET, session: { ...FILMED_SET.session, title: 'PANKRAT TAKEOVER', takeover: { id: FILMED_SET.session.id, name: 'Pankrat' } } }
  let live: Schemas['LiveVideo'] | null = null
  await page.clock.install({ time: NOW })
  await page.route(isOnAirRequest, (route) =>
    route.fulfill({ json: { ok: true, live, current: { set: ON_AIR, startedAt: new Date(NOW.getTime() - 60 * 1000).toISOString(), durationMs: 60 * 60 * 1000 }, upcoming: [] } }),
  )
  await page.goto('/')
  // Where the bar, the set's artist or the live's title, and the set's date or since when the live is on, are from top to
  // bottom: the same whichever is on air.
  const placed = () =>
    Promise.all([bar(page), bar(page).locator('.player-artist'), bar(page).locator('.player-meta')].map(async (part) => {
      const { top, height } = await boxOf(part)
      return { top, height }
    }))
  await page.getByRole('button', { name: "voir l'image" }).click()
  await expect(youtube(page)).toHaveAttribute('data-calls', /, play$/)
  await videoPlays(youtube(page))
  const before = await placed()

  // The player asks what's on air every 30 seconds.
  live = LIVE
  await page.clock.runFor(30 * 1000)
  await expect(youtube(page)).toHaveAttribute('data-calls', new RegExp(`, load ${LIVE.id}$`))
  await expect(bar(page).locator('.player-label')).toHaveText('live')
  expect(await placed()).toEqual(before)
  await videoPlays(youtube(page))

  live = null
  await page.clock.runFor(30 * 1000)
  await expect(youtube(page)).toHaveAttribute('data-calls', new RegExp(`, load ${FILMED_VIDEO} at [\\d.]+$`))
  await expect(bar(page).locator('.player-label')).toHaveText('rediffusion')
  await expect(youtube(page)).toHaveAttribute('data-loads', '1')
})
