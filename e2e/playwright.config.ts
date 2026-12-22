import { defineConfig, devices } from '@playwright/test'
import type { Project } from '@playwright/test'
import { required } from './env.ts'
import type { Options } from './tests/fixtures.ts'

// Browser tests for the site, in each browser engine that E2E_ENGINES names, against a server of the engine's own that's
// already up, at e.g. WEBKIT_BASE_URL. run.sh starts them (see README.md), and global-setup.ts seeds each one.

// The tests that start lives on the server's stand-in for YouTube.
const STAND_IN_LIVES = 'stand-in-lives.spec.ts'

// The devices each engine's projects emulate. run.sh knows the same engines, in KNOWN_ENGINES.
const ENGINES: Record<string, { desktop: Project['use']; mobile: Project['use'] }> = {
  chromium: { desktop: devices['Desktop Chrome'], mobile: devices['Pixel 7'] },
  webkit: { desktop: devices['Desktop Safari'], mobile: devices['iPhone 17'] },
}

// Each engine has its projects, which share its server, and so the data of seed-data.ts, which they may change, e.g. the
// radio's rotation of sets (see fixtures.ts). Phones get the navigation links in the drawer, whichever the bar's (see
// `hasDrawer` in fixtures.ts), and the admin menu with them, so every test runs on a phone too, but those that start
// lives on the server's stand-in for YouTube. A live is on the radio, which every page would show, so they run on their
// own, once every other test of their engine has, and are skipped when one of those fails. To run them alone, e.g. while working on them, pass e.g.
// `--project webkit-lives --no-deps`.
function projectsOf(engine: string) {
  const devicesOf = ENGINES[engine]
  if (!devicesOf) throw new Error(`Unknown engine in E2E_ENGINES: ${engine}`)
  const baseURL = required(`${engine.toUpperCase()}_BASE_URL`)
  const [desktop, mobile] = [`${engine}-desktop`, `${engine}-mobile`]
  return [
    { name: desktop, use: { ...devicesOf.desktop, baseURL, oncePerServer: true }, testIgnore: STAND_IN_LIVES },
    { name: mobile, use: { ...devicesOf.mobile, baseURL, hasDrawer: true }, testIgnore: STAND_IN_LIVES },
    { name: `${engine}-lives`, use: { ...devicesOf.desktop, baseURL }, testMatch: STAND_IN_LIVES, dependencies: [desktop, mobile] },
  ]
}

export default defineConfig<Options>({
  testDir: 'tests',
  globalSetup: './global-setup.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: [[process.env.CI ? 'github' : 'list'], ['html', { open: 'never' }]],
  use: {
    trace: 'retain-on-failure',
  },
  projects: required('E2E_ENGINES').split(' ').flatMap(projectsOf),
})
