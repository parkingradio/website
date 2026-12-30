import { existsSync } from 'node:fs'
import path from 'node:path'
import Fastify from 'fastify'
import type { FastifyBaseLogger } from 'fastify'
import { frameworkErrors } from './api/errors.js'
import { registerRoutes } from './app.js'
import { config } from './core/config.js'
import { db } from './db/connection.js'
import { migrateDatabase } from './db/migrate.js'
import { logger } from './core/logger.js'
import { logCrash } from './core/crash.js'
import { spaRoutes } from './site/spa.js'
import { notFoundRoutes } from './site/not-found.js'
import { soundCloudClient } from './radio/soundcloud.js'
import { soundCloudStandIn } from './radio/soundcloud-stand-in.js'
import { soundCloudApp } from './radio/soundcloud-app.js'
import { soundCloudCredentialsStore } from './radio/soundcloud-credentials.js'
import { rotationStore } from './radio/rotation-store.js'
import { trackReads } from './radio/track-reads.js'
import { googleApi } from './video/google.js'
import { googleLogin } from './video/google-login.js'
import { googleLoginStore } from './video/google-login-store.js'
import { googleStandIn } from './video/google-stand-in.js'
import { youtubeQuota, youtubeQuotaStore } from './video/quota.js'
import type { YouTubeQuota } from './video/quota.js'
import { videoReads } from './video/reads.js'
import { youtubeApi } from './video/youtube.js'
import { youTubeStandIn } from './video/youtube-stand-in.js'
import { youTubeStandInRoutes } from './video/stand-in-routes.js'
import { artistsStore } from './artists/store.js'
import { privatePhotos } from './images/store.js'
import { sizesBackfill, storedImages } from './images/backfill.js'
import { collectivesStore } from './collectives/store.js'
import { privateBucket } from './core/private-bucket.js'
import { applicationsStore } from './applications/store.js'
import { applicationsSettingsStore } from './applications/settings.js'
import { applyStore } from './applications/apply-store.js'
import { turnstileVerifier } from './api/turnstile.js'
import { turnstileStandIn } from './api/turnstile-stand-in.js'
import { sesEmailSender } from './core/email.js'
import { teamStore } from './team/store.js'
import { featuresStore } from './features/store.js'
import { sessionsStore } from './sessions/store.js'
import { coverChecks, coversStore } from './sessions/covers.js'
import { eventsStore } from './events/store.js'
import { calendarFeedsStore } from './calendar/feeds.js'
import { calendarReads } from './calendar/reads.js'
import { conflictApprovalsStore } from './calendar/approvals.js'
import { readLinkOrStandIn } from './calendar/calendar-stand-in.js'
import { discordCredentialsStore } from './chat/credentials.js'
import { discord } from './chat/discord.js'
import { madeUpMessages } from './chat/made-up-messages.js'
import { chatRelay } from './chat/relay.js'
import { relayStore } from './chat/relay-store.js'
import { discordStandIn, discordStandInRoutes } from './chat/stand-in.js'
import { oauthStore } from './oauth/store.js'
import { teamCalendarsStore } from './team-calendars/store.js'

// As a FastifyBaseLogger, so that `app` is the FastifyInstance that registerRoutes takes.
const loggerInstance: FastifyBaseLogger = logger
process.on('uncaughtException', logCrash(loggerInstance))
// Errors are sent as an `ApiError` even when Fastify raises them before routing a request, e.g. for a URL that isn't
// valid: the error handler set by registerRoutes takes care of the others.
const app = Fastify({ loggerInstance, frameworkErrors })
const privateFiles = privateBucket(config.privateFiles)
const photos = privatePhotos(privateFiles, db, app.log)
// Started once the server listens, below, but its hooks can only be added before. It stops as soon as the server
// starts closing, and the server waits for the photo it's making, if any.
const backfill = sizesBackfill(() => storedImages(db), privateFiles, photos, app.log)
// Likewise for the reads of the calendar feeds, whose stopping also cuts short those of the feeds being added, so that
// their requests end.
const calendarFeeds = calendarFeedsStore(db)
const calendarFeedReads = calendarReads({ feeds: calendarFeeds, log: app.log, readText: config.calendarStandIn ? readLinkOrStandIn : undefined })
// And for the reads of the tracks of the radio's rotation of sets, through the SoundCloud app, which the radio and
// sessions share (see radio/soundcloud-app.ts), and which reaches SoundCloud, or its stand-in (see
// radio/soundcloud-stand-in.ts).
const soundcloud = soundCloudApp(config.soundcloudStandIn ? () => soundCloudStandIn : soundCloudClient, soundCloudCredentialsStore(db))
const rotation = rotationStore(db)
const rotationTrackReads = trackReads({ store: rotation, soundcloud, log: app.log })

const verifyTurnstile = config.turnstileStandIn ? turnstileStandIn : turnstileVerifier(config.turnstileSecretKey)

// Reading these throws when a stand-in can't be on (see core/config.ts): here, it's before the database is migrated.
if (config.chatStandIn) app.log.info('Using the stand-in for Discord (CHAT_STAND_IN)')
if (config.soundcloudStandIn) app.log.info('Using the stand-in for SoundCloud (SOUNDCLOUD_STAND_IN)')
if (config.calendarStandIn) app.log.info('Using the stand-in for calendars (CALENDAR_STAND_IN)')
if (config.youtubeStandIn) app.log.info('Using the stand-in for YouTube (YOUTUBE_STAND_IN)')
if (config.turnstileStandIn) app.log.info('Using the stand-in for Turnstile (TURNSTILE_STAND_IN)')

// The count of the quota that requests to YouTube cost, whoever sends them, which goes on from what was saved. Its stand-in
// costs none.
let quota: YouTubeQuota
try {
  await migrateDatabase(db)
  quota = await youtubeQuota({ store: youtubeQuotaStore(db), log: app.log })
} catch (error) {
  app.log.error(error)
  process.exit(1)
}

// Started and stopped like the backfill too: the reads of YouTube, or its stand-in (see video/youtube-stand-in.ts), for
// the lives.
const youtubeStandIn = config.youtubeStandIn ? youTubeStandIn() : null
const youtubeClient = youtubeStandIn ?? youtubeApi(quota.count)
// The channel's Google login, with which it's read, and sets' lives are created, with Google, or its stand-in.
const youtubeLogin = googleLogin({
  google: config.youtubeStandIn ? googleStandIn : googleApi(quota.count),
  store: googleLoginStore(db),
  siteOrigin: config.siteOrigin,
  log: app.log,
})
const sessions = sessionsStore(db)
const youtubeReads = videoReads({ youtube: youtubeClient, login: youtubeLogin, sessions, log: app.log })
// And for the checks of the thumbnails of sets' videos, for their covers, on YouTube, or its stand-in.
const covers = coverChecks({ store: coversStore(db), youtube: youtubeClient, log: app.log })
// And the relay between the YouTube live's chat and Discord, or its stand-in (see chat/stand-in.ts).
const chatStandIn = config.chatStandIn ? discordStandIn() : null
const discordClient = chatStandIn ?? discord
const discordCredentials = discordCredentialsStore(db)
const chatRelayStore = relayStore(db)
const relay = chatRelay({
  youtube: youtubeClient,
  login: youtubeLogin,
  reads: youtubeReads,
  quota,
  discord: discordClient,
  credentials: discordCredentials,
  store: chatRelayStore,
  log: app.log,
})
// And the messages made up in the stand-ins' chats, in development, for the relay to copy: none unless both are on. Each
// stand-in has to be null here when its service is the real one, and never have a fallback: with only one of them simulated,
// the relay would copy these messages to a real chat, in public. No test runs this line.
const chatter = madeUpMessages({ discord: chatStandIn, youtube: youtubeStandIn, on: config.standInMessages, log: app.log })
const backgroundTasks = [backfill, calendarFeedReads, rotationTrackReads, youtubeReads, relay, covers, chatter]
app.addHook('preClose', async () => backgroundTasks.forEach((task) => task.stop()))
app.addHook('onClose', () => db.$client.end())
// After the database's hook, since Fastify runs the onClose hooks of the root instance from the last one added: the
// backfill and the reads are done with the database before it's closed, e.g. when the server closes while they list
// the photos or the feeds.
app.addHook('onClose', async () => {
  await Promise.all(backgroundTasks.map((task) => task.stopped()))
  // Once nothing asks YouTube for anything anymore.
  await quota.saved()
})

await registerRoutes(app, {
  db,
  team: teamStore(db),
  features: featuresStore(db),
  sendEmail: config.mailDomain ? sesEmailSender(config.awsRegion, config.mailDomain) : null,
  siteOrigin: config.siteOrigin,
  environment: config.environment,
  soundcloud,
  rotation,
  trackReads: rotationTrackReads,
  youtube: youtubeClient,
  videoReads: youtubeReads,
  googleLogin: youtubeLogin,
  coverChecks: covers,
  artists: artistsStore(db),
  collectives: collectivesStore(db),
  photos,
  applications: applicationsStore(db),
  applicationsSettings: applicationsSettingsStore(db),
  apply: applyStore(db),
  verifyTurnstile,
  sessions,
  events: eventsStore(db),
  calendarFeeds,
  calendarReads: calendarFeedReads,
  conflictApprovals: conflictApprovalsStore(db),
  teamCalendars: teamCalendarsStore(db),
  discord: discordClient,
  discordCredentials,
  chatRelay: relay,
  chatRelayStore,
  oauth: oauthStore(db),
})

// Apart from the API's routes, so that they're never in its OpenAPI document (see video/stand-in-routes.ts).
if (youtubeStandIn) await app.register(youTubeStandInRoutes, { standIn: youtubeStandIn, reads: youtubeReads })
if (chatStandIn) await app.register(discordStandInRoutes, { standIn: chatStandIn })

const clientDist = path.join(import.meta.dirname, '../../client/dist')

if (existsSync(clientDist)) {
  await app.register(spaRoutes, { root: clientDist })
} else {
  // E.g. in development, where Vite serves the client. Rather than Fastify's own handler, which logs the request's URL with
  // its query string, e.g. an invite's token.
  await app.register(notFoundRoutes)
}

const port = config.port

try {
  await app.listen({ port, host: '0.0.0.0' })
} catch (error) {
  app.log.error(error)
  process.exit(1)
}

for (const task of backgroundTasks) task.start()

// Shut down gracefully when asked to: closing the app lets in-flight requests finish first. This is
// only set up once the server is listening, since closing the app while it's still starting would
// end the database pool under the startup code. Until then, signals keep their default handling.
// Signals received while already shutting down (e.g. Ctrl-C after a SIGTERM) are ignored.
//
// Requests that don't finish within SHUTDOWN_TIMEOUT_MS are cut short. This is kept under the 10s that
// `docker stop` waits before killing the server, so that the server still exits on its own terms.
const SHUTDOWN_TIMEOUT_MS = 8_000
let shuttingDown = false
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    if (shuttingDown) return
    shuttingDown = true
    app.log.info(`Received ${signal}, shutting down`)
    setTimeout(() => {
      app.log.error(`Shutdown did not complete within ${SHUTDOWN_TIMEOUT_MS}ms, exiting anyway`)
      process.exit(1)
    }, SHUTDOWN_TIMEOUT_MS).unref()
    app.close().then(
      () => process.exit(0),
      (error: unknown) => {
        app.log.error(error)
        process.exit(1)
      },
    )
  })
}
