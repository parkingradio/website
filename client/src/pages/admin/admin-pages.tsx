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
import { SetPage, SetsPage } from './sets'
import { Integrations } from './integrations'
import { Configuration } from './configuration'
import { ConnectYouTube } from './connect-youtube'
import { useSees } from './logged-in'
import { NotFound } from '../not-found'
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
  SetsPage,
  SetPage,
  ArtistsPage,
  NewArtistPage,
  ArtistPage,
  NewCollectivePage,
  CollectivePage,
  Integrations,
  Configuration,
  ConnectYouTube,
}

export type PageName = keyof typeof pages

// The page, as the router found it for the address, or « Page introuvable » in its place when it's one that the team
// member's role isn't for, e.g. a section's (see SECTIONS in roles.ts), as for an unknown address under /admin (see
// app.tsx).
export default function AdminPage({ page }: { page: PageName }) {
  if (!useSees(page)) return <NotFound admin />
  const Page = pages[page]
  return <Page />
}
