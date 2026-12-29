import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import { DrizzleQueryError } from 'drizzle-orm'
import { useZodSchemas } from '../api/schemas.js'
import fastifyCookie from '@fastify/cookie'
import { NoSuchArtist, NoSuchCollective, RejectedWhileBooked } from './store.js'
import type { ApplicationsStore, StoredApplication } from './store.js'
import type { ApplicationsSettings, ApplicationsSettingsStore } from './settings.js'
import type { SessionsStore, StoredSession, StoredSet } from '../sessions/store.js'
import { acceptSessions, sessionCookies } from '../team/test-sessions.js'
import { LONG_EMAIL } from '../artists/test-emails.js'
import { applicationsRoutes } from './routes.js'
import { inQuebecTime } from '../api/formats.js'

const BAD_RECEIVED_AT =
  'La date de réception doit être une date et une heure du Québec, avec le décalage horaire en vigueur alors (-05:00, ou ' +
  '-04:00 du deuxième dimanche de mars à 2 h au premier dimanche de novembre à 2 h), sauf une heure sautée au passage à ' +
  "l'heure avancée, par exemple 2026-11-14T21:00-05:00."

// A fake database: the applications, and the ids of the artists and collectives that exist.
let rows: StoredApplication[] = []
const ARTISTS = ['artist-1', 'artist-2']
const COLLECTIVES = ['collective-1']
let nextId = 0
// Each application is created a minute after the previous one, so that the tests can check "newest first".
let clock = Date.parse('2026-10-07T16:00:00Z')

// Like the database, which leaves a column as it is when it's given undefined.
function change(id: string, changes: Partial<StoredApplication>) {
  const before = rows.find((row) => row.id === id)
  if (!before) return null
  const after = { ...before, ...Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined)) }
  rows = rows.map((row) => (row.id === id ? after : row))
  return after
}

const store: ApplicationsStore = {
  list: async ({ artist, collective, from, to } = {}) =>
    rows
      .filter((row) => (artist === undefined || row.artistId === artist) && (collective === undefined || row.collectiveId === collective))
      .filter((row) => (from === undefined && to === undefined) || row.dates.some((day) => (from === undefined || day >= from) && (to === undefined || day <= to)))
      .toReversed(),
  get: async (id) => rows.find((row) => row.id === id) ?? null,
  create: vi.fn<ApplicationsStore['create']>(async ({ receivedAt, ...application }) => {
    if (application.artistId !== undefined && !ARTISTS.includes(application.artistId)) throw new NoSuchArtist()
    if (application.collectiveId !== undefined && !COLLECTIVES.includes(application.collectiveId)) throw new NoSuchCollective()
    const createdAt = new Date((clock += 60_000))
    const row: StoredApplication = {
      id: `application-${++nextId}`,
      receivedAt: receivedAt ?? createdAt,
      createdAt,
      updatedBy: null,
      updatedAt: null,
      decision: 'new',
      decisionUpdatedBy: null,
      decisionUpdatedAt: null,
      notes: '',
      notesUpdatedBy: null,
      notesUpdatedAt: null,
      artistId: null,
      collectiveId: null,
      ...application,
    }
    rows.push(row)
    return row
  }),
  update: async (id, changes) => change(id, changes),
  decide: async (id, decision) => change(id, decision),
  writeNotes: async (id, notes) => change(id, notes),
  delete: async (id) => {
    const before = rows.length
    rows = rows.filter((row) => row.id !== id)
    return rows.length < before
  },
}

// The sessions that come from applications, or that have sets that do, as the database would find them.
let linked: StoredSession[] = []
const sessions: Pick<SessionsStore, 'ofApplications'> = {
  ofApplications: vi.fn<SessionsStore['ofApplications']>(async (ids) =>
    linked.filter(
      (session) =>
        (session.applicationId !== null && ids.includes(session.applicationId)) ||
        session.sets.some((set) => set.applications.some(({ id }) => ids.includes(id))),
    ),
  ),
}

// Who applications are emailed to, as the database would keep them.
let savedSettings: ApplicationsSettings | null = null
const settings: ApplicationsSettingsStore = {
  load: async () => savedSettings,
  save: vi.fn<ApplicationsSettingsStore['save']>(async (changed) => {
    savedSettings = changed
  }),
}

function application(changes: object = {}) {
  return {
    artistId: 'artist-1',
    dates: ['2027-01-15', '2026-12-10'],
    timeSlots: [{ start: '18:00', end: '22:00' }],
    performanceTypes: ['dj'],
    otherPerformanceType: '',
    details: 'Une question ?',
    ...changes,
  }
}

// If `logs` is given, every line the app logs is added to it.
async function buildApp(logs?: string[]) {
  const app = Fastify(logs ? { logger: { stream: { write: (line: string) => logs.push(line) } } } : {})
  useZodSchemas(app)
  await app.register(fastifyCookie)
  acceptSessions(app)
  await app.register(applicationsRoutes, { store, settings, sessions })
  return app
}

type App = Awaited<ReturnType<typeof buildApp>>

async function send(app: App, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object) {
  return app.inject({ method, url, payload, cookies: await sessionCookies() })
}

const TRACKED = { createdAt: new Date('2026-11-01T12:00:00Z'), createdBy: 'admin@example.com', updatedBy: null, updatedAt: null, status: 'planned' as const }
const UNTRACKED_STATUS = { statusUpdatedBy: null, statusUpdatedAt: null }
const UNANNOUNCED = { announced: false, announcedUpdatedBy: null, announcedUpdatedAt: null }
const NO_NOTES = { notes: '', notesUpdatedBy: null, notesUpdatedAt: null }
const NOT_PICKED = { staffPick: false, staffPickUpdatedBy: null, staffPickUpdatedAt: null, staffPickShownAt: null }
const LISTED = { unlisted: false, unlistedUpdatedBy: null, unlistedUpdatedAt: null }

// A session, a takeover of Les Ondes without a date by default, as the sessions' store would find it.
function storedSession(changes: Partial<StoredSession>): StoredSession {
  return {
    id: 'session',
    ...TRACKED,
    ...UNTRACKED_STATUS,
    ...UNANNOUNCED,
    ...NO_NOTES,
    startAt: null,
    durationMinutes: 240,
    type: 'takeover',
    name: '',
    takeoverId: 'collective-1',
    takeover: { id: 'collective-1', name: 'Les Ondes' },
    applicationId: null,
    application: null,
    raEventId: null,
    description: '',
    flyerKey: null,
    flyerType: null,
    assignees: [],
    sets: [],
    ...changes,
  }
}

// A set of an hour, without performers, as the sessions' store would find it.
function storedSet(changes: Partial<StoredSet>): StoredSet {
  return {
    id: 'set',
    sessionId: 'session',
    ...TRACKED,
    ...UNTRACKED_STATUS,
    ...NOT_PICKED,
    ...LISTED,
    tracklist: [],
    position: 0,
    durationMinutes: 60,
    performers: [],
    performanceTypes: [],
    otherPerformanceType: '',
    genres: [],
    soundcloudTrackId: null,
    soundcloudTrackUrl: null,
    youtubeVideoId: null,
    youtubeVideoOffsetMs: 0,
    youtubeBroadcastId: null,
    hasCover: false,
    applications: [],
    ...changes,
  }
}

// What a set that comes from the applications `ids` has of them, as the sessions' store would find it.
const setLink = (...ids: string[]): Partial<StoredSet> => ({ applications: ids.map((id) => ({ id, receivedAt: new Date(), artistId: 'artist-1' })) })

async function create(app: App, changes: object = {}) {
  return send(app, 'POST', '/api/admin/applications', application(changes))
}

describe('applications routes', () => {
  beforeEach(() => {
    process.env.JWT_SECRET = 'test-secret'
    rows = []
    linked = []
    nextId = 0
    savedSettings = null
    vi.clearAllMocks()
  })

  afterEach(() => {
    delete process.env.JWT_SECRET
  })

  it('requires a session', async () => {
    const app = await buildApp()
    const requests = [
      app.inject({ method: 'GET', url: '/api/admin/applications' }),
      app.inject({ method: 'GET', url: '/api/admin/applications/application-1' }),
      app.inject({ method: 'POST', url: '/api/admin/applications', payload: application() }),
      app.inject({ method: 'PATCH', url: '/api/admin/applications/application-1', payload: { details: '' } }),
      app.inject({ method: 'PUT', url: '/api/admin/applications/application-1/decision', payload: { decision: 'accepted' } }),
      app.inject({ method: 'DELETE', url: '/api/admin/applications/application-1' }),
      app.inject({ method: 'GET', url: '/api/admin/applications/recipients' }),
      app.inject({ method: 'PUT', url: '/api/admin/applications/recipients', payload: { recipients: [] } }),
    ]
    for (const response of await Promise.all(requests)) {
      expect(response.statusCode).toBe(401)
    }
    expect(store.create).not.toHaveBeenCalled()
    expect(settings.save).not.toHaveBeenCalled()
  })

  it('requires a session before reading the request, whatever it sends', async () => {
    const app = await buildApp()
    const json = { 'content-type': 'application/json' }
    for (const [method, url] of [
      ['POST', '/api/admin/applications'],
      ['PATCH', '/api/admin/applications/application-1'],
      ['PUT', '/api/admin/applications/application-1/decision'],
      ['PUT', '/api/admin/applications/recipients'],
    ] as const) {
      for (const sent of [{ payload: { dates: 'x', status: 'maybe', recipients: 42 } }, { payload: 'null', headers: json }, { payload: '{', headers: json }]) {
        const response = await app.inject({ method, url, ...sent })
        expect(response.statusCode).toBe(401)
        expect(response.json()).toEqual({ ok: false, error: 'Unauthorized' })
      }
    }
    expect((await app.inject({ method: 'GET', url: '/api/admin/applications?artist=a&artist=b' })).statusCode).toBe(401)
  })

  it('refuses the requests that change applications from another origin', async () => {
    const app = await buildApp()
    await create(app)
    const options = { headers: { 'sec-fetch-site': 'cross-site' }, cookies: await sessionCookies() }
    const requests = [
      app.inject({ method: 'POST', url: '/api/admin/applications', payload: application(), ...options }),
      app.inject({ method: 'PATCH', url: '/api/admin/applications/application-1', payload: { details: '' }, ...options }),
      app.inject({ method: 'PUT', url: '/api/admin/applications/application-1/decision', payload: { decision: 'accepted' }, ...options }),
      app.inject({ method: 'DELETE', url: '/api/admin/applications/application-1', ...options }),
      app.inject({ method: 'PUT', url: '/api/admin/applications/recipients', payload: { recipients: [] }, ...options }),
    ]
    for (const response of await Promise.all(requests)) {
      expect(response.statusCode).toBe(403)
      expect(response.json()).toEqual({ ok: false, error: 'Cross-origin request refused' })
    }
    expect(rows).toEqual([expect.objectContaining({ decision: 'new', updatedBy: null })])
    expect(settings.save).not.toHaveBeenCalled()
  })

  it('responds 500 rather than return an application that the API cannot describe, e.g. with a performance type that is not in the list anymore', async () => {
    const app = await buildApp()
    await create(app)
    rows[0] = { ...rows[0], performanceTypes: ['theremin' as StoredApplication['performanceTypes'][number]] }
    expect((await send(app, 'GET', '/api/admin/applications/application-1')).statusCode).toBe(500)
    expect((await send(app, 'GET', '/api/admin/applications')).statusCode).toBe(500)
  })

  describe('POST /api/admin/applications', () => {
    it('creates the application for the artist, as new, and returns it', async () => {
      const app = await buildApp()
      const response = await create(app)

      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({
        ok: true,
        application: {
          ...application(),
          // Sorted.
          dates: ['2026-12-10', '2027-01-15'],
          id: 'application-1',
          collectiveId: null,
          // When it was created, since nothing else was said.
          receivedAt: inQuebecTime(rows[0].createdAt),
          createdAt: inQuebecTime(rows[0].createdAt),
          createdBy: 'admin@example.com',
          updatedBy: null,
          updatedAt: null,
          status: 'new',
          decision: 'new',
          decisionUpdatedBy: null,
          decisionUpdatedAt: null,
          notes: '',
          notesUpdatedBy: null,
          notesUpdatedAt: null,
          sets: [],
          sessions: [],
        },
      })
      // A new application has none.
      expect(sessions.ofApplications).not.toHaveBeenCalled()
    })

    it('explains, in French, what is wrong with an invalid application', async () => {
      const app = await buildApp()
      const response = await create(app, { timeSlots: [{ start: '22:00', end: '18:00' }] })
      expect(response.statusCode).toBe(400)
      expect(response.json()).toEqual({ ok: false, error: 'Une des plages horaires est invalide.' })
      expect(rows).toHaveLength(0)
    })

    it("refuses the fields it doesn't take, naming them", async () => {
      const app = await buildApp()
      const response = await create(app, { status: 'done' })
      expect(response.statusCode).toBe(400)
      expect(response.json()).toEqual({ ok: false, error: 'Unknown field: `status`' })
      expect(rows).toHaveLength(0)
    })

    it('takes any day, past or future', async () => {
      const app = await buildApp()
      const response = await create(app, { dates: ['2099-12-31', '2020-02-29'] })
      expect(response.statusCode).toBe(200)
      expect(response.json().application.dates).toEqual(['2020-02-29', '2099-12-31'])
    })

    it('takes when the artist sent the application, if it is not in the future', async () => {
      const app = await buildApp()
      const received = await create(app, { receivedAt: '2026-03-28T10:03:00-04:00' })
      expect(received.statusCode).toBe(200)
      expect(received.json().application).toMatchObject({ receivedAt: '2026-03-28T10:03:00-04:00', createdAt: inQuebecTime(rows[0].createdAt) })

      const now = inQuebecTime(new Date())
      expect((await create(app, { receivedAt: now })).json().application.receivedAt).toBe(now)
    })

    it('explains, in French, what is wrong with when the application was received', async () => {
      const app = await buildApp()
      // The rules are tested with ReceivedAt itself (see applications/store.test.ts).
      const invalid = [
        { receivedAt: inQuebecTime(new Date(Date.now() + 60_000)), error: 'La date de réception ne peut pas être dans le futur.' },
        { receivedAt: '2026-03-28', error: BAD_RECEIVED_AT },
        { receivedAt: '2026-03-28T14:03:00Z', error: BAD_RECEIVED_AT },
        { receivedAt: '1999-12-31T18:59:59-05:00', error: "La date de réception doit être en l'an 2000 ou après." },
      ]
      for (const { receivedAt, error } of invalid) {
        const response = await create(app, { receivedAt })
        expect(response.statusCode).toBe(400)
        expect(response.json()).toEqual({ ok: false, error })
      }
      expect(rows).toHaveLength(0)
    })

    it('requires an artist that exists', async () => {
      const app = await buildApp()
      for (const artistId of ['nobody', null, 42]) {
        const response = await create(app, { artistId })
        expect(response.statusCode).toBe(400)
        expect(response.json()).toEqual({ ok: false, error: 'No such artist' })
      }
      expect(rows).toHaveLength(0)
    })

    it('creates the application for a collective', async () => {
      const app = await buildApp()
      const response = await create(app, { artistId: undefined, collectiveId: 'collective-1' })
      expect(response.statusCode).toBe(200)
      expect(response.json().application).toMatchObject({ id: 'application-1', artistId: null, collectiveId: 'collective-1' })
      expect(store.create).toHaveBeenCalledWith(expect.not.objectContaining({ artistId: expect.anything() }))
    })

    it('requires a collective that exists', async () => {
      const app = await buildApp()
      for (const collectiveId of ['nobody', null, 42]) {
        const response = await create(app, { artistId: undefined, collectiveId })
        expect(response.statusCode).toBe(400)
        expect(response.json()).toEqual({ ok: false, error: 'No such collective' })
      }
      expect(rows).toHaveLength(0)
    })

    it('requires either an artist or a collective, but not both', async () => {
      const app = await buildApp()
      for (const owner of [{ artistId: undefined }, { collectiveId: 'collective-1' }]) {
        const response = await create(app, owner)
        expect(response.statusCode).toBe(400)
        expect(response.json()).toEqual({
          ok: false,
          error: 'An application belongs to either an artist or a collective: send either artistId or collectiveId',
        })
      }
      expect(rows).toHaveLength(0)
    })

    it('rejects malformed requests', async () => {
      const app = await buildApp()
      const cookies = await sessionCookies()
      const json = { 'content-type': 'application/json' }
      const invalidJson = await app.inject({ method: 'POST', url: '/api/admin/applications', payload: '{not json', headers: json, cookies })
      expect(invalidJson.statusCode).toBe(400)
      expect(invalidJson.json()).toEqual({ ok: false, error: expect.stringContaining('not valid JSON') })
      // Without an application, the first thing missing is a date.
      for (const sent of [{}, { payload: 'null', headers: json }, { payload: '[]', headers: json }, { payload: '"application"', headers: json }]) {
        const response = await app.inject({ method: 'POST', url: '/api/admin/applications', ...sent, cookies })
        expect(response.statusCode).toBe(400)
        expect(response.json()).toEqual({ ok: false, error: 'Choisissez au moins une date.' })
      }
      expect(rows).toHaveLength(0)
    })

    it('explains, in French, what is wrong with a field that is missing, or of the wrong type', async () => {
      const app = await buildApp()
      const invalid = [
        { changes: { timeSlots: undefined }, error: 'Les plages horaires sont invalides.' },
        { changes: { timeSlots: '18:00-22:00' }, error: 'Les plages horaires sont invalides.' },
        { changes: { timeSlots: [null] }, error: 'Une des plages horaires est invalide.' },
        { changes: { performanceTypes: 'dj' }, error: 'Les prestations sont invalides.' },
        { changes: { performanceTypes: null }, error: 'Les prestations sont invalides.' },
        { changes: { otherPerformanceType: 42 }, error: 'La prestation « Autre » est invalide.' },
        { changes: { details: ['Une question ?'] }, error: 'Le champ « Questions ou détails » est invalide.' },
        { changes: { receivedAt: null }, error: BAD_RECEIVED_AT },
      ]
      for (const { changes, error } of invalid) {
        const response = await create(app, changes)
        expect(response.statusCode).toBe(400)
        expect(response.json()).toEqual({ ok: false, error })
      }
      expect(rows).toHaveLength(0)
    })

    it('says what is wrong with the application before what is wrong with the artist', async () => {
      const app = await buildApp()
      const response = await create(app, { artistId: 42, receivedAt: '2026-03-28', performanceTypes: ['modular'] })
      expect(response.json()).toEqual({ ok: false, error: "Une des prestations n'est pas dans la liste." })
      expect((await create(app, { artistId: 42, receivedAt: '2026-03-28' })).json()).toEqual({ ok: false, error: BAD_RECEIVED_AT })
      // Then what's wrong with each id, before there being both.
      expect((await create(app, { artistId: 42, collectiveId: 42 })).json()).toEqual({ ok: false, error: 'No such artist' })
      expect((await create(app, { collectiveId: 42 })).json()).toEqual({ ok: false, error: 'No such collective' })
    })

    it("keeps the application's details out of the logs and the response when the database fails", async () => {
      const cause = Object.assign(new Error('terminating connection due to administrator command'), { code: '57P01' })
      const query = 'insert into "applications" ("details") values ($1)'
      vi.mocked(store.create).mockRejectedValueOnce(new DrizzleQueryError(query, ['Appelle-moi au 418 555-0123'], cause))
      const logs: string[] = []
      const app = await buildApp(logs)
      const response = await create(app, { details: 'Appelle-moi au 418 555-0123' })
      expect(response.statusCode).toBe(500)
      expect(response.json()).toEqual({ ok: false, error: 'Internal server error' })
      expect(logs.join('')).toContain('57P01')
      expect(logs.join('')).not.toContain('418 555-0123')
    })
  })

  describe('GET /api/admin/applications', () => {
    it('lists the applications newest first, or only those of an artist', async () => {
      const app = await buildApp()
      await create(app)
      await create(app, { artistId: 'artist-2' })
      await create(app)

      const all = await send(app, 'GET', '/api/admin/applications')
      expect(all.statusCode).toBe(200)
      expect(all.json().applications.map((row: { id: string }) => row.id)).toEqual(['application-3', 'application-2', 'application-1'])
      expect(all.json().total).toBe(3)

      const theirs = await send(app, 'GET', '/api/admin/applications?artist=artist-1')
      expect(theirs.json().applications.map((row: { id: string }) => row.id)).toEqual(['application-3', 'application-1'])
      expect(theirs.json().total).toBe(2)
      expect((await send(app, 'GET', '/api/admin/applications?artist=nobody')).json()).toEqual({ ok: true, total: 0, applications: [] })
      const twice = await send(app, 'GET', '/api/admin/applications?artist=artist-1&artist=artist-2')
      expect(twice.statusCode).toBe(400)
      expect(twice.json()).toEqual({ ok: false, error: 'The artist must be a single id' })
    })

    it("lists only a collective's applications", async () => {
      const app = await buildApp()
      await create(app)
      await create(app, { artistId: undefined, collectiveId: 'collective-1' })

      const theirs = await send(app, 'GET', '/api/admin/applications?collective=collective-1')
      expect(theirs.json().applications.map((row: { id: string }) => row.id)).toEqual(['application-2'])
      expect(theirs.json().total).toBe(1)
      expect((await send(app, 'GET', '/api/admin/applications?collective=nobody')).json()).toEqual({ ok: true, total: 0, applications: [] })
      const twice = await send(app, 'GET', '/api/admin/applications?collective=collective-1&collective=collective-2')
      expect(twice.statusCode).toBe(400)
      expect(twice.json()).toEqual({ ok: false, error: 'The collective must be a single id' })
      const both = await send(app, 'GET', '/api/admin/applications?artist=artist-1&collective=collective-1')
      expect(both.statusCode).toBe(400)
      expect(both.json()).toEqual({ ok: false, error: 'Only one of artist and collective can be given' })
    })

    // The ids of the applications that `query` lists, and their total, which counts them.
    async function listed(app: App, query: string) {
      const response = await send(app, 'GET', `/api/admin/applications?${query}`)
      expect(response.statusCode, query).toBe(200)
      const { total, applications } = response.json()
      expect(total, query).toBe(applications.length)
      return applications.map((row: { id: string }) => row.id)
    }

    it('lists only the applications with one of the statuses it is given, as their sets and sessions make them, with the other filters', async () => {
      const app = await buildApp()
      for (let i = 0; i < 4; i++) await create(app)
      await create(app, { artistId: 'artist-2' })
      await send(app, 'PUT', '/api/admin/applications/application-2/decision', { decision: 'accepted' })
      await send(app, 'PUT', '/api/admin/applications/application-4/decision', { decision: 'rejected' })
      // Planned by its set, though it's still new.
      linked = [storedSession({ sets: [storedSet(setLink('application-3'))] })]

      expect(await listed(app, 'status=new')).toEqual(['application-5', 'application-1'])
      expect(await listed(app, 'status=planned')).toEqual(['application-3'])
      expect(await listed(app, 'status=new&status=planned')).toEqual(['application-5', 'application-3', 'application-1'])
      expect(await listed(app, 'status=planned&status=new&status=planned')).toEqual(['application-5', 'application-3', 'application-1'])
      expect(await listed(app, 'status=accepted&status=rejected')).toEqual(['application-4', 'application-2'])
      expect(await listed(app, 'status=done')).toEqual([])
      expect(await listed(app, 'status=new&artist=artist-1')).toEqual(['application-1'])
      expect(await listed(app, 'status=new&from=2026-12-10&to=2026-12-10')).toEqual(['application-5', 'application-1'])
      expect(await listed(app, 'status=new&from=2026-12-11&to=2027-01-14')).toEqual([])
    })

    it('refuses a status that is not one, and days that are not single days from 2000 to 2999, or that are in the wrong order', async () => {
      const app = await buildApp()
      await create(app)
      const NOT_A_STATUS = 'The status must be one of new, accepted, planned, done, rejected'
      const notADay = (name: string) => `\`${name}\` must be a single day, YYYY-MM-DD, without a time, from 2000-01-01 to 2999-12-31`
      const refused: [string, string][] = [
        ['status=maybe', NOT_A_STATUS],
        ['status=', NOT_A_STATUS],
        ['status=new&status=nouvelle', NOT_A_STATUS],
        ['from=', notADay('from')],
        ['from=2026-02-30', notADay('from')],
        ['from=1999-12-31', notADay('from')],
        ['from=2026-12-10&from=2026-12-11', notADay('from')],
        ['to=2026-12-10T00:00-05:00', notADay('to')],
        ['to=3000-01-01', notADay('to')],
        ['to=2026-12-10&to=2026-12-11', notADay('to')],
        ['from=2026-12-11&to=2026-12-10', "`to` can't be before `from`"],
      ]
      for (const [query, error] of refused) {
        const response = await send(app, 'GET', `/api/admin/applications?${query}`)
        expect(response.statusCode, query).toBe(400)
        expect(response.json(), query).toEqual({ ok: false, error })
      }
      expect(await listed(app, 'from=2000-01-01&to=2999-12-31')).toEqual(['application-1'])
    })
  })

  describe('GET /api/admin/applications/:id', () => {
    it('returns the application', async () => {
      const app = await buildApp()
      const created = (await create(app)).json().application
      const response = await send(app, 'GET', `/api/admin/applications/${created.id}`)
      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({ ok: true, application: created })
    })

    it('responds 404 for an application that does not exist', async () => {
      const app = await buildApp()
      expect((await send(app, 'GET', '/api/admin/applications/nothing')).statusCode).toBe(404)
    })

    it('lists the sets and the sessions that come from the application, in the order the sessions are found', async () => {
      const app = await buildApp()
      await create(app)
      await create(app, { artistId: undefined, collectiveId: 'collective-1' })
      await create(app, { artistId: 'artist-2' })
      const link = (id: string) => ({ applicationId: id, application: { id, receivedAt: new Date() } })
      linked = [
        // A takeover without a date, which comes from the collective's application, with a set that comes from another one.
        storedSession({ id: 'session-1', ...link('application-2'), sets: [storedSet({ id: 'set-1', ...setLink('application-3') })] }),
        // An evening where the artist's set was cancelled, then the one that replaced it, which comes from the same
        // application.
        storedSession({
          id: 'session-2',
          type: 'guest-mixes',
          takeoverId: null,
          takeover: null,
          startAt: new Date('2026-11-15T02:00:00Z'),
          sets: [
            storedSet({ id: 'set-2' }),
            storedSet({ id: 'set-3', position: 1, status: 'cancelled', ...setLink('application-1') }),
            // Played by both artists, each of whom it comes from an application of.
            storedSet({ id: 'set-4', position: 2, durationMinutes: null, ...setLink('application-1', 'application-3') }),
          ],
        }),
      ]
      const artists = await send(app, 'GET', '/api/admin/applications/application-1')
      const session = { id: 'session-2', title: 'GUEST MIXES', start: '2026-11-14T21:00:00-05:00' }
      // Without times, which sets don't have.
      // Planned, by its set that replaced the cancelled one, though it's still new.
      expect(artists.json().application).toMatchObject({ sessions: [], status: 'planned' })
      expect(artists.json().application.sets).toEqual([
        { id: 'set-3', durationMinutes: 60, status: 'cancelled', session },
        { id: 'set-4', durationMinutes: null, status: 'planned', session },
      ])
      expect(sessions.ofApplications).toHaveBeenCalledWith(['application-1'])
      const collectives = await send(app, 'GET', '/api/admin/applications/application-2')
      expect(collectives.json().application).toMatchObject({
        status: 'planned',
        sets: [],
        sessions: [{ id: 'session-1', title: 'LES ONDES TAKEOVER', start: null, end: null, durationMinutes: 240, status: 'planned' }],
      })
      const other = await send(app, 'GET', '/api/admin/applications/application-3')
      expect(other.json().application.sets.map(({ id }: { id: string }) => id)).toEqual(['set-1', 'set-4'])
      const list = (await send(app, 'GET', '/api/admin/applications')).json().applications
      expect(list.map(({ id, sets, sessions }: { id: string; sets: unknown[]; sessions: unknown[] }) => [id, sets.length, sessions.length])).toEqual([
        ['application-3', 2, 0],
        ['application-2', 0, 1],
        ['application-1', 2, 0],
      ])
      expect(sessions.ofApplications).toHaveBeenLastCalledWith(['application-3', 'application-2', 'application-1'])
    })
  })

  describe('PATCH /api/admin/applications/:id', () => {
    it('changes only the fields it is sent, keeps the others, the artist and the status, and says who changed it', async () => {
      const app = await buildApp()
      await create(app, { receivedAt: '2026-03-28T10:03-04:00' })
      await send(app, 'PUT', '/api/admin/applications/application-1/decision', { decision: 'accepted' })
      const response = await send(app, 'PATCH', '/api/admin/applications/application-1', { details: '  Corrigé. ', timeSlots: [] })

      expect(response.statusCode).toBe(200)
      expect(response.json().application).toMatchObject({
        artistId: 'artist-1',
        dates: ['2026-12-10', '2027-01-15'],
        timeSlots: [],
        performanceTypes: ['dj'],
        details: 'Corrigé.',
        receivedAt: '2026-03-28T10:03:00-04:00',
        status: 'accepted',
        updatedBy: 'admin@example.com',
      })
      expect(response.json().application.updatedAt).toEqual(expect.any(String))

      const received = await send(app, 'PATCH', '/api/admin/applications/application-1', { receivedAt: '2026-03-27T00:00-04:00' })
      expect(received.json().application).toMatchObject({ receivedAt: '2026-03-27T00:00:00-04:00', details: 'Corrigé.' })
    })

    it('explains what is wrong, with the same rules as POST, without changing it', async () => {
      const app = await buildApp()
      await create(app)
      const cookies = await sessionCookies()
      const url = '/api/admin/applications/application-1'
      const invalid = [
        { response: await send(app, 'PATCH', url, { dates: [] }), error: 'Choisissez au moins une date.' },
        { response: await send(app, 'PATCH', url, { receivedAt: null }), error: BAD_RECEIVED_AT },
        { response: await send(app, 'PATCH', url, { details: 'x', status: 'done' }), error: 'Unknown field: `status`' },
        // The artist doesn't change.
        { response: await send(app, 'PATCH', url, application()), error: 'Unknown field: `artistId`' },
        { response: await send(app, 'PATCH', url, {}), error: 'There must be at least one field to change' },
        {
          response: await app.inject({ method: 'PATCH', url, payload: '[]', headers: { 'content-type': 'application/json' }, cookies }),
          error: 'The changes must be an object with the fields to change',
        },
      ]
      for (const { response, error } of invalid) {
        expect(response.statusCode).toBe(400)
        expect(response.json()).toEqual({ ok: false, error })
      }
      expect(rows[0].updatedBy).toBeNull()
    })

    it('responds 404 for an application that does not exist', async () => {
      const app = await buildApp()
      expect((await send(app, 'PATCH', '/api/admin/applications/nothing', { details: '' })).statusCode).toBe(404)
    })
  })

  describe('PUT /api/admin/applications/:id/decision', () => {
    it('changes the decision, and says who changed it', async () => {
      const app = await buildApp()
      await create(app)
      const response = await send(app, 'PUT', '/api/admin/applications/application-1/decision', { decision: 'rejected' })
      expect(response.statusCode).toBe(200)
      expect(response.json().application).toMatchObject({ status: 'rejected', decision: 'rejected', decisionUpdatedBy: 'admin@example.com', updatedBy: null })
      expect(response.json().application.decisionUpdatedAt).toEqual(expect.any(String))
    })

    it('refuses anything but a decision', async () => {
      const app = await buildApp()
      await create(app)
      const cookies = await sessionCookies()
      const refused = [
        // A planned or done application is one whose sets or sessions are, which no decision can say instead.
        ...[{ decision: 'maybe' }, {}, { decision: 'toString' }, { decision: 'Accepted' }, { decision: 'planned' }, { decision: 'done' }, { status: 'accepted' }].map((payload) =>
          send(app, 'PUT', '/api/admin/applications/application-1/decision', payload),
        ),
        app.inject({ method: 'PUT', url: '/api/admin/applications/application-1/decision', payload: 'null', headers: { 'content-type': 'application/json' }, cookies }),
      ]
      for (const response of await Promise.all(refused)) {
        expect(response.statusCode).toBe(400)
        expect(response.json()).toEqual({ ok: false, error: 'The decision must be one of new, accepted, rejected' })
      }
      const extra = await send(app, 'PUT', '/api/admin/applications/application-1/decision', { decision: 'accepted', details: 'x' })
      expect(extra.json()).toEqual({ ok: false, error: 'Unknown field: `details`' })
      expect(rows[0].decision).toBe('new')
    })

    it('responds 404 for an application that does not exist', async () => {
      const app = await buildApp()
      expect((await send(app, 'PUT', '/api/admin/applications/nothing/decision', { decision: 'accepted' })).statusCode).toBe(404)
    })

    it('responds 409 when the application would be rejected with a set or a session that is planned or done', async () => {
      const app = await buildApp()
      await create(app)
      vi.spyOn(store, 'decide').mockRejectedValueOnce(new RejectedWhileBooked())
      const response = await send(app, 'PUT', '/api/admin/applications/application-1/decision', { decision: 'rejected' })
      expect(response.statusCode).toBe(409)
      expect(response.json()).toEqual({ ok: false, error: "A rejected application has no set or session that's planned or done" })
    })

    it('responds with the status its sets or sessions give it, whatever was decided', async () => {
      const app = await buildApp()
      await create(app)
      linked = [storedSession({ sets: [storedSet(setLink('application-1'))] })]
      const response = await send(app, 'PUT', '/api/admin/applications/application-1/decision', { decision: 'accepted' })
      expect(response.json().application).toMatchObject({ status: 'planned', decision: 'accepted', decisionUpdatedBy: 'admin@example.com' })
      expect(rows[0].decision).toBe('accepted')
    })
  })

  describe('PUT /api/admin/applications/:id/notes', () => {
    const URL = '/api/admin/applications/application-1/notes'

    it('replaces the notes, as plain text, or removes them, and says who changed them, but not that the application changed', async () => {
      const app = await buildApp()
      await create(app)
      const response = await send(app, 'PUT', URL, { notes: '  Refusée :\r\n  pas de date.\r\rÀ revoir. \n' })
      expect(response.statusCode).toBe(200)
      expect(response.json().application).toMatchObject({
        notes: 'Refusée :\n  pas de date.\n\nÀ revoir.',
        notesUpdatedBy: 'admin@example.com',
        updatedBy: null,
        updatedAt: null,
        decisionUpdatedBy: null,
      })
      expect(response.json().application.notesUpdatedAt).toEqual(expect.any(String))
      expect((await send(app, 'GET', '/api/admin/applications/application-1')).json().application.notes).toBe('Refusée :\n  pas de date.\n\nÀ revoir.')

      // Blank notes are none.
      expect((await send(app, 'PUT', URL, { notes: ' \n ' })).json().application).toMatchObject({ notes: '', notesUpdatedBy: 'admin@example.com' })
    })

    it('takes up to 2000 characters, once trimmed', async () => {
      const app = await buildApp()
      await create(app)
      expect((await send(app, 'PUT', URL, { notes: ` ${'x'.repeat(2000)} ` })).json().application.notes).toHaveLength(2000)
      const response = await send(app, 'PUT', URL, { notes: 'x'.repeat(2001) })
      expect(response.statusCode).toBe(400)
      expect(response.json()).toEqual({ ok: false, error: 'The notes must be text, up to 2000 characters' })
    })

    it('refuses anything but notes', async () => {
      const app = await buildApp()
      await create(app)
      const cookies = await sessionCookies()
      const refused = [
        ...[{}, { notes: null }, { notes: 3 }, { notes: ['x'] }].map((payload) => send(app, 'PUT', URL, payload)),
        app.inject({ method: 'PUT', url: URL, payload: 'null', headers: { 'content-type': 'application/json' }, cookies }),
      ]
      for (const response of await Promise.all(refused)) {
        expect(response.statusCode).toBe(400)
        expect(response.json()).toEqual({ ok: false, error: 'The notes must be text, up to 2000 characters' })
      }
      const extra = await send(app, 'PUT', URL, { notes: 'x', details: 'x' })
      expect(extra.json()).toEqual({ ok: false, error: 'Unknown field: `details`' })
      expect(rows[0]).toMatchObject({ notes: '', notesUpdatedBy: null })
    })

    it('responds 404 for an application that does not exist', async () => {
      const app = await buildApp()
      expect((await send(app, 'PUT', '/api/admin/applications/nothing/notes', { notes: 'x' })).statusCode).toBe(404)
    })

    it('is the only way to change the notes: creating or changing an application refuses them', async () => {
      const app = await buildApp()
      expect((await create(app, { notes: 'x' })).json()).toEqual({ ok: false, error: 'Unknown field: `notes`' })
      await create(app)
      expect((await send(app, 'PATCH', '/api/admin/applications/application-1', { notes: 'x' })).json()).toEqual({ ok: false, error: 'Unknown field: `notes`' })
      expect(rows[0].notes).toBe('')
    })
  })

  describe('DELETE /api/admin/applications/:id', () => {
    it('deletes the application', async () => {
      const app = await buildApp()
      await create(app)
      expect((await send(app, 'DELETE', '/api/admin/applications/application-1')).json()).toEqual({ ok: true })
      expect(rows).toHaveLength(0)
      expect((await send(app, 'DELETE', '/api/admin/applications/application-1')).statusCode).toBe(404)
    })
  })

  describe('/api/admin/applications/recipients', () => {
    const URL = '/api/admin/applications/recipients'

    it('has nobody until recipients are chosen', async () => {
      const app = await buildApp()
      const response = await send(app, 'GET', URL)
      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({ ok: true, recipients: [], updatedBy: null, updatedAt: null })
    })

    it('replaces the recipients, with who changed them and when, and returns them', async () => {
      const app = await buildApp()
      // Responses give times to the second.
      const before = Math.floor(Date.now() / 1000) * 1000
      const response = await send(app, 'PUT', URL, { recipients: ['equipe@example.com', 'booking@example.com'] })
      expect(response.statusCode).toBe(200)
      const body = response.json()
      expect(body).toEqual({
        ok: true,
        recipients: ['equipe@example.com', 'booking@example.com'],
        updatedBy: 'admin@example.com',
        updatedAt: expect.any(String),
      })
      expect(Date.parse(body.updatedAt)).toBeGreaterThanOrEqual(before)
      expect((await send(app, 'GET', URL)).json()).toEqual(body)
    })

    it('trims the recipients, and drops blank entries and duplicates, whatever their case', async () => {
      const app = await buildApp()
      const response = await send(app, 'PUT', URL, { recipients: [' equipe@example.com ', '', '  ', 'Equipe@Example.com', 'booking@example.com'] })
      expect(response.json().recipients).toEqual(['equipe@example.com', 'booking@example.com'])
    })

    it('can be emptied', async () => {
      const app = await buildApp()
      await send(app, 'PUT', URL, { recipients: ['equipe@example.com'] })
      expect((await send(app, 'PUT', URL, { recipients: [] })).json().recipients).toEqual([])
      expect(savedSettings?.recipients).toEqual([])
    })

    it("refuses what isn't a list of email addresses, or too many of them, and keeps the recipients as they were", async () => {
      const app = await buildApp()
      await send(app, 'PUT', URL, { recipients: ['equipe@example.com'] })
      vi.mocked(settings.save).mockClear()
      const invalid = [
        { body: { recipients: ['equipe@example.com', 'pas une adresse'] }, error: "Recipient 2 isn't an email address" },
        { body: { recipients: ['Équipe <equipe@example.com>'] }, error: "Recipient 1 isn't an email address" },
        { body: { recipients: [], updatedBy: 'x' }, error: 'Unknown field: `updatedBy`' },
        // By its position in what was sent, blanks included.
        { body: { recipients: [' ', 'pas une adresse'] }, error: "Recipient 2 isn't an email address" },
        { body: { recipients: [`${'x'.repeat(190)}@example.com`] }, error: "Recipient 1 isn't an email address" },
        { body: { recipients: 'equipe@example.com' }, error: 'The recipients must be a list of email addresses' },
        { body: { recipients: [42] }, error: 'The recipients must be a list of email addresses' },
        { body: {}, error: 'The recipients must be a list of email addresses' },
        { body: { recipients: null }, error: 'The recipients must be a list of email addresses' },
        // The first that's wrong.
        { body: { recipients: ['pas une adresse', ...Array.from({ length: 11 }, (_, i) => `admin-${i}@example.com`)] }, error: "Recipient 1 isn't an email address" },
        {
          body: { recipients: [...Array.from({ length: 11 }, (_, i) => `admin-${i}@example.com`), 'pas une adresse'] },
          error: 'There can be at most 10 recipients',
        },
        {
          body: { recipients: Array.from({ length: 11 }, (_, i) => `admin-${i}@example.com`) },
          error: 'There can be at most 10 recipients',
        },
      ]
      for (const { body, error } of invalid) {
        const response = await send(app, 'PUT', URL, body)
        expect(response.statusCode).toBe(400)
        expect(response.json()).toEqual({ ok: false, error })
      }
      const nothing = await app.inject({ method: 'PUT', url: URL, payload: 'null', headers: { 'content-type': 'application/json' }, cookies: await sessionCookies() })
      expect(nothing.statusCode).toBe(400)
      expect(nothing.json()).toEqual({ ok: false, error: 'The recipients must be a list of email addresses' })
      expect(settings.save).not.toHaveBeenCalled()
      expect(savedSettings?.recipients).toEqual(['equipe@example.com'])
    })

    it('refuses a long recipient right away, without checking its format, which would take seconds', async () => {
      const app = await buildApp()
      const cookies = await sessionCookies()
      const start = performance.now()
      const response = await app.inject({ method: 'PUT', url: URL, payload: { recipients: [LONG_EMAIL] }, cookies })
      expect(performance.now() - start).toBeLessThan(1000)
      expect(response.statusCode).toBe(400)
      expect(response.json()).toEqual({ ok: false, error: "Recipient 1 isn't an email address" })
      expect(settings.save).not.toHaveBeenCalled()
    })

    it('counts recipients once blank entries and duplicates are dropped', async () => {
      const app = await buildApp()
      const recipients = [...Array.from({ length: 10 }, (_, i) => `admin-${i}@example.com`), 'ADMIN-0@example.com', '']
      expect((await send(app, 'PUT', URL, { recipients })).statusCode).toBe(200)
    })
  })
})
