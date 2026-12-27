import type { Page } from '@playwright/test'
import { addDays, formatMonth, monthOf, quebecDayAndTime } from '../../client/src/quebec-time.ts'
import { test, expect, artistOf, boxOf, expectFadesAsItScrolls, follow, GUTTER, longDay, playedTo, playerAudio, scrollsSideways, setVideo, standInMedia, streamOf, tabToNext, videoPlays, wholeItems, withFeature } from './fixtures.ts'
import type { Schemas } from './fixtures.ts'

// Archives, with the `nouvelles-archives` flag on, which lists the recorded sets of the announced sessions, with the
// seeded sessions (see seed-data.ts), and plays them in the player. Other tests announce sessions of their own, so these
// only look for the seeded ones. Requests to other sites are blocked (see fixtures.ts), so covers don't load. The stand-in
// for SoundCloud gives no streams, so the tests that play a set give it a stream of their own, which the browser plays as
// `standInMedia` has it, and their videos play through the stand-in for YouTube's player (see `stubYouTube` in
// fixtures.ts). With the flag off, the page is SoundCloud's player, which navigation.spec.ts reaches.

// The line, in the list, or the card, in the grid or in ℗picks, of the set whose artist is `artist`.
const lineOf = (page: Page, artist: string) => page.locator('.month .set').filter({ has: page.locator('.artist').getByText(artist, { exact: true }) })
const cardOf = (page: Page, artist: string) => page.locator('.month .card').filter({ has: page.locator('.artist').getByText(artist, { exact: true }) })

// The day `days` days from today, in Québec, as screen readers hear it in the names of links, e.g. "dimanche 22
// novembre 2026".
const dayAgo = (days: number) => longDay(addDays(quebecDayAndTime(new Date()).day, -days))

const search = (page: Page) => page.getByRole('textbox', { name: 'Rechercher un artiste, un événement, un genre ou une date' })

test.beforeEach(async ({ page }) => {
  await withFeature(page, 'nouvelles-archives')
  await page.goto('/archives')
})

test('Archives lists the recorded sets by month, those on SoundCloud with their ▶, and their tracks, except on phones', async ({ page, isMobile }) => {
  // Two artists back to back, on YouTube and SoundCloud, whose video isn't linked to.
  const together = lineOf(page, 'NUIT BLANCHE / Œillet')
  await expect(together.getByRole('button', { name: `écouter : NUIT BLANCHE / Œillet, ${dayAgo(24)}` })).toBeVisible()
  // On phones, no link that the keyboard or screen readers could reach either.
  await expect(together.getByRole('link')).toHaveCount(isMobile ? 0 : 1)
  if (!isMobile) {
    const track = together.getByRole('link', { name: `soundcloud : NUIT BLANCHE / Œillet, ${dayAgo(24)}` })
    await expect(track).toHaveAttribute('href', 'https://soundcloud.com/parkingdotradio/mayb')
    await expect(track).toHaveText('soundcloud ↗', { useInnerText: true })
  }
  await expect(together.locator('.artist')).toHaveCSS('text-transform', 'uppercase')
  await expect(together.getByRole('button', { name: 'jungle' })).toBeVisible()

  // Only on SoundCloud: a placeholder in place of its cover.
  const soundcloudOnly = lineOf(page, 'COMÈTE')
  await expect(soundcloudOnly.locator('.cover .cover-placeholder')).toBeVisible()
  await expect(soundcloudOnly.getByRole('link')).toHaveCount(isMobile ? 0 : 1)
  await expect(soundcloudOnly.getByRole('button', { name: /^écouter : COMÈTE,/ })).toBeVisible()

  // A takeover's, which shows its event, in lowercase. Without a cover, since YouTube has no thumbnail for its video: the
  // placeholder.
  const ofTakeover = lineOf(page, 'Clémentine Brûlée')
  await expect(ofTakeover.locator('.cover-placeholder')).toBeVisible()
  const event = ofTakeover.locator('.tag').getByText('ONDE COMMUNE TAKEOVER', { exact: true })
  await expect(event).toHaveCSS('text-transform', 'lowercase')
  // Guest mixes don't show theirs.
  await expect(lineOf(page, 'SIRÈNE').locator('.tag')).toHaveCount(0)

  // Only on YouTube: it can't be played, and its cover is only a picture.
  const videoOnly = lineOf(page, 'ARGILE')
  await expect(videoOnly.getByRole('button', { name: /^écouter/ })).toHaveCount(0)
  await expect(videoOnly.getByRole('link')).toHaveCount(0)

  // On desktops, only the most common genres show, and on phones, they all do, in a row that scrolls sideways, while
  // the page doesn't.
  const genres = page.getByRole('group', { name: 'genres' })
  if (isMobile) {
    await expect(genres.getByRole('button', { name: /^\+ \d+ genres?$/ })).toHaveCount(0)
    expect(await genres.evaluate((row) => row.scrollWidth > row.clientWidth)).toBe(true)
    await expectFadesAsItScrolls(genres)
  } else {
    await expect(genres.getByRole('button', { name: /^\+ \d+ genres?$/ })).toBeVisible()
  }
  expect(await scrollsSideways(page)).toBe(false)
})

test('Archives keeps the genre that the keyboard focuses clear of the fades, on phones, where they scroll sideways', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'The genres only scroll sideways on phones')
  const genres = page.getByRole('group', { name: 'genres' })
  await page.getByRole('button', { name: 'grille' }).focus()
  for (let i = 0; i < 8; i++) {
    await tabToNext(page)
    await expect(genres.getByRole('button').nth(i)).toBeFocused()
    await expect.poll(() => wholeItems(genres, 'button')).toContain(i)
  }
})

test("Archives shows the week's staff picks, in the server's order, while it is not filtering", async ({ page }) => {
  const picks = page.getByRole('region', { name: '℗picks' })
  // In the server's order: the most recent event first, then each event's sets in their order. All the seeded ones that
  // can be shown, as many as the public is shown at a time.
  const seeded = ['NUIT BLANCHE / Œillet', 'Reinette Jr', 'Talia', 'KALMAR', 'SYNTH3TIC ÉCHO', 'SIRÈNE', 'PLUMEFEUTRE', 'TERRAFORMEUSE']
  await expect(picks.locator('.card .artist')).toHaveText(seeded)
  await expectFadesAsItScrolls(picks.locator('.picks-row'))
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

test("Archives searches the sets, by month too, and filters them by genre, a set's genre included", async ({ page }) => {
  const counts = page.locator('.counts')
  await expect(counts).toHaveText(/^\d+ sets$/)

  await search(page).fill('oeillet')
  await expect(lineOf(page, 'NUIT BLANCHE / Œillet')).toBeVisible()
  await expect(lineOf(page, 'COMÈTE')).toHaveCount(0)
  await expect(counts).toHaveText(/^1 sur \d+ sets$/)

  // The month of the sets of 24 days ago, e.g. "novembre 2026", which TERRAFORMEUSE's, of 80 days ago, is never of.
  await search(page).fill(formatMonth(monthOf(addDays(quebecDayAndTime(new Date()).day, -24))))
  await expect(lineOf(page, 'COMÈTE')).toBeVisible()
  await expect(lineOf(page, 'TERRAFORMEUSE')).toHaveCount(0)
  await search(page).fill('')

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
    (route) => route.fulfill({ json: { ok: true, url: `https://cdn.test/${streamOf(route.request().url())}.m3u8`, format: 'aac', expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString() } }),
  )
}

const bar = (page: Page) => page.getByRole('region', { name: 'lecteur' })

test('Archives plays a set in the player, which moves through it, until the radio is played again', async ({ page, isMobile }) => {
  await withStreams(page)
  await page.goto('/archives')
  const radioHeight = (await bar(page).boundingBox())!.height
  const together = lineOf(page, 'NUIT BLANCHE / Œillet')
  const icon = together.locator('.cover-play')
  await expect(icon).toBeHidden()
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
  // What its cover does shows over it, though it's neither hovered nor focused, but never on phones, which can't hover.
  await expect(icon).toBeVisible({ visible: !isMobile })
  await expect(together.getByRole('button', { name: `pause : NUIT BLANCHE / Œillet, ${dayAgo(24)}` })).toBeVisible()
  // On phones, only its play button, "archives" and the artist, with its progress, « radio » and the speaker.
  for (const part of ['.player-cover', '.player-session', '.player-link']) await expect(player.locator(part)).toBeVisible({ visible: !isMobile })
  const radio = player.getByRole('button', { name: 'écouter la radio', exact: true })
  await expect(radio).toHaveText(isMobile ? 'radio' : 'écouter la radio', { useInnerText: true })
  // It's as short on a tablet held upright, and up to the width where the navigation links are in the bar.
  if (!isMobile) {
    const { height } = page.viewportSize()!
    for (const [width, text] of [[900, 'radio'], [901, 'écouter la radio']] as const) {
      await page.setViewportSize({ width, height })
      await expect(radio).toHaveText(text, { useInnerText: true })
    }
  }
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

  // « écouter la radio » plays the radio instead.
  await radio.click()
  await expect(player).not.toHaveClass(/\barchive\b/)
  await expect(player.locator('.player-label')).toHaveText('rediffusion')
  await expect(together.locator('.equalizer')).toHaveCount(0)
})

test('Archives plays a set from its card, in the grid and in ℗picks, with its video if it has one', async ({ page, isMobile }) => {
  await withStreams(page)
  await page.goto('/archives')
  const pick = page.locator('.picks .card').filter({ has: page.locator('.artist').getByText('Talia', { exact: true }) })
  const cover = pick.getByRole('button', { name: /^voir la vidéo : Talia,/ })
  await expect(cover).toBeVisible()
  await expect(cover.locator('.cover-play')).toBeHidden()
  await cover.click()
  await expect(bar(page).locator('.player-artist')).toHaveText('Talia')
  await expect(setVideo(page)).toBeVisible()
  await videoPlays(page)
  await expect(pick.getByRole('button', { name: /^mettre la vidéo en pause : Talia,/ }).locator('.cover-play')).toBeVisible({ visible: !isMobile })
  await expect(pick.locator('.equalizer')).toBeVisible()

  // In the grid, a set without a video plays without one, in its place.
  await page.getByRole('button', { name: 'grille' }).click()
  await cardOf(page, 'COMÈTE').getByRole('button', { name: /^écouter : COMÈTE,/ }).click()
  await expect(setVideo(page)).toHaveCount(0)
  await expect(bar(page).locator('.player-artist')).toHaveText('COMÈTE')

  // At its end, it stays in the bar, and plays again from its start.
  await playedTo(page, 'end')
  await expect(bar(page).getByRole('button', { name: /^écouter : COMÈTE,/ })).toBeVisible()
  await expect(bar(page)).toHaveClass(/\barchive\b/)
  await expect(cardOf(page, 'COMÈTE').locator('.equalizer')).toBeVisible()
  expect(await scrollsSideways(page)).toBe(false)
})

test('Archives plays a set’s video from its cover in the list, from the keyboard too, floating from page to page, and closes it', async ({ page, hasDrawer, isMobile }) => {
  await withStreams(page)
  await page.goto('/archives')
  const line = lineOf(page, 'Talia')
  const play = line.getByRole('button', { name: /^écouter : Talia,/ })
  await expect(play).toBeVisible()
  // The cover is a button of its own, right after ▶, whose icon shows once it has the focus, except on phones.
  await play.focus()
  await tabToNext(page)
  const cover = line.getByRole('button', { name: `voir la vidéo : Talia, ${dayAgo(33)}` })
  await expect(cover).toBeFocused()
  await expect(cover.locator('.cover-play')).toBeVisible({ visible: !isMobile })
  await page.keyboard.press('Enter')
  const video = page.locator('.youtube-stand-in')
  await expect(setVideo(page)).toBeVisible()
  await expect(video).toHaveAttribute('data-calls', /^load \S+ at 0$/)
  // With YouTube's own controls, its fullscreen button included.
  const playerVars = JSON.parse((await video.getAttribute('data-player-vars'))!)
  expect(playerVars).toMatchObject({ playsinline: 1 })
  for (const hidden of ['controls', 'fs', 'disablekb']) expect(playerVars).not.toHaveProperty(hidden)
  await videoPlays(page)
  await expect(line.getByRole('button', { name: /^mettre la vidéo en pause : Talia,/ })).toBeVisible()
  await expect(bar(page).locator('.player-time').last()).toHaveText('1:00:00')
  expect(await scrollsSideways(page)).toBe(false)

  // At the bottom right, clear of the bar, 200 px high.
  expect(await boxOf(setVideo(page))).toMatchObject({ right: page.viewportSize()!.width - GUTTER, bottom: (await boxOf(bar(page))).top - GUTTER })
  expect((await boxOf(video)).height).toBe(200)

  // It goes on on another page, without loading again.
  await follow(page, hasDrawer, 'contribuer')
  await expect(page).toHaveURL(/\/contribuer$/)
  await expect(setVideo(page)).toBeVisible()
  await expect(video).toHaveAttribute('data-loads', '1')

  // « × » closes it, and pauses the set, which the bar then plays without its video.
  await setVideo(page).getByRole('button', { name: 'fermer la vidéo' }).click()
  await expect(setVideo(page)).toHaveCount(0)
  await expect(video).toBeHidden()
  await bar(page).getByRole('button', { name: /^écouter : Talia,/ }).click()
  await expect.poll(() => playerAudio(page)).toMatchObject({ playing: true, src: expect.stringContaining('.m3u8') })
  await expect(setVideo(page)).toHaveCount(0)
})

test('Archives has each set’s ▶ before its artist on narrow screens, with its event and genres under both, and room to tap around it', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'larger screens have it before the cover')
  await withStreams(page)
  const long = 'Clémentine Brûlée-Desrochers et les Très Longues Marées du Fleuve'
  await page.route(
    (url) => url.pathname === '/api/sets',
    async (route) => {
      const response = await route.fetch()
      const body: { sets: Schemas['PublicSet'][] } = await response.json()
      body.sets.find((set) => artistOf(set) === 'COMÈTE')!.performers[0].name = long
      await route.fulfill({ response, json: body })
    },
  )
  await page.goto('/archives')
  const [talia, wrapped] = [lineOf(page, 'Talia'), lineOf(page, long)]
  const button = talia.getByRole('button', { name: /^(écouter|pause) : Talia,/ })

  // The phone's own width, then a very narrow one.
  for (const viewport of [page.viewportSize()!, { width: 320, height: 700 }]) {
    await page.setViewportSize(viewport)
    const play = await boxOf(button)
    const artist = await boxOf(talia.locator('.artist'))
    const tags = await boxOf(talia.locator('.tags'))
    expect(play.left).toBeGreaterThan((await boxOf(talia.locator('.cover'))).right)
    expect(play.right).toBeLessThan(artist.left)
    expect(tags.left).toBe(play.left)
    expect(tags.top).toBeGreaterThanOrEqual(Math.max(play.bottom, artist.bottom))

    // A name that takes several lines wraps next to ▶, which is on its first line.
    const besideWrapped = await boxOf(wrapped.getByRole('button', { name: /^écouter/ }))
    const wrappedArtist = await boxOf(wrapped.locator('.artist'))
    expect(wrappedArtist.height).toBeGreaterThan(1.5 * artist.height)
    expect(wrappedArtist.left).toBe(artist.left)
    expect(Math.abs(besideWrapped.top - wrappedArtist.top - (play.top - artist.top))).toBeLessThanOrEqual(1)
    expect((await boxOf(wrapped.locator('.tags'))).top).toBeGreaterThanOrEqual(wrappedArtist.bottom)

    // Without ▶, the artist takes its place.
    expect((await boxOf(lineOf(page, 'ARGILE').locator('.artist'))).left).toBe(play.left)
    expect(await scrollsSideways(page)).toBe(false)

    // Near ▶, the cover and the first of the event and genres still get their own taps, just inside their edges, and a
    // tap above ▶ and on its left, outside of its border, plays the set, without its video.
    await talia.scrollIntoViewIfNeeded()
    expect(
      await talia.evaluate((line) => {
        const [play, cover, tag] = [line.querySelector('button.play')!, line.querySelector('.cover')!, line.querySelector('.tags')!.firstElementChild!]
        const gets = (element: Element, x: number, y: number) => element.contains(document.elementFromPoint(x, y))
        const { right, top } = cover.getBoundingClientRect()
        return { cover: gets(cover, right - 3, top + 3), tag: gets(tag, play.getBoundingClientRect().left + 3, tag.getBoundingClientRect().top + 3) }
      }),
    ).toEqual({ cover: true, tag: true })
    await button.tap({ position: { x: -8, y: -8 } })
    await expect(button).toHaveAccessibleName(/^pause/)
    await expect(setVideo(page)).toHaveCount(0)
    await button.tap()
    await expect(button).toHaveAccessibleName(/^écouter/)
  }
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
