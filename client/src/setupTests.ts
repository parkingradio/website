import '@testing-library/jest-dom/vitest'
import { afterAll, afterEach, beforeEach, vi } from 'vitest'
import type { TestContext } from 'vitest'
import { cleanup, configure } from '@testing-library/react'
import { mockFetch, stubTurnstile } from './test-utils'

// Requests sent outside of a test's mocks fail the test file (see `afterAll`), rather than reaching whatever answers at
// jsdom's address, http://localhost:3000, e.g. a dev server, whose 401 would end the session of the test running then.
// Assigned rather than stubbed, so that it's what `vi.unstubAllGlobals` restores between tests.
const leaked: string[] = []
globalThis.fetch = async (input, init) => {
  const request = input instanceof Request ? `${input.method} ${input.url}` : `${init?.method ?? 'GET'} ${input}`
  leaked.push(request)
  throw new Error(`Request sent outside of a test's mocks: ${request}`)
}

// jsdom doesn't implement modal dialogs: opening one only shows it, and closing it hides it and says so, as browsers do
// (though they fire `close` asynchronously).
if (!('showModal' in HTMLDialogElement.prototype)) {
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.open = true
    },
    close(this: HTMLDialogElement) {
      if (!this.open) return
      this.open = false
      this.dispatchEvent(new Event('close'))
    },
  })
}

// Replaces the `asyncWrapper` of @testing-library/react (dist/pure.js), which also sets `IS_REACT_ACT_ENVIRONMENT` to
// false while waiting, but then waits for a `setTimeout(0)`, during which React usually renders what's pending, though
// not always on a busy machine. Here, a test goes on right after a wait, once pending promise callbacks have run, which
// they always do before any timer: one that relies on React being quick fails every time, not once in a while. This
// doesn't catch a wait that passes too early by itself, e.g. on the text a field shows as it's typed in.
const reactGlobals = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
configure({
  asyncWrapper: async (wait) => {
    const previous = reactGlobals.IS_REACT_ACT_ENVIRONMENT
    reactGlobals.IS_REACT_ACT_ENVIRONMENT = false
    try {
      const result = await wait()
      for (let step = 0; step < 1000; step++) await Promise.resolve()
      return result
    } finally {
      reactGlobals.IS_REACT_ACT_ENVIRONMENT = previous
    }
  },
})

// A test that times out keeps running in the background, sharing React's act() scope, the stubbed `fetch`, the clock
// and the DOM with the tests after it, which can then fail for no reason of their own (e.g. render nothing, once an
// act() scope is left open). So a file stops at its first timeout, of a test or of one of its hooks: the tests after
// it are skipped, but not the one that timed out when it's retried. Registered first, so that a skipped test sets up
// nothing.
let abandoned: TestContext['task'] | undefined
beforeEach(({ task, signal, skip, onTestFinished }) => {
  if (abandoned && abandoned !== task) skip(`"${abandoned.name}" timed out and may still be running`)
  // Once every hook has run, even when one of them fails. The signal is the test's, whichever attempt times out.
  onTestFinished(() => {
    if (signal.aborted) abandoned ??= task
  })
})

beforeEach(() => {
  // ConfigProvider fetches /api/config on mount, so every test that renders it needs that request
  // answered. Tests stubbing fetch themselves override this.
  mockFetch()
  // Turnstile's script can't be loaded, e.g. for the login form, which every admin page shows while logged out.
  stubTurnstile()
  // jsdom doesn't implement media: without these, an audio element that's paused or emptied, e.g. when
  // the page it's on goes away, logs that it isn't implemented.
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  // Nor scrolling, which the layout does when another page opens.
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
})

afterEach(() => {
  // Unmounting first runs what's pending, e.g. the page opened once a request was answered, which can send requests and
  // pause audio elements, so the stubbed globals and the mocks are restored after it. A test file's own `afterEach`,
  // whether at its top level or in a `describe`, runs before this one, so it leaves restoring them to this one, unless
  // it unmounts first.
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// Once every test has run, since requests can go out between tests, after the `afterEach` of the test that sent them.
// One sent after this still fails, without reaching the network, but isn't reported.
afterAll(() => {
  if (leaked.length) throw new Error(`Requests were sent outside of a test's mocks:\n${leaked.join('\n')}`)
})
