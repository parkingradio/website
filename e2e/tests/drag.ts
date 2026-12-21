import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { annotateOnce, engineOf } from './fixtures.ts'

// Dragging the items of the admin pages' lists by their handles (see "Reordering" in
// docs/design/client/admin/layout.md), and the floating picture by its bar, with the mouse, or with a finger on touch
// screens, in Chromium. Playwright can only tap in other browsers, where touch screens drag with the mouse instead (see
// `withFinger`).

type Point = { x: number; y: number }

// Where `locator` is, in the page's viewport.
export async function centerOf(locator: Locator): Promise<Point> {
  const box = (await locator.boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

// Clicks `locator` where it is, or taps it when `touch`, without scrolling the page to it first, as Playwright's own
// `click` and `tap` can, e.g. to see what the page itself scrolls to.
export async function pressInPlace(locator: Locator, { touch }: { touch: boolean }) {
  const { x, y } = await centerOf(locator)
  const page = locator.page()
  await (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y))
}

// What drags: the mouse, or a finger.
type Pointer = { down: (at: Point) => Promise<void>; move: (to: Point) => Promise<void>; up: () => Promise<void> }

// Drags the item whose handle is `handle` onto `target`, another item, whose place it takes, handle over handle, as a
// person puts the item over the other: with a finger, holding the handle for a moment first, when `touch`, or else with
// the mouse. Both have to be on the screen once the handle is.
// The item is picked up once it's moved a little, and the page measures the list then, which is waited for, as is the
// page following the last move, before it's dropped. Once it's dropped, dnd-kit ignores clicks until a timer of 50 ms
// that it starts then, which a person never clicks within, but a test can: the page's own timer of as long, started
// after it, is waited for, since timers of the same delay run in the order they were started.
export async function drag(page: Page, handle: Locator, target: Locator, { touch }: { touch: boolean }) {
  await handle.scrollIntoViewIfNeeded()
  const from = await centerOf(handle)
  const to = { x: from.x, y: (await centerOf(target.getByRole('button', { name: /^réordonner / }))).y }
  const nudged = { x: from.x, y: from.y + Math.sign(to.y - from.y) * 10 }
  const dragWith = async (pointer: Pointer) => {
    await pointer.down(from)
    // Longer than the moment the handle has to be held for on a touch screen (see the TouchSensor's delay in
    // client/src/pages/admin/sortable.tsx), before which moving the finger does nothing.
    if (touch) await page.waitForTimeout(300)
    await pointer.move(nudged)
    await expect(handle).toHaveAttribute('aria-pressed', 'true')
    for (let i = 1; i <= 5; i++) await pointer.move({ x: to.x, y: nudged.y + ((to.y - nudged.y) * i) / 5 })
    await nextFrames(page)
    await pointer.up()
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 50)))
  }
  if (touch) return withFinger(page, dragWith)
  await dragWith(mouse(page))
}

// Picks up the item whose handle is `handle` with the keyboard, and returns what the page announces, after the handle's
// list. The page only listens for the other keys, e.g. the arrows or Escape, a moment after the item is picked up, which
// is waited for.
export async function pickUp(page: Page, handle: Locator): Promise<Locator> {
  const announced = handle.locator('xpath=(ancestor::ol | ancestor::table)[last()]/following-sibling::*[@role="status"][1]')
  await handle.focus()
  await page.keyboard.press('Space')
  await expect(announced).toContainText('Vous déplacez')
  await nextFrames(page)
  return announced
}

// Picks up the item whose handle is `handle` with the keyboard, moves it `by` places down, or up if it's negative, and
// drops it there. Each move is waited for, until the page announces the item's new place.
export async function moveWithKeyboard(page: Page, handle: Locator, by: number) {
  const announced = await pickUp(page, handle)
  for (let i = 0; i < Math.abs(by); i++) {
    const before = await announced.textContent()
    await page.keyboard.press(by > 0 ? 'ArrowDown' : 'ArrowUp')
    await expect(announced).not.toHaveText(before!)
  }
  await page.keyboard.press('Space')
}

// Drags what's at `from` by `by`, in one move, with a finger when `touch`, or else with the mouse, and waits for the page
// to follow it.
export async function dragBy(page: Page, from: Point, by: Point, { touch }: { touch: boolean }) {
  const to = { x: from.x + by.x, y: from.y + by.y }
  const dragWith = async (pointer: Pointer) => {
    await pointer.down(from)
    await pointer.move(to)
    await nextFrames(page)
    await pointer.up()
  }
  if (touch) return withFinger(page, dragWith)
  await dragWith(mouse(page))
}

// Moves a finger from `from` to `to`, e.g. to scroll the page, and waits for the page to stop scrolling. Only where a
// finger can move (see `canMoveFinger`), since the mouse doesn't scroll the page.
export async function swipe(page: Page, from: Point, to: Point) {
  if (!canMoveFinger(page)) throw new Error("Playwright can't move a finger in this browser, to swipe")
  await withFinger(page, async (finger) => {
    await finger.down(from)
    for (let i = 1; i <= 10; i++) await finger.move({ x: from.x + ((to.x - from.x) * i) / 10, y: from.y + ((to.y - from.y) * i) / 10 })
    await finger.up()
  })
  const scrolled = () => page.evaluate(() => window.scrollY)
  for (let last = NaN, now = await scrolled(); now !== last; last = now, now = await scrolled()) await nextFrames(page)
}

// The mouse, as what drags.
function mouse(page: Page): Pointer {
  return {
    down: async ({ x, y }) => {
      await page.mouse.move(x, y)
      await page.mouse.down()
    },
    move: ({ x, y }) => page.mouse.move(x, y),
    up: () => page.mouse.up(),
  }
}

// Whether a finger can move on the page. Playwright can only tap, but Chrome's DevTools protocol can move a finger, in
// Chromium.
export const canMoveFinger = (page: Page) => engineOf(page) === 'chromium'

// Puts a finger on the page for `use`, or where one can't move (see `canMoveFinger`), the mouse, which the test's report
// says.
async function withFinger(page: Page, use: (finger: Pointer) => Promise<void>) {
  if (!canMoveFinger(page)) {
    annotateOnce({ type: 'mouse', description: "Dragged with the mouse rather than a finger, which Playwright can't move in this browser" })
    return use(mouse(page))
  }
  const cdp = await page.context().newCDPSession(page)
  const touch = async (type: 'touchStart' | 'touchMove' | 'touchEnd', point?: Point) => {
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] })
  }
  try {
    await use({ down: (at) => touch('touchStart', at), move: (to) => touch('touchMove', to), up: () => touch('touchEnd') })
  } finally {
    await cdp.detach()
  }
}

// Once the page has drawn `count` more frames: two are enough for it to have followed what was done before, and more
// show that it doesn't.
export async function nextFrames(page: Page, count = 2) {
  await page.evaluate(async (count) => {
    for (let i = 0; i < count; i++) await new Promise(requestAnimationFrame)
  }, count)
}
