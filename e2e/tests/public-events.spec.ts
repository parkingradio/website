import type { Page } from '@playwright/test'
import { addDays, formatLongQuebecDay, formatMonth, monthOf, quebecDayAndTime, quebecInstant, shiftMonth, startOfWeek } from '../../client/src/quebec-time.ts'
import { nextFrames } from './drag.ts'
import { test, expect, boxOf, expectFadesAsItScrolls, scrollsSideways, withFeature } from './fixtures.ts'
import type { Schemas } from './fixtures.ts'

// Programmation, with the `nouvelle-programmation` flag on or off, and Synth Meetups, which list the public events, the
// announced sessions, with the seeded sessions (see seed-data.ts), and the calendar feed of them. Other tests announce
// sessions of their own, so these only look for the seeded ones.

// The line of the event titled `title`, on Programmation, once the flag is on.
const lineOf = (page: Page, title: string) => page.locator('li.event').filter({ has: page.locator('.tag.title').getByText(title, { exact: true }) })

test('Programmation lists the announced sessions by month, with a line each, and the current week', async ({ page, isMobile }) => {
  await withFeature(page, 'nouvelle-programmation')
  await page.goto('/programmation')

  // The synth meetup in two days, which has an event on RA and a flyer, which the server serves.
  const meetup = page.locator('li.event').filter({ has: page.getByRole('link', { name: `voir sur RA : SYNTH MEETUPS, ${longDay(2)}` }) })
  await expect(meetup.getByRole('link')).toHaveAttribute('href', 'https://ra.co/events/2403003')
  await expect(meetup.locator('.lineup')).toHaveText('OPEN JAM')
  const flyer = meetup.locator('.flyer img')
  await expect(flyer).toHaveAttribute('src', /^\/api\/events\/flyers\/[0-9a-f]{64}\/w320\.v2\.webp$/)
  await flyer.scrollIntoViewIfNeeded()
  await expect(flyer).toHaveJSProperty('naturalWidth', 320)
  if (isMobile) {
    await expect(meetup.getByRole('link')).toHaveText('RA ↗', { useInnerText: true })
    // The flyer is under the date, as wide as its column, left of the lineup.
    const [flyerBox, dateBox, mainBox] = await Promise.all(['.flyer', '.date', '.main'].map(async (part) => (await meetup.locator(part).boundingBox())!))
    expect(flyerBox.y).toBeGreaterThanOrEqual(dateBox.y + dateBox.height)
    expect(flyerBox.x).toBeCloseTo(dateBox.x, 0)
    expect(flyerBox.width).toBeCloseTo(dateBox.width, 0)
    expect(flyerBox.x + flyerBox.width).toBeLessThanOrEqual(mainBox.x)
  } else {
    await expect(meetup.getByRole('link')).toHaveText('voir sur RA ↗', { useInnerText: true })
  }
  // The title in lowercase, and the lineup in capitals.
  await expect(meetup.locator('.tag.title')).toHaveCSS('text-transform', 'lowercase')
  await expect(meetup.locator('.lineup')).toHaveCSS('text-transform', 'uppercase')

  // The current week, from Sunday, wherever today falls in it: which of the seeded events are in it depends on that (see
  // « cette semaine » below for its events).
  const week = page.locator('.week > ol > li')
  await expect(week).toHaveCount(7)
  const today = quebecDayAndTime(new Date()).day
  await expect(week.first().locator('time')).toHaveAttribute('datetime', startOfWeek(today))
  await expect(page.locator('.week [aria-current="date"] time')).toHaveAttribute('datetime', today)

  // The live performance, which has neither a flyer nor an event on RA.
  const live = lineOf(page, 'LIVE PERFORMANCE')
  await expect(live.locator('.lineup')).toHaveText('Ondine')
  await expect(live.locator('.times')).toHaveText('20 h – 21 h')
  await expect(live.getByRole('link', { includeHidden: true })).toHaveCount(0)

  // The cancelled takeover, crossed out, with the performers of its sets, which were cancelled with it.
  const cancelled = lineOf(page, 'LES NUITS BASSES TAKEOVER')
  await expect(cancelled).toContainText('annulé')
  await expect(cancelled.locator('.tag.title')).toHaveCSS('text-decoration-line', 'line-through')
  await expect(cancelled.locator('.lineup')).toHaveText('Sable Mouvant / Marée Basse')
  await expect(cancelled.getByRole('link')).toHaveAttribute('href', 'https://ra.co/events/2302002')

  // On a phone, the page doesn't scroll sideways, but the week does.
  expect(await scrollsSideways(page)).toBe(false)
  if (isMobile) {
    expect(await page.locator('.week > ol').evaluate((days) => days.scrollWidth > days.clientWidth)).toBe(true)
    await expectFadesAsItScrolls(page.locator('.week > ol'))
  }
})

test.describe('« cette semaine »', () => {
  // The browser is in another time zone than Québec's, whose days the page shows all the same.
  test.use({ timezoneId: 'Asia/Tokyo' })

  const event = (id: string, title: string, start: string, end: string, fields: Partial<Schemas['Event']> = {}): Schemas['Event'] => ({
    id, title, type: 'other', takeover: null, start, end, cancelled: false, description: '', flyer: null, raEvent: `https://ra.co/events/${id}`, sets: [], lineup: [], ...fields,
  })
  // As on Wednesday, December 9, 2026, at noon.
  const EVENTS: Schemas['Events'] = {
    ok: true,
    upcoming: [event('4', 'SOIR', '2026-12-09T20:00:00-05:00', '2026-12-09T22:00:00-05:00'), event('5', 'PLUS TARD', '2027-01-08T20:00:00-05:00', '2027-01-08T22:00:00-05:00')],
    past: [
      event('3', 'MATIN', '2026-12-09T08:00:00-05:00', '2026-12-09T10:00:00-05:00'),
      event('2', 'MARDI', '2026-12-08T20:00:00-05:00', '2026-12-08T22:00:00-05:00', { cancelled: true }),
      event('1', 'LUNDI', '2026-12-07T20:00:00-05:00', '2026-12-07T22:00:00-05:00'),
    ],
  }

  // Opens the page on `day`, at noon in Québec.
  async function openOn(page: Page, day: string) {
    await page.clock.setFixedTime(quebecInstant(day, '12:00')!)
    await withFeature(page, 'nouvelle-programmation')
    await page.route((url) => url.pathname === '/api/events', (route) => route.fulfill({ json: EVENTS }))
    await page.goto('/programmation')
    await expect(todayIn(page)).toHaveText(/auj\./)
  }
  const todayIn = (page: Page) => page.locator('.week [aria-current="date"]')
  const row = (page: Page) => page.locator('.week > ol')
  const arrow = (page: Page, name: 'semaine précédente' | 'semaine suivante') => page.getByRole('button', { name })
  const title = (page: Page) => page.locator('.week h2')

  test('shows the week from Sunday to Saturday, with what is past greyed out', async ({ page, isMobile }) => {
    await openOn(page, '2026-12-09')
    await expect(page.locator('.week-day')).toHaveText(['6 dim', '7 lun', '8 mar', '9 auj.', '10 demain', '11 ven', '12 sam'])

    const GREY = 'rgb(112, 112, 112)'
    const boxOfEvent = (title: string) => page.locator('.week ul li').filter({ hasText: title })
    for (const title of ['LUNDI', 'MATIN']) await expect(boxOfEvent(title).locator('.times')).toHaveCSS('color', GREY)
    await expect(boxOfEvent('SOIR').locator('.times')).not.toHaveCSS('color', GREY)
    await expect(boxOfEvent('MARDI').locator('.title')).toHaveCSS('text-decoration-line', 'line-through')
    await expect(page.locator('.week-day .day').nth(1)).toHaveCSS('color', GREY)
    await expect(todayIn(page).locator('.day')).toHaveCSS('background-color', 'rgb(0, 0, 0)')

    // The boxes link to the events on RA, past ones too, except on a phone, where the lists' lines do.
    const link = boxOfEvent('LUNDI').getByRole('link', { name: 'voir sur RA : LUNDI, lundi 7 décembre 2026' })
    if (isMobile) await expect(link).toHaveCount(0)
    else await expect(link).toHaveAttribute('href', 'https://ra.co/events/1')
  })

  test('shows the other weeks with its arrows, which stay in place whatever the title, even on the narrowest phones', async ({ page, isMobile }) => {
    if (isMobile) await page.setViewportSize({ width: 320, height: 568 })
    await openOn(page, '2026-12-09')
    const places = async () => [await boxOf(arrow(page, 'semaine précédente')), await boxOf(arrow(page, 'semaine suivante'))].map(({ left, top }) => [left, top])
    const before = await places()
    for (const name of ['semaine du 13 décembre', 'semaine du 20 décembre', 'semaine du 27 décembre', 'semaine du 3 janvier']) {
      await arrow(page, 'semaine suivante').click()
      await expect(title(page)).toHaveText(name)
      expect(await places()).toEqual(before)
    }
    expect(await scrollsSideways(page)).toBe(false)
  })

  test.describe('on phones, where the days scroll sideways', () => {
    test.skip(({ isMobile }) => !isMobile, 'The days only scroll sideways on narrow screens')

    // That today is at the start of the row, within its border.
    const expectAtToday = (page: Page) =>
      expect.poll(async () => Math.abs((await boxOf(todayIn(page))).left - (await boxOf(row(page))).left - 1)).toBeLessThanOrEqual(1)

    test('starts at today each time it shows, or as its width changes, without scrolling the page', async ({ page }) => {
      await openOn(page, '2026-12-09')
      await expectAtToday(page)
      expect(await page.evaluate(() => window.scrollY)).toBe(0)

      await page.getByRole('button', { name: 'passés' }).click()
      await page.getByRole('button', { name: 'à venir' }).click()
      await expectAtToday(page)

      const { width, height } = page.viewportSize()!
      await page.setViewportSize({ width: 1000, height })
      await expect.poll(() => row(page).evaluate((days) => days.scrollWidth > days.clientWidth)).toBe(false)
      await page.setViewportSize({ width, height })
      await expectAtToday(page)
    })

    test('starts at the Sunday of another week, wherever the row was scrolled to, and at today again in the current one', async ({ page }) => {
      await openOn(page, '2026-12-09')
      await expectAtToday(page)
      const scrollTo = (left: number) => row(page).evaluate((days, left) => (days.scrollLeft = left), left)
      // Once the page has drawn the week, so that it's where the row stays.
      const expectAtSunday = async (name: string) => {
        await expect(title(page)).toHaveText(name)
        await nextFrames(page)
        expect(await row(page).evaluate((days) => days.scrollLeft)).toBe(0)
      }
      await arrow(page, 'semaine suivante').click()
      await expectAtSunday('semaine du 13 décembre')
      // From the end of the row, then from its middle, then going back.
      await scrollTo(10_000)
      await arrow(page, 'semaine suivante').click()
      await expectAtSunday('semaine du 20 décembre')
      await scrollTo(300)
      await arrow(page, 'semaine suivante').click()
      await expectAtSunday('semaine du 27 décembre')
      await scrollTo(10_000)
      await arrow(page, 'semaine précédente').click()
      await expectAtSunday('semaine du 20 décembre')
      await arrow(page, 'semaine précédente').click()
      await arrow(page, 'semaine précédente').click()
      await expect(title(page)).toHaveText('cette semaine')
      await nextFrames(page)
      await expectAtToday(page)
    })

    test('starts at today when the stylesheet loads after the events', async ({ page, browserName }) => {
      test.skip(browserName !== 'webkit', 'Only WebKit runs the app before its stylesheet is loaded')
      await page.route(/\.css$/, async (route) => {
        await row(page).waitFor({ state: 'attached' })
        await route.continue()
      })
      await openOn(page, '2026-12-09')
      await expect(row(page)).toHaveCSS('display', 'flex')
      await expectAtToday(page)
    })

    test('stays where it was scrolled to when only the height of the days changes, e.g. as a font loads', async ({ page }) => {
      await openOn(page, '2026-12-09')
      await expectAtToday(page)
      await row(page).evaluate((days) => (days.scrollLeft = 0))
      await todayIn(page).evaluate((day) => (day.style.minHeight = '30rem'))
      await nextFrames(page)
      expect(await row(page).evaluate((days) => days.scrollLeft)).toBe(0)
    })

    test('goes as far as Saturday on a Saturday', async ({ page }) => {
      await openOn(page, '2026-12-12')
      await expect.poll(async () => (await boxOf(todayIn(page))).right - (await boxOf(row(page))).right).toBeLessThanOrEqual(1)
    })
  })
})

test('Programmation searches the events, and filters them by category, in both tabs', async ({ page }) => {
  await withFeature(page, 'nouvelle-programmation')
  await page.goto('/programmation')
  const search = page.getByRole('textbox', { name: 'Rechercher un artiste ou un événement' })

  await search.fill('ondine')
  await expect(lineOf(page, 'LIVE PERFORMANCE')).toBeVisible()
  await expect(lineOf(page, 'LES NUITS BASSES TAKEOVER')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'cette semaine' })).toHaveCount(0)
  await page.getByRole('button', { name: 'effacer la recherche' }).click()

  const categories = page.getByRole('group', { name: 'catégories' })
  await categories.getByRole('button', { name: /^takeovers/ }).click()
  await expect(lineOf(page, 'LES NUITS BASSES TAKEOVER')).toBeVisible()
  await expect(lineOf(page, 'LIVE PERFORMANCE')).toHaveCount(0)

  // A past one, still among the takeovers.
  await page.getByRole('button', { name: 'passés' }).click()
  await expect(lineOf(page, 'ONDE COMMUNE TAKEOVER').locator('.lineup')).toHaveText('Clémentine Brûlée / Fréquence Boréale / Kwame Asante')
  await page.getByRole('button', { name: 'tout effacer' }).click()
  await expect(categories.getByRole('button', { name: /^takeovers/ })).toHaveAttribute('aria-pressed', 'false')
})

test('Programmation shows the events a month at a time in « calendrier », with squares in place of their words on phones', async ({ page, isMobile, baseURL }) => {
  await withFeature(page, 'nouvelle-programmation')
  await page.goto('/programmation')
  await page.getByRole('button', { name: 'calendrier' }).click()

  // Today's month, then the month of the day `offset` days from today, a month at a time.
  const today = quebecDayAndTime(new Date()).day
  const month = page.getByRole('table')
  let shown = monthOf(today)
  await expect(month).toHaveAccessibleName(formatMonth(shown))
  const showMonthOf = async (offset: number) => {
    const target = monthOf(addDays(today, offset))
    while (shown !== target) {
      const forward = shown < target
      await page.getByRole('button', { name: forward ? 'mois suivant' : 'mois précédent' }).click()
      shown = shiftMonth(shown, forward ? 1 : -1)
      await expect(month).toHaveAccessibleName(formatMonth(shown))
    }
  }
  await expect(page.getByRole('link', { name: "s'abonner au calendrier" })).toHaveAttribute('href', `webcal://${new URL(baseURL!).host}/calendar.ics`)

  // The synth meetup in two days, upcoming, and Onde Commune's takeover, 30 days ago, past.
  await showMonthOf(2)
  if (isMobile) {
    const meetupDay = month.getByRole('button', { name: new RegExp(`^${longDay(2)}, \\d+ événements?$`) })
    await expect(meetupDay.locator('.mark:not(.past)')).not.toHaveCount(0)
    await meetupDay.click()
    await expect(meetupDay).toHaveAttribute('aria-pressed', 'true')
    // Its line, as in the list, with its link to RA.
    const line = page.locator('.calendar-events li.event').filter({ hasText: 'OPEN JAM' })
    await expect(line.getByRole('link')).toHaveAttribute('href', 'https://ra.co/events/2403003')
    await expect(line.getByRole('link')).toHaveText('RA ↗', { useInnerText: true })
    await expect(line.locator('.flyer img')).toBeVisible()
  } else {
    const meetup = month.getByRole('cell', { name: new RegExp(`^${longDay(2)}`) }).locator('li').filter({ hasText: 'OPEN JAM' })
    await expect(meetup).toContainText('18 h')
    await expect(meetup.locator('.title')).toHaveCSS('text-transform', 'lowercase')
    // Its box links to its event on RA.
    await expect(meetup.getByRole('link', { name: `voir sur RA : SYNTH MEETUPS, ${longDay(2)}` })).toHaveAttribute('href', 'https://ra.co/events/2403003')
  }

  await showMonthOf(-30)
  if (isMobile) await expect(month.getByRole('button', { name: new RegExp(`^${longDay(-30)},`) }).locator('.mark.past')).not.toHaveCount(0)
  else await expect(month.getByRole('cell', { name: new RegExp(`^${longDay(-30)}`) }).locator('li.past').filter({ hasText: 'Clémentine Brûlée / Fréquence Boréale / Kwame Asante' })).toBeVisible()

  // A search that finds nothing in the month says so.
  await page.getByRole('textbox', { name: 'Rechercher un artiste ou un événement' }).fill('zzz')
  await expect(page.locator('.calendar .status')).toHaveText(`Aucun événement en ${formatMonth(shown)} pour « zzz ».`)

  // On a phone, the page doesn't scroll sideways, though the categories, every event's, are too many for its width, and
  // scroll sideways instead.
  if (isMobile) {
    const categories = page.getByRole('group', { name: 'catégories' })
    expect(await categories.evaluate((row) => row.scrollWidth > row.clientWidth)).toBe(true)
    await expectFadesAsItScrolls(categories)
  }
  expect(await scrollsSideways(page)).toBe(false)
})

// The row of the event titled `title`, on Programmation while the flag is off.
const rowOf = (page: Page, title: string) =>
  page.getByRole('listitem').filter({ has: page.getByRole('heading', { level: 3, name: title, exact: true }) })

// E.g. "mercredi 25 novembre 2026", the day `offset` days from today, in Québec, as Synth Meetups lists it.
function longDay(offset: number): string {
  const day = addDays(quebecDayAndTime(new Date()).day, offset)
  return formatLongQuebecDay(quebecInstant(day, '12:00')!.toISOString())
}

test('Programmation (legacy) lists the announced sessions, with their lineups, their flyers and their events on RA', async ({ page }) => {
  await page.goto('/programmation')

  // The upcoming synth meetup that has an event on RA, and a flyer, which the server serves.
  const meetup = page.getByRole('listitem').filter({ has: page.getByRole('link', { name: 'SYNTH MEETUPS sur RA' }) })
  await expect(meetup.getByRole('link', { name: 'SYNTH MEETUPS sur RA' })).toHaveAttribute('href', 'https://ra.co/events/2403003')
  await expect(meetup.locator('.event-lineup')).toHaveText('OPEN JAM')
  const flyer = meetup.locator('.event-flyer img')
  await expect(flyer).toHaveAttribute('src', /^\/api\/events\/flyers\/[0-9a-f]{64}\/w320\.v2\.webp$/)
  await flyer.scrollIntoViewIfNeeded()
  // The server's thumbnail of the 640-pixel flyer.
  await expect(flyer).toHaveJSProperty('naturalWidth', 320)

  // The live performance, which has neither a flyer nor an event on RA, so nothing links.
  const live = rowOf(page, 'LIVE PERFORMANCE')
  await expect(live.locator('.event-lineup')).toHaveText('Ondine')
  // From 20:00 to 21:00, in Québec time, as the site writes times, whatever the browser.
  await expect(live.locator('.event-meta')).toHaveText('20 h – 21 h')
  await expect(live.locator('.event-flyer')).toHaveClass(/placeholder/)
  await expect(live.getByRole('link', { includeHidden: true })).toHaveCount(0)

  // The cancelled takeover, which stays listed, without a lineup, since its sets are cancelled too.
  const cancelled = rowOf(page, '[CANCELLED] LES NUITS BASSES TAKEOVER')
  await expect(cancelled.getByRole('link', { name: /sur RA$/ })).toHaveAttribute('href', 'https://ra.co/events/2302002')
  await expect(cancelled.locator('.event-lineup')).toHaveCount(0)

  // A past one.
  await page.getByRole('button', { name: 'passés' }).click()
  await expect(rowOf(page, 'ONDE COMMUNE TAKEOVER').locator('.event-lineup')).toHaveText('Clémentine Brûlée / Fréquence Boréale / Kwame Asante')
})

test('Programmation links to the calendar feed', async ({ page, baseURL }) => {
  await page.goto('/programmation')
  await expect(page.getByRole('link', { name: "s'abonner au calendrier" })).toHaveAttribute('href', `webcal://${new URL(baseURL!).host}/calendar.ics`)
})

test('The calendar feed has the announced sessions, with their lineups', async ({ request }) => {
  const response = await request.get('/calendar.ics')
  expect(response.headers()['content-type']).toBe('text/calendar; charset=utf-8')
  // Its events, with their lines unfolded.
  const vevents = (await response.text()).replace(/\r\n /g, '').match(/BEGIN:VEVENT[^]*?END:VEVENT/g) ?? []
  const veventWith = (line: string) => {
    const found = vevents.filter((vevent) => vevent.split('\r\n').includes(line))
    expect(found, line).toHaveLength(1)
    return found[0].split('\r\n')
  }

  // The cancelled takeover, which stays in it.
  const cancelled = veventWith('URL:https://ra.co/events/2302002')
  expect(cancelled).toContain('SUMMARY:[CANCELLED] LES NUITS BASSES TAKEOVER')
  expect(cancelled).toContain('STATUS:CANCELLED')
  // The live performance, with its own description.
  expect(veventWith('DESCRIPTION:Ondine\\n\\nOndine au synthé modulaire\\, une heure en direct du parking.')).toContain('SUMMARY:LIVE PERFORMANCE')
  // The synth meetup, which has OPEN JAM as its lineup.
  const meetup = veventWith('URL:https://ra.co/events/2403003')
  expect(meetup.find((line) => line.startsWith('DESCRIPTION:'))).toMatch(/^DESCRIPTION:OPEN JAM\\n\\nSYNTH MEETUPS/)
  // A past one, with its lineup, then its description.
  const past = veventWith('URL:https://ra.co/events/2201001')
  expect(past.find((line) => line.startsWith('DESCRIPTION:'))).toMatch(/^DESCRIPTION:Clémentine Brûlée\\nFréquence Boréale\\nKwame Asante\\n\\nONDE COMMUNE TAKEOVER\\n/)
})

test('Synth Meetups lists the announced synth meetups, linking those with an event on RA to it', async ({ page }) => {
  await page.goto('/synth-meetups')

  await expect(page.getByRole('link', { name: longDay(2) })).toHaveAttribute('href', 'https://ra.co/events/2403003')
  await expect(page.getByText(longDay(22), { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: longDay(22) })).toHaveCount(0)
})
