import { Navigate, Route, Routes } from 'react-router'
import { ConfigProvider } from './config'
import { Layout } from './layout'
import { Home } from './pages/home'
import { Archives } from './pages/archives'
import { Programmation } from './pages/programmation'
import { SynthMeetups } from './pages/synth-meetups'
import { Appliquer } from './pages/appliquer'
import { Contribuer } from './pages/contribuer'
import { APropos } from './pages/a-propos'
import { Confidentialite } from './pages/confidentialite'
import { NotFound } from './pages/not-found'
import { AutoriserTermine } from './pages/autoriser-termine'
import { AdminPage, AdminShell } from './pages/admin/shell'

function App() {
  return (
    <ConfigProvider>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="archives" element={<Archives />} />
          <Route path="programmation" element={<Programmation />} />
          <Route path="synth-meetups" element={<SynthMeetups />} />
          <Route path="appliquer" element={<Appliquer />} />
          <Route path="contribuer" element={<Contribuer />} />
          <Route path="a-propos" element={<APropos />} />
          <Route path="confidentialite" element={<Confidentialite />} />
          {/* Where apps send team members once they're done connecting. It loads with the public pages, needing nothing of the admin ones. */}
          <Route path="autoriser/termine" element={<AutoriserTermine />} />
          <Route element={<AdminShell />}>
            <Route path="accept-invite" element={<AdminPage page="AcceptInvite" />} />
            {/* Where apps, e.g. Claude, send team members to allow them. */}
            <Route path="autoriser" element={<AdminPage page="Autoriser" />} />
            <Route path="admin" element={<AdminPage page="AdminLayout" />}>
              <Route index element={<Navigate to="/admin/calendrier" replace />} />
              <Route path="equipe" element={<AdminPage page="Team" />} />
              <Route path="calendrier" element={<AdminPage page="Calendrier" />} />
              <Route path="rotation" element={<AdminPage page="Rotation" />} />
              <Route path="direct" element={<AdminPage page="Direct" />} />
              <Route path="candidatures" element={<AdminPage page="ApplicationsPage" />} />
              <Route path="candidatures/nouvelle" element={<AdminPage page="NewApplicationPage" />} />
              <Route path="candidatures/:id" element={<AdminPage page="ApplicationPage" />} />
              <Route path="sessions" element={<AdminPage page="SessionsPage" />} />
              <Route path="sessions/nouvelle" element={<AdminPage page="NewSessionPage" />} />
              <Route path="sessions/:id" element={<AdminPage page="SessionPage" />} />
              <Route path="sets" element={<AdminPage page="SetsPage" />} />
              <Route path="sets/:id" element={<AdminPage page="SetPage" />} />
              <Route path="artistes" element={<AdminPage page="ArtistsPage" />} />
              <Route path="artistes/nouveau" element={<AdminPage page="NewArtistPage" />} />
              <Route path="artistes/:id" element={<AdminPage page="ArtistPage" />} />
              {/* Collectives are listed with the artists. This keeps the address of their pages from being an artist's. */}
              <Route path="artistes/collectifs" element={<Navigate to="/admin/artistes" replace />} />
              <Route path="artistes/collectifs/nouveau" element={<AdminPage page="NewCollectivePage" />} />
              <Route path="artistes/collectifs/:id" element={<AdminPage page="CollectivePage" />} />
              <Route path="integrations" element={<AdminPage page="Integrations" />} />
              <Route path="configuration" element={<AdminPage page="Configuration" />} />
              {/* Where Google sends admins back once they've logged in to connect the YouTube channel. */}
              <Route path="configuration/youtube" element={<AdminPage page="ConnectYouTube" />} />
              {/* Unknown paths under /admin are shown like the pages a team member's role isn't for: once logged in, with the menu. */}
              <Route path="*" element={<NotFound admin />} />
            </Route>
          </Route>
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </ConfigProvider>
  )
}

export default App
