import type { Locator, Page } from '@playwright/test'
import { addDays, monthOf, quebecDayAndTime, quebecInstant, shiftMonth } from '../../client/src/quebec-time.ts'
import {
  test,
  expect,
  admin,
  adminMenu,
  colleague,
  dayInput,
  fillTime,
  holdBack,
  logIn,
  longDay,
  NARROW,
  outOfView,
  own,
  scrollsSideways,
  scrollToPlayerBar,
  tabToNext,
  timeField,
  withCalendar,
  menuButton,
  openAdminMenu,
} from './fixtures.ts'
import type { CalendarExtra } from './fixtures.ts'
import { centerOf, pressInPlace } from './drag.ts'

// The studio's calendar: a session of the test's own, in the month and on its day, and unavailabilities and conflicts,
// which the tests fake, since the server under test has no feeds (see `withCalendar`). The browser is in
// another time zone than Québec's, whose days and times the page shows all the same.

test.use({ timezoneId: 'Asia/Tokyo' })

// A day of the month, its button, and the day under it.
const dayButton = (page: Page, day: string) => page.getByRole('button', { name: longDay(day), exact: true })
const dayCell = (page: Page, day: string) => page.locator('.calendar-month td').filter({ has: dayButton(page, day) })
const chosenDay = (page: Page, day: string) => page.getByRole('region', { name: longDay(day) })

// An instant, at a time of a day in Québec.
const at = (day: string, time: string) => quebecInstant(day, time)!.toISOString()

// Three days from today in Québec, in the year ahead, whose conflicts the page reads, or four, so that the next day is in
// its month too.
function soon(): string {
  const third = addDays(quebecDayAndTime(new Date()).day, 3)
  return addDays(third, 1).slice(0, 7) === third.slice(0, 7) ? third : addDays(third, 1)
}

// Why a test's feed's last read failed.
const FAILED = "The link can't be read: its server fails (503)"

// A test's own feed, of `kind`, read three days before `day`, or not yet, without `read`, its last read having failed
// when it has an `error`.
function ownFeed(id: string, name: string, day: string, { kind = 'unavailabilities', error = null, read = true }: { kind?: 'unavailabilities' | 'holds'; error?: string | null; read?: boolean } = {}) {
  const readAt = at(addDays(day, -3), '00:00')
  return { id, name, kind, createdBy: 'admin@example.com', createdAt: readAt, updatedBy: null, updatedAt: null, readAt: read ? readAt : null, error }
}

// A test's own feeds, read three days before `day`, the second one having failed its last read, a repair and a stay on
// `day` that overlap, which isn't a conflict, the stay without a title, and a session of the test's own during both,
// with its conflicts.
function ownCalendar(unique: string, day: string) {
  const team = `Équipe ${unique}`
  const stays = `Séjours ${unique}`
  const repair = { feedId: `team-${unique}`, start: at(day, '10:00'), end: at(day, '16:00'), wholeDay: false, title: `RÉPARATION ${unique}` }
  const stay = { feedId: `stays-${unique}`, start: at(day, '12:00'), end: at(addDays(day, 1), '11:00'), wholeDay: false, title: '' }
  const session = ownSession(`session-${unique}`, `E2E ${unique}`, at(day, '11:00'), at(day, '13:00'))
  const conflictSession = { id: session.id, title: session.title, start: session.start!, end: session.end!, status: session.status }
  const extra: CalendarExtra = {
    feeds: [ownFeed(`team-${unique}`, team, day), ownFeed(`stays-${unique}`, stays, day, { error: FAILED })],
    unavailabilities: [repair, stay],
    sessions: [session],
    // By start, then end.
    conflicts: [
      { id: `repair-${unique}`, start: session.start!, end: session.end!, session: conflictSession, unavailability: repair, approval: null },
      { id: `stay-${unique}`, start: stay.start, end: session.end!, session: conflictSession, unavailability: stay, approval: null },
    ],
  }
  return { extra, team, stays, title: session.title }
}

// Eight unavailabilities of an hour each on `day`, of `unique`'s first feed, from 12 h, so that its chosen day is
// longer than a phone's screen, and its week, in the month, too long on wider screens to leave room for the chosen
// day's heading.
const busy = (unique: string, day: string) =>
  Array.from({ length: 8 }, (_, i) => ({ feedId: `team-${unique}`, start: at(day, `${12 + i}:00`), end: at(day, `${13 + i}:00`), wholeDay: false, title: `INDISPONIBLE ${i + 1}` }))

// E.g. "ven. 13 nov.", as the page writes a day in a list's row, and "ven. 13", in a thing's times in brief.
const dayInYear = (day: string) => new Intl.DateTimeFormat('fr-CA', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(day))
const weekdayAndNumber = (day: string) => new Intl.DateTimeFormat('fr-CA', { weekday: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(day))

// Whether a target is as large as a finger needs, and whether two targets overlap, by their boxes.
type Box = { x: number; y: number; width: number; height: number }
const fingerSized = (box: Box) => box.width >= 24 && box.height >= 24
const overlap = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

// Whether an entry of the month ends at the bottom of its day's cell, within its padding and border.
const reachesCellBottom = (entry: Locator) =>
  entry.evaluate((li) => {
    const cell = li.closest('td')!
    const style = getComputedStyle(cell)
    const bottom = cell.getBoundingClientRect().bottom - parseFloat(style.paddingBottom) - parseFloat(style.borderBottomWidth)
    return Math.abs(bottom - li.getBoundingClientRect().bottom) <= 1
  })

// The last day of the month of `day`, whose week is right above the chosen day, so that there's room for both on any
// screen.
const lastOfMonth = (day: string) => addDays(`${shiftMonth(monthOf(day), 1)}-01`, -1)

// Where the navigation bar, which stays at the top of the screen, ends.
async function underTheBar(page: Page): Promise<number> {
  const bar = (await page.locator('.navbar').boundingBox())!
  return bar.y + bar.height
}

// Expects the badge to say that there are `conflicts`, e.g. "2 conflits": on the menu's "calendrier", or on phones, on the
// button that opens the drawer it's in, whichever the bar's.
async function expectInMenu(page: Page, hasDrawer: boolean, conflicts: string) {
  if (hasDrawer) await expect(menuButton(page)).toHaveAccessibleName(`menu, ${conflicts}`)
  else await expect(adminMenu(page).getByRole('link', { name: `calendrier, ${conflicts}` })).toBeVisible()
}

test('a session is in its month, and on its day, where a new session is added', async ({ page }, testInfo) => {
  const { unique, day } = own(testInfo)
  await logIn(page)
  await expect(adminMenu(page)).toBeAttached()
  // From 21 h to 1 h the next day.
  const fields = { start: `${day}T21:00-04:00`, durationMinutes: 240, type: 'other', takeover: null, application: null, name: `E2E ${unique}`, raEvent: null, description: '', assignees: [] }
  const created = await page.request.post('/api/admin/sessions', { multipart: { session: JSON.stringify(fields) } })
  expect(created.ok()).toBe(true)
  const id: string = (await created.json()).session.id

  const month = day.slice(0, 7)
  await page.goto(`/admin/calendrier?month=${month}`)
  await expect(page.getByRole('heading', { name: `juillet ${day.slice(0, 4)}` })).toBeVisible()
  const cell = dayCell(page, day)
  await expect(cell).toContainText('21 h – 1 h')
  await expect(cell.getByRole('link', { name: `E2E ${unique}` })).toHaveAttribute('href', `/admin/sessions/${id}`)
  await expect(dayCell(page, addDays(day, 1))).toContainText("jusqu'à 1 h")

  // Chosen with the keyboard, from the month's first day, which has the grid's stop, today not being in it.
  const first = dayButton(page, `${month}-01`)
  await expect(first).toHaveAttribute('tabindex', '0')
  await first.focus()
  const days = Number(day.slice(8)) - 1
  for (let i = 0; i < Math.floor(days / 7); i++) await page.keyboard.press('ArrowDown')
  for (let i = 0; i < days % 7; i++) await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(`/admin/calendrier?month=${month}&day=${day}`)
  const chosen = chosenDay(page, day)
  await expect(chosen.getByRole('listitem')).toHaveText([`session21 h – 1 hE2E ${unique}sans responsablenon annoncée`])

  // Its "+", after it, opens the form for a new session on it, with the focus on its heading, then its start's date, which
  // is the day's, as the end's is.
  await tabToNext(page)
  await expect(page.getByRole('button', { name: `nouvelle session le ${longDay(day)}` })).toBeFocused()
  await page.keyboard.press('Enter')
  const form = chosen.getByRole('form', { name: 'Nouvelle session' })
  await expect(form.getByRole('heading', { name: 'Nouvelle session' })).toBeFocused()
  await tabToNext(page)
  const [start, end] = [timeField(form, 'Début'), timeField(form, 'Fin')]
  const slots = form.getByRole('group', { name: 'Plages horaires' })
  await expect(dayInput(form, 'Début')).toBeFocused()
  await expect(dayInput(form, 'Début')).toHaveValue(day)
  await expect(dayInput(form, 'Fin')).toHaveValue(day)
  // A time slot, under its times, fills them in, even while an hour is typed in part, and takes the focus, so that what's
  // typed in the hour once it has it again isn't the end of the hour typed before, e.g. "1" then "8", for 18.
  await start.getByRole('spinbutton').first().click()
  await page.keyboard.type('1')
  await slots.getByRole('button', { name: '13 h – 17 h' }).click()
  await expect(slots.getByRole('button', { name: '13 h – 17 h' })).toBeFocused()
  await expect(slots.getByRole('button', { name: '13 h – 17 h' })).toHaveAttribute('aria-pressed', 'true')
  await expect(start).toHaveText('\u206613 h 00\u2069')
  await expect(end).toHaveText('\u206617 h 00\u2069')
  await start.getByRole('spinbutton').first().click()
  await page.keyboard.type('19')
  await expect(start).toHaveText('\u206619 h 00\u2069')
  // In the 24-hour format, whatever the browser's settings, between marks that keep it left to right.
  await fillTime(start, '18:00')
  await fillTime(end, '22:00')
  await expect(start).toHaveText('\u206618 h 00\u2069')
  await expect(end).toHaveText('\u206622 h 00\u2069')
  await expect(slots.getByRole('button', { name: '18 h – 22 h' })).toHaveAttribute('aria-pressed', 'true')
  // The team member is its only assignee at first.
  await expect(form.getByRole('group', { name: 'Responsables' }).getByRole('listitem')).toHaveText([`${admin.email} (vous)×`])
  await form.getByRole('radio', { name: 'Autre' }).check()
  await form.getByLabel('Nom').fill(`E2E NEW ${unique}`)
  // The server refuses it while it overlaps the other session, which it names.
  await form.getByRole('button', { name: 'créer' }).click()
  const alert = form.getByRole('alert')
  await expect(alert).toContainText("La session n'a pas pu être ajoutée")
  await expect(alert.getByRole('link', { name: new RegExp(`^E2E ${unique}, `) })).toHaveAttribute('href', `/admin/sessions/${id}`)
  // Up to when the other starts.
  await fillTime(end, '21:00')
  await form.getByRole('button', { name: 'créer' }).click()
  // The page stays, with the form closed, the day the session starts on chosen and the focus on it, and shows the new
  // session there.
  await expect(chosen.getByRole('form')).toHaveCount(0)
  await expect(page).toHaveURL(`/admin/calendrier?month=${month}&day=${day}`)
  await expect(dayButton(page, day)).toBeFocused()
  await expect(chosen.getByRole('listitem')).toHaveText([`★ sessionma session18 h – 21 hE2E NEW ${unique}responsable : vousnon annoncée`, `session21 h – 1 hE2E ${unique}sans responsablenon annoncée`])
  await expect(dayCell(page, day)).toContainText('18 h – 21 h')
  // Its link leads to its page.
  const link = chosen.getByRole('link', { name: `E2E NEW ${unique}` })
  const newId = (await link.getAttribute('href'))!.split('/').at(-1)!
  await link.click()
  await expect(page.getByLabel('Session', { exact: true })).toContainText(`${longDay(day)}, de 18 h à 21 h`)
  await page.goBack()

  // The seeded session without a date needs settling, and leads to its page.
  const issues = page.getByRole('region', { name: 'À régler' })
  await issues.getByRole('button', { name: /sans date/ }).click()
  const undated = issues.getByRole('link', { name: /^à déterminer\s?LES SŒURS ONDES TAKEOVER · / })
  // Its duration ends in "min", among the other lines' times.
  await expect(undated).toContainText(', 3 h 00 min')
  await expect(undated).toHaveAttribute('href', /^\/admin\/sessions\//)
  await undated.click()
  await expect(page.getByRole('heading', { level: 1, name: 'LES SŒURS ONDES TAKEOVER' })).toBeVisible()

  for (const added of [id, newId]) expect((await page.request.delete(`/api/admin/sessions/${added}`)).ok()).toBe(true)
})

test("the team member's own sessions stand out, another team member's say whose they are on their day, and those to come without one need one", async ({ page }, testInfo) => {
  const { unique, day } = own(testInfo)
  await logIn(page)
  await expect(adminMenu(page)).toBeAttached()
  const { id: you } = await (await page.request.get('/api/admin/me')).json()
  const { teamMembers } = await (await page.request.get('/api/admin/team-members')).json()
  const other: string = teamMembers.find(({ email }: { email: string }) => email === colleague).id
  const add = async (name: string, start: string, assignees: string[]) => {
    const fields = { start: `${day}T${start}-04:00`, durationMinutes: 120, type: 'other', takeover: null, application: null, name, raEvent: null, description: '', assignees }
    const created = await page.request.post('/api/admin/sessions', { multipart: { session: JSON.stringify(fields) } })
    expect(created.ok()).toBe(true)
    return (await created.json()).session.id as string
  }
  const ids = [
    await add(`E2E MINE ${unique}`, '13:00', [you]),
    await add(`E2E THEIRS ${unique}`, '18:00', [other]),
    await add(`E2E OURS ${unique}`, '21:00', [other, you]),
  ]

  await page.goto(`/admin/calendrier?month=${day.slice(0, 7)}&day=${day}`)
  await expect(chosenDay(page, day).getByRole('listitem').filter({ hasText: unique })).toHaveText([
    `★ sessionma session13 h – 15 hE2E MINE ${unique}responsable : vousnon annoncée`,
    `session18 h – 20 hE2E THEIRS ${unique}responsable : ${colleague}non annoncée`,
    `★ sessionma session21 h – 23 hE2E OURS ${unique}responsables : vous, ${colleague}non annoncée`,
  ])
  // The month tells the team member's own apart, without naming the other team member.
  await expect(dayCell(page, day).locator('.calendar-session.calendar-mine')).toContainText([`E2E MINE ${unique}`, `E2E OURS ${unique}`])
  await expect(dayCell(page, day)).not.toContainText(colleague)

  // The seeded marathon, to come, has no assignee, and leads to its page.
  const issues = page.getByRole('region', { name: 'À régler' })
  await issues.getByRole('button', { name: /sans responsable/ }).click()
  const marathon = issues.getByRole('link', { name: /MARATHON MODULAIRE$/ })
  await expect(marathon).toHaveAttribute('href', /^\/admin\/sessions\//)
  await marathon.click()
  await expect(page.getByRole('heading', { level: 1, name: 'MARATHON MODULAIRE' })).toBeVisible()

  for (const id of ids) expect((await page.request.delete(`/api/admin/sessions/${id}`)).ok()).toBe(true)
})

test('unavailabilities and their conflicts are shown in the month, on their day, in "À régler" and in the menu', async ({ page, hasDrawer, isMobile }, testInfo) => {
  const { unique } = own(testInfo)
  const day = soon()
  const { extra, team, stays, title } = ownCalendar(unique, day)
  await withCalendar(page, extra)
  await logIn(page, { at: `/admin/calendrier?day=${day}` })

  // In the month, each "conflit" on the day they overlap, the stay from its start, as it lasts more than 12 hours, and its
  // end the next day, without it.
  const cell = dayCell(page, day)
  await expect(cell).toContainText(`10 h – 16 hindisponible : RÉPARATION ${unique}, calendrier ${team}conflit`)
  await expect(cell).toContainText(`11 h – 13 hsession : ${title}, non annoncéeconflit`)
  await expect(cell).toContainText(`dès 12 hindisponible : ${stays}conflit`)
  const next = dayCell(page, addDays(day, 1))
  await expect(next.locator('.calendar-unavailability')).toHaveText(`jusqu'à 11 hindisponible : ${stays}`)
  // The stay stretches down to the bottom of its first day, which it lasts until the end of, and not of the next. Phones
  // show marks in place of the words.
  if (!isMobile) {
    await expect.poll(() => reachesCellBottom(cell.locator('.calendar-unavailability').filter({ hasText: stays }))).toBe(true)
    await expect.poll(() => reachesCellBottom(next.locator('.calendar-unavailability'))).toBe(false)
    // A conflict's red frame is at the edge of its block, but inside the dashes of a session that isn't announced.
    await expect(cell.locator('.calendar-unavailability').filter({ hasText: `RÉPARATION ${unique}` })).toHaveCSS('border-top-color', 'rgb(198, 40, 40)')
    await expect(cell.locator('.calendar-session').filter({ hasText: title })).toHaveCSS('border-top-style', 'dashed')
  }
  // Which the day's button reads, as its description, whose spaces can be non-breaking ones, and where the browser can
  // put one before the separator's comma.
  const description = new RegExp(`10 h – 16 h indisponible : RÉPARATION ${unique}, calendrier ${team} conflit`.replaceAll(' ', '\\s').replace(',', '\\s?,'), 'i')
  await expect(dayButton(page, day)).toHaveAccessibleDescription(description)

  const chosen = chosenDay(page, day)
  // By start, among the test's own things, whatever else takes the day.
  await expect(chosen.getByRole('listitem').filter({ hasText: unique })).toHaveText([
    `indisponible10 h – 16 hRÉPARATION ${unique}, calendrier ${team}conflit avec la session ${title}`,
    `session11 h – 13 h${title}sans responsablenon annoncéeconflit avec l'indisponibilité RÉPARATION ${unique} (${team})conflit avec l'indisponibilité ${stays}`,
    `indisponible12 h – ${dayInYear(addDays(day, 1))}, 11 h${stays}conflit avec la session ${title}`,
  ])

  const issues = page.getByRole('region', { name: 'À régler' })
  await expect(issues).toContainText(`⚠ Des conflits peuvent manquer, ou ne plus être à jour, car la dernière lecture du calendrier « ${stays} » a échoué : ${FAILED}. Voir Configuration.`)
  await expect(issues.getByRole('link', { name: 'Configuration' })).toHaveAttribute('href', '/admin/configuration')
  await issues.getByRole('button', { name: /2 conflits/ }).click()
  await expect(page).toHaveURL(/[?&]issues=open/)
  // A row for each, by the things' names alone, which shows its day, chosen.
  await expect(issues.getByRole('listitem').filter({ hasText: unique })).toHaveCount(2)
  await expect(issues.getByRole('listitem').filter({ hasText: unique }).last()).toContainText(`${stays} et ${title}`)
  // Then a button of its own, which approves it.
  const row = issues.getByRole('listitem').first().getByRole('button').first()
  await expect(issues.getByRole('listitem').first().getByRole('button').last()).toHaveText('approuver')
  await expect(row).toContainText(`RÉPARATION ${unique} et ${title}`)
  await expect(row).not.toContainText(team)
  await row.click()
  await expect(dayButton(page, day)).toBeFocused()

  // The menu's badge, on another page, whose link opens Calendrier with « À régler » closed, though it was left open.
  await (await openAdminMenu(page, hasDrawer)).getByRole('link', { name: 'sessions' }).click()
  const calendar = (await openAdminMenu(page, hasDrawer)).getByRole('link', { name: 'calendrier, 2 conflits' })
  await expect(calendar).toHaveAttribute('href', '/admin/calendrier')
  await calendar.click()
  await expect(issues.getByRole('button', { name: /2 conflits/ })).toHaveAttribute('aria-expanded', 'false')
})

test('a conflict is approved with a reason, which takes it out of what needs settling, and un-approved', async ({ page, hasDrawer, isMobile }, testInfo) => {
  const { unique } = own(testInfo)
  if (isMobile) await page.setViewportSize(NARROW)
  const day = soon()
  const { extra, stays, title } = ownCalendar(unique, day)
  // With a feed of holds, without any, and a session before the repair, which is outside protected time, unlike the
  // conflict's, all during unavailabilities, so that "À régler" has a tag of each kind.
  extra.feeds.push(ownFeed(`loft-${unique}`, `Loft ${unique}`, day, { kind: 'holds' }))
  const early = ownSession(`early-${unique}`, `E2E TÔT ${unique}`, at(day, '08:00'), at(day, '09:00'))
  extra.sessions!.push(early)
  extra.unprotectedSessions = [{ id: early.id, title: early.title, start: early.start!, end: early.end! }]
  await withCalendar(page, extra)
  // Approving a conflict, or un-approving it, changes the test's own, which `withCalendar` gives, as the server would.
  await page.route(
    (url) => /^\/api\/admin\/calendar\/conflicts\/[^/]+\/approval$/.test(url.pathname),
    async (route) => {
      const request = route.request()
      const id = decodeURIComponent(new URL(request.url()).pathname.split('/')[5])
      const conflict = extra.conflicts.find((each) => each.id === id)
      if (!conflict) return route.fulfill({ status: 404, json: { ok: false, error: 'No such conflict' } })
      conflict.approval =
        request.method() === 'PUT' ? { reason: (request.postDataJSON() as { reason: string }).reason.trim(), approvedBy: 'admin@example.com', approvedAt: new Date().toISOString() } : null
      await route.fulfill({ json: { ok: true, conflict } })
    },
  )
  await logIn(page, { at: `/admin/calendrier?day=${day}&issues=open` })

  const issues = page.getByRole('region', { name: 'À régler' })
  const header = issues.getByRole('button', { name: /^À régler/ })
  await expect(header).toHaveAccessibleName(/^À régler 2 conflits/)
  // The stay's.
  const approve = issues.getByRole('button', { name: new RegExp(`^approuver le conflit .* ${stays} et ${title}$`) })
  await approve.click()
  const reason = issues.getByRole('textbox', { name: 'Raison' })
  await expect(reason).toBeFocused()
  // Opening it doesn't send it, and Enter, without a reason, says it's missing.
  const missing = issues.getByText('Indiquez la raison.')
  await expect(missing).toBeHidden()
  await reason.press('Enter')
  await expect(missing).toBeVisible()
  await expect(reason).toBeFocused()
  // While the form is open, the row's "approuver" sends it.
  await reason.fill("  L'artiste est l'invité qui séjourne au studio ")
  await approve.click()

  await expect(header).toHaveAccessibleName(/^À régler 1 conflit .*1 approuvé$/)
  await expect(reason).toBeHidden()
  // A tag of each kind, the seeded sessions without an assignee and without a date's included, on a line of their own
  // under the title, which they all fit on, on desktop, and which wraps between them, on phones, while the chevron is at
  // the end of the title's line.
  const tags = header.locator('.calendar-tag')
  await expect(tags).toHaveText(['1 conflit', /hors plage protégée$/, /sans responsable$/, /sans date$/, '1 approuvé'])
  const boxOf = async (locator: Locator) => (await locator.boundingBox())!
  const [heading, chevron, line, ...boxes] = await Promise.all(
    [header.locator('.calendar-issues-title'), header.locator('.calendar-issues-chevron'), header.locator('.calendar-issues-counts'), ...(await tags.all())].map(boxOf),
  )
  expect(chevron.x).toBeGreaterThan(heading.x + heading.width)
  expect(chevron.y).toBeLessThan(boxes[0].y)
  expect(Math.abs(chevron.x + chevron.width - (line.x + line.width))).toBeLessThanOrEqual(1)
  for (const box of boxes) {
    expect(box.y).toBeGreaterThanOrEqual(heading.y + heading.height)
    expect(Math.abs(box.height - boxes[0].height)).toBeLessThanOrEqual(1)
    expect(box.x + box.width).toBeLessThanOrEqual(line.x + line.width + 1)
    if (!isMobile) expect(Math.abs(box.y - boxes[0].y)).toBeLessThanOrEqual(1)
  }
  // Only the repair's conflict is marked, in the month and in the menu, while the chosen day says why the stay's is approved.
  const stayInMonth = dayCell(page, day).locator('.calendar-unavailability').filter({ hasText: stays })
  await expect(stayInMonth).not.toHaveClass(/calendar-conflict/)
  await expect(stayInMonth).not.toContainText('conflit')
  await expectInMenu(page, hasDrawer, '1 conflit')
  await expect(chosenDay(page, day).getByRole('listitem').filter({ hasText: /^indisponible/ }).filter({ hasText: stays })).toContainText(
    `conflit approuvé avec la session ${title} : L'artiste est l'invité qui séjourne au studio`,
  )

  // Among the approved conflicts, folded until they're unfolded, from which it's un-approved.
  await issues.getByRole('button', { name: 'conflits approuvés' }).click()
  await expect(issues.getByRole('listitem').filter({ hasText: 'approuvé par' })).toContainText('approuvé par admin@example.com le')
  await issues.getByRole('button', { name: new RegExp(`^désapprouver le conflit .* ${stays} et ${title}$`) }).click()
  await expect(header).toHaveAccessibleName(/^À régler 2 conflits/)
  await expect(approve).toBeFocused()
  await expectInMenu(page, hasDrawer, '2 conflits')
})

// A session of a test's own, planned, from `start` to `end`, which the tests fake, as the server would refuse one where
// another test, run alongside, has its own.
function ownSession(id: string, title: string, start: string, end: string): NonNullable<CalendarExtra['sessions']>[number] {
  const durationMinutes = (Date.parse(end) - Date.parse(start)) / 60000
  return {
    id,
    start,
    end,
    durationMinutes,
    type: 'other',
    takeover: null,
    application: null,
    name: title,
    title,
    raEvent: null,
    description: '',
    effectiveDescription: '',
    hasFlyer: false,
    assignees: [],
    sets: [],
    createdAt: start,
    createdBy: 'admin@example.com',
    updatedBy: null,
    updatedAt: null,
    status: 'planned',
    statusUpdatedBy: null,
    statusUpdatedAt: null,
    announced: false,
    announcedUpdatedBy: null,
    announcedUpdatedAt: null,
    notes: '',
    notesUpdatedBy: null,
    notesUpdatedAt: null,
  }
}

test('available time shows the protected time without sessions or unavailabilities, and the sessions outside it need settling', async ({ page, isMobile }, testInfo) => {
  const { unique } = own(testInfo)
  if (isMobile) await page.setViewportSize(NARROW)
  // Two days in the same month that no seeded session takes (see seed-data.ts), so that only the test's own things take
  // them.
  const day = soon()
  const next = addDays(day, 1)
  const [loft, blocks, team] = [`Loft ${unique}`, `Blocages ${unique}`, `Équipe ${unique}`]
  // Protected from 11 h to 18 h on `day`, around a meeting and a session, and from 15 h on the next day, by two holds
  // feeds, one whose last read failed and one not read yet, where a session from 13 h to 17 h, the team member's own, is
  // outside protected time.
  await logIn(page)
  await expect(adminMenu(page)).toBeAttached()
  const { id: you } = await (await page.request.get('/api/admin/me')).json()
  const inside = ownSession(`inside-${unique}`, `E2E ${unique}`, at(day, '15:00'), at(day, '17:00'))
  const outside = { ...ownSession(`outside-${unique}`, `E2E OUT ${unique}`, at(next, '13:00'), at(next, '17:00')), assignees: [{ id: you, email: admin.email }] }
  await withCalendar(page, {
    feeds: [ownFeed(`loft-${unique}`, loft, day, { kind: 'holds', error: FAILED }), ownFeed(`blocks-${unique}`, blocks, day, { kind: 'holds', read: false }), ownFeed(`team-${unique}`, team, day)],
    unavailabilities: [{ feedId: `team-${unique}`, start: at(day, '12:00'), end: at(day, '13:00'), wholeDay: false, title: `RÉUNION ${unique}` }],
    sessions: [inside, outside],
    availability: [
      { start: at(day, '11:00'), end: at(day, '12:00') },
      { start: at(day, '13:00'), end: at(day, '15:00') },
      { start: at(day, '17:00'), end: at(day, '18:00') },
      { start: at(next, '17:00'), end: at(addDays(next, 1), '00:00') },
    ],
    conflicts: [],
    unprotectedSessions: [{ id: outside.id, title: outside.title, start: outside.start!, end: outside.end! }],
  })
  await page.goto(`/admin/calendrier?month=${day.slice(0, 7)}`)

  // The fixture's stretches, as the server would give them, cut to each day, on a day with a session too.
  const available = (day: string) => dayCell(page, day).locator('.calendar-available')
  await expect(available(day)).toHaveText(['dispo 11 h – 12 h', 'dispo 13 h – 15 h', 'dispo 17 h – 18 h'])
  await expect(available(next)).toHaveText(['dispo dès 17 h'])
  // Which stretches down to the bottom of its day, which it lasts until the end of. Phones show marks in place of the
  // words.
  if (!isMobile) await expect.poll(() => reachesCellBottom(available(next))).toBe(true)
  if (isMobile) await expect(dayCell(page, day).locator('.calendar-mark-available')).toBeVisible()
  // The month stripes the session outside protected time, its « ★ » on phones, which screen readers are told, but not
  // the session within it.
  await expect(dayCell(page, next).locator('li.calendar-session')).toContainText(`${outside.title}, non annoncée, hors plage protégée`)
  await expect(dayCell(page, day)).not.toContainText('protégée')
  const shown = (day: string) => dayCell(page, day).locator(isMobile ? '.calendar-mark-session' : 'li.calendar-session')
  await expect(shown(next)).toHaveCSS('background-image', /^repeating-linear-gradient/)
  await expect(shown(day)).toHaveCSS('background-image', 'none')

  // The holds feeds' warnings, and the session outside protected time, the only one, since the server under test has no
  // holds feed, whose row shows its day.
  const issues = page.getByRole('region', { name: 'À régler' })
  await expect(issues).toContainText(
    `⚠ Des plages disponibles et des sessions hors plage protégée peuvent manquer, ou ne plus être à jour, car la dernière lecture du calendrier « ${loft} » a échoué : ${FAILED}. Voir Configuration.`,
  )
  await expect(issues).toContainText(`⚠ Le calendrier « ${blocks} » n'a pas encore été lu : des plages disponibles peuvent manquer, et des sessions être signalées à tort hors plage protégée.`)
  await issues.getByRole('button', { name: /1 hors plage protégée/ }).click()
  const row = issues.getByRole('listitem').filter({ hasText: outside.title }).getByRole('button')
  await expect(row).toContainText(dayInYear(next))
  await expect(row).toContainText(`13 h – 17 h · ${outside.title}`)
  await (isMobile ? row.tap() : row.click())
  await expect(page).toHaveURL(new RegExp(`[?&]day=${next}`))
  await expect(dayButton(page, next)).toBeFocused()
  await expect(chosenDay(page, next).getByRole('listitem').filter({ hasText: unique })).toHaveText([`★ sessionma session13 h – 17 h${outside.title}responsable : vousnon annoncéehors plage protégée`])
  await dayButton(page, day).click()
  await expect(chosenDay(page, day).getByRole('listitem').filter({ hasText: unique })).toHaveText([
    `indisponible12 h – 13 hRÉUNION ${unique}, calendrier ${team}`,
    `session15 h – 17 h${inside.title}sans responsablenon annoncée`,
  ])

  // The list says so too.
  await page.getByRole('button', { name: 'liste' }).click()
  await expect(page.getByRole('region', { name: 'À venir' }).getByRole('button').filter({ hasText: outside.title })).toHaveText(
    `${dayInYear(next)} ★ sessionma session 13 h – 17 h ${outside.title} · hors plage protégéeresponsable : vousnon annoncée`,
  )
  expect(await scrollsSideways(page)).toBe(false)
})

test('the list has each thing once, from today, in columns, which shows its day in the month', async ({ page, isMobile }, testInfo) => {
  const { unique } = own(testInfo)
  if (isMobile) await page.setViewportSize(NARROW)
  const today = quebecDayAndTime(new Date()).day
  const day = soon()
  const { extra, team, stays, title } = ownCalendar(unique, day)
  // Closed for three whole days, ten days from today, and an unavailability near the list's end, whose title, a link,
  // has no spaces.
  const closed = addDays(today, 10)
  const far = lastOfMonth(addDays(today, 320))
  const link = `https://example.com/${'tres-long-'.repeat(12)}${unique}`
  extra.unavailabilities.push(
    { feedId: `team-${unique}`, start: at(closed, '00:00'), end: at(addDays(closed, 3), '00:00'), wholeDay: true, title: `FERMÉ ${unique}` },
    { feedId: `team-${unique}`, start: at(far, '10:00'), end: at(far, '12:00'), wholeDay: false, title: link },
    ...busy(unique, far),
  )
  await withCalendar(page, extra)
  await logIn(page, { at: '/admin/calendrier?view=list' })

  const list = page.getByRole('region', { name: 'À venir' })
  const rows = list.getByRole('button')
  await expect(rows.filter({ hasText: unique }).filter({ hasNotText: /INDISPONIBLE \d/ })).toHaveText([
    `${dayInYear(day)} indisponible 10 h – 16 h RÉPARATION ${unique}, calendrier ${team} · conflit avec ${title}`,
    `${dayInYear(day)} session 11 h – 13 h ${title} · conflit avec RÉPARATION ${unique} · conflit avec ${stays}sans responsablenon annoncée`,
    `${dayInYear(day)} indisponible 12 h → ${weekdayAndNumber(addDays(day, 1))} ${stays} · conflit avec ${title}`,
    `${dayInYear(closed)} indisponible → ${weekdayAndNumber(addDays(closed, 2))} FERMÉ ${unique}, calendrier ${team}`,
    `${dayInYear(far)} indisponible 10 h – 12 h ${link}, calendrier ${team}`,
  ])
  // The seeded marathon, once, over three days, whose last day depends on the clocks changing in between, and the seeded
  // takeover that was cancelled.
  const marathon = rows.filter({ hasText: 'MARATHON MODULAIRE' })
  await expect(marathon).toHaveCount(1)
  await expect(marathon).toContainText(/\s18\sh\s→\s\S+\.\s\d+\s/)
  await expect(rows.filter({ hasText: 'LES NUITS BASSES TAKEOVER' })).toContainText('LES NUITS BASSES TAKEOVER annulée')
  expect(await scrollsSideways(page)).toBe(false)

  // The last row, far down the list, shows its day, chosen, in the month, with the focus on it, in view under the bar, and
  // the chosen day's heading in view too, above the player's bar, at once, while the calendar is still being read: its
  // answer is held back meanwhile.
  const last = rows.filter({ hasText: link })
  await last.scrollIntoViewIfNeeded()
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
  const heading = chosenDay(page, far).getByRole('heading', { name: longDay(far) })
  const answerMonth = await holdBack(page, '**/api/admin/calendar?*')
  await (isMobile ? last.tap() : last.click())
  await expect(page).toHaveURL(`/admin/calendrier?month=${far.slice(0, 7)}&day=${far}`)
  await expect(dayButton(page, far)).toBeFocused()
  expect((await dayCell(page, far).boundingBox())!.y).toBeGreaterThanOrEqual(await underTheBar(page))
  expect(await outOfView(heading)).toBeLessThan(1)
  // And still once it's read, which makes the month's days taller.
  await answerMonth()
  await expect(chosenDay(page, far)).toContainText(link)
  expect((await dayCell(page, far).boundingBox())!.y).toBeGreaterThanOrEqual(await underTheBar(page))
  expect(await outOfView(dayButton(page, far))).toBeLessThan(1)
  expect(await outOfView(heading)).toBeLessThan(1)
  // Back to the list, where it was, which the browser puts back once the page shows it at once, while it's read again,
  // which the test waits for, so that it doesn't end while its fake answers.
  const reread = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/admin/calendar')
  await page.goBack()
  await expect(page).toHaveURL('/admin/calendrier?view=list')
  await expect(last).toBeInViewport({ ratio: 0.9 })
  await reread
})

test('on phones, the month marks the things on each day, with a "+" as large as a finger, and choosing a day brings it into view', async ({ page, isMobile }, testInfo) => {
  const { unique } = own(testInfo)
  if (isMobile) await page.setViewportSize(NARROW)
  const day = soon()
  const month = day.slice(0, 7)
  // A day of the grid's first week other than the test's own, its Sunday or else the Monday after, which is busy.
  const sunday = addDays(`${month}-01`, -new Date(`${month}-01`).getUTCDay())
  const first = sunday !== day ? sunday : addDays(day, 1)
  const { extra } = ownCalendar(unique, day)
  extra.unavailabilities.push(...busy(unique, first))
  await withCalendar(page, extra)
  await logIn(page, { at: `/admin/calendrier?month=${month}` })

  const marks = dayCell(page, day).locator('.calendar-marks')
  await expect(dayCell(page, day)).toContainText(`RÉPARATION ${unique}`)
  expect(await scrollsSideways(page)).toBe(false)
  if (isMobile) {
    // The toolbar's first line has the views' buttons, and "↻" after them, and the month comes under it.
    const box = async (name: string, role: 'button' | 'group' = 'button') => (await page.getByRole(role, { name, exact: true }).boundingBox())!
    const [views, refresh, previous] = [await box('Vue', 'group'), await box('relire les calendriers externes'), await box('mois précédent')]
    expect(Math.abs(refresh.y + refresh.height / 2 - (views.y + views.height / 2))).toBeLessThan(2)
    expect(refresh.x).toBeGreaterThan(views.x + views.width)
    expect(previous.y).toBeGreaterThanOrEqual(views.y + views.height)
    // Its marks show, and its words are there for screen readers only.
    await expect(marks).toBeVisible()
    const words = (await dayCell(page, day).locator('.calendar-things').boundingBox())!
    expect(words.width * words.height).toBeLessThanOrEqual(1)
    // A "+" of at least 24 × 24 px, which overlaps neither its day's number nor the next day's, next to it, on a
    // two-digit day from today on that isn't a Saturday.
    const today = quebecDayAndTime(new Date()).day
    const twoDigits = Array.from({ length: 19 }, (_, i) => `${month}-${10 + i}`).find((each) => each >= today && new Date(each).getUTCDay() !== 6)!
    const plus = (await page.getByRole('button', { name: `nouvelle session le ${longDay(twoDigits)}` }).boundingBox())!
    expect(fingerSized(plus)).toBe(true)
    for (const number of [twoDigits, addDays(twoDigits, 1)]) expect(overlap(plus, (await dayButton(page, number).boundingBox())!)).toBe(false)
  } else {
    await expect(marks).toBeHidden()
  }

  // The busy day, in the grid's first week, at the bottom of the screen, while the chosen day is under the month, out of
  // view, tapped or clicked where it is, so that only the page scrolls: toward the chosen day's heading, all of it on a
  // phone, where there's room, but keeping the day in view under the bar.
  await page.locator('.calendar-month tbody tr').first().evaluate((week) => week.scrollIntoView({ block: 'end' }))
  const scrolled = await page.evaluate(() => window.scrollY)
  await pressInPlace(dayButton(page, first), { touch: isMobile })
  if (isMobile) await expect.poll(() => outOfView(chosenDay(page, first).getByRole('heading', { name: longDay(first) }))).toBeLessThan(1)
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(scrolled)
  expect((await dayCell(page, first).boundingBox())!.y).toBeGreaterThanOrEqual(await underTheBar(page))
  expect(await outOfView(dayButton(page, first))).toBeLessThan(1)

  // The month's last day, right above the player's bar: there's room for both on any screen.
  const last = lastOfMonth(day)
  await scrollToPlayerBar(dayCell(page, last))
  await pressInPlace(dayButton(page, last), { touch: isMobile })
  await expect.poll(() => outOfView(chosenDay(page, last).getByRole('heading', { name: longDay(last) }))).toBeLessThan(1)
  expect(await outOfView(dayButton(page, last))).toBeLessThan(1)

  // The form for a new session fits too.
  const add = page.getByRole('button', { name: `nouvelle session le ${longDay(day)}` })
  await (isMobile ? add.tap() : add.click())
  await expect(page.getByRole('form', { name: 'Nouvelle session' })).toBeVisible()
  expect(await scrollsSideways(page)).toBe(false)
})

// Only reads the team member's links: "régénérer les liens", on Intégrations, would replace them under the other tests,
// and its unit tests and the server's integration tests cover it.
test("the legend says what each kind is, in tooltips, and links to the team member's own calendars", async ({ page, baseURL, isMobile }) => {
  if (isMobile) await page.setViewportSize(NARROW)
  await logIn(page, { at: '/admin/calendrier' })
  const legend = page.getByRole('list', { name: 'Légende' })
  const tooltip = page.getByRole('tooltip')

  // On phones, it's folded behind "légende", as large as a finger needs, until that's tapped. Wider screens don't show
  // that button.
  const toggle = page.getByRole('button', { name: 'légende' })
  if (isMobile) {
    await expect(legend).toBeHidden()
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(fingerSized((await toggle.boundingBox())!)).toBe(true)
    await toggle.tap()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  } else {
    await expect(toggle).toBeHidden()
  }
  await expect(legend).toBeVisible()

  // Once the links to the team member's calendars, which move the words, are there.
  await expect(legend.getByRole('link')).toHaveCount(4)
  const tips = {
    session: 'Toutes les sessions qui ont une date.',
    'mes sessions': 'Session dont vous êtes responsable.',
    indisponible: "Période où le studio n'est pas disponible pour des sessions.",
    disponible: 'Plage protégée pour les sessions, sans session ni indisponibilité.',
    conflit: 'Une session et une indisponibilité qui se chevauchent, sauf si le conflit a été approuvé.',
    'hors plage protégée': "Session qui n'est pas dans une plage protégée.",
    'non annoncée': "Session qui n'est pas annoncée publiquement.",
  }
  for (const [name, tip] of Object.entries(tips)) {
    const button = legend.getByRole('button', { name, exact: true })
    await (isMobile ? button.tap() : button.hover())
    await expect(tooltip).toHaveText(tip)
    // Tapped again, it hides its tooltip, which could cover the next one, on the legend's next row.
    if (isMobile) {
      await button.tap()
      await expect(tooltip).toHaveCount(0)
    }
  }

  // On phones, tapping a tooltip only hides it, even where it covers another word, e.g. indisponible's, over "conflit".
  if (isMobile) {
    const conflit = legend.getByRole('button', { name: 'conflit' })
    await conflit.evaluate((word) => word.addEventListener('click', () => (word.dataset.clicked = '')))
    await legend.getByRole('button', { name: 'indisponible' }).tap()
    const [tip, center] = [(await tooltip.boundingBox())!, await centerOf(conflit)]
    expect(overlap(tip, { ...center, width: 0, height: 0 }), 'the tooltip covers "conflit"').toBe(true)
    await tooltip.tap({ position: { x: center.x - tip.x, y: center.y - tip.y } })
    await expect(tooltip).toHaveCount(0)
    await expect(conflit).not.toHaveAttribute('data-clicked')
  }

  // On phones, its words and links are targets as large as a finger needs, none of which overlaps another, even on the
  // legend's next row.
  if (isMobile) {
    const boxes = await Promise.all((await legend.locator('button, a').all()).map(async (target) => (await target.boundingBox())!))
    expect(boxes.map(fingerSized)).toEqual(Array(11).fill(true))
    for (const [i, box] of boxes.entries()) for (const other of boxes.slice(i + 1)) expect(overlap(box, other)).toBe(false)
  }

  // Each calendar's path, what its link says it's the calendar of, and its name.
  for (const [path, of, name] of [
    ['sessions', 'des sessions', 'sessions'],
    ['my-sessions', 'de mes sessions', 'mes sessions'],
    ['unavailabilities', 'des indisponibilités', 'indisponibilités'],
    ['availability', 'des disponibilités', 'disponibilités'],
  ]) {
    const icon = legend.getByRole('link', { name: `s'abonner au calendrier ${of}` })
    await expect(icon).toBeVisible()
    const link = new URL((await icon.getAttribute('href'))!)
    expect([link.protocol, link.host, link.pathname]).toEqual(['webcal:', new URL(baseURL!).host, `/${path}.ics`])
    // The calendar it stands for, which the stack can give: the calendar of the sessions has the seed's, announced or not.
    const response = await page.request.get(`/${path}.ics${link.search}`)
    expect(response.status()).toBe(200)
    const body = await response.text()
    // The stack doesn't say which environment the server is, so it's development.
    expect(body).toContain(`X-WR-CALNAME:Parking Radio (development) · ${name}`)
    if (path === 'sessions') expect(body).toContain('SUMMARY:[UNANNOUNCED] ')
  }
  expect(await scrollsSideways(page)).toBe(false)
})
