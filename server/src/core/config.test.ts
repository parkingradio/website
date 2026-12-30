import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { config } from './config.js'

describe('config', () => {
  const originalEnv = { ...process.env }

  afterEach(() => {
    process.env = { ...originalEnv }
  })

  describe('isProduction', () => {
    it('is false when NODE_ENV is not production', () => {
      delete process.env.NODE_ENV
      expect(config.isProduction).toBe(false)
    })

    it('is true when NODE_ENV is production', () => {
      process.env.NODE_ENV = 'production'
      expect(config.isProduction).toBe(true)
    })
  })

  describe('port', () => {
    beforeEach(() => {
      delete process.env.SERVER_PORT
      delete process.env.PORT
    })

    it('defaults to 3000 when SERVER_PORT and PORT are unset, or empty', () => {
      expect(config.port).toBe(3000)
      process.env.SERVER_PORT = ''
      process.env.PORT = ''
      expect(config.port).toBe(3000)
    })

    it('reads PORT when set', () => {
      process.env.PORT = '4000'
      expect(config.port).toBe(4000)
    })

    it('reads SERVER_PORT first, e.g. when a tool sets PORT for itself', () => {
      process.env.PORT = '4000'
      process.env.SERVER_PORT = '3011'
      expect(config.port).toBe(3011)
    })
  })

  describe('databaseUrl', () => {
    it('throws a clear error when DATABASE_URL is unset', () => {
      delete process.env.DATABASE_URL
      expect(() => config.databaseUrl).toThrow('Missing required environment variable: DATABASE_URL')
    })

    it('returns DATABASE_URL when set', () => {
      process.env.DATABASE_URL = 'postgres://localhost/test'
      expect(config.databaseUrl).toBe('postgres://localhost/test')
    })
  })

  describe('jwtSecret', () => {
    it('throws a clear error when JWT_SECRET is unset', () => {
      delete process.env.JWT_SECRET
      expect(() => config.jwtSecret).toThrow('Missing required environment variable: JWT_SECRET')
    })

    it('returns JWT_SECRET when set', () => {
      process.env.JWT_SECRET = 'test-secret'
      expect(config.jwtSecret).toBe('test-secret')
    })
  })

  describe('sessionCookie', () => {
    it('is "session" in production', () => {
      process.env.NODE_ENV = 'production'
      process.env.PORT = '4000'
      expect(config.sessionCookie).toBe('session')
    })

    it("has the server's port otherwise, so that checkouts side by side don't share it", () => {
      delete process.env.NODE_ENV
      delete process.env.SERVER_PORT
      delete process.env.PORT
      expect(config.sessionCookie).toBe('session-3000')
      process.env.PORT = '4000'
      expect(config.sessionCookie).toBe('session-4000')
    })
  })

  describe('environment', () => {
    it('is ENVIRONMENT, or development when it is not set', () => {
      process.env.ENVIRONMENT = 'test'
      expect(config.environment).toBe('test')
      delete process.env.ENVIRONMENT
      expect(config.environment).toBe('development')
    })
  })

  describe('chatStandIn', () => {
    it('is on only when CHAT_STAND_IN is true', () => {
      process.env.CHAT_STAND_IN = 'true'
      expect(config.chatStandIn).toBe(true)
      process.env.CHAT_STAND_IN = 'false'
      expect(config.chatStandIn).toBe(false)
      delete process.env.CHAT_STAND_IN
      expect(config.chatStandIn).toBe(false)
    })
  })

  describe('soundcloudStandIn', () => {
    it('is on only when SOUNDCLOUD_STAND_IN is true', () => {
      process.env.SOUNDCLOUD_STAND_IN = 'true'
      expect(config.soundcloudStandIn).toBe(true)
      process.env.SOUNDCLOUD_STAND_IN = 'false'
      expect(config.soundcloudStandIn).toBe(false)
      delete process.env.SOUNDCLOUD_STAND_IN
      expect(config.soundcloudStandIn).toBe(false)
    })
  })

  describe('calendarStandIn', () => {
    it('is on only when CALENDAR_STAND_IN is true', () => {
      process.env.CALENDAR_STAND_IN = 'true'
      expect(config.calendarStandIn).toBe(true)
      process.env.CALENDAR_STAND_IN = 'false'
      expect(config.calendarStandIn).toBe(false)
      delete process.env.CALENDAR_STAND_IN
      expect(config.calendarStandIn).toBe(false)
    })
  })

  describe('youtubeStandIn', () => {
    it('is on only when YOUTUBE_STAND_IN is true', () => {
      process.env.YOUTUBE_STAND_IN = 'true'
      expect(config.youtubeStandIn).toBe(true)
      process.env.YOUTUBE_STAND_IN = 'false'
      expect(config.youtubeStandIn).toBe(false)
      delete process.env.YOUTUBE_STAND_IN
      expect(config.youtubeStandIn).toBe(false)
    })
  })

  describe('standInMessages', () => {
    it('is on unless STAND_IN_MESSAGES is false', () => {
      delete process.env.STAND_IN_MESSAGES
      expect(config.standInMessages).toBe(true)
      process.env.STAND_IN_MESSAGES = 'true'
      expect(config.standInMessages).toBe(true)
      process.env.STAND_IN_MESSAGES = 'false'
      expect(config.standInMessages).toBe(false)
    })
  })

  describe('the stand-ins in a deployment', () => {
    it.each([
      ['CHAT_STAND_IN', () => config.chatStandIn],
      ['SOUNDCLOUD_STAND_IN', () => config.soundcloudStandIn],
      ['CALENDAR_STAND_IN', () => config.calendarStandIn],
      ['YOUTUBE_STAND_IN', () => config.youtubeStandIn],
    ])('throw when %s is true', (name, read) => {
      process.env[name] = 'true'
      for (const environment of ['production', 'test']) {
        process.env.ENVIRONMENT = environment
        expect(read).toThrow(`${name} can't be on in a deployment (ENVIRONMENT is ${environment})`)
      }
      delete process.env[name]
      expect(read()).toBe(false)
    })
  })

  describe('turnstileStandIn', () => {
    it('is on only when TURNSTILE_STAND_IN is true', () => {
      process.env.TURNSTILE_SECRET_KEY = '1x0000000000000000000000000000000AA'
      process.env.TURNSTILE_STAND_IN = 'true'
      expect(config.turnstileStandIn).toBe(true)
      process.env.TURNSTILE_STAND_IN = 'false'
      expect(config.turnstileStandIn).toBe(false)
      delete process.env.TURNSTILE_STAND_IN
      expect(config.turnstileStandIn).toBe(false)
    })

    // Cloudflare's other test keys refuse every token: as invalid, or as already used.
    it.each(['a-real-key', '2x0000000000000000000000000000000AA', '3x0000000000000000000000000000000AA'])(
      'throws when it is on with another secret key, e.g. %s',
      (key) => {
        process.env.TURNSTILE_SECRET_KEY = key
        process.env.TURNSTILE_STAND_IN = 'true'
        expect(() => config.turnstileStandIn).toThrow("TURNSTILE_STAND_IN only works with Cloudflare's test TURNSTILE_SECRET_KEY")
        delete process.env.TURNSTILE_STAND_IN
        expect(config.turnstileStandIn).toBe(false)
      },
    )

    it('throws when it is on without a secret key', () => {
      delete process.env.TURNSTILE_SECRET_KEY
      process.env.TURNSTILE_STAND_IN = 'true'
      expect(() => config.turnstileStandIn).toThrow('Missing required environment variable: TURNSTILE_SECRET_KEY')
    })
  })

  describe('siteOrigin', () => {
    it('is the deployment when MAIL_DOMAIN is set', () => {
      process.env.MAIL_DOMAIN = 'parking.example.test'
      expect(config.siteOrigin).toBe('https://parking.example.test')
    })

    it('is the Vite dev server otherwise, on CLIENT_PORT', () => {
      delete process.env.MAIL_DOMAIN
      delete process.env.CLIENT_PORT
      expect(config.siteOrigin).toBe('http://localhost:5173')
      process.env.CLIENT_PORT = '5174'
      expect(config.siteOrigin).toBe('http://localhost:5174')
    })
  })

  describe('assetsDomain', () => {
    it('throws a clear error when ASSETS_DOMAIN is unset', () => {
      delete process.env.ASSETS_DOMAIN
      expect(() => config.assetsDomain).toThrow(
        'Missing required environment variable: ASSETS_DOMAIN',
      )
    })

    it('returns ASSETS_DOMAIN when set', () => {
      process.env.ASSETS_DOMAIN = 'assets.example.test'
      expect(config.assetsDomain).toBe('assets.example.test')
    })
  })

  describe('Turnstile keys', () => {
    it('throw a clear error when unset', () => {
      delete process.env.TURNSTILE_SITE_KEY
      delete process.env.TURNSTILE_SECRET_KEY
      expect(() => config.turnstileSiteKey).toThrow('Missing required environment variable: TURNSTILE_SITE_KEY')
      expect(() => config.turnstileSecretKey).toThrow('Missing required environment variable: TURNSTILE_SECRET_KEY')
    })

    it('are read from the environment when set', () => {
      process.env.TURNSTILE_SITE_KEY = 'site-key'
      process.env.TURNSTILE_SECRET_KEY = 'secret-key'
      expect(config.turnstileSiteKey).toBe('site-key')
      expect(config.turnstileSecretKey).toBe('secret-key')
    })
  })

  describe('privateFiles', () => {
    beforeEach(() => {
      delete process.env.PRIVATE_BUCKET
      delete process.env.PRIVATE_BUCKET_DIRECTORY
    })

    it('is the bucket when PRIVATE_BUCKET is set', () => {
      process.env.PRIVATE_BUCKET = 'parking-radio-test-private'
      process.env.PRIVATE_BUCKET_DIRECTORY = '/tmp/private-bucket'
      expect(config.privateFiles).toEqual({ bucket: 'parking-radio-test-private' })
    })

    it('is PRIVATE_BUCKET_DIRECTORY otherwise', () => {
      process.env.PRIVATE_BUCKET_DIRECTORY = '/tmp/private-bucket'
      expect(config.privateFiles).toEqual({ directory: '/tmp/private-bucket' })
    })

    it('throws a clear error when neither is set, in development as in production', () => {
      delete process.env.NODE_ENV
      expect(() => config.privateFiles).toThrow('Missing required environment variable: PRIVATE_BUCKET (or PRIVATE_BUCKET_DIRECTORY)')
      process.env.NODE_ENV = 'production'
      expect(() => config.privateFiles).toThrow('Missing required environment variable: PRIVATE_BUCKET (or PRIVATE_BUCKET_DIRECTORY)')
    })
  })
})
