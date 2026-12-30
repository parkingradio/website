import { act, fireEvent, waitFor, within } from '@testing-library/react'
import { createElement } from 'react'
import type { ReactNode } from 'react'
import { expect, vi } from 'vitest'
import type { Schema } from './api/client'
import type { AppConfig, ConfigState } from './config-context'
import type { TurnstileApi } from './turnstile'
import { LoggedInProvider } from './pages/admin/logged-in'

export type Body = Record<string, unknown>

// What `mockFetch` answers `/api/config` with, unless it's given another one, e.g. one spread from this.
export const CONFIG: AppConfig = {
  assetsDomain: 'assets.example.test',
  turnstileSiteKey: '1x00000000000000000000AA',
  environment: 'production',
  chatAddress: 'https://e.widgetbot.io/channels/111/222',
  features: {},
}

// The token the first Turnstile widget gives, with Cloudflare's test site key, which `CONFIG` has, then the one the widgets
// after it give (see `stubTurnstile`).
export const TURNSTILE_TOKEN = 'XXXX.DUMMY.TOKEN.XXXX'
export const NEXT_TURNSTILE_TOKEN = 'XXXX.DUMMY.TOKEN.XXXX.2'

/**
 * Stands in for Turnstile's script once `stubTurnstile` has been called: each widget vouches right away, unless `vouches`
 * is false, and `callbacks` are the last widget's, e.g. to vouch later, or have its token expire.
 */
export const turnstile = {
  vouches: true,
  callbacks: null as Parameters<TurnstileApi['render']>[1] | null,
  render: vi.fn<TurnstileApi['render']>(),
  remove: vi.fn<TurnstileApi['remove']>(),
}

/** Has the pages use `turnstile` in place of Turnstile's script, which jsdom doesn't load, as it is for a new test. setupTests.ts calls it before each test. */
export function stubTurnstile() {
  turnstile.vouches = true
  turnstile.callbacks = null
  turnstile.render.mockReset().mockImplementation((_container, options) => {
    turnstile.callbacks = options
    if (turnstile.vouches) options.callback(turnstile.render.mock.calls.length === 1 ? TURNSTILE_TOKEN : NEXT_TURNSTILE_TOKEN)
    return 'widget'
  })
  turnstile.remove.mockReset()
  window.turnstile = turnstile
}

// A set on air on the rotation of sets, as `GET /api/on-air` gives it, for tests to change what they need of.
export const ON_AIR_SET: Schema<'PublicSet'> = {
  id: 'set',
  performers: [{ id: 'artist', name: 'Aurore' }],
  durationMinutes: 60,
  performanceTypes: [],
  otherPerformanceType: '',
  genres: [],
  youtubeVideo: null,
  youtubeVideoOffsetMs: 0,
  cover: null,
  staffPick: false,
  cancelled: false,
  soundcloudTrack: { id: '1', url: 'https://soundcloud.com/parkingdotradio/aurore' },
  session: { id: 'session', title: 'GUEST MIXES', start: '2026-10-23T23:00:00.000Z', takeover: null },
}

// A recorded set, of guest mixes, by `names`, on SoundCloud and YouTube, with no genres unless it's given some, as
// `GET /api/sets` gives it, e.g. for Archives.
export function recordedSet(id: string, names: string[], start: string, fields: Partial<Schema<'PublicSet'>> = {}): Schema<'PublicSet'> {
  return {
    id,
    performers: names.map((name) => ({ id: name.toLowerCase(), name })),
    durationMinutes: 60,
    performanceTypes: ['dj'],
    otherPerformanceType: '',
    genres: [],
    cancelled: false,
    soundcloudTrack: { id: `${id}-track`, url: `https://soundcloud.com/parkingdotradio/${id}` },
    youtubeVideo: { id: `${id}-video`, url: `https://www.youtube.com/watch?v=${id}-video` },
    youtubeVideoOffsetMs: 0,
    cover: `https://i.ytimg.com/vi/${id}-video/maxresdefault.jpg`,
    staffPick: false,
    session: { id: `${id}-session`, title: 'GUEST MIXES', start, takeover: null },
    ...fields,
  }
}

// What `GET /api/on-air` answers while the radio is off air, which `mockFetch` answers the player with, unless it's given
// another answer.
export const OFF_AIR = { ok: true, current: null, upcoming: [] }

// The player's request for what's on air, and what comes next (see "Asking what's on air" in
// docs/design/client/player.md).
export const PLAYER_ON_AIR_URL = '/api/on-air?hours=24'

// What `GET /api/config` answers: `CONFIG` with these feature flags, and these other fields, e.g. another environment.
export const configBody = (features: AppConfig['features'], fields: Partial<AppConfig> = {}): AppConfig => ({ ...CONFIG, ...fields, features })

// The configuration once it's been fetched, as `configBody` gives it, e.g. to render a page with a flag on.
export const configWith = (features: AppConfig['features'], fields?: Partial<AppConfig>): ConfigState => ({ kind: 'loaded', config: configBody(features, fields) })

// Has the screen match the media queries that `matches` says it does (see use-media-query.ts). The `change` it returns
// has it match those that another function says it does from then on, e.g. once the window is widened, and tells what
// listens to their changes.
export function stubMatchMedia(matches: (query: string) => boolean): { change: (matches: (query: string) => boolean) => void } {
  let current = matches
  const listeners = new Set<() => void>()
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return current(query)
    },
    media: query,
    addEventListener: (_type: 'change', listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: 'change', listener: () => void) => listeners.delete(listener),
  }))
  return {
    change: (next) => {
      current = next
      act(() => listeners.forEach((listener) => listener()))
    },
  }
}

// Has the tab be shown or hidden, e.g. as the phone locks.
export function tabShown(state: DocumentVisibilityState) {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(state === 'hidden')
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
}

// The bodies of the `Request`s that `mockFetch`'s `fetch` got, read as it got them, since reading them is asynchronous,
// or the FormData they were made with. That's what they send in a browser, but in the tests, jsdom's FormData is turned
// into Node's for its Request, which loses the names and contents of its files.
const requestBodies = new WeakMap<Request, string | FormData>()

// The environment's, which `mockFetch` replaces with one that keeps the FormData requests are made with.
const NodeRequest = globalThis.Request

// A request made to a stubbed `fetch`: its method, its URL, which for a `Request` is the part after the origin, and its
// options.
function described(input: string | Request, options?: RequestInit): { method: string; url: string; init: RequestInit } {
  if (typeof input === 'string') return { method: options?.method ?? 'GET', url: input, init: options ?? {} }
  const init = { method: input.method, headers: input.headers, body: requestBodies.get(input) }
  return { method: input.method, url: input.url.slice(location.origin.length), init }
}

/** What team endpoints answer without a session, which `mockFetch` answers with a 401 status. */
export const UNAUTHORIZED: Body = { ok: false, error: 'Unauthorized' }

/** What team endpoints answer to a member whose role they aren't for, which `mockFetch` answers with a 403 status. */
export const FORBIDDEN: Body = { ok: false, error: 'Only staff and admins can do this' }

// A team member with this role, e.g. `staff@example.com` for staff.
const memberAs = (role: Schema<'TeamRole'>) => ({ id: `${role}-id`, email: `${role}@example.com`, role })

/** What `GET /api/admin/me` answers for a team member with this role, e.g. `loggedInAs('staff')`. */
export const loggedInAs = (role: Schema<'TeamRole'>): Body => ({ ok: true, ...memberAs(role) })

/** `ui`, e.g. a part of an admin page rendered alone, as the admin layout gives it to a team member with this role. */
export const asRole = (role: Schema<'TeamRole'>, ui: ReactNode) =>
  createElement(LoggedInProvider, { value: memberAs(role) }, ui)

/**
 * Stubs `fetch` to answer each of these URLs with its body: with a 401 status for `UNAUTHORIZED`, a 403 status for
 * `FORBIDDEN`, a 500 status when the body is any other error, i.e. has `ok` set to `false`, and 200 otherwise, e.g. for
 * endpoints whose responses don't have `ok`. A URL can be preceded by a method, e.g. `PUT /api/thing`, to answer only
 * that method, which takes precedence over the URL alone. `/api/config`, which ConfigProvider fetches whenever the app
 * is rendered, and what's on air, which the player asks for, are answered unless they're given: the radio is then off
 * air. Any other URL makes `fetch` throw, which the typed client of api/client.ts turns into a failed request, as when
 * the network fails, rather than failing the test.
 *
 * Requests can be made with a URL and options, or with a `Request`, like the typed client of api/client.ts
 * makes them, whose URL is then the part after the origin. The body of a request made with a FormData is that FormData.
 *
 * A body can be a promise, which holds back the answers until it resolves, e.g. one from `held`.
 */
export function mockFetch(bodies: Record<string, Body | Promise<Body>> = {}) {
  const all: Record<string, Body | Promise<Body>> = {
    '/api/config': CONFIG,
    [PLAYER_ON_AIR_URL]: OFF_AIR,
    ...bodies,
  }
  vi.stubGlobal(
    'Request',
    class extends NodeRequest {
      constructor(input: RequestInfo | URL, init?: RequestInit) {
        super(input, init)
        if (init?.body instanceof FormData) requestBodies.set(this, init.body)
      }
    },
  )
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | Request, options?: RequestInit) => {
      if (input instanceof NodeRequest && !requestBodies.has(input)) requestBodies.set(input, await input.text())
      const request = described(input, options)
      const given = all[`${request.method} ${request.url}`] ?? all[request.url]
      if (!given) throw new Error(`Unexpected fetch to ${request.method} ${request.url}`)
      const body = await given
      const status = statuses.get(body) ?? (body === UNAUTHORIZED ? 401 : body === FORBIDDEN ? 403 : body.ok === false ? 500 : 200)
      return Response.json(body, { status })
    }),
  )
}

// The statuses `mockFetch` answers with, for the bodies given one (see `withStatus`).
const statuses = new WeakMap<Body, number>()

/** `body`, which `mockFetch` answers with `status`, e.g. 404, rather than 500 for an error, or 200 otherwise. */
export function withStatus(status: number, body: Body): Body {
  statuses.set(body, status)
  return body
}

/** A body for `mockFetch` that holds back the answers until `answer` is called with what they are. */
export function held(): { body: Promise<Body>; answer: (body: Body) => Promise<void>; answerOutsideAct: (body: Body) => void } {
  let resolve!: (body: Body) => void
  const body = new Promise<Body>((settle) => (resolve = settle))
  return {
    body,
    // Within act, so that what the answer changes is rendered once it returns.
    answer: (answered) => act(async () => resolve(answered)),
    // Outside act, so that React renders what it changes as it would in a browser, e.g. for `focusedOnceSeen`.
    answerOutsideAct: resolve,
  }
}

/**
 * What has the focus as soon as `seen` passes, e.g. once a row is gone, to check that the focus moves in the commit that
 * changes the page. It's read in the waitFor that sees the change, which runs right after React's DOM changes and layout
 * effects, and can run before its passive effects, e.g. when the machine is loaded, since waiting for the focus would also
 * pass if it only moved later, leaving it on the page in between.
 */
export async function focusedOnceSeen(seen: () => void): Promise<Element | null> {
  let focused: Element | null = null
  await waitFor(() => {
    seen()
    focused = document.activeElement
  })
  return focused
}

/** The JSON body of a request, e.g. one from `requestsTo`. */
export const jsonBody = (request: RequestInit) => JSON.parse(request.body as string)

/** The options of every request `fetch` was asked to make with `method` to `url`, oldest first. */
export function requestsTo(method: string, url: string): RequestInit[] {
  return vi
    .mocked(fetch)
    // A `Request` only counts once its body is read.
    .mock.calls.filter(([input]) => !(input instanceof NodeRequest) || requestBodies.has(input))
    .map(([input, options]) => described(input as string | Request, options))
    .filter((request) => request.url === url && request.method === method)
    .map(({ init }) => init)
}

/**
 * Expects `button` to be busy, i.e. unusable for a moment (see pages/admin/button.tsx): only aria-disabled, so that it
 * keeps the focus, and without a tooltip, unlike one that a rule keeps from being used. jest-dom's `toBeDisabled` and
 * `toBeEnabled` only look at the native `disabled`.
 */
export function expectBusy(button: HTMLElement) {
  expect(button).toBeEnabled()
  expect(button).toHaveAttribute('aria-disabled', 'true')
  expect(button).not.toHaveAttribute('aria-describedby')
}

// The line across the table under the row of `control`, e.g. the one that says why changing the row's entry with it failed.
export const lineUnder = (control: HTMLElement) => control.closest('tr')!.nextElementSibling as HTMLElement | null

// Checks that `element` comes after `before` and before `after` in the page.
export function expectBetween(element: HTMLElement, before: HTMLElement, after: HTMLElement) {
  expect(before.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(after.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
}

// The elements brought into view from now on, in order, for the rest of the test. jsdom has no scrollIntoView, which is
// left doing nothing after it. It returns a promise, as recent browsers' does, though TypeScript doesn't know it: an
// effect that returns it has React call it as its cleanup, which takes the page down.
export function trackScrolling(): Element[] {
  const scrolledTo: Element[] = []
  Element.prototype.scrollIntoView ??= () => {}
  vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
    scrolledTo.push(this)
    return Promise.resolve() as unknown as void
  })
  return scrolledTo
}

/**
 * Expects `button` to be kept from being used by a rule, e.g. the team member's role (see pages/admin/button.tsx): only
 * aria-disabled, so that it keeps the focus, with `why` as its tooltip.
 */
export function expectUnavailable(button: HTMLElement, why: string) {
  expect(button).toBeEnabled()
  expect(button).toHaveAttribute('aria-disabled', 'true')
  expect(button).toHaveAccessibleDescription(why)
}

/** Expects `button` to be usable: neither disabled nor greyed out, e.g. busy (see `expectBusy`). */
export function expectUsable(button: HTMLElement) {
  expect(button).toBeEnabled()
  expect(button).not.toHaveAttribute('aria-disabled')
}

/** An element's text, as its `textContent`, but without what's hidden, e.g. a tooltip that isn't shown. */
export function visibleText(element: Element): string {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  let text = ''
  for (let node = walker.nextNode(); node; node = walker.nextNode()) if (!node.parentElement!.closest('[hidden]')) text += node.nodeValue
  return text
}

/**
 * `text` with its non-breaking spaces as spaces, e.g. those the admin pages put within times and short days, as in "21 h"
 * or "sam. 14 nov." (see pages/admin/describe.ts), to compare it with text written with spaces.
 */
export function spaced(text: string): string
export function spaced(text: string | null): string | null
export function spaced(text: string | null): string | null {
  return text?.replace(/\u00a0/g, ' ') ?? null
}

/** Matches an accessible name that's `name`, or that `name` matches, once it's `spaced`, e.g. for `getByRole`. */
export const named = (name: string | RegExp) => (accessibleName: string) =>
  typeof name === 'string' ? spaced(accessibleName) === name : name.test(spaced(accessibleName))

/** The sizes of a list's items, by their place in it, for `mockListLayout`: 800 by 40px unless they're given. */
export type ListLayout = { widths?: number[]; heights?: number[] }

/**
 * jsdom doesn't lay out the page, which moving an item of a list with the keyboard needs (see pages/admin/sortable.tsx):
 * with this, each item, an <li> or a <tr>, and what's in it, is as `layout` says, at the left, under the ones before it,
 * in a list as tall as its items. What it returns undoes it.
 */
export function mockListLayout({ widths = [], heights = [] }: ListLayout = {}) {
  const top = (index: number) => Array.from({ length: index }, (_, i) => heights[i] ?? 40).reduce((sum, height) => sum + height, 0)
  return vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (['OL', 'UL', 'TBODY'].includes(this.tagName)) return new DOMRect(0, 0, 800, top(this.children.length))
    const item = this.closest('li, tr')
    if (!item?.parentElement) return new DOMRect(0, 0, 0, 0)
    const index = Array.prototype.indexOf.call(item.parentElement.children, item)
    return new DOMRect(0, top(index), widths[index] ?? 800, heights[index] ?? 40)
  })
}

/**
 * Does `step`, which is synchronous, with `setTimeout` faked, then runs the timers it started right away, whatever their
 * delay, rather than waiting for them, e.g. a search started once typing stops. Real timers come back afterwards, which
 * Testing Library's polling uses: timers that those it ran started in turn are dropped then, and never run. Since that
 * would also stop faking what a test faked before, e.g. the date, it can't be used while timers are faked.
 */
export async function runningTimers(step: () => void) {
  if (vi.isFakeTimers()) throw new Error("runningTimers can't be used while timers are faked")
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    // A promise would go on after the timers have run, and what it checks along with it.
    if ((step() as unknown) instanceof Promise) throw new Error('runningTimers takes a synchronous step')
    await act(() => vi.runOnlyPendingTimersAsync())
  } finally {
    vi.useRealTimers()
  }
}

/**
 * Picks up the item of a list whose handle is `handle` with the keyboard, with the list laid out (see `mockListLayout`).
 * dnd-kit reads the keys' `code`, and only listens for the arrows a moment after the item is picked up, which is waited
 * for.
 */
export async function pickUp(handle: HTMLElement) {
  handle.focus()
  fireEvent.keyDown(handle, { key: ' ', code: 'Space' })
  await act(() => new Promise((resolve) => setTimeout(resolve)))
}

/**
 * Picks up the item of a list whose handle is `handle` with the keyboard, moves it `by` places down, or up if it's
 * negative, and drops it there, or puts it back with Escape if `cancel` (see pages/admin/sortable.tsx), with the list laid
 * out as `layout` says (see `mockListLayout` and `pickUp`).
 */
export async function moveWithKeyboard(handle: HTMLElement, by: number, { cancel = false, layout = {} }: { cancel?: boolean; layout?: ListLayout } = {}) {
  const laidOut = mockListLayout(layout)
  try {
    await pickUp(handle)
    for (let i = 0; i < Math.abs(by); i++) fireEvent.keyDown(handle, by > 0 ? { key: 'ArrowDown', code: 'ArrowDown' } : { key: 'ArrowUp', code: 'ArrowUp' })
    fireEvent.keyDown(handle, cancel ? { key: 'Escape', code: 'Escape' } : { key: ' ', code: 'Space' })
    await act(() => new Promise((resolve) => setTimeout(resolve)))
  } finally {
    laidOut.mockRestore()
  }
}

/** The date of a session's start or end, in the session form's « Quand », or of a live's, `when`, within `container`. */
export const dayInput = (when: 'Début' | 'Fin' | 'Début prévu', container = document.body) => within(within(container).getByRole('group', { name: when })).getByLabelText('date')
/** Its time (see `typeTime`). */
export const timeField = (when: 'Début' | 'Fin' | 'Début prévu', container = document.body) =>
  within(within(container).getByRole('group', { name: when })).getByRole('group', { name: 'heure' })

/** A time field's parts (see `TimeInput` in pages/admin/fields.tsx), its hour then its minute, `field` being its group. */
export const timeParts = (field: HTMLElement) => within(field).getAllByRole('spinbutton')

/** Types `time`, e.g. "21:00", into a time field, `field` being its group: its hour, then its minute, a digit at a time. */
export function typeTime(field: HTMLElement, time: string) {
  act(() => timeParts(field)[0].focus())
  // The focus moves on to the minute once the hour can't take another digit.
  for (const digit of time.replace(':', '')) fireEvent(document.activeElement!, new InputEvent('beforeinput', { data: digit, inputType: 'insertText', bubbles: true, cancelable: true }))
}

/** What a time field shows, e.g. "21 h 00", or "–– h ––" when it's empty, `field` being its group, without its bidi marks. */
export const shownTime = (field: HTMLElement) => field.textContent!.replace(/[\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim()

/**
 * Has a native field, e.g. a date or a number, hold what's typed but can't be read, e.g. a date that's only partly typed,
 * as browsers say it (see `TypedInput` in pages/admin/fields.tsx): with `validity.badInput`, which jsdom's fields never
 * have, after a key.
 */
export function typeUnreadable(input: HTMLElement) {
  Object.defineProperty(input, 'validity', { configurable: true, value: { badInput: true } })
  fireEvent.keyUp(input, { key: '1' })
}

/** Empties a native field that `typeUnreadable` filled, after a key. */
export function clearUnreadable(input: HTMLElement) {
  delete (input as { validity?: ValidityState }).validity
  fireEvent.keyUp(input, { key: 'Backspace' })
}

/** Focuses `element` as the keyboard does, which jsdom doesn't tell from a click's focus for `:focus-visible`. */
export function keyboardFocus(element: HTMLElement) {
  const matches = element.matches.bind(element)
  vi.spyOn(element, 'matches').mockImplementation((selectors) => selectors === ':focus-visible' || matches(selectors))
  act(() => element.focus())
}
