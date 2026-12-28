import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { CalendarFeeds } from './configuration/calendar-feeds'
import { DiscordCredentials } from './configuration/discord'
import { Features } from './configuration/features'
import { GoogleLogin } from './configuration/google-login'
import { Recipients } from './configuration/recipients'
import { SoundCloudCredentials } from './configuration/soundcloud'

// The settings that change what the site does (see docs/design/client/admin/configuration.md), each part on its own, in
// configuration/.

// What the page that connects the YouTube channel leaves in the history as it leads here (see connect-youtube.tsx).
export type ConfigurationState = { youtubeConnected: true }

export function Configuration() {
  const { state } = useLocation()
  const navigate = useNavigate()
  // Until the channel's connections are changed on the page, and only once: it's then taken out of the history, so that
  // loading the page again doesn't say it again.
  const [youtubeConnected, setYoutubeConnected] = useState((state as ConfigurationState | null)?.youtubeConnected ?? false)
  useEffect(() => {
    if (state) navigate('.', { replace: true, state: null })
  }, [state, navigate])

  return (
    <>
      <h1>Configuration</h1>
      {youtubeConnected && (
        <p className="admin-notice" role="status">
          La chaîne YouTube est connectée.
        </p>
      )}

      <h2>Envoi des candidatures par e-mail</h2>
      <Recipients />

      <h2>Connexion SoundCloud</h2>
      <SoundCloudCredentials />

      <h2>Connexion YouTube</h2>
      <GoogleLogin onChanged={() => setYoutubeConnected(false)} />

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
