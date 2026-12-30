import { createHash } from 'node:crypto'
import { test as base, expect } from '@playwright/test'
import type { BrowserContext, Locator, Page, TestInfo } from '@playwright/test'
import type { components } from '../../client/src/api/schema.d.ts'
import { addDays, quebecInstant } from '../../client/src/quebec-time.ts'
import { TURNSTILE_TEST_TOKEN } from '../../server/src/api/turnstile-stand-in.ts'
import { admin, colleague, resident } from '../env.ts'

// What every test is written with: Playwright's `test`, where the browser only reaches the server under test, under an
// address of its own, and where a page that throws fails the test.
//
// Tests run side by side against the same server, the one of their engine (see playwright.config.ts), seeded with the data
// of seed-data.ts (see global-setup.ts), so they mustn't change what other tests see. A test that writes creates entities of
// its own, named uniquely, and never changes or deletes seeded ones. No test assumes that the seeded entities are all there
// is, either. The radio's rotation of sets is the exception: there's only one on each server, which the tests of
// rotation.spec.ts change, then put back, in the engine's project that runs once per server (see `oncePerServer`). The set
// on air, which the player shows on every page, can therefore change at any time, besides moving along with time: no
// other test depends on which set it is. The YouTube channel's Google login and the lives of the
// stand-in for YouTube are the other exception: a live is on the radio, so every page would show one, and only the
// tests of stand-in-lives.spec.ts change them, once every other test of their engine has run (see
// playwright.config.ts). A test that needs a live fakes it for its own page instead (see `withLive`).
//
// In particular, feature flags apply to every visitor at once: tests assume they're all off, as they are until a team
// member turns one on. A test that needs a flag on fakes it for its own page instead, with the configuration the server
// gives and the flag on (see `withFeature`), which leaves the server as it is.

// The options projects set (see playwright.config.ts).
export type Options = {
  // Whether the navigation links are in the drawer, behind the navigation bar's menu button, as they are on narrow
  // screens, e.g. phones: the full-screen menu, or the legacy bar's drawer (see client/src/drawer-context.ts).
  hasDrawer: boolean
  // Whether this is the project, one per engine, that runs the tests that need to run only once per server: those that
  // check what doesn't depend on the screen, e.g. the seed, and those that change what the engine's other projects read
  // meanwhile on the server they share, e.g. the radio's rotation. It's about shared data, while what depends on the
  // screen goes by e.g. `isMobile`.
  oncePerServer: boolean
}

// How many tests this worker has run, which gives each one an address of its own (see `clientAddress`).
let testsInWorker = 0

export const test = base.extend<Options>({
  hasDrawer: [false, { option: true }],
  oncePerServer: [false, { option: true }],

  context: async ({ context, baseURL }, use, testInfo) => {
    // Requests for anything else, e.g. the pages that Archives and Contribuer embed or the assets' domain, fail right
    // away. The browser then doesn't depend on other sites being up, or on how fast they are. The server still does, for
    // Parking Radio's events on Resident Advisor, which the Sessions page reads.
    const origin = new URL(baseURL!).origin
    // A request that's still waiting for it as the page is torn down, e.g. one of the many covers Archives loads, is
    // already handled by then, which isn't the test's failure.
    await context.route(
      (url) => url.origin !== origin,
      (route) => route.abort('blockedbyclient').catch((error: Error) => expect(error.message).toContain('Route is already handled')),
    )
    // Except Turnstile's script, and YouTube's IFrame Player API, which are stubbed, since later routes take precedence
    // (see `stubTurnstile` and `stubYouTube`).
    await stubTurnstile(context)
    await stubYouTube(context)

    // The server tells clients apart by CF-Connecting-IP, which Cloudflare sets in production (see
    // server/src/api/client-address.ts). Each test gets an address of its own, so that tests don't share rate limits,
    // e.g. the one on logins.
    await context.setExtraHTTPHeaders({ 'CF-Connecting-IP': clientAddress(testInfo.workerIndex, testsInWorker++) })

    await use(context)
  },

  page: async ({ page, browserName }, use) => {
    const errors: Error[] = []
    page.on('pageerror', (error) => {
      // Playwright reports every error WebKit logs from scripts as one of the page's, including that a fetch failed, which
      // WebKit logs even when the page handles it, e.g. when the fetch is cancelled by going to another page. That the
      // page left the failure unhandled is an error of its own, "Unhandled Promise Rejection: …", which still counts. What
      // WebKit logs, "Fetch API cannot load <url> due to access control checks.", is split at its first colon, the URL's.
      const fetchFailed = error.name.startsWith('Fetch API cannot load ') && error.message.endsWith(' due to access control checks.')
      if (browserName === 'webkit' && fetchFailed) return
      errors.push(error)
    })
    await use(page)
    // A route's handler can still be waiting on `route.fetch()` when the test ends, e.g. for a request the page makes
    // after the test's last check: closing the context then fails it, which Playwright reports outside any test.
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    expect(errors, 'uncaught errors in the page').toEqual([])
  },
})

export { expect, admin, colleague, resident }

// Adds `annotation` to the test's report, unless it's there already.
export function annotateOnce(annotation: { type: string; description: string }) {
  const { annotations } = test.info()
  if (!annotations.some(({ type, description }) => type === annotation.type && description === annotation.description)) annotations.push(annotation)
}

// The engine of the page's browser, e.g. "webkit".
export const engineOf = (page: Page) => page.context().browser()!.browserType().name()

// Stands in for Turnstile's script, which the browser can't load from Cloudflare in these tests: each widget vouches for
// the visitor right away, with Cloudflare's test token, then marks its element (see `turnstileVouched`). The server's
// own stand-in accepts it (see "Turnstile" in the README).
async function stubTurnstile(context: BrowserContext) {
  await context.route('https://challenges.cloudflare.com/turnstile/**', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `window.turnstile = {
        render: (element, options) => {
          setTimeout(() => {
            options.callback('${TURNSTILE_TEST_TOKEN}')
            element.dataset.vouched = ''
          })
          return 'widget'
        },
        remove: () => {},
      }`,
    }),
  )
}

// Stands in for YouTube's IFrame Player API, which the site plays the radio's picture, and the videos of the sets from
// Archives, through (see client/src/video/youtube-api.ts), since the browser can't load it from YouTube in these tests.
// Each player is an iframe of class `youtube-stand-in`, as YouTube's is, whose attributes say how it was made, `data-host`
// and `data-player-vars`, and what it was asked: `data-calls`, what it was asked to do, in order, e.g. "cue e2eVideo001 at
// 64.5, seek 64.5, play", `data-volume`, and `data-muted`. `data-loads` says how many times it loaded, which it does again
// whenever it's taken out of the page and put back. It reports nothing on its own but that it's ready, and that a video it
// was asked to cue is cued: its iframe's `videoPlays()` reports what YouTube would once its video plays, muted if it was
// muted, and with its sound otherwise (see `videoPlays`). Its videos last an hour.
// The client's tests have their own, in client/src/video/test-youtube.ts.
async function stubYouTube(context: BrowserContext) {
  await context.route('https://www.youtube.com/iframe_api', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `(() => {
        const at = (startSeconds) => (startSeconds === undefined ? '' : ' at ' + startSeconds)
        class Player {
          constructor(element, options) {
            Object.assign(this, { options, video: '', time: 0, state: -1, volume: 100, muted: false, loads: 0, calls: [] })
            this.element = document.createElement('iframe')
            this.element.className = 'youtube-stand-in'
            this.element.srcdoc = '<body style="margin: 0; background: #333"></body>'
            this.element.addEventListener('load', () => {
              this.loads += 1
              this.element.dataset.loads = String(this.loads)
            })
            this.element.dataset.host = options.host
            this.element.dataset.playerVars = JSON.stringify(options.playerVars)
            this.element.videoPlays = () => { this.report(3); this.report(1) }
            element.replaceWith(this.element)
            this.show()
            setTimeout(() => options.events.onReady())
          }
          show() {
            Object.assign(this.element.dataset, { volume: String(this.volume), muted: String(this.muted), calls: this.calls.join(', ') })
          }
          call(what) {
            this.calls.push(what)
            this.show()
          }
          report(state) {
            this.state = state
            this.options.events.onStateChange({ data: state })
          }
          // A live's video is given without a time, to play at its live point.
          loadVideoById({ videoId, startSeconds }) { Object.assign(this, { video: videoId, time: startSeconds ?? 0, state: -1 }); this.call('load ' + videoId + at(startSeconds)) }
          cueVideoById({ videoId, startSeconds }) {
            Object.assign(this, { video: videoId, time: startSeconds ?? 0, state: -1 })
            this.call('cue ' + videoId + at(startSeconds))
            const calls = this.calls.length
            setTimeout(() => this.calls.length === calls && this.report(5))
          }
          playVideo() { this.call('play') }
          pauseVideo() { this.call('pause') }
          stopVideo() { Object.assign(this, { time: 0, state: 5 }); this.call('stop') }
          seekTo(seconds) { this.time = seconds; this.call('seek ' + seconds) }
          setVolume(volume) { this.volume = volume; this.show() }
          mute() { this.muted = true; this.show() }
          unMute() { this.muted = false; this.show() }
          getVolume() { return this.volume }
          isMuted() { return this.muted }
          getCurrentTime() { return this.time }
          getDuration() { return this.state === -1 ? 0 : 3600 }
          getPlayerState() { return this.state }
          getVideoData() { return { video_id: this.video } }
          destroy() { this.element.remove() }
        }
        window.YT = { Player }
        setTimeout(() => window.onYouTubeIframeAPIReady?.())
      })()`,
    }),
  )
}

// A link of the navigation bar, whichever the bar. Not the logo, which links to the home page too, under the same name.
// On phones, the links are hidden while the drawer is closed, but they're still the bar's: clicking one still waits for
// it to show. Finding hidden links, Playwright reads what screen readers skip into their names: the new bar's numbers
// before them, e.g. "02programmation", and « merch »'s arrow after it.
export function navLink(page: Page, name: string) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return page.locator('#nav-links').getByRole('link', { name: new RegExp(`^(\\d\\d ?)?${escaped}( ?↗\ufe0e)?$`), includeHidden: true })
}

// The button that opens and closes the drawer, on narrow screens, whichever the bar: the new bar's reads « fermer » while
// the drawer is open. It's the navigation bar's, unlike e.g. Calendrier's « fermer le jour ».
export function menuButton(page: Page) {
  return page.locator('.navbar').getByRole('button', { name: /^(menu|fermer)(,|$)/ })
}

// Clicks a link of the navigation bar, whichever the bar, opening the drawer first if there's one.
export async function follow(page: Page, hasDrawer: boolean, link: string) {
  if (hasDrawer) await menuButton(page).click()
  await navLink(page, link).click()
}

// Whether a request is the player's asking what's on air, and what comes next (see "Asking what's on air" in
// docs/design/client/player.md).
export const isOnAirRequest = (url: URL | string) => {
  const { pathname, search } = new URL(url)
  return pathname === '/api/on-air' && search === '?hours=24'
}

// Whether a request is for one round of the rotation of sets from the set on air, which the home page's band shows.
export const isRotationRequest = (url: URL | string) => {
  const { pathname, search } = new URL(url)
  return pathname === '/api/on-air' && search === ''
}

// Who played a set, as the player names them (see "The set on air" in docs/design/client/player.md).
export const artistOf = (set: { performers: { name: string }[]; session: { title: string } }) =>
  set.performers.map((performer) => performer.name).join(' / ') || set.session.title

// Waits for the page's Turnstile widget to have handed the page its token, e.g. before sending a form that needs it,
// which can't be sent without one. That's once the token was handed over, not once the page has rendered with it, which
// follows right away.
export async function turnstileVouched(page: Page) {
  await page.locator('.turnstile[data-vouched]').waitFor({ state: 'attached' })
}

// The smallest PNG there is: one transparent pixel. The server tells a photo's type from its first bytes.
export const PHOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64')

// The address of a worker's nth test, in 198.18.0.0/15, which is reserved for testing. No other worker of the run has
// the same index, and a retry runs in a new worker, so no two tests share an address. The range has room for 256
// workers of 512 tests each, far more than a run has.
function clientAddress(worker: number, nth: number): string {
  if (worker >= 256 || nth >= 512) throw new Error(`No address left for test ${nth} of worker ${worker}`)
  const index = worker * 512 + nth
  return `198.${18 + (index >> 16)}.${(index >> 8) & 255}.${index & 255}`
}

// What a test's own entities are named after, two days for its sessions, from 2100 to 2899, in July, when clocks don't
// change, and a YouTube video id of 11 characters. They're derived from its unique name, so that other tests' sessions,
// even those left from a run that failed, are very unlikely to have them.
export function own(testInfo: TestInfo) {
  const unique = `${testInfo.project.name}-${testInfo.workerIndex}-${Date.now()}`
  const hash = createHash('sha256').update(unique).digest()
  const day = (offset: number) => `${2100 + (hash.readUInt32BE(offset) % 800)}-07-${String(1 + (hash.readUInt32BE(offset + 4) % 28)).padStart(2, '0')}`
  return { unique, day: day(0), otherDay: day(8), youtubeVideo: hash.toString('base64url').slice(0, 11) }
}

// E.g. "samedi 14 novembre 2026", for a day as "YYYY-MM-DD", as the admin pages write it, e.g. naming a day of
// Calendrier's month.
export function longDay(day: string): string {
  return new Intl.DateTimeFormat('fr-CA', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(day))
}

// Opens the session form with `open`, e.g. a click on « modifier », and waits until the lists it picks from, which it
// loads each time it opens, have arrived: the collectives, the applications, the team members, which « Ajouter un
// responsable » waits for, and RA's events. What's typed in the form while they arrive sometimes never reaches its field
// in WebKit (#491).
export async function openSessionForm(page: Page, open: () => Promise<unknown>) {
  const lists = ['/api/admin/collectives', '/api/admin/applications', '/api/admin/team-members', '/api/admin/ra-events']
  const read = lists.map((path) => page.waitForResponse((response) => new URL(response.url()).pathname === path).then((response) => response.finished()))
  await open()
  await Promise.all(read)
  await expect(page.getByRole('combobox', { name: 'Ajouter un responsable' })).toBeEnabled()
}

// The date of a session's start or end, in the session form's « Quand », or of a live's, `when`, within `scope`, and its time.
export const dayInput = (scope: Page | Locator, when: 'Début' | 'Fin' | 'Début prévu') => scope.getByRole('group', { name: when, exact: true }).getByLabel('date', { exact: true })
export const timeField = (scope: Page | Locator, when: 'Début' | 'Fin' | 'Début prévu') =>
  scope.getByRole('group', { name: when, exact: true }).getByRole('group', { name: 'heure', exact: true })

// Types `time`, e.g. "21:00", into a time field of the admin pages, `field` being its group: its hour, then its minute,
// which the focus moves on to once the hour can't take another digit.
export async function fillTime(field: Locator, time: string) {
  await field.getByRole('spinbutton').first().pressSequentially(time.replace(':', ''))
}

// A set's form's "SoundCloud" and "YouTube": what they say when their lists can't be read, and what screen readers name
// the buttons they're folded behind while the set doesn't have them.
const RECORDINGS = {
  SoundCloud: { notRead: /^Les pistes n'ont pas pu être lues/, unfold: 'ajouter une piste SoundCloud' },
  YouTube: { notRead: /^Les vidéos n'ont pas pu être lues/, unfold: 'ajouter une vidéo YouTube' },
}

// Opens a set's form with `open`, e.g. a click on « modifier », and waits until the form, within `scope`, has what it
// picks from: the artists and the applications, and for a takeover its collective, which « Ajouter un artiste » waits
// for, and Parking Radio's tracks and videos, which it reads each time it opens, even while their fields are folded,
// and which those that aren't then list once opened, or say couldn't be read. What's typed in the form while they
// arrive sometimes never reaches its field in WebKit (#491). It leaves the focus in the last of those it opened.
export async function openSetForm(scope: Page | Locator, open: () => Promise<unknown>) {
  const page = 'goto' in scope ? scope : scope.page()
  const lists = ['/api/admin/radio/soundcloud-tracks', '/api/admin/video/youtube-videos']
  const read = lists.map((path) => page.waitForResponse((response) => new URL(response.url()).pathname === path))
  await open()
  await Promise.all(read)
  await expect(scope.getByRole('combobox', { name: 'Ajouter un artiste' })).toBeEnabled()
  for (const [name, { notRead }] of Object.entries(RECORDINGS)) {
    const field = scope.getByRole('combobox', { name })
    if ((await field.count()) === 0) continue
    // An option after none, which assumes that the list isn't empty, or what it says when it couldn't be read.
    await field.click()
    await expect(scope.getByRole('option').nth(1).or(scope.getByText(notRead))).toBeVisible()
    await field.press('Escape')
  }
}

// Unfolds a set's form's "SoundCloud" or "YouTube", within `scope`, which shows it focused, with its list open, then
// closes its list, and returns the field.
export async function unfoldRecording(scope: Page | Locator, name: keyof typeof RECORDINGS) {
  await scope.getByRole('button', { name: RECORDINGS[name].unfold }).click()
  const field = scope.getByRole('combobox', { name })
  await expect(field).toBeFocused()
  await field.press('Escape')
  return field
}

// Presses Tab to move the focus on to the next control, buttons too. WebKit on macOS, like Safari, only tabs to buttons
// with keyboard navigation turned on (System Settings › Keyboard), or with Option-Tab, which this presses there.
export const tabToNext = (page: Page) => page.keyboard.press(engineOf(page) === 'webkit' ? 'Alt+Tab' : 'Tab')

// Whether the page scrolls sideways, which it shouldn't, on phones too.
export const scrollsSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)

// Whether the browser has scroll-driven animations, without which nothing fades (see client/src/scroll-fades.css).
export const hasFades = (page: Page) => page.evaluate(() => CSS.supports('animation-timeline: scroll()'))

// Checks which edges of what scrolls, `locator`, fade out, in browsers that have the fades.
export async function expectFades(locator: Locator, { start, end }: { start: boolean; end: boolean }, options?: { timeout: number }) {
  if (!(await hasFades(locator.page()))) return
  const opacities = () => locator.evaluate((element) => ['::before', '::after'].map((edge) => Number(getComputedStyle(element, edge).opacity)))
  await expect.poll(opacities, options).toEqual([Number(start), Number(end)])
}

// How far the fades of what scrolls, `locator`, are from its edges, inside of its border, in pixels: the first one from its
// left and its top, and the last one from its right and its bottom. Browsers don't give the boxes of pseudo-elements, so
// these are those of elements with their style, in their place.
const fadesInsets = (locator: Locator) =>
  locator.evaluate((element) => {
    const edges = element.getBoundingClientRect()
    const boxOf = (edge: '::before' | '::after', put: 'prepend' | 'append') => {
      const fade = document.createElement('i')
      const style = getComputedStyle(element, edge)
      for (const property of style) fade.style.setProperty(property, style.getPropertyValue(property))
      element[put](fade)
      const box = fade.getBoundingClientRect()
      fade.remove()
      return box
    }
    const [first, last] = [boxOf('::before', 'prepend'), boxOf('::after', 'append')]
    return [first.left - edges.left, first.top - edges.top, edges.right - last.right, edges.bottom - last.bottom].map((inset) => inset - element.clientLeft)
  })

// Checks that `locator`, scrolled to its start, its middle, then its end, only fades out where there's more, and up to its
// edges.
export async function expectFadesAsItScrolls(locator: Locator) {
  for (const [to, start, end] of [[0, false, true], [0.5, true, true], [1, true, false]] as const) {
    // Until it stays there, since a smooth scroll that's still going, e.g. the keyboard's, goes on from there.
    await expect(async () => {
      await locator.evaluate((element, to) => {
        const { scrollWidth, clientWidth, scrollHeight, clientHeight } = element
        element.scrollTo({ left: to * (scrollWidth - clientWidth), top: to * (scrollHeight - clientHeight), behavior: 'instant' })
      }, to)
      await expectFades(locator, { start, end }, { timeout: 500 })
      if (to === 0.5 && (await hasFades(locator.page()))) for (const inset of await fadesInsets(locator)) expect(Math.abs(inset)).toBeLessThan(0.5)
    }).toPass({ timeout: 5000 })
  }
}

// Which of the items of `row`, by the selector `items`, are whole, by their place in it: clear of where it stops what's
// scrolled to, its `scroll-padding`, at each edge past which there's more.
export const wholeItems = (row: Locator, items: string) =>
  row.evaluate((row, items) => {
    const { left, right } = row.getBoundingClientRect()
    const clear = parseFloat(getComputedStyle(row).scrollPaddingLeft)
    const from = row.scrollLeft > 1 ? left + clear : left
    const to = row.scrollLeft + row.clientWidth < row.scrollWidth - 1 ? right - clear : right
    // Browsers can leave them a fraction of a pixel from it.
    return [...row.querySelectorAll(items)].flatMap((item, i) => {
      const box = item.getBoundingClientRect()
      return box.left >= from - 1 && box.right <= to + 1 ? [i] : []
    })
  }, items)

// How much of `locator` is out of view, behind the navigation bar, which stays at the top of the screen, or the player's,
// at its bottom, or beyond them, in pixels. A page scrolled to bring it into view can leave a fraction of a pixel of it
// out, e.g. WebKit on macOS, which draws phones' screens at three device pixels to the pixel.
export const outOfView = (locator: Locator) =>
  locator.evaluate((element) => {
    const { top, bottom } = element.getBoundingClientRect()
    const [navbar, player] = ['.navbar', '.player'].map((bar) => document.querySelector(bar)!.getBoundingClientRect())
    return Math.max(0, navbar.bottom - top) + Math.max(0, bottom - player.top)
  })

// Scrolls the page so that the bottom of `locator` is at the top of the player's bar, or `behind` pixels below it.
export const scrollToPlayerBar = (locator: Locator, behind = 0) =>
  locator.evaluate((element, behind) => {
    window.scrollBy(0, element.getBoundingClientRect().bottom - document.querySelector('.player')!.getBoundingClientRect().top - behind)
  }, behind)

// The narrowest phones the admin pages are made for, which the mobile projects' are wider than.
export const NARROW = { width: 360, height: 800 }

// Goes to a page of the admin pages, `/admin` unless told otherwise, and sends the login form shown in its place, as the
// team member unless told otherwise.
export async function logIn(page: Page, { at = '/admin', email = admin.email, password = admin.password } = {}) {
  await page.goto(at)
  await submitLogin(page, { email, password })
}

// Sends the login form that the page shows, as the team member unless told otherwise.
export async function submitLogin(page: Page, { email = admin.email, password = admin.password } = {}) {
  await page.getByLabel('Courriel').fill(email)
  await page.getByLabel('Mot de passe').fill(password)
  await turnstileVouched(page)
  await page.getByRole('button', { name: 'se connecter' }).click()
}

// Holds back the answers to the requests to `url`, until what this returns is called, and lets the requests go through as
// usual afterwards, to the server or to what the test answers them with, e.g. `withCalendar`. Called with `error`, it
// answers those held back with that error instead, as the server does when it fails, without them reaching it, e.g. so
// that a test can try to change what other tests read.
export async function holdBack(page: Page, url: string): Promise<(error?: string) => Promise<void>> {
  let answer!: (error: string | undefined) => void
  const answered = new Promise<string | undefined>((resolve) => (answer = resolve))
  // They're answered before the route is removed, which would let through those it still holds.
  const held: Promise<void>[] = []
  await page.route(url, (route) => {
    const handled = answered.then((error) => (error === undefined ? route.fallback() : route.fulfill({ status: 500, json: { ok: false, error } })))
    held.push(handled)
    return handled
  })
  return async (error) => {
    answer(error)
    await Promise.all(held)
    await page.unroute(url)
  }
}

// The admin menu, which is only there once logged in. On phones, it's hidden while the drawer it's in, whichever the
// bar's, is closed, so that whether a page is logged in is whether it's attached.
export function adminMenu(page: Page) {
  return page.getByRole('navigation', { name: 'admin', includeHidden: true })
}

// The admin menu, once it's there and shown, to read it or to click in it, opening the drawer first if there's one,
// whichever the bar's.
export async function openAdminMenu(page: Page, hasDrawer: boolean) {
  const menu = adminMenu(page)
  await expect(menu).toBeAttached()
  if (hasDrawer) {
    // Once it's closed, e.g. after following one of its links, since the same button closes it.
    await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false')
    await menuButton(page).click()
  }
  await expect(menu).toBeVisible()
  return menu
}

export type Schemas = components['schemas']

// What `withCalendar` adds to the studio's calendar: unavailabilities and conflicts, as if they were read from feeds,
// sessions, with those of them that are outside protected time, and the available time they leave, as if holds were
// read too.
export type CalendarExtra = {
  feeds: Schemas['CalendarFeed'][]
  unavailabilities: Schemas['CalendarUnavailability'][]
  conflicts: Schemas['CalendarConflict'][]
  availability?: Schemas['CalendarAvailableStretch'][]
  sessions?: Schemas['Session'][]
  unprotectedSessions?: Schemas['CalendarUnprotectedSession'][]
}

// Has the page see the studio's calendar (GET /api/admin/calendar) with `extra` added to what the server answers, as if
// it had read them from feeds, which the server under test has none of: it only reads https links, and couldn't reach a
// feed of the tests' own. It also adds sessions, which the server would refuse where another test's are. Like the
// server, it gives only the sessions, unavailabilities and stretches of available time that take some of the days asked
// for, in its order, by start, then end, but every session outside protected time, whatever the days. The conflicts
// (GET /api/admin/calendar/conflicts) are `extra`'s alone, whatever the days, and only those approved, or not, when
// that's asked for. They're read on each request, so that a test can change them, e.g. to approve one. `extra` has to
// follow the server's other rules (see docs/design/server/calendar.md), e.g. the conflicts' order, and the sessions
// outside protected time's and the available time's, which the server, without a holds feed, has none of.
export async function withCalendar(page: Page, extra: CalendarExtra) {
  await page.route(
    (url) => url.pathname === '/api/admin/calendar',
    async (route) => {
      const calendar = await (await route.fetch()).json()
      const query = new URL(route.request().url()).searchParams
      const from = quebecInstant(query.get('from')!, '00:00')!.getTime()
      const to = quebecInstant(addDays(query.get('to')!, 1), '00:00')!.getTime()
      // What the calendar has with a start and an end, which the sessions it gives have too.
      type Timed = { start: string | null; end: string | null }
      const within = ({ start, end }: Timed) => Date.parse(start!) < to && Date.parse(end!) > from
      const byTime = (a: Timed, b: Timed) => Date.parse(a.start!) - Date.parse(b.start!) || Date.parse(a.end!) - Date.parse(b.end!)
      await route.fulfill({
        json: {
          ...calendar,
          feeds: [...calendar.feeds, ...extra.feeds],
          sessions: [...calendar.sessions, ...(extra.sessions ?? []).filter(within)].sort(byTime),
          unavailabilities: [...calendar.unavailabilities, ...extra.unavailabilities.filter(within)].sort(byTime),
          availability: [...calendar.availability, ...(extra.availability ?? []).filter(within)].sort(byTime),
          unprotectedSessions: [...calendar.unprotectedSessions, ...(extra.unprotectedSessions ?? [])],
        },
      })
    },
  )
  await page.route(
    (url) => url.pathname === '/api/admin/calendar/conflicts',
    async (route) => {
      const answered = await (await route.fetch()).json()
      const approved = new URL(route.request().url()).searchParams.get('approved')
      const conflicts = extra.conflicts.filter(({ approval }) => approved === null || (approval !== null) === (approved === 'true'))
      await route.fulfill({ json: { ...answered, feeds: [...answered.feeds, ...extra.feeds], total: conflicts.length, conflicts } })
    },
  )
}

// A feature flag's id, or `never` while there are no flags, which the API's types give as `unknown`.
type FeatureId = Extract<Schemas['FeatureId'], string>

// Has the page see the feature flags `ids` as on, from the next page it loads, by answering `/api/config` with what the
// server answers and the flags on. Nothing changes on the server, so other tests still see every flag off. The flags are
// given at once, since another call's route would answer with what the server answers, without this one's flags.
export async function withFeature(page: Page, ...ids: FeatureId[]) {
  await page.route(
    (url) => url.pathname === '/api/config',
    async (route) => {
      const config = await (await route.fetch()).json()
      const on = Object.fromEntries(ids.map((id) => [id, true]))
      await route.fulfill({ json: { ...config, features: { ...config.features, ...on } } })
    },
  )
}

// Has the page see `live` as the YouTube channel's live, from the next request it makes, by answering `GET /api/on-air`
// with what the server answers and the live, as if the server had read it from YouTube, while other tests see none.
// Returns a function that changes it, e.g. to null once it ends.
export async function withLive(page: Page, live: Schemas['LiveVideo'] | null): Promise<(live: Schemas['LiveVideo'] | null) => void> {
  let current = live
  await page.route(
    (url) => url.pathname === '/api/on-air',
    async (route) => {
      const onAir = await (await route.fetch()).json()
      await route.fulfill({ json: { ...onAir, live: current } })
    },
  )
  return (live) => (current = live)
}

// A set of the tests' own, rather than one of the rotation's, which other tests change, for a page to have on air, e.g.
// with `page.route`: its track starts 4.5 seconds into its video.
export const FILMED_VIDEO = 'e2eVideo001'
export const FILMED_SET: Schemas['PublicSet'] = {
  id: '00000000-0000-4000-8000-0000000e2e01',
  performers: [{ id: '00000000-0000-4000-8000-0000000e2e02', name: 'Aurore' }],
  durationMinutes: 60,
  performanceTypes: ['dj'],
  otherPerformanceType: '',
  genres: [],
  cancelled: false,
  soundcloudTrack: { id: '1', url: 'https://soundcloud.com/parkingdotradio/aurore' },
  youtubeVideo: { id: FILMED_VIDEO, url: `https://www.youtube.com/watch?v=${FILMED_VIDEO}` },
  youtubeVideoOffsetMs: 4500,
  cover: `https://i.ytimg.com/vi/${FILMED_VIDEO}/maxresdefault.jpg`,
  staffPick: false,
  session: { id: '00000000-0000-4000-8000-0000000e2e03', title: 'GUEST MIXES', start: '2026-10-01T21:00:00-04:00', takeover: null },
}

// The browser doesn't play streams, which the stand-in for SoundCloud doesn't give: its audio elements only say what they
// were asked, and the player's are kept in `window.audios`, since they aren't in the page. With `durationS`, a stream
// lasts that long once it's loaded, as the player then learns, and is where it's put, which it says, as a stream does
// while it plays (see `playedTo`). Run in the page, with `page.addInitScript`.
export function standInMedia(options?: { durationS?: number }) {
  const durationS = options?.durationS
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
      if (durationS === undefined) return
      this.dataset.time = '0'
      setTimeout(() => {
        this.dispatchEvent(new Event('loadedmetadata'))
        this.dispatchEvent(new Event('durationchange'))
      })
    },
  })
  Object.defineProperty(media, 'paused', {
    get(this: HTMLMediaElement) {
      return !playing.has(this)
    },
  })
  if (durationS !== undefined) {
    Object.defineProperty(media, 'duration', {
      get(this: HTMLMediaElement) {
        return this.dataset.src ? durationS : NaN
      },
    })
    Object.defineProperty(media, 'currentTime', {
      get(this: HTMLMediaElement) {
        return Number(this.dataset.time ?? 0)
      },
      set(this: HTMLMediaElement, seconds: number) {
        this.dataset.time = String(seconds)
        setTimeout(() => this.dispatchEvent(new Event('timeupdate')))
      },
    })
  }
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

// The set whose stream the player asks for at `url`, or undefined when it doesn't ask for one.
export const streamOf = (url: URL | string) => /^\/api\/sets\/([^/]+)\/stream$/.exec(new URL(url).pathname)?.[1]

// The player's audio element, as `standInMedia` keeps it: where it's at, as it says, whether it plays, and its stream.
export const playerAudio = (page: Page) =>
  page.evaluate(() => {
    const audio = (window as unknown as { audios: HTMLAudioElement[] }).audios.at(-1)!
    return { time: audio.currentTime, playing: !audio.paused, src: audio.src }
  })

// Has the player's audio element, as `standInMedia` has it with a length, play on to `seconds`, or to its end, which it
// says, as a stream does, once its stream plays: the page already shows a set as played while it asks for its stream.
export async function playedTo(page: Page, seconds: number | 'end') {
  await expect.poll(() => playerAudio(page)).toMatchObject({ playing: true, src: expect.stringContaining('.m3u8') })
  await page.evaluate((seconds) => {
    const audio = (window as unknown as { audios: HTMLAudioElement[] }).audios.at(-1)!
    if (seconds === 'end') {
      audio.currentTime = audio.duration
      audio.pause()
      audio.dispatchEvent(new Event('ended'))
    } else {
      audio.currentTime = seconds
    }
  }, seconds)
}

// Where `locator` is on the screen, to the nearest pixel, since the floating picture is placed a fraction of the way
// along its room.
export async function boxOf(locator: Locator) {
  const { x, y, width, height } = (await locator.boundingBox())!
  const [left, top, right, bottom] = [x, y, x + width, y + height].map(Math.round)
  return { left, top, right, bottom, width: right - left, height: bottom - top }
}

// How far the floating picture stays from the screen's edges and from the bars.
export const GUTTER = 8

// The floating picture, while the radio's picture floats.
export const floatingPicture = (page: Page) => page.getByRole('region', { name: 'image de la radio' })

// The window of the video of the set from Archives, while it's open.
export const setVideo = (page: Page) => page.getByRole('region', { name: 'vidéo du set' })

// YouTube's stand-ins (see `stubYouTube`): the player of the radio's picture, which shows none of YouTube's controls, and
// the one of the videos of the sets from Archives.
const RADIOS = `[data-player-vars*='"controls":0']`
export const radioPlayer = (page: Page) => page.locator(`.youtube-stand-in${RADIOS}`)
export const setPlayer = (page: Page) => page.locator(`.youtube-stand-in:not(${RADIOS})`)

// Has one of them report that its video plays.
export const videoPlays = (player: Locator) => player.evaluate((iframe) => (iframe as unknown as { videoPlays(): void }).videoPlays())
