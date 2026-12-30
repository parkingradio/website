import type { FullConfig } from '@playwright/test'
import { admin, colleague, resident } from './env.ts'
import { giveRoles, seed } from './seed.ts'

// Seeds each server under test, the one of each engine (see playwright.config.ts), at once, before any test runs, as
// the team member run.sh creates, with its colleague, whom the seed's staff's and resident's sessions are assigned to,
// and gives the resident that run.sh creates their role.
// The servers use the stand-ins for SoundCloud and for Discord, which .env.example sets (see integration-tests/stack.sh),
// so that the sets have their tracks, and Home its chat, the same whichever credentials the tests then enter. Not with the
// calendar feed of the stand-in for calendars, whose conflicts would be every test's: the tests fake their own (see
// `withCalendar` in tests/fixtures.ts). Nor with the YouTube channel, which the tests of stand-in-lives.spec.ts connect
// themselves, on the Configuration page.
export default async function globalSetup(config: FullConfig) {
  const servers = new Set(config.projects.map((project) => project.use.baseURL!))
  await Promise.all(
    [...servers].flatMap((url) => [
      giveRoles(url, admin, { [resident.email]: 'resident' }),
      // The seed's sessions for staff and for a resident are all the colleague's, rather than the resident's, whom the
      // tests only log in as, and who is given their role meanwhile.
      seed({ url, credentials: admin, team: { staff: colleague, resident: colleague }, soundcloud: true, chat: true }),
    ]),
  )
}
