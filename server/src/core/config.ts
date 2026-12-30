// What Parking Radio's MCP server and the team's calendars are named after, which says which environment `environment`
// is, outside production, e.g. "Parking Radio (test)".
export function serverName(environment: string): string {
  return environment === 'production' ? 'Parking Radio' : `Parking Radio (${environment})`
}

function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`Missing required environment variable: ${name}`)
  return value
}

// Whether a stand-in for an outside service is on: when its variable is `true`. Throws in a deployment, which is any
// environment but development, since stand-ins give made-up data.
function standIn(name: string): boolean {
  if (process.env[name] !== 'true') return false
  if (config.environment !== 'development') {
    throw new Error(`${name} can't be on in a deployment (ENVIRONMENT is ${config.environment})`)
  }
  return true
}

// Cloudflare's test secret key that accepts any token but an empty one (see .env.example).
const TURNSTILE_TEST_SECRET_KEY = '1x0000000000000000000000000000000AA'

export const config = {
  get isProduction() {
    return process.env.NODE_ENV === 'production'
  },
  // Which deployment the server is, the name of its Terraform workspace, e.g. "production" or "test" (see
  // docs/deployment.md), or "development" when ENVIRONMENT isn't set, e.g. for the dev server.
  get environment() {
    return process.env.ENVIRONMENT || 'development'
  },
  // SERVER_PORT, in a checkout's .env (see "Several checkouts" in the README), or else PORT, e.g. in production. PORT
  // alone isn't enough for checkouts, since tools commonly set it for themselves, and what's set takes precedence over
  // .env, which would give every checkout the same port.
  get port() {
    return Number(process.env.SERVER_PORT || process.env.PORT || 3000)
  },
  // The name of the cookie that holds a team member's session. Browsers share cookies between all of localhost's ports,
  // so in development, it has the server's port in it, so that checkouts running side by side don't take each other's
  // sessions (see "Several checkouts" in the README).
  get sessionCookie() {
    return this.isProduction ? 'session' : `session-${this.port}`
  },
  get databaseUrl() {
    return required('DATABASE_URL')
  },
  // When set, the database password is read from this Secrets Manager secret (and re-read whenever
  // it gets rotated).
  get databasePasswordSecretId() {
    return process.env.DATABASE_PASSWORD_SECRET_ID
  },
  get databaseSslCa() {
    return process.env.DATABASE_SSL_CA
  },
  get jwtSecret() {
    return required('JWT_SECRET')
  },
  get awsRegion() {
    return process.env.AWS_REGION
  },
  get mailDomain() {
    return process.env.MAIL_DOMAIN
  },
  // Where the site is, e.g. for links to it, and as the issuer of OAuth (see docs/design/server/oauth.md): the deployment's
  // domain, or else the Vite dev server, on CLIENT_PORT (see the README).
  get siteOrigin() {
    const domain = process.env.MAIL_DOMAIN
    return domain ? `https://${domain}` : `http://localhost:${process.env.CLIENT_PORT || 5173}`
  },
  // Where the app keeps its private files, e.g. artists' photos: the private S3 bucket, or else a local directory that
  // stands in for it (e.g. in development). One of the two is required, so that a missing bucket doesn't go unnoticed
  // until the first file.
  get privateFiles(): { bucket: string } | { directory: string } {
    const bucket = process.env.PRIVATE_BUCKET
    if (bucket) return { bucket }
    const directory = process.env.PRIVATE_BUCKET_DIRECTORY
    if (directory) return { directory }
    throw new Error('Missing required environment variable: PRIVATE_BUCKET (or PRIVATE_BUCKET_DIRECTORY)')
  },
  // Required: without it the client builds asset URLs against `undefined` and every image on the
  // site breaks, which is much harder to diagnose than failing at startup.
  get assetsDomain() {
    return required('ASSETS_DOMAIN')
  },
  // The keys of the Cloudflare Turnstile widget that keeps bots from sending applications and from logging in (see
  // api/turnstile.ts). Required, so that neither is ever accepted without it.
  get turnstileSiteKey() {
    return required('TURNSTILE_SITE_KEY')
  },
  get turnstileSecretKey() {
    return required('TURNSTILE_SECRET_KEY')
  },
  // Whether the server uses a stand-in for Discord, so that nothing reaches it, e.g. in development and in tests (see "The
  // chat" in the README): when CHAT_STAND_IN is `true`.
  get chatStandIn() {
    return standIn('CHAT_STAND_IN')
  },
  // Whether the server uses a stand-in for SoundCloud, so that nothing reaches it, e.g. in development and in tests (see
  // "SoundCloud" in the README): when SOUNDCLOUD_STAND_IN is `true`.
  get soundcloudStandIn() {
    return standIn('SOUNDCLOUD_STAND_IN')
  },
  // Whether the server uses a stand-in for calendars, which gives the calendars of links on its own host, without reading
  // them, e.g. in development and in tests (see "Calendar feeds" in the README): when CALENDAR_STAND_IN is `true`.
  get calendarStandIn() {
    return standIn('CALENDAR_STAND_IN')
  },
  // Whether the server uses a stand-in for YouTube, so that nothing reaches it, e.g. in development and in tests (see
  // "YouTube" in the README): when YOUTUBE_STAND_IN is `true`.
  get youtubeStandIn() {
    return standIn('YOUTUBE_STAND_IN')
  },
  // Whether made-up messages are written in the chats of the stand-ins for Discord and YouTube while both are on (see
  // chat/made-up-messages.ts): unless STAND_IN_MESSAGES is `false`, which the integration and browser tests set.
  get standInMessages() {
    return process.env.STAND_IN_MESSAGES !== 'false'
  },
  // Whether the server uses a stand-in for Turnstile, in the browser tests (see "Turnstile" in the README): when
  // TURNSTILE_STAND_IN is `true`. Throws unless the secret key is the test one, so that it can't weaken a deployment.
  get turnstileStandIn() {
    if (process.env.TURNSTILE_STAND_IN !== 'true') return false
    if (this.turnstileSecretKey !== TURNSTILE_TEST_SECRET_KEY) {
      throw new Error("TURNSTILE_STAND_IN only works with Cloudflare's test TURNSTILE_SECRET_KEY, the one in .env.example")
    }
    return true
  },
}
