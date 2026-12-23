import type { Page } from '@playwright/test'
import { addDays, quebecDayAndTime } from '../../client/src/quebec-time.ts'
import { test, expect, longDay, playedTo, playerAudio, scrollsSideways, standInMedia, streamOf, withFeature } from './fixtures.ts'

// Archives, with the `nouvelles-archives` flag on, which lists the recorded sets of the announced sessions, with the
// seeded sessions (see seed-data.ts), and plays them in the player. Other tests announce sessions of their own, so these
// only look for the seeded ones. Requests to other sites are blocked (see fixtures.ts), so covers don't load. The stand-in
// for SoundCloud gives no streams, so the tests that play a set give it a stream of their own, which the browser plays as
// `standInMedia` has it. With the flag off, the page is SoundCloud's player, which navigation.spec.ts reaches.

// The line, in the list, or the card, in the grid or in ℗picks, of the set whose artist is `artist`.
const lineOf = (page: Page, artist: string) => page.locator('.month .set').filter({ has: page.locator('.artist').getByText(artist, { exact: true }) })
const cardOf = (page: Page, artist: string) => page.locator('.month .card').filter({ has: page.locator('.artist').getByText(artist, { exact: true }) })

// The day `days` days from today, in Québec, as screen readers hear it in the names of links, e.g. "dimanche 22
// novembre 2026".
const dayAgo = (days: number) => longDay(addDays(quebecDayAndTime(new Date()).day, -days))

const search = (page: Page) => page.getByRole('textbox', { name: 'Rechercher un artiste, un événement ou un genre' })

test.beforeEach(async ({ page }) => {
  await withFeature(page, 'nouvelles-archives')
  await page.goto('/archives')
})

test('Archives lists the recorded sets by month, those on SoundCloud with their ▶, and their public tracks', async ({ page, isMobile }) => {
  // Two artists back to back, on YouTube and SoundCloud, whose video isn't linked to.
  const together = lineOf(page, 'NUIT BLANCHE / Œillet')
  await expect(together.getByRole('button', { name: `écouter : NUIT BLANCHE / Œillet, ${dayAgo(24)}` })).toBeVisible()
  await expect(together.getByRole('link')).toHaveCount(1)
  const track = together.getByRole('link', { name: `soundcloud : NUIT BLANCHE / Œillet, ${dayAgo(24)}` })
  await expect(track).toHaveAttribute('href', 'https://soundcloud.com/parkingdotradio/mayb')
  await expect(track).toHaveText('soundcloud ↗', { useInnerText: true })
  await expect(together.locator('.artist')).toHaveCSS('text-transform', 'uppercase')
  await expect(together.getByRole('button', { name: 'jungle' })).toBeVisible()

  // Only on SoundCloud: a placeholder in place of its cover.
  const soundcloudOnly = lineOf(page, 'COMÈTE')
  await expect(soundcloudOnly.locator('.cover .cover-placeholder')).toBeVisible()
  await expect(soundcloudOnly.getByRole('link')).toHaveCount(1)
  await expect(soundcloudOnly.getByRole('button', { name: /^écouter : COMÈTE,/ })).toBeVisible()

  // A private track, which isn't linked to, but can be played. Without a cover, since YouTube has no thumbnail for its
  // video: the placeholder.
  const privateTrack = lineOf(page, 'Clémentine Brûlée')
  await expect(privateTrack.getByRole('link')).toHaveCount(0)
  await expect(privateTrack.getByRole('button', { name: /^écouter : Clémentine Brûlée,/ })).toBeVisible()
  await expect(privateTrack.locator('.cover-placeholder')).toBeVisible()

  // Only on YouTube: it can't be played, and its cover is only a picture.
  const videoOnly = lineOf(page, 'ARGILE')
  await expect(videoOnly.getByRole('button', { name: /^écouter/ })).toHaveCount(0)
  await expect(videoOnly.getByRole('link')).toHaveCount(0)
  // A takeover's, which shows its event, in lowercase.
  const event = privateTrack.locator('.tag').getByText('ONDE COMMUNE TAKEOVER', { exact: true })
  await expect(event).toHaveCSS('text-transform', 'lowercase')
  // Guest mixes don't show theirs.
  await expect(lineOf(page, 'SIRÈNE').locator('.tag')).toHaveCount(0)

  // On desktops, only the most common genres show, and on phones, they all do, in a row that scrolls sideways, while
  // the page doesn't.
  const genres = page.getByRole('group', { name: 'genres' })
  if (isMobile) {
    await expect(genres.getByRole('button', { name: /^\+ \d+ genres?$/ })).toHaveCount(0)
    expect(await genres.evaluate((row) => row.scrollWidth > row.clientWidth)).toBe(true)
  } else {
    await expect(genres.getByRole('button', { name: /^\+ \d+ genres?$/ })).toBeVisible()
  }
  expect(await scrollsSideways(page)).toBe(false)
})

test("Archives shows the week's staff picks, in the server's order, while it is not filtering", async ({ page }) => {
  const picks = page.getByRole('region', { name: '℗picks' })
  // In the server's order: the most recent event first, then each event's sets in their order. All the seeded ones that
  // can be shown, as many as the public is shown at a time.
  const seeded = ['NUIT BLANCHE / Œillet', 'Reinette Jr', 'Talia', 'KALMAR', 'SYNTH3TIC ÉCHO', 'SIRÈNE', 'PLUMEFEUTRE', 'TERRAFORMEUSE']
  await expect(picks.locator('.card .artist')).toHaveText(seeded)
  await expect(picks.locator('.card').filter({ hasText: 'Talia' }).locator('.date')).toHaveText(new RegExp(`^${dayAgo(33).replace(/^\S+ /, '')}$`))
  // A takeover's, with its event.
  await expect(picks.locator('.card').filter({ hasText: 'TERRAFORMEUSE' }).locator('.tag')).toHaveText('HAIE VIVE TAKEOVER')

  await search(page).fill('talia')
  await expect(picks).toHaveCount(0)
  await expect(lineOf(page, 'Talia')).toBeVisible()
  await page.getByRole('button', { name: 'effacer la recherche' }).click()
  await expect(search(page)).toBeFocused()
  await expect(picks).toBeVisible()
})

test("Archives searches the sets, and filters them by month and genre, a set's genre included", async ({ page }) => {
  const counts = page.locator('.counts')
  await expect(counts).toHaveText(/^\d+ sets$/)

  await search(page).fill('oeillet')
  await expect(lineOf(page, 'NUIT BLANCHE / Œillet')).toBeVisible()
  await expect(lineOf(page, 'COMÈTE')).toHaveCount(0)
  await expect(counts).toHaveText(/^1 sur \d+ sets$/)
  await search(page).fill('')

  // The month of the sets of 24 days ago, which the menu shows black once chosen, as the pressed buttons are.
  const months = page.getByRole('combobox', { name: 'mois' })
  await expect(months).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await months.selectOption(addDays(quebecDayAndTime(new Date()).day, -24).slice(0, 7))
  await expect(lineOf(page, 'COMÈTE')).toBeVisible()
  await expect(lineOf(page, 'TERRAFORMEUSE')).toHaveCount(0)
  await expect(months).toHaveCSS('background-color', 'rgb(0, 0, 0)')
  await months.selectOption('')
  await expect(months).toHaveCSS('background-color', 'rgb(255, 255, 255)')

  // A set's genre selects it in the filters, which then have the focus.
  await lineOf(page, 'COMÈTE').getByRole('button', { name: 'reggae / dub' }).click()
  const genre = page.getByRole('group', { name: 'genres' }).getByRole('button', { name: /^reggae \/ dub \d+$/ })
  await expect(genre).toHaveAttribute('aria-pressed', 'true')
  await expect(genre).toBeFocused()
  await expect(lineOf(page, 'COMÈTE')).toBeVisible()
  await expect(lineOf(page, 'NUIT BLANCHE / Œillet')).toHaveCount(0)

  // In the grid, as a card.
  await page.getByRole('button', { name: 'grille' }).click()
  await expect(cardOf(page, 'COMÈTE')).toBeVisible()
  await page.getByRole('button', { name: 'tout effacer' }).click()
  await expect(cardOf(page, 'NUIT BLANCHE / Œillet')).toBeVisible()
  expect(await scrollsSideways(page)).toBe(false)
})

test("Archives lines up the cards' dates, events and genres, in ℗picks and across the grid's rows", async ({ page }) => {
  // How far apart the tops of the cards' dates, and of their tags, are in each row of cards, by the top of their covers,
  // in pixels. Browsers place them within a fraction of a pixel.
  const spreads = (cards: string) =>
    page.locator(cards).evaluateAll((cards) => {
      const top = (card: Element, part: string) => card.querySelector(part)!.getBoundingClientRect().top
      const rows = new Map<number, Element[]>()
      for (const card of cards) {
        const row = Math.round(top(card, '.cover'))
        rows.set(row, [...(rows.get(row) ?? []), card])
      }
      const spread = (tops: number[]) => Math.max(...tops) - Math.min(...tops)
      return [...rows.values()].flatMap((row) => ['.date', '.tags'].map((part) => spread(row.map((card) => top(card, part)))))
    })

  // Among them, "NUIT BLANCHE / Œillet", whose artist takes two lines in the grid, and on phones in ℗picks too.
  await expect(page.locator('.picks .card').first()).toBeVisible()
  const picks = await spreads('.picks .card')
  // Those of the dates and of the tags of a single row.
  expect(picks).toHaveLength(2)
  expect(Math.max(...picks)).toBeLessThan(0.5)
  await page.getByRole('button', { name: 'grille' }).click()
  await expect(cardOf(page, 'NUIT BLANCHE / Œillet')).toBeVisible()
  expect(Math.max(...(await spreads('.month .card')))).toBeLessThan(0.5)
})

// A stream of `durationS` seconds for every set, which the browser plays as `standInMedia` has it.
async function withStreams(page: Page, durationS = 3600) {
  await page.addInitScript(standInMedia, { durationS })
  await page.route(
    (url) => streamOf(url) !== undefined,
    (route) => route.fulfill({ json: { ok: true, url: `https://cdn.test/${streamOf(route.request().url())}.m3u8`, expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString() } }),
  )
}

const bar = (page: Page) => page.getByRole('region', { name: 'lecteur' })

test('Archives plays a set in the player, which moves through it, until the radio is played again', async ({ page, isMobile }) => {
  await withStreams(page)
  await page.goto('/archives')
  const radioHeight = (await bar(page).boundingBox())!.height
  const together = lineOf(page, 'NUIT BLANCHE / Œillet')
  await together.getByRole('button', { name: `écouter : NUIT BLANCHE / Œillet, ${dayAgo(24)}` }).click()

  // The bar shows it, as high as the radio's, with its progress once its stream has said how long it lasts.
  const player = bar(page)
  await expect(player).toHaveClass(/\barchive\b/)
  await expect(player.locator('.player-artist')).toHaveText('NUIT BLANCHE / Œillet')
  await expect(player.locator('.player-event')).toHaveText('archives')
  const position = player.getByRole('slider', { name: 'position' })
  await expect(position).toBeEnabled()
  await expect(player.locator('.player-time').last()).toHaveText('1:00:00')
  expect((await player.boundingBox())!.height).toBe(radioHeight)
  await expect(together.locator('.equalizer')).toBeVisible()
  await expect(together.getByRole('button', { name: `pause : NUIT BLANCHE / Œillet, ${dayAgo(24)}` })).toBeVisible()
  // On phones, only its play button, "archives" and the artist, with its progress, « ● direct » and the speaker.
  for (const part of ['.player-cover', '.player-session', '.player-link']) await expect(player.locator(part)).toBeVisible({ visible: !isMobile })
  await expect(player.getByRole('button', { name: 'direct : écouter la radio' })).toBeVisible()
  await expect(player.getByRole('button', { name: /son$/ })).toBeVisible()
  expect(await scrollsSideways(page)).toBe(false)

  // It plays on, and moves through it with the keyboard, by 10 seconds from where it is.
  await playedTo(page, 754)
  await expect(player.locator('.player-time').first()).toHaveText('12:34')
  await position.focus()
  await page.keyboard.press('ArrowRight')
  await expect.poll(async () => (await playerAudio(page)).time).toBe(764)

  // Paused, from Archives, it keeps its position.
  await together.getByRole('button', { name: /^pause : NUIT BLANCHE/ }).click()
  await expect(player.getByRole('button', { name: `écouter : NUIT BLANCHE / Œillet, ${dayAgo(24)}` })).toBeVisible()
  expect(await playerAudio(page)).toMatchObject({ playing: false, time: 764 })

  // « ● direct » plays the radio instead.
  await player.getByRole('button', { name: 'direct : écouter la radio' }).click()
  await expect(player).not.toHaveClass(/\barchive\b/)
  await expect(player.locator('.player-label')).toHaveText('rediffusion')
  await expect(together.locator('.equalizer')).toHaveCount(0)
})

test('Archives plays a set from its card, in the grid and in ℗picks, its ▶ shown on screens that can’t hover', async ({ page }) => {
  await withStreams(page)
  await page.goto('/archives')
  const pick = page.locator('.picks .card').filter({ has: page.locator('.artist').getByText('Talia', { exact: true }) })
  const cover = pick.getByRole('button', { name: /^écouter : Talia,/ })
  // As the browser says, since Playwright's WebKit says its phones can hover, unlike Safari on iPhones.
  const canHover = await page.evaluate(() => matchMedia('(hover: hover)').matches)
  await expect(cover.locator('.cover-play')).toBeVisible({ visible: !canHover })
  await cover.click()
  await expect(bar(page).locator('.player-artist')).toHaveText('Talia')
  await expect(pick.getByRole('button', { name: /^pause : Talia,/ }).locator('.cover-play')).toBeVisible()
  await expect(pick.locator('.equalizer')).toBeVisible()

  // At its end, it stays in the bar, and plays again from its start.
  await playedTo(page, 'end')
  await expect(bar(page).getByRole('button', { name: /^écouter : Talia,/ })).toBeVisible()
  await expect(bar(page)).toHaveClass(/\barchive\b/)

  await page.getByRole('button', { name: 'grille' }).click()
  await cardOf(page, 'COMÈTE').getByRole('button', { name: /^écouter : COMÈTE,/ }).click()
  await expect(bar(page).locator('.player-artist')).toHaveText('COMÈTE')
  await expect(cardOf(page, 'COMÈTE').locator('.equalizer')).toBeVisible()
  expect(await scrollsSideways(page)).toBe(false)
})

test('Archives says when a set can’t be played, for now or at all', async ({ page }) => {
  // Talia's set, which the server says can't be played at all, while the others can't be for now.
  await page.goto('/archives')
  const talia = await page.evaluate(async () => {
    const { sets } = await (await fetch('/api/sets?recorded=true&cancelled=false')).json()
    return (sets as { id: string; performers: { name: string }[] }[]).find(({ performers }) => performers.map(({ name }) => name).join(' / ') === 'Talia')!.id
  })
  await page.route(
    (url) => streamOf(url) !== undefined,
    (route) =>
      streamOf(route.request().url()) === talia
        ? route.fulfill({ status: 404, json: { ok: false, error: 'Not a public set that can be played' } })
        : route.fulfill({ status: 503, json: { ok: false, error: 'This set cannot be played right now' } }),
  )

  await lineOf(page, 'COMÈTE').getByRole('button', { name: /^écouter : COMÈTE,/ }).click()
  await expect(bar(page).getByRole('status')).toHaveText('ce set ne peut pas être joué pour le moment')
  await expect(bar(page).getByRole('button', { name: /^écouter : COMÈTE,/ })).toBeEnabled()

  const line = lineOf(page, 'Talia')
  await line.getByRole('button', { name: /^écouter : Talia,/ }).click()
  await expect(bar(page).getByRole('status')).toHaveText('ce set ne peut pas être joué')
  await expect(bar(page).getByRole('button', { name: /^écouter : Talia,/ })).toBeDisabled()
  await expect(line.getByRole('button', { name: /^écouter : Talia,/ })).toBeDisabled()
})
