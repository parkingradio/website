import { useId } from 'react'
import { CalendarFeeds } from './configuration/calendar-feeds'
import { DiscordCredentials } from './configuration/discord'
import { Features } from './configuration/features'
import { ReadOnlyNote, useReadOnly } from './configuration/read-only'
import { Recipients } from './configuration/recipients'
import { SoundCloudCredentials } from './configuration/soundcloud'
import { YouTubeCredentials } from './configuration/youtube'

// The settings that change what the site does: who applications are emailed to, the SoundCloud app the server reads
// SoundCloud through, the YouTube channel it reads the lives from, the Discord bot it reaches the chat through,
// the calendars that the studio's unavailabilities, and the time protected for sessions, are read from, and the feature
// flags. Staff see it all, without changing any of it, which the page says once, in a sentence that describes the
// buttons they can't use.
export function Configuration() {
  const { readOnly } = useReadOnly()
  const note = useId()
  return (
    <ReadOnlyNote value={readOnly ? note : undefined}>
      <h1>Configuration</h1>
      {readOnly && (
        <p id={note} className="admin-notice">
          Seuls les admins peuvent modifier la configuration.
        </p>
      )}

      <h2>Envoi des candidatures par e-mail</h2>
      <Recipients />

      <h2>Connexion SoundCloud</h2>
      <SoundCloudCredentials />

      <h2>Connexion YouTube</h2>
      <YouTubeCredentials />

      <h2>Chat</h2>
      <h3 className="admin-subheading">Connexion Discord</h3>
      <DiscordCredentials />

      <h2>Calendriers externes</h2>
      <CalendarFeeds />

      <h2>Features</h2>
      <Features />
    </ReadOnlyNote>
  )
}
