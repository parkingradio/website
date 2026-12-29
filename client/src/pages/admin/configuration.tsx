import { CalendarFeeds } from './configuration/calendar-feeds'
import { DiscordCredentials } from './configuration/discord'
import { Features } from './configuration/features'
import { GoogleLogin } from './configuration/google-login'
import { Recipients } from './configuration/recipients'
import { SoundCloudCredentials } from './configuration/soundcloud'

// The settings that change what the site does (see docs/design/client/admin/configuration.md), each part on its own, in
// configuration/.

export function Configuration() {
  return (
    <>
      <h1>Configuration</h1>

      <h2>Envoi des candidatures par e-mail</h2>
      <Recipients />

      <h2>Connexion SoundCloud</h2>
      <SoundCloudCredentials />

      <h2>Connexion YouTube</h2>
      <GoogleLogin />

      <h2>Chat</h2>
      <h3 className="admin-subheading">Connexion Discord</h3>
      <DiscordCredentials />

      <h2>Calendriers externes</h2>
      <CalendarFeeds />

      <h2>Features</h2>
      <Features />
    </>
  )
}
