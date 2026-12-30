import type { FastifyInstance } from 'fastify'
import fastifyCookie from '@fastify/cookie'
import { authRoutes } from './team/auth-routes.js'
import { teamRoutes } from './team/routes.js'
import type { TeamStore } from './team/store.js'
import { useZodSchemas } from './api/schemas.js'
import { applyRoutes } from './applications/apply-routes.js'
import type { ApplyStore } from './applications/apply-store.js'
import { applicationsRoutes } from './applications/routes.js'
import type { ApplicationsSettingsStore } from './applications/settings.js'
import type { ApplicationsStore } from './applications/store.js'
import type { TurnstileVerifier } from './api/turnstile.js'
import { artistsRoutes } from './artists/routes.js'
import type { ArtistsStore } from './artists/store.js'
import type { Photos } from './images/store.js'
import type { CalendarFeedsStore } from './calendar/feeds.js'
import type { CalendarReads } from './calendar/reads.js'
import { adminCalendarRoutes } from './calendar/calendar-routes.js'
import { calendarFeedsRoutes } from './calendar/feeds-routes.js'
import type { ConflictApprovalsStore } from './calendar/approvals.js'
import { conflictsRoutes } from './calendar/conflicts-routes.js'
import { chatAddress } from './chat/address.js'
import type { DiscordCredentialsStore } from './chat/credentials.js'
import type { Discord } from './chat/discord.js'
import { chatRoutes } from './chat/routes.js'
import type { Relay } from './chat/relay.js'
import { relayRoutes } from './chat/relay-routes.js'
import type { RelayStore } from './chat/relay-store.js'
import { collectivesRoutes } from './collectives/routes.js'
import type { CollectivesStore } from './collectives/store.js'
import type { SendEmail } from './core/email.js'
import type { Queryable } from './db/connection.js'
import { calendarRoutes } from './events/calendar.js'
import { eventsRoutes } from './events/routes.js'
import type { EventsStore } from './events/store.js'
import { raEventsRoutes, readRaEvents } from './ra-events/routes.js'
import { raPublicationRoutes } from './ra-publication/routes.js'
import { featuresRoutes } from './features/routes.js'
import type { FeaturesStore } from './features/store.js'
import { rotationRoutes } from './radio/rotation-routes.js'
import type { RotationStore } from './radio/rotation-store.js'
import { soundCloudAppRoutes } from './radio/soundcloud-app-routes.js'
import { soundCloudTracksRoutes } from './radio/soundcloud-tracks.js'
import type { SoundCloudApp } from './radio/soundcloud-app.js'
import type { TrackReads } from './radio/track-reads.js'
import type { CoverChecks } from './sessions/covers.js'
import { sessionsRoutes } from './sessions/routes.js'
import { broadcastRoutes } from './video/broadcast-routes.js'
import { channelVideosRoutes } from './video/channel-videos.js'
import type { GoogleLogin } from './video/google-login.js'
import { googleLoginRoutes } from './video/google-login-routes.js'
import type { VideoReads } from './video/reads.js'
import { videoRoutes } from './video/routes.js'
import type { YouTube } from './video/youtube.js'
import type { SessionsStore } from './sessions/store.js'
import { healthRoutes } from './site/health.js'
import { notFoundRoutes } from './site/not-found.js'
import { oauthAppRoutes } from './oauth/app-routes.js'
import { mcpRoutes } from './mcp/routes.js'
import { collectToolRoutes } from './mcp/tools.js'
import { oauthRoutes } from './oauth/routes.js'
import type { OAuthStore } from './oauth/store.js'
import { configRoutes } from './site/runtime-config.js'
import { teamCalendarsRoutes } from './team-calendars/routes.js'
import type { TeamCalendarsStore } from './team-calendars/store.js'

// What the routes use to handle requests: the database, the stores built on it, and the services the server talks to.
export type Dependencies = {
  db: Queryable
  team: TeamStore
  features: FeaturesStore
  // Null when the server can't send emails, e.g. in development, where MAIL_DOMAIN isn't set.
  sendEmail: SendEmail | null
  // Where the site is, e.g. for the links in emails.
  siteOrigin: string
  // Which deployment the server is, e.g. "production" (see config.environment).
  environment: string
  // The SoundCloud app, which the radio and sessions share (see radio/soundcloud-app.ts).
  soundcloud: SoundCloudApp
  // The radio's rotation of sets, and the reads of its tracks.
  rotation: RotationStore
  trackReads: TrackReads
  // YouTube, or its stand-in (see video/youtube-stand-in.ts).
  youtube: YouTube
  // What's read of the YouTube channel's lives.
  videoReads: VideoReads
  // The Google login with which the server reads the YouTube channel, and acts as it.
  googleLogin: GoogleLogin
  // The checks of whether YouTube has the thumbnails of sets' videos, for their covers.
  coverChecks: CoverChecks
  artists: ArtistsStore
  collectives: CollectivesStore
  // Artists' and collectives' photos, and sessions' flyers.
  photos: Photos
  applications: ApplicationsStore
  applicationsSettings: ApplicationsSettingsStore
  apply: ApplyStore
  verifyTurnstile: TurnstileVerifier
  sessions: SessionsStore
  // The announced sessions, as the public sees them.
  events: EventsStore
  calendarFeeds: CalendarFeedsStore
  // What was read from the calendar feeds.
  calendarReads: CalendarReads
  // The approvals of the calendar's conflicts.
  conflictApprovals: ConflictApprovalsStore
  // The tokens of the team's calendars, and their sessions.
  teamCalendars: TeamCalendarsStore
  // Discord, or its stand-in (see chat/stand-in.ts).
  discord: Discord
  discordCredentials: DiscordCredentialsStore
  // The relay of the YouTube live's chat, and whether the team has it connected.
  chatRelay: Relay
  chatRelayStore: RelayStore
  oauth: OAuthStore
}

// Registers every route of the server, other than the client's (see site/spa.ts). The routes only use `deps` to handle
// requests, so that generate-openapi.ts can register them without a database.
export async function registerRoutes(app: FastifyInstance, deps: Dependencies) {
  useZodSchemas(app)
  // Before the routes, which it collects as they're registered.
  const toolRoutes = collectToolRoutes(app)
  app.decorate('loginSessions', deps.team)
  await app.register(fastifyCookie)
  await app.register(healthRoutes, { db: deps.db })
  await app.register(configRoutes, {
    store: deps.features,
    environment: deps.environment,
    chatAddress: async () => chatAddress(await deps.discordCredentials.load(), deps.discord),
  })
  await app.register(authRoutes, { db: deps.db, verifyTurnstile: deps.verifyTurnstile })
  await app.register(teamRoutes, { store: deps.team, sendEmail: deps.sendEmail, origin: deps.siteOrigin })
  // Shared with the publication's routes, which drop them once the bookmarklet saved an event it created on RA.
  const raEvents = readRaEvents(app.log)
  await app.register(raEventsRoutes, { events: raEvents })
  await app.register(soundCloudAppRoutes, { soundcloud: deps.soundcloud })
  await app.register(soundCloudTracksRoutes, { soundcloud: deps.soundcloud, sessions: deps.sessions })
  await app.register(rotationRoutes, { soundcloud: deps.soundcloud, store: deps.rotation, reads: deps.trackReads, video: deps.videoReads })
  await app.register(videoRoutes, { reads: deps.videoReads, youtube: deps.youtube })
  await app.register(googleLoginRoutes, { login: deps.googleLogin, reads: deps.videoReads })
  await app.register(channelVideosRoutes, { youtube: deps.youtube, login: deps.googleLogin, sessions: deps.sessions })
  await app.register(broadcastRoutes, {
    youtube: deps.youtube,
    login: deps.googleLogin,
    sessions: deps.sessions,
    artists: deps.artists,
    collectives: deps.collectives,
    environment: deps.environment,
  })
  await app.register(artistsRoutes, { store: deps.artists, photos: deps.photos })
  await app.register(collectivesRoutes, { store: deps.collectives, photos: deps.photos })
  await app.register(applicationsRoutes, { store: deps.applications, settings: deps.applicationsSettings, sessions: deps.sessions })
  await app.register(applyRoutes, {
    store: deps.apply,
    photos: deps.photos,
    verifyTurnstile: deps.verifyTurnstile,
    settings: deps.applicationsSettings,
    sendEmail: deps.sendEmail,
  })
  await app.register(sessionsRoutes, {
    store: deps.sessions,
    photos: deps.photos,
    resolveTrack: (link) => deps.soundcloud.resolveTrack(link),
    checkCovers: (videoIds, ms) => deps.coverChecks.check(videoIds, ms),
  })
  await app.register(raPublicationRoutes, {
    store: deps.sessions,
    team: deps.team,
    photos: deps.photos,
    environment: deps.environment,
    raEvents,
    googleLogin: deps.googleLogin,
    soundcloud: deps.soundcloud,
  })
  await app.register(eventsRoutes, { store: deps.events, photos: deps.photos })
  await app.register(calendarRoutes, { store: deps.events, siteOrigin: deps.siteOrigin })
  await app.register(calendarFeedsRoutes, { feeds: deps.calendarFeeds, reads: deps.calendarReads })
  await app.register(adminCalendarRoutes, { feeds: deps.calendarFeeds, reads: deps.calendarReads, sessions: deps.sessions })
  await app.register(conflictsRoutes, { feeds: deps.calendarFeeds, reads: deps.calendarReads, sessions: deps.sessions, approvals: deps.conflictApprovals })
  await app.register(teamCalendarsRoutes, {
    store: deps.teamCalendars,
    feeds: deps.calendarFeeds,
    reads: deps.calendarReads,
    sessions: deps.sessions,
    siteOrigin: deps.siteOrigin,
    environment: deps.environment,
  })
  await app.register(chatRoutes, { discord: deps.discord, credentials: deps.discordCredentials })
  await app.register(relayRoutes, { relay: deps.chatRelay, store: deps.chatRelayStore, credentials: deps.discordCredentials, discord: deps.discord })
  await app.register(featuresRoutes, { store: deps.features })
  // The site is the authorization server's issuer.
  await app.register(oauthRoutes, { store: deps.oauth, issuer: deps.siteOrigin })
  await app.register(oauthAppRoutes, { store: deps.oauth, issuer: deps.siteOrigin })
  await app.register(mcpRoutes, { store: deps.oauth, issuer: deps.siteOrigin, routes: toolRoutes, environment: deps.environment })
  await app.register(notFoundRoutes, { prefix: '/api' })
  await app.register(notFoundRoutes, { prefix: '/mcp' })
  await app.register(notFoundRoutes, { prefix: '/.well-known' })
}
