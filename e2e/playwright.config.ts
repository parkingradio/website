import { defineConfig, devices } from '@playwright/test'
import { required } from './env.ts'
import type { Options } from './tests/fixtures.ts'

// Browser tests for the site, run against a server that's already up, at BASE_URL. run.sh starts the production Docker
// image for them (see README.md), and global-setup.ts seeds it.

// The tests that start lives on the server's stand-in for YouTube.
const STAND_IN_LIVES = 'stand-in-lives.spec.ts'

export default defineConfig<Options>({
  testDir: 'tests',
  globalSetup: './global-setup.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: [[process.env.CI ? 'github' : 'list'], ['html', { open: 'never' }]],
  use: {
    baseURL: required('BASE_URL'),
    trace: 'retain-on-failure',
  },
  // Phones get the navigation links in a drawer, and the admin menu as a row above the section, so every test runs on a
  // phone too, but those that start lives on the server's stand-in for YouTube. A live is on the radio, which every page
  // would show, so they run on their own, once every other test has, and are skipped when one of those fails. To run them
  // alone, e.g. while working on them, pass `--project lives --no-deps`.
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, testIgnore: STAND_IN_LIVES },
    { name: 'mobile', use: { ...devices['Pixel 7'], hasDrawer: true }, testIgnore: STAND_IN_LIVES },
    { name: 'lives', use: { ...devices['Desktop Chrome'] }, testMatch: STAND_IN_LIVES, dependencies: ['desktop', 'mobile'] },
  ],
})
