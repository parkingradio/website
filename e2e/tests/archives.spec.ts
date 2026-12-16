import type { Page } from '@playwright/test'
import { addDays, quebecDayAndTime } from '../../client/src/quebec-time.ts'
import { test, expect, longDay, scrollsSideways, withFeature } from './fixtures.ts'

// Archives, with the `nouvelles-archives` flag on, which lists the recorded sets of the announced sessions, with the
// seeded sessions (see seed-data.ts). Other tests announce sessions of their own, so these only look for the seeded
// ones. Requests to other sites are blocked (see fixtures.ts), so covers don't load, but still link to the videos. With
// the flag off, the page is SoundCloud's player, which navigation.spec.ts reaches.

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

test('Archives lists the recorded sets by month, their covers linking to their videos, and their public tracks', async ({ page, isMobile }) => {
  // Two artists back to back, on YouTube and SoundCloud.
  const together = lineOf(page, 'NUIT BLANCHE / Œillet')
  const cover = together.getByRole('link', { name: `youtube : NUIT BLANCHE / Œillet, ${dayAgo(24)}` })
  await expect(cover).toHaveAttribute('href', 'https://www.youtube.com/watch?v=V6ydTaH4Uls')
  await expect(cover).toHaveAttribute('target', '_blank')
  const track = together.getByRole('link', { name: `soundcloud : NUIT BLANCHE / Œillet, ${dayAgo(24)}` })
  await expect(track).toHaveAttribute('href', 'https://soundcloud.com/parkingdotradio/mayb')
  await expect(track).toHaveText('soundcloud ↗', { useInnerText: true })
  await expect(together.locator('.artist')).toHaveCSS('text-transform', 'uppercase')
  await expect(together.getByRole('button', { name: 'jungle' })).toBeVisible()

  // Only on SoundCloud: a placeholder, which isn't a link, in place of its cover.
  const soundcloudOnly = lineOf(page, 'COMÈTE')
  await expect(soundcloudOnly.locator('.cover .cover-placeholder')).toBeVisible()
  await expect(soundcloudOnly.getByRole('link')).toHaveCount(1)

  // A private track, which isn't linked to.
  const privateTrack = lineOf(page, 'Clémentine Brûlée')
  await expect(privateTrack.getByRole('link')).toHaveCount(1)
  await expect(privateTrack.getByRole('link')).toHaveAttribute('href', 'https://www.youtube.com/watch?v=oNdEcOmMuN1')
  // Without a cover, since YouTube has no thumbnail for its video: the placeholder, as the link, not underlined.
  await expect(privateTrack.getByRole('link').locator('.cover-placeholder')).toBeVisible()
  await expect(privateTrack.getByRole('link')).toHaveCSS('text-decoration-line', 'none')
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

test("Archives shows the staff picks, in the server's order, while it is not filtering", async ({ page }) => {
  const picks = page.getByRole('region', { name: '℗picks' })
  // In the server's order: the most recent event first, then each event's sets in their order.
  const seeded = [
    ...['NUIT BLANCHE / Œillet', 'Talia', 'SIRÈNE', 'ARGILE', 'LUMEN 9', 'TERRAFORMEUSE', 'Grillage', 'Grillage / Pied-de-Biche'],
    ...['VOLTIGE', 'K-RHUM', 'SILEX', 'Nadia Belle-Île', 'ORAGE', 'Cassis Noir', 'TROPIQUE'],
  ]
  await expect(picks.locator('.card').first()).toBeVisible()
  const artists = await picks.locator('.card .artist').allTextContents()
  expect(artists.filter((artist) => seeded.includes(artist))).toEqual(seeded)
  await expect(picks.locator('.card').filter({ hasText: 'Talia' }).locator('.date')).toHaveText(new RegExp(`^${dayAgo(33).replace(/^\S+ /, '')}$`))
  // A takeover's, with its event.
  await expect(picks.locator('.card').filter({ has: page.locator('.artist').getByText('Grillage', { exact: true }) }).locator('.tag')).toHaveText('SAUT DE CLÔTURE TAKEOVER')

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
  // The tops of the cards' dates and tags, of each row of cards, by the top of their covers.
  const rows = (cards: string) =>
    page.locator(cards).evaluateAll((cards) => {
      const top = (card: Element, part: string) => Math.round(card.querySelector(part)!.getBoundingClientRect().top)
      const rows = new Map<number, Set<string>>()
      for (const card of cards) {
        const row = rows.get(top(card, '.cover')) ?? new Set()
        row.add(`${top(card, '.date')} ${top(card, '.tags')}`)
        rows.set(top(card, '.cover'), row)
      }
      return [...rows.values()].map((row) => row.size)
    })

  // Among them, "NUIT BLANCHE / Œillet", whose artist takes two lines in the grid, and on phones in ℗picks too.
  await expect(page.locator('.picks .card').first()).toBeVisible()
  expect(await rows('.picks .card')).toEqual([1])
  await page.getByRole('button', { name: 'grille' }).click()
  await expect(cardOf(page, 'NUIT BLANCHE / Œillet')).toBeVisible()
  expect((await rows('.month .card')).every((size) => size === 1)).toBe(true)
})
