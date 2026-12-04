import { useState } from 'react'
import { AcceptInvite } from './accept-invite'
import { Autoriser } from './autoriser'
import { AdminLayout } from './layout'
import { Team } from './team'
import { Calendrier } from './calendrier'
import { Rotation } from './rotation'
import { Direct } from './direct'
import { ApplicationPage, ApplicationsPage, NewApplicationPage } from './applications'
import { ArtistPage, ArtistsPage, NewArtistPage } from './artists'
import { CollectivePage, NewCollectivePage } from './collectives'
import { NewSessionPage, SessionPage, SessionsPage } from './sessions'
import { Integrations } from './integrations'
import { Configuration } from './configuration'
import { capitalized } from './describe'
import { useRole } from './logged-in'
import { isAtLeast, reservedFor, sectionOf } from './roles'
import './admin.css'

// Every page behind AdminShell (see AdminPage in shell.tsx).
const pages = {
  AcceptInvite,
  Autoriser,
  AdminLayout,
  Team,
  Calendrier,
  Rotation,
  Direct,
  ApplicationsPage,
  NewApplicationPage,
  ApplicationPage,
  SessionsPage,
  NewSessionPage,
  SessionPage,
  ArtistsPage,
  NewArtistPage,
  ArtistPage,
  NewCollectivePage,
  CollectivePage,
  Integrations,
  Configuration,
}

export type PageName = keyof typeof pages

// The page, as the router found it for the address, or, when it's for a section that the team member's role isn't for
// (see SECTIONS in roles.ts), a message that says so in its place, which screen readers announce when it replaces the
// page, e.g. once the team member's role has changed, as the login form's notice does when the session ends.
export default function AdminPage({ page }: { page: PageName }) {
  const role = useRole()
  const section = sectionOf(page)
  const reserved = section?.only && !isAtLeast(role, section.only.role) ? { label: section.label, for: section.only.role } : null
  // The page that was shown last, if any.
  const [shown, setShown] = useState<PageName | null>(null)
  if (!reserved && shown !== page) setShown(page)
  if (reserved) {
    return (
      <>
        <h1>{capitalized(reserved.label)}</h1>
        <p className="admin-placeholder" role={shown === page ? 'status' : undefined}>
          {reservedFor(reserved.for)}
        </p>
      </>
    )
  }
  const Page = pages[page]
  return <Page />
}
