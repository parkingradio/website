import { CalendarLinks } from './integrations/calendars'
import { ConnectClaude, ConnectedApps } from './integrations/connections'
import { RaBookmarklet } from './integrations/ra-bookmarklet'
import { useRole } from './logged-in'
import { isAtLeast } from './roles'

// What lets other apps and sites work with the admin pages: connecting Claude, for the roles that can let it act as
// them, the apps the team member connected, the links to the team member's calendars, and the bookmarklet that
// publishes sessions' events on RA.
export function Integrations() {
  // Residents can't grant the scope Claude asks for (see docs/design/server/oauth.md).
  const connectsClaude = isAtLeast(useRole(), 'staff')
  return (
    <>
      <h1>Intégrations</h1>

      {connectsClaude && (
        <>
          <h2>Connecter Claude</h2>
          <ConnectClaude />
        </>
      )}

      <h2>Vos applications connectées</h2>
      <ConnectedApps />

      <h2>Calendriers</h2>
      <CalendarLinks />

      <h2>Publier sur RA</h2>
      <RaBookmarklet />
    </>
  )
}
