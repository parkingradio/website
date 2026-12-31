import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import { DrizzleQueryError } from 'drizzle-orm'
import fastifyCookie from '@fastify/cookie'
import { useZodSchemas } from '../api/schemas.js'
import { multipartBody } from '../api/test-multipart.js'
import { PHOTO_MAX_BYTES } from '../images/rules.js'
import { sizeKey } from '../images/sizes.js'
import { JPEG, PNG, UNREADABLE_JPEG, memoryPhotos } from '../images/test-photos.js'
import { acceptSessions, sessionCookies } from '../team/test-sessions.js'
import { SoundCloudUnreachable, soundCloudClient } from '../radio/soundcloud.js'
import { NoSoundCloudCredentials } from '../radio/soundcloud-app.js'
import { MAX_MINUTES } from './fields.js'
import { BrokenFields, Conflict, Forbidden, NoSuchReference, flyerColumns } from './store.js'
import type { NewSet, SessionsStore, StoredSession, StoredSet } from './store.js'
import { COVERS_WAIT_MS, sessionsRoutes } from './routes.js'
import { coverChecks } from './covers.js'
import type { CoversStore } from './covers.js'

// A fake database: the sessions, with their sets, and the artists and collectives that exist, by id. It doesn't check the
// rules of sessions, which the integration tests and the property-based tests cover against a real database (see
// integration-tests/021-sessions.sh and rules.db.test.ts): the tests below make it throw what the real one would.
let rows: StoredSession[] = []
// What YouTube answered about each video's thumbnail, by video: whether it has it (see `hasThumbnail` below).
let thumbnails = new Map<string, { found: boolean; checkedAt: Date }>()
const covers: CoversStore = {
  due: async () => [],
  save: async (videoId, found, checkedAt) => void thumbnails.set(videoId, { found, checkedAt }),
}
// Whether a set with the video `videoId` has a cover, as the database would find it.
const hasCover = (videoId: string | null | undefined) => (videoId ? (thumbnails.get(videoId)?.found ?? false) : false)
const NAMES: Record<string, string> = { 'artist-1': 'Ana', 'artist-2': 'Brume', 'artist-3': 'Cyan', 'artist-4': 'Dune', 'collective-1': 'Les Ondes' }
let nextId = 0
const CREATED_AT = new Date('2026-11-01T12:00:00Z')

// An artist or a collective that a session or a set refers to, with its name, as the database would find it.
function find(kind: 'artist' | 'collective', id: string) {
  if (!id.startsWith(kind) || !NAMES[id]) throw new NoSuchReference(kind === 'artist' ? 'No such artist' : 'No such collective')
  return { id, name: NAMES[id] }
}

const takeover = (takeoverId: string | null) => ({ takeover: takeoverId === null ? null : find('collective', takeoverId) })
const performers = (sent: { id: string }[]) => ({ performers: sent.map(({ id }) => find('artist', id)) })

// The application a session comes from, or those a set comes from, as the database would find them: every id that starts
// with "application" is one, received at RECEIVED_AT, and those of a set are its first performer's.
const RECEIVED_AT = new Date('2026-10-01T16:00:00Z')
function found(applicationId: string) {
  if (!applicationId.startsWith('application')) throw new NoSuchReference('No such application')
  return { id: applicationId, receivedAt: RECEIVED_AT }
}
function application(applicationId: string | null | undefined) {
  if (applicationId === undefined) return {}
  return { application: applicationId === null ? null : found(applicationId) }
}
function setApplications(applicationIds: string[] | undefined, artistId = 'artist-1') {
  if (applicationIds === undefined) return {}
  return { applications: applicationIds.map((id) => ({ ...found(id), artistId })) }
}

// The assignees of a session, as the database would find them: every id that starts with "admin" is a team member's, who
// has accepted their invite, unless it's "admin-invited". By email, which their ids are in.
function assignees(assigneeIds: string[] | undefined) {
  if (assigneeIds === undefined) return {}
  if (!assigneeIds.every((id) => id.startsWith('admin'))) throw new NoSuchReference('No such team member')
  if (assigneeIds.includes('admin-invited')) throw new BrokenFields('The assignees must be team members who have accepted their invite')
  return { assignees: assigneeIds.toSorted().map((id) => ({ id, email: `${id}@example.com` })) }
}

// Like the database, which leaves a column as it is when it's given undefined.
function defined<T extends object>(changes: T): Partial<T> {
  return Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined)) as Partial<T>
}

function sessionOf(setId: string) {
  return rows.find((session) => session.sets.some((set) => set.id === setId)) ?? null
}

function changeSession(id: string, changes: Partial<StoredSession>) {
  const session = rows.find((row) => row.id === id)
  return session ? Object.assign(session, changes) : null
}

function changeSet(id: string, changes: Partial<StoredSet>) {
  const session = sessionOf(id)
  if (!session) return null
  const cover = changes.youtubeVideoId === undefined ? {} : { hasCover: hasCover(changes.youtubeVideoId) }
  session.sets = session.sets.map((set) => (set.id === id ? { ...set, ...defined(changes), ...cover } : set))
  return session
}

const NEW = { updatedBy: null, updatedAt: null, status: 'planned' as const, statusUpdatedBy: null, statusUpdatedAt: null }
const UNANNOUNCED = { announced: false, announcedUpdatedBy: null, announcedUpdatedAt: null }
const NO_NOTES = { notes: '', notesUpdatedBy: null, notesUpdatedAt: null }
const NOT_PICKED = { staffPick: false, staffPickUpdatedBy: null, staffPickUpdatedAt: null, staffPickShownAt: null }
const LISTED = { unlisted: false, unlistedUpdatedBy: null, unlistedUpdatedAt: null }

// A set, as the database would add it to the session `sessionId`, at `position`.
function newSet(sessionId: string, { performers: sent, applicationIds, ...set }: NewSet, position: number): StoredSet {
  return {
    id: `set-${++nextId}`,
    createdAt: CREATED_AT,
    ...NEW,
    ...NOT_PICKED,
    ...LISTED,
    ...set,
    // The database's defaults.
    youtubeVideoOffsetMs: set.youtubeVideoOffsetMs ?? 0,
    youtubeBroadcastId: null,
    tracklist: set.tracklist ?? [],
    sessionId,
    position,
    ...performers(sent),
    applications: [],
    ...setApplications(applicationIds),
    hasCover: hasCover(set.youtubeVideoId),
  }
}

const store: SessionsStore = {
  list: vi.fn<SessionsStore['list']>(async (filter) =>
    rows.filter(
      (session) =>
        (filter?.artist === undefined || session.sets.some((set) => set.performers.some(({ id }) => id === filter.artist))) &&
        (filter?.takeover === undefined || session.takeoverId === filter.takeover),
    ),
  ),
  get: async (id) => rows.find((session) => session.id === id) ?? null,
  create: vi.fn<SessionsStore['create']>(async ({ flyer, assigneeIds, ...session }, sets) => {
    const row: StoredSession = {
      id: `session-${++nextId}`,
      createdAt: CREATED_AT,
      ...NEW,
      ...UNANNOUNCED,
      ...NO_NOTES,
      ...session,
      ...flyerColumns(flyer),
      ...takeover(session.takeoverId),
      application: null,
      ...application(session.applicationId),
      assignees: [],
      ...assignees(assigneeIds),
      sets: [],
    }
    row.sets = sets.map((set, position) => newSet(row.id, set, position))
    rows.push(row)
    return row
  }),
  update: vi.fn<SessionsStore['update']>(async (id, { flyer, assigneeIds, ...changes }) => {
    const row = rows.find((session) => session.id === id)
    if (!row) return null
    const before = { ...row }
    Object.assign(row, defined(changes), flyer === undefined ? {} : flyerColumns(flyer), changes.takeoverId !== undefined && takeover(changes.takeoverId), application(changes.applicationId), assignees(assigneeIds))
    return { before, after: row }
  }),
  setStatus: vi.fn<SessionsStore['setStatus']>(async (id, change) => changeSession(id, change)),
  setAnnounced: vi.fn<SessionsStore['setAnnounced']>(async (id, change) => changeSession(id, change)),
  writeNotes: vi.fn<SessionsStore['writeNotes']>(async (id, change) => changeSession(id, change)),
  // Only the bookmarklet sets it this way (see ra-publication/routes.ts).
  setRaEvent: async (id, change) => changeSession(id, change),
  delete: async (id) => {
    const row = rows.find((session) => session.id === id)
    rows = rows.filter((session) => session.id !== id)
    return row ?? null
  },
  getSet: async (id) => {
    const session = sessionOf(id)
    const set = session?.sets.find((set) => set.id === id)
    return set ? { ...set, assignees: session!.assignees } : null
  },
  addSet: vi.fn<SessionsStore['addSet']>(async (sessionId, set) => {
    const session = rows.find((row) => row.id === sessionId)
    if (!session) return null
    session.sets.push(newSet(sessionId, set, session.sets.length))
    return session
  }),
  updateSet: vi.fn<SessionsStore['updateSet']>(async (id, { performers: sent, applicationIds, ...changes }) =>
    changeSet(id, { ...changes, ...(sent && performers(sent)), ...setApplications(applicationIds) }),
  ),
  setSetStatus: vi.fn<SessionsStore['setSetStatus']>(async (id, change) => changeSet(id, change)),
  setStaffPick: vi.fn<SessionsStore['setStaffPick']>(async (id, change) => changeSet(id, change)),
  setUnlisted: vi.fn<SessionsStore['setUnlisted']>(async (id, change) => changeSet(id, change)),
  moveSet: vi.fn<SessionsStore['moveSet']>(async (id, position) => {
    const session = sessionOf(id)
    if (!session) return null
    const moved = session.sets.find((set) => set.id === id)!
    const others = session.sets.filter((set) => set !== moved)
    others.splice(Math.min(position, others.length), 0, moved)
    session.sets = others.map((set, i) => ({ ...set, position: i }))
    return session
  }),
  moveSetToSession: vi.fn<SessionsStore['moveSetToSession']>(async (id, sessionId, by) => {
    const previousSession = sessionOf(id)
    if (!previousSession) return null
    const session = rows.find((row) => row.id === sessionId)
    if (!session) throw new NoSuchReference('No such session')
    const moved = { ...previousSession.sets.find((set) => set.id === id)!, ...by }
    if (session === previousSession) {
      session.sets = session.sets.map((set) => (set.id === id ? moved : set))
      return { session, previousSession }
    }
    previousSession.sets = previousSession.sets.filter((set) => set.id !== id).map((set, position) => ({ ...set, position }))
    session.sets.push({ ...moved, sessionId, position: session.sets.length })
    return { session, previousSession }
  }),
  deleteSet: vi.fn<SessionsStore['deleteSet']>(async (id) => {
    const session = sessionOf(id)
    if (!session) return null
    session.sets = session.sets.filter((set) => set.id !== id)
    return session
  }),
  ofApplications: async () => [],
  forCalendar: async () => ({ given: [], others: [] }),
  counted: async () => [],
  // Every set, whatever the filter: what it picks is tested against a real database (see sets.db.test.ts).
  listSets: vi.fn<SessionsStore['listSets']>(async () => rows.flatMap((session) => session.sets.map((set) => ({ set, session })))),
  getSetWithSession: async (id) => {
    const session = sessionOf(id)
    const set = session?.sets.find((set) => set.id === id)
    return set ? { set, session: session! } : null
  },
  // Broadcasts are tested against a real database (see video/broadcasts.db.test.ts).
  giveBroadcast: async () => null,
  removeBroadcast: async () => null,
  pendingBroadcasts: async () => [],
  startBroadcasts: async () => [],
}

// Sessions' flyers, as the bucket would keep them.
const photos = memoryPhotos((count) => `flyer-${count}`)
const stored = photos.stored

// SoundCloud, through the SoundCloud app.
const resolveTrack = vi.fn<(link: string) => Promise<string | null>>()
// Whether YouTube has a video's thumbnail.
const hasThumbnail = vi.fn<(videoId: string) => Promise<boolean>>()

function session(changes: object = {}) {
  return {
    start: '2026-11-14T21:00-05:00',
    durationMinutes: 240,
    type: 'takeover',
    takeover: 'collective-1',
    name: 'HAUTE RIVE TAKEOVER',
    application: null,
    raEvent: '6683745',
    description: '',
    assignees: [],
    ...changes,
  }
}

function set(changes: object = {}) {
  return {
    performers: [{ id: 'artist-1' }, { id: 'artist-2' }],
    durationMinutes: 60,
    performanceTypes: ['live-performance', 'dj'],
    otherPerformanceType: 'Synthé modulaire',
    genres: ['ambient'],
    soundcloudTrack: 'https://soundcloud.com/parkingdotradio/3tons?si=abc',
    youtubeVideo: 'https://www.youtube.com/live/dQw4w9WgXcQ',
    applications: [],
    ...changes,
  }
}

// A resident, whom the sessions the tests assign them are assigned to.
const RESIDENT = { id: 'resident-id', email: 'resident@example.com', sessionVersion: 0 }

// If `logs` is given, every line the app logs is added to it.
async function buildApp(logs?: string[]) {
  const app = Fastify(logs ? { logger: { stream: { write: (line: string) => logs.push(line) } } } : {})
  useZodSchemas(app)
  await app.register(fastifyCookie)
  acceptSessions(app, { [RESIDENT.id]: 'resident' })
  const checks = coverChecks({ store: covers, youtube: { hasThumbnail }, log: app.log })
  await app.register(sessionsRoutes, { store, photos, resolveTrack, checkCovers: checks.check })
  return app
}

type App = Awaited<ReturnType<typeof buildApp>>

async function send(app: App, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object) {
  return app.inject({ method, url, payload, cookies: await sessionCookies() })
}

// The multipart/form-data body that adds a session: its fields, as JSON (or as they're given, when they're a string),
// and its flyer.
type Files = { flyer?: Buffer }
function sessionForm(fields: object | string, { flyer }: Files = {}) {
  return multipartBody({ session: typeof fields === 'string' ? fields : JSON.stringify(fields), flyer })
}

async function sendSession(app: App, fields: object | string, files: Files = {}) {
  return app.inject({ method: 'POST', url: '/api/admin/sessions', ...sessionForm(fields, files), cookies: await sessionCookies() })
}

async function createSession(app: App, changes: object = {}, files: Files = {}) {
  return sendSession(app, session(changes), files)
}

async function addSet(app: App, sessionId: string, changes: object = {}) {
  return send(app, 'POST', `/api/admin/sessions/${sessionId}/sets`, set(changes))
}

// A session, with a set, as they're added by `createSession` and `addSet` above.
async function sessionWithSet(app: App, changes: object = {}) {
  await createSession(app)
  return addSet(app, 'session-1', changes)
}

describe('sessions routes', () => {
  beforeEach(() => {
    process.env.JWT_SECRET = 'test-secret'
    rows = []
    thumbnails = new Map()
    nextId = 0
    photos.reset()
    vi.clearAllMocks()
    resolveTrack.mockImplementation(async (link) => (link.startsWith('https://soundcloud.com/parkingdotradio/') ? '42' : null))
    hasThumbnail.mockResolvedValue(true)
  })

  afterEach(() => {
    delete process.env.JWT_SECRET
  })

  it('requires a session, before reading the request', async () => {
    const app = await buildApp()
    const requests = [
      app.inject({ method: 'GET', url: '/api/admin/sessions' }),
      app.inject({ method: 'GET', url: '/api/admin/sessions?artist=a&artist=b' }),
      app.inject({ method: 'GET', url: '/api/admin/sessions?from=x' }),
      app.inject({ method: 'GET', url: '/api/admin/sessions/session-1' }),
      app.inject({ method: 'GET', url: '/api/admin/sets?genre=nope' }),
      app.inject({ method: 'GET', url: '/api/admin/sets/set-1' }),
      app.inject({ method: 'POST', url: '/api/admin/sessions', payload: { start: 'x' } }),
      app.inject({ method: 'PATCH', url: '/api/admin/sessions/session-1', payload: { start: 'x' } }),
      app.inject({ method: 'PUT', url: '/api/admin/sessions/session-1/flyer', ...multipartBody({ flyer: JPEG }) }),
      app.inject({ method: 'DELETE', url: '/api/admin/sessions/session-1/flyer' }),
      app.inject({ method: 'PUT', url: '/api/admin/sessions/session-1/status', payload: { status: 'maybe' } }),
      app.inject({ method: 'PUT', url: '/api/admin/sessions/session-1/announced', payload: { announced: true } }),
      app.inject({ method: 'PUT', url: '/api/admin/sessions/session-1/notes', payload: { notes: 'x' } }),
      app.inject({ method: 'DELETE', url: '/api/admin/sessions/session-1' }),
      app.inject({ method: 'POST', url: '/api/admin/sessions/session-1/sets', payload: set() }),
      app.inject({ method: 'PATCH', url: '/api/admin/sets/set-1', payload: set() }),
      app.inject({ method: 'PUT', url: '/api/admin/sets/set-1/status', payload: { status: 'done' } }),
      app.inject({ method: 'DELETE', url: '/api/admin/sets/set-1' }),
    ]
    for (const response of await Promise.all(requests)) {
      expect(response.statusCode).toBe(401)
      expect(response.json()).toEqual({ ok: false, error: 'Unauthorized' })
    }
    expect(store.create).not.toHaveBeenCalled()
    expect(resolveTrack).not.toHaveBeenCalled()
  })

  it('refuses the requests that change sessions and sets from another origin', async () => {
    const app = await buildApp()
    await sessionWithSet(app)
    const options = { headers: { 'sec-fetch-site': 'cross-site' }, cookies: await sessionCookies() }
    const requests = [
      app.inject({ method: 'POST', url: '/api/admin/sessions', ...sessionForm(session()), ...options }),
      app.inject({ method: 'PATCH', url: '/api/admin/sessions/session-1', payload: { name: 'X' }, ...options }),
      app.inject({ method: 'PUT', url: '/api/admin/sessions/session-1/flyer', ...multipartBody({ flyer: JPEG }), ...options }),
      app.inject({ method: 'DELETE', url: '/api/admin/sessions/session-1/flyer', ...options }),
      app.inject({ method: 'PUT', url: '/api/admin/sessions/session-1/status', payload: { status: 'done' }, ...options }),
      app.inject({ method: 'PUT', url: '/api/admin/sessions/session-1/announced', payload: { announced: true }, ...options }),
      app.inject({ method: 'PUT', url: '/api/admin/sessions/session-1/notes', payload: { notes: 'x' }, ...options }),
      app.inject({ method: 'DELETE', url: '/api/admin/sessions/session-1', ...options }),
      app.inject({ method: 'POST', url: '/api/admin/sessions/session-1/sets', payload: set(), ...options }),
      app.inject({ method: 'PATCH', url: '/api/admin/sets/set-2', payload: { genres: [] }, ...options }),
      app.inject({ method: 'PUT', url: '/api/admin/sets/set-2/status', payload: { status: 'done' }, ...options }),
      app.inject({ method: 'DELETE', url: '/api/admin/sets/set-2', ...options }),
    ]
    for (const response of await Promise.all(requests)) {
      expect(response.statusCode).toBe(403)
    }
    expect(rows).toEqual([
      expect.objectContaining({ status: 'planned', announced: false, notes: '', updatedBy: null, sets: [expect.objectContaining({ status: 'planned', updatedBy: null })] }),
    ])
  })

  it("refuses the fields of a session or a set they don't take, naming them, e.g. what the endpoints return", async () => {
    const app = await buildApp()
    await sessionWithSet(app)
    vi.clearAllMocks()
    const responses = [
      await sendSession(app, { ...session(), title: 'X' }),
      await send(app, 'PATCH', '/api/admin/sessions/session-1', { ...session(), title: 'X' }),
      await send(app, 'POST', '/api/admin/sessions/session-1/sets', { ...set(), title: 'X' }),
      await send(app, 'PATCH', '/api/admin/sets/set-2', { ...set(), title: 'X' }),
    ]
    for (const response of responses) {
      expect(response.statusCode).toBe(400)
      expect(response.json()).toEqual({ ok: false, error: 'Unknown field: `title`' })
    }
    expect(store.create).not.toHaveBeenCalled()
    expect(store.update).not.toHaveBeenCalled()
    expect(resolveTrack).not.toHaveBeenCalled()
    // Whether a session is announced is only changed with its own endpoint.
    for (const response of [
      await send(app, 'PATCH', '/api/admin/sessions/session-1', { ...session(), announced: true }),
      await send(app, 'PATCH', '/api/admin/sessions/session-1', { announced: true }),
    ]) {
      expect(response.json()).toEqual({ ok: false, error: 'Unknown field: `announced`' })
    }
    expect(store.update).not.toHaveBeenCalled()
    // But not the fields of a set's performers, so that they can be sent back as the set returns them.
    expect((await send(app, 'PATCH', '/api/admin/sets/set-2', { performers: [{ id: 'artist-1', name: 'Ana' }] })).statusCode).toBe(200)
  })

  it('refuses the NUL character in whatever sessions and sets keep or look up, before saving or asking SoundCloud', async () => {
    const app = await buildApp()
    await sessionWithSet(app, { soundcloudTrack: null, youtubeVideo: null })
    vi.clearAllMocks()
    for (const changes of [
      { name: 'HAUTE\0RIVE' },
      { takeover: 'collective-1\0' },
      { raEvent: '6683745\0' },
      { start: '2026-11-14T21:00-05:00\0' },
      { description: 'Une\0soirée' },
    ]) {
      expect((await sendSession(app, session(changes))).statusCode, JSON.stringify(changes)).toBe(400)
      expect((await send(app, 'PATCH', '/api/admin/sessions/session-1', session(changes))).statusCode, JSON.stringify(changes)).toBe(400)
    }
    for (const changes of [
      { performers: [{ id: 'artist-1\0' }] },
      { otherPerformanceType: 'Synthé\0' },
      { tracklist: ['Aurore - Aube', 'ID\0 - ID'] },
      { soundcloudTrack: 'https://soundcloud.com/parkingdotradio/2t\0ne' },
      { youtubeVideo: 'https://youtu.be/dQw4w9WgXcQ\0' },
    ]) {
      for (const [method, url] of [
        ['POST', '/api/admin/sessions/session-1/sets'],
        ['PATCH', '/api/admin/sets/set-2'],
      ] as const) {
        const response = await send(app, method, url, set(changes))
        expect(response.statusCode, JSON.stringify(changes)).toBe(400)
      }
    }
    for (const url of ['/api/admin/sessions?artist=a%00', '/api/admin/sessions?takeover=a%00', '/api/admin/sessions?from=2026-11-09T00:00-05:00%00', '/api/admin/sessions/session-1%00']) {
      expect((await send(app, 'GET', url)).statusCode, url).toBe(400)
    }
    expect((await send(app, 'PUT', '/api/admin/sessions/session-1/status', { status: 'done\0' })).statusCode).toBe(400)
    expect((await send(app, 'PUT', '/api/admin/sets/set-2/status', { status: 'done\0' })).statusCode).toBe(400)
    expect(store.create).not.toHaveBeenCalled()
    expect(store.update).not.toHaveBeenCalled()
    expect(store.addSet).not.toHaveBeenCalled()
    expect(store.updateSet).not.toHaveBeenCalled()
    expect(resolveTrack).not.toHaveBeenCalled()
  })

  describe('POST /api/admin/sessions', () => {
    it('adds the session, as planned, without sets, and returns it, with its end', async () => {
      const app = await buildApp()
      const response = await createSession(app)

      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({
        ok: true,
        session: {
          id: 'session-1',
          start: '2026-11-14T21:00:00-05:00',
          end: '2026-11-15T01:00:00-05:00',
          durationMinutes: 240,
          type: 'takeover',
          takeover: { id: 'collective-1', name: 'Les Ondes' },
          application: null,
          name: 'HAUTE RIVE TAKEOVER',
          title: 'HAUTE RIVE TAKEOVER',
          raEvent: { id: '6683745', url: 'https://ra.co/events/6683745' },
          description: '',
          effectiveDescription: 'LIVE STREAMING FROM QUÉBEC CITY. SPACE OPEN TO PUBLIC',
          hasFlyer: false,
          sets: [],
          createdAt: '2026-11-01T07:00:00-05:00',
          createdBy: 'admin@example.com',
          updatedBy: null,
          updatedAt: null,
          status: 'planned',
          statusUpdatedBy: null,
          statusUpdatedAt: null,
          announced: false,
          announcedUpdatedBy: null,
          announcedUpdatedAt: null,
          assignees: [],
          notes: '',
          notesUpdatedBy: null,
          notesUpdatedAt: null,
        },
      })
    })

    it('adds a session without a start, which has no end', async () => {
      const app = await buildApp()
      const response = await createSession(app, { start: null, type: 'guest-mixes', takeover: '', name: '', raEvent: null })

      expect(response.statusCode).toBe(200)
      expect(response.json().session).toMatchObject({ start: null, end: null, durationMinutes: 240, type: 'guest-mixes', takeover: null, name: '', title: 'GUEST MIXES', raEvent: null })
    })

    it('is called by its own name, or else the one its type gives it, from its collective for a takeover', async () => {
      const app = await buildApp()
      const title = async (changes: object) => (await createSession(app, { start: null, ...changes })).json().session.title
      expect(await title({ name: '' })).toBe('LES ONDES TAKEOVER')
      expect(await title({ name: 'VKT TAKEOVER' })).toBe('VKT TAKEOVER')
      expect(await title({ type: 'live-performance', takeover: null, name: '' })).toBe('LIVE PERFORMANCE')
      expect(await title({ type: 'synth-meetup', takeover: null, name: '' })).toBe('SYNTH MEETUPS')
      expect(await title({ type: 'other', takeover: null, name: 'ATELIER DE DJing POUR FEMMES & OPEN DECKS' })).toBe('ATELIER DE DJing POUR FEMMES & OPEN DECKS')
      expect(store.create).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'other', takeoverId: null, name: 'ATELIER DE DJing POUR FEMMES & OPEN DECKS' }), [])
    })

    it('ends a session after the minutes that actually pass, whatever the clocks say', async () => {
      const app = await buildApp()
      // From midnight, the night the clocks go back an hour: 4 hours later, they say 3:00.
      const response = await createSession(app, { start: '2026-11-01T00:00-04:00' })
      expect(response.json().session).toMatchObject({ start: '2026-11-01T00:00:00-04:00', end: '2026-11-01T03:00:00-05:00' })
    })

    it('refuses an invalid session, saying what is wrong, or a takeover that does not exist', async () => {
      const app = await buildApp()
      let response = await createSession(app, { durationMinutes: 0 })
      expect(response.statusCode).toBe(400)
      expect(response.json()).toEqual({ ok: false, error: 'The duration must be a whole number of minutes, from 1 to 525949920' })
      response = await createSession(app, { takeover: 'artist-1' })
      expect(response.statusCode).toBe(400)
      expect(response.json()).toEqual({ ok: false, error: 'No such collective' })
      for (const [changes, error] of [
        [{ type: 'takeovers' }, 'The type must be one of guest-mixes, live-performance, takeover, synth-meetup, other'],
        [{ takeover: null }, 'A takeover has a collective'],
        [{ type: 'guest-mixes' }, 'Only a takeover has a collective'],
        [{ type: 'other', takeover: null, name: '' }, 'A session of type other has a name'],
      ] as const) {
        response = await createSession(app, changes)
        expect(response.statusCode, JSON.stringify(changes)).toBe(400)
        expect(response.json()).toEqual({ ok: false, error })
      }
      expect(rows).toEqual([])
    })

    it('responds 409 when the session would overlap another one, with that one', async () => {
      const app = await buildApp()
      const other = (await createSession(app)).json().session
      vi.mocked(store.create).mockRejectedValueOnce(new Conflict('Another session overlaps this one', rows[0]))
      let response = await createSession(app)

      expect(response.statusCode).toBe(409)
      expect(response.json()).toEqual({ ok: false, error: 'Another session overlaps this one', session: other, set: null })

      // Unless it can't be found anymore, which only something outside the server could cause.
      vi.mocked(store.create).mockRejectedValueOnce(new Conflict('Another session overlaps this one', null))
      response = await createSession(app)
      expect(response.json()).toEqual({ ok: false, error: 'Another session overlaps this one', session: null, set: null })
    })
  })

  describe('POST /api/admin/sessions, with sets', () => {
    // The session, with `sets`.
    const withSets = (sets: unknown, changes: object = {}) => ({ ...session(changes), sets })

    it('adds the session with its sets, in order, as planned, their tracks resolved through SoundCloud, and returns it', async () => {
      const app = await buildApp()
      resolveTrack.mockImplementation(async (link) => (link.endsWith('/b') ? '2' : '1'))
      const sets = [
        set({ performers: [{ id: 'artist-3' }], durationMinutes: null, soundcloudTrack: 'https://soundcloud.com/parkingdotradio/a' }),
        set({ soundcloudTrack: 'https://soundcloud.com/parkingdotradio/b', youtubeVideo: null }),
      ]
      const response = await sendSession(app, withSets(sets))

      expect(response.statusCode).toBe(200)
      const added = response.json().session
      expect(added.sets.map(({ performers, status, createdBy }: { performers: unknown; status: string; createdBy: string }) => ({ performers, status, createdBy }))).toEqual([
        { performers: [{ id: 'artist-3', name: 'Cyan' }], status: 'planned', createdBy: 'admin@example.com' },
        { performers: [{ id: 'artist-1', name: 'Ana' }, { id: 'artist-2', name: 'Brume' }], status: 'planned', createdBy: 'admin@example.com' },
      ])
      expect(added.sets[1]).toMatchObject({ durationMinutes: 60, soundcloudTrack: { id: '2', url: 'https://soundcloud.com/parkingdotradio/b' }, youtubeVideo: null })
      expect(resolveTrack.mock.calls).toEqual([['https://soundcloud.com/parkingdotradio/a'], ['https://soundcloud.com/parkingdotradio/b']])
      expect(store.create).toHaveBeenCalledWith(expect.objectContaining({ createdBy: 'admin@example.com' }), [
        expect.objectContaining({ durationMinutes: null, soundcloudTrackId: '1', youtubeVideoId: 'dQw4w9WgXcQ', createdBy: 'admin@example.com' }),
        expect.objectContaining({ durationMinutes: 60, soundcloudTrackId: '2', soundcloudTrackUrl: 'https://soundcloud.com/parkingdotradio/b', youtubeVideoId: null }),
      ])
    })

    it('adds the session without sets when they are left out, or none, and refuses sets that are not a list', async () => {
      const app = await buildApp()
      expect((await sendSession(app, withSets([]))).json().session.sets).toEqual([])
      expect(store.create).toHaveBeenLastCalledWith(expect.anything(), [])
      for (const sets of [null, {}, 'set']) {
        const response = await sendSession(app, withSets(sets, { start: null }))
        expect(response.statusCode).toBe(400)
        // Not about one of the sets.
        expect(response.json()).toEqual({ ok: false, error: 'The sets must be a list of sets' })
      }
    })

    it('refuses an invalid set, saying which, before asking SoundCloud or storing the flyer, and without a set for the session itself', async () => {
      const app = await buildApp()
      const invalid = [
        [set({ durationMinutes: 0 }), 'The duration must be a whole number of minutes, from 1 to 525949920, or null'],
        [set({ offsetMinutes: 0 }), 'Unknown field: `offsetMinutes`'],
        [set({ performers: [] }), 'A set has at least one performer'],
        [{ ...set(), title: 'X' }, 'Unknown field: `title`'],
        [set({ otherPerformanceType: 'a\0b' }), "Text can't contain the NUL character"],
        ['set', 'A set must be an object with its fields'],
      ] as const
      for (const [sent, error] of invalid) {
        const response = await sendSession(app, withSets([set(), sent]), { flyer: PNG })
        expect(response.statusCode).toBe(400)
        expect(response.json()).toEqual({ ok: false, error, setIndex: 1 })
      }
      const response = await sendSession(app, withSets([set()], { durationMinutes: 0 }))
      expect(response.json()).toEqual({ ok: false, error: 'The duration must be a whole number of minutes, from 1 to 525949920' })
      expect(resolveTrack).not.toHaveBeenCalled()
      expect(photos.store).not.toHaveBeenCalled()
      expect(store.create).not.toHaveBeenCalled()
    })

    it('refuses a private link, in a new set, a changed one, or one added with its session, without asking SoundCloud, nor quoting or logging it', async () => {
      const logs: string[] = []
      const app = await buildApp(logs)
      await sessionWithSet(app)
      resolveTrack.mockClear()
      const soundcloudTrack = 'https://m.soundcloud.com/parkingdotradio/3tons/s-SeCrEt?si=abc'
      const error = 'Only public SoundCloud tracks are supported, and this link is private'
      const added = await addSet(app, 'session-1', { soundcloudTrack })
      const changed = await send(app, 'PATCH', '/api/admin/sets/set-2', { soundcloudTrack })
      const withSession = await sendSession(app, withSets([set({ soundcloudTrack })]))
      expect([added, changed, withSession].map((response) => [response.statusCode, response.json()])).toEqual([
        [400, { ok: false, error }],
        [400, { ok: false, error }],
        [400, { ok: false, error, setIndex: 0 }],
      ])
      expect(resolveTrack).not.toHaveBeenCalled()
      expect(logs.join('')).toContain(error)
      expect(logs.join('')).not.toContain('SeCrEt')
    })

    it("says which set's track SoundCloud refuses, can't resolve, or can't be asked for, before storing the flyer", async () => {
      const logs: string[] = []
      const app = await buildApp(logs)
      const sets = [set(), set({ soundcloudTrack: 'https://soundcloud.com/someone/else' }), set()]
      let response = await sendSession(app, withSets(sets), { flyer: PNG })
      expect(response.statusCode).toBe(400)
      expect(response.json()).toEqual({ ok: false, error: 'SoundCloud shows no track at this link', setIndex: 1 })
      // Not the sets after it.
      expect(resolveTrack).toHaveBeenCalledTimes(2)

      resolveTrack.mockRejectedValue(new NoSoundCloudCredentials())
      response = await sendSession(app, withSets([set({ soundcloudTrack: null }), set()]), { flyer: PNG })
      expect(response.statusCode).toBe(409)
      expect(response.json()).toEqual({ ok: false, error: 'The credentials of the SoundCloud app have not been entered yet', session: null, set: null, setIndex: 1 })

      resolveTrack.mockRejectedValue(new SoundCloudUnreachable('https://api.soundcloud.com/resolve', new TypeError('fetch failed')))
      response = await sendSession(app, withSets([set()]), { flyer: PNG })
      expect(response.statusCode).toBe(503)
      expect(response.json()).toEqual({ ok: false, error: 'The track cannot be resolved through SoundCloud: fetch failed', setIndex: 0 })
      expect(logs.join('')).toContain('Failed to resolve a track through SoundCloud')

      expect(photos.store).not.toHaveBeenCalled()
      expect(store.create).not.toHaveBeenCalled()
    })

    it('says which set the store refuses, and what is in the way, another set of the request or of another session, deleting the flyer', async () => {
      const app = await buildApp()
      const { session: other } = (await sessionWithSet(app)).json()
      vi.clearAllMocks()
      const refuse = (error: NoSuchReference | Conflict, setIndex: number) => {
        error.setIndex = setIndex
        vi.mocked(store.create).mockRejectedValueOnce(error)
      }

      refuse(new NoSuchReference('No such artist'), 1)
      let response = await sendSession(app, withSets([set(), set()], { start: null }), { flyer: PNG })
      expect(response.statusCode).toBe(400)
      expect(response.json()).toEqual({ ok: false, error: 'No such artist', setIndex: 1 })

      refuse(new Conflict("This YouTube video is another set's", rows[0], rows[0].sets[0]), 0)
      response = await sendSession(app, withSets([set()], { start: null }), { flyer: PNG })
      expect(response.statusCode).toBe(409)
      expect(response.json()).toEqual({ ok: false, error: "This YouTube video is another set's", session: other, set: other.sets[0], setIndex: 0 })

      refuse(new Conflict("This SoundCloud track is another set's", null, null, 0), 2)
      response = await sendSession(app, withSets([set(), set(), set()], { start: null }), { flyer: PNG })
      expect(response.statusCode).toBe(409)
      expect(response.json()).toEqual({ ok: false, error: "This SoundCloud track is another set's", session: null, set: null, setIndex: 2, otherSetIndex: 0 })

      // About the session itself.
      vi.mocked(store.create).mockRejectedValueOnce(new Conflict('Another session overlaps this one', rows[0]))
      response = await sendSession(app, withSets([set()]), { flyer: PNG })
      expect(response.json()).toEqual({ ok: false, error: 'Another session overlaps this one', session: other, set: null })

      expect(photos.store).toHaveBeenCalledTimes(4)
      expect(photos.deleteUnused).toHaveBeenCalledTimes(4)
      expect(rows).toHaveLength(1)
    })

    it('are not taken by PATCH, which only changes the session', async () => {
      const app = await buildApp()
      await createSession(app)
      const response = await send(app, 'PATCH', '/api/admin/sessions/session-1', withSets([]))
      expect(response.statusCode).toBe(400)
      expect(response.json()).toEqual({ ok: false, error: 'Unknown field: `sets`' })
    })
  })

  describe('applications', () => {
    it('saves the application a session comes from, and those a set comes from, and returns them with when they were received', async () => {
      const app = await buildApp()
      const added = await createSession(app, { application: ' Application-1 ' })
      expect(added.json().session.application).toEqual({ id: 'application-1', receivedAt: '2026-10-01T12:00:00-04:00' })
      expect(store.create).toHaveBeenLastCalledWith(expect.objectContaining({ applicationId: 'application-1' }), [])
      // An id that's there more than once, whatever its case, counts once.
      const set = await addSet(app, 'session-1', { applications: ['Application-2', 'application-2', 'application-3'] })
      expect(set.json().session.sets[0].applications).toEqual([
        { id: 'application-2', receivedAt: '2026-10-01T12:00:00-04:00', artistId: 'artist-1' },
        { id: 'application-3', receivedAt: '2026-10-01T12:00:00-04:00', artistId: 'artist-1' },
      ])
      expect(store.addSet).toHaveBeenLastCalledWith('session-1', expect.objectContaining({ applicationIds: ['application-2', 'application-3'] }), null)
    })

    it('takes them from a session with null, or a blank string, or from a set with an empty list, and leaves them as they are when a change does not send them', async () => {
      const app = await buildApp()
      await createSession(app, { application: 'application-1' })
      await addSet(app, 'session-1', { applications: ['application-2'] })
      expect((await send(app, 'PATCH', '/api/admin/sessions/session-1', { name: '' })).json().session.application).toMatchObject({ id: 'application-1' })
      expect((await send(app, 'PATCH', '/api/admin/sets/set-2', { genres: [] })).json().session.sets[0].applications).toMatchObject([{ id: 'application-2' }])
      expect(store.updateSet).toHaveBeenLastCalledWith('set-2', expect.not.objectContaining({ applicationIds: expect.anything() }), null)
      expect((await send(app, 'PATCH', '/api/admin/sessions/session-1', { application: ' ' })).json().session.application).toBeNull()
      expect(store.update).toHaveBeenLastCalledWith('session-1', expect.objectContaining({ applicationId: null }), null)
      expect((await send(app, 'PATCH', '/api/admin/sets/set-2', { applications: [] })).json().session.sets[0].applications).toEqual([])
      expect(store.updateSet).toHaveBeenLastCalledWith('set-2', expect.objectContaining({ applicationIds: [] }), null)
    })

    it("needs a session's, or null, and a set's, as a list, to add them, and refuses anything else in a change", async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      const sessionError = { ok: false, error: "The application must be an application's id, or null" }
      const setError = { ok: false, error: "The applications must be a list of applications' ids" }
      for (const [response, error] of [
        [await sendSession(app, { ...session(), application: undefined }), sessionError],
        [await send(app, 'PATCH', '/api/admin/sessions/session-1', { application: 42 }), sessionError],
        [await send(app, 'POST', '/api/admin/sessions/session-1/sets', { ...set(), applications: undefined }), setError],
        [await send(app, 'POST', '/api/admin/sessions/session-1/sets', { ...set(), applications: null }), setError],
        [await send(app, 'PATCH', '/api/admin/sets/set-2', { applications: 'application-1' }), setError],
        [await send(app, 'PATCH', '/api/admin/sets/set-2', { applications: [42] }), setError],
        // A set has applications, not an application.
        [await send(app, 'PATCH', '/api/admin/sets/set-2', { application: 'application-1' }), { ok: false, error: 'Unknown field: `application`' }],
      ] as const) {
        expect(response.statusCode).toBe(400)
        expect(response.json()).toEqual(error)
      }
      const notATakeover = await createSession(app, { type: 'guest-mixes', takeover: null, application: 'application-1' })
      expect(notATakeover.json()).toEqual({ ok: false, error: 'Only a takeover has an application' })
      expect(rows).toHaveLength(1)
    })

    it("explains why the store refuses an application that doesn't exist or doesn't go with the session or the set", async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      for (const [response, error] of [
        [await createSession(app, { application: 'nothing' }), 'No such application'],
        [await addSet(app, 'session-1', { applications: ['application-1', 'nothing'] }), 'No such application'],
      ] as const) {
        expect(response.statusCode).toBe(400)
        expect(response.json()).toEqual({ ok: false, error })
      }
      const sessionsApplication = "A session's application is that of the collective whose takeover it is"
      vi.mocked(store.update).mockRejectedValueOnce(new BrokenFields(sessionsApplication))
      const session = await send(app, 'PATCH', '/api/admin/sessions/session-1', { application: 'application-1' })
      expect(session.statusCode).toBe(400)
      expect(session.json()).toEqual({ ok: false, error: sessionsApplication })
      for (const error of ["Each of a set's applications is one of its performers'", 'A set has at most one application per performer']) {
        vi.mocked(store.updateSet).mockRejectedValueOnce(new BrokenFields(error))
        const set = await send(app, 'PATCH', '/api/admin/sets/set-2', { performers: [{ id: 'artist-3' }] })
        expect(set.statusCode).toBe(400)
        expect(set.json()).toEqual({ ok: false, error })
      }
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ application: null, updatedBy: null, sets: [{ applications: [], updatedBy: null }] })
    })
  })

  describe('assignees', () => {
    it('saves the assignees, team members, once each, and returns them with their email, until a change takes them', async () => {
      const app = await buildApp()
      const added = await createSession(app, { assignees: ['Admin-2', 'admin-1', 'ADMIN-2'] })
      expect(added.json().session.assignees).toEqual([
        { id: 'admin-1', email: 'admin-1@example.com' },
        { id: 'admin-2', email: 'admin-2@example.com' },
      ])
      expect(store.create).toHaveBeenLastCalledWith(expect.objectContaining({ assigneeIds: ['admin-2', 'admin-1'] }), [])
      // A change without them leaves them.
      expect((await send(app, 'PATCH', '/api/admin/sessions/session-1', { name: '' })).json().session.assignees).toHaveLength(2)
      expect(store.update).toHaveBeenLastCalledWith('session-1', expect.not.objectContaining({ assigneeIds: expect.anything() }), null)
      const changed = await send(app, 'PATCH', '/api/admin/sessions/session-1', { assignees: ['admin-3'] })
      expect(changed.json().session).toMatchObject({ assignees: [{ id: 'admin-3', email: 'admin-3@example.com' }], updatedBy: 'admin@example.com' })
      expect(store.update).toHaveBeenLastCalledWith('session-1', expect.objectContaining({ assigneeIds: ['admin-3'], updatedBy: 'admin@example.com' }), null)
      expect((await send(app, 'PATCH', '/api/admin/sessions/session-1', { assignees: [] })).json().session.assignees).toEqual([])
    })

    it("needs them to add a session, and refuses anything but a list of ids, the field of a single one, or a team member who doesn't exist or hasn't accepted their invite", async () => {
      const app = await buildApp()
      await createSession(app)
      const notAList = "The assignees must be a list of team members' ids"
      for (const [response, error] of [
        [await sendSession(app, { ...session(), assignees: undefined }), notAList],
        [await createSession(app, { assignees: null }), notAList],
        [await send(app, 'PATCH', '/api/admin/sessions/session-1', { assignees: 42 }), notAList],
        [await send(app, 'PATCH', '/api/admin/sessions/session-1', { assignees: ['admin-1', 42] }), notAList],
        [await send(app, 'PATCH', '/api/admin/sessions/session-1', { assignee: 'admin-1' }), expect.stringMatching(/assignee/)],
        [await createSession(app, { assignees: ['admin-1', 'nobody'] }), 'No such team member'],
        [await send(app, 'PATCH', '/api/admin/sessions/session-1', { assignees: ['nobody'] }), 'No such team member'],
        [await createSession(app, { assignees: ['admin-invited'] }), 'The assignees must be team members who have accepted their invite'],
      ] as const) {
        expect(response.statusCode).toBe(400)
        expect(response.json()).toEqual({ ok: false, error })
      }
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ assignees: [], updatedBy: null })
    })
  })

  describe('descriptions', () => {
    it('keeps its own description, with its spaces and line breaks, but not \r, and trimmed', async () => {
      const app = await buildApp()
      const response = await createSession(app, { description: '  SPÉCIAL\r\n\r\nDeux  salles,\rtrois   DJs.\n ' })
      expect(response.statusCode).toBe(200)
      expect(response.json().session).toMatchObject({ description: 'SPÉCIAL\n\nDeux  salles,\ntrois   DJs.', effectiveDescription: 'SPÉCIAL\n\nDeux  salles,\ntrois   DJs.' })
    })

    it('is described by its own description, or else the one its type gives it', async () => {
      const app = await buildApp()
      const described = async (changes: object) => (await createSession(app, { start: null, takeover: null, ...changes })).json().session.effectiveDescription
      expect(await described({ type: 'guest-mixes' })).toBe('LIVE STREAMING FROM QUÉBEC CITY. SPACE OPEN TO PUBLIC')
      expect(await described({ type: 'live-performance' })).toBe('LIVE STREAMING FROM QUÉBEC CITY. SPACE OPEN TO PUBLIC')
      expect(await described({ type: 'takeover', takeover: 'collective-1' })).toBe('LIVE STREAMING FROM QUÉBEC CITY. SPACE OPEN TO PUBLIC')
      expect(await described({ type: 'synth-meetup' })).toMatch(/^SYNTH MEETUPS\n\nRencontres hebdomadaires/)
      expect(await described({ type: 'other', name: 'ATELIER' })).toBe('')
      expect(await described({ type: 'other', name: 'ATELIER', description: 'Un atelier.' })).toBe('Un atelier.')
      expect(await described({ type: 'synth-meetup', description: 'Spécial.' })).toBe('Spécial.')
      // The one its type gives it isn't its own.
      expect(rows.map((row) => row.description)).toEqual(['', '', '', '', '', 'Un atelier.', 'Spécial.'])
    })

    it('refuses a description that is too long, or not text', async () => {
      const app = await buildApp()
      expect((await createSession(app, { description: `${'a'.repeat(5000)}\n\n` })).statusCode).toBe(200)
      for (const description of ['a'.repeat(5001), null, undefined]) {
        const response = await createSession(app, { description })
        expect(response.statusCode).toBe(400)
        expect(response.json()).toEqual({ ok: false, error: 'The description must be text, up to 5000 characters' })
      }
    })
  })

  describe('flyers', () => {
    const get = async (app: App, url: string, headers: Record<string, string> = {}) =>
      app.inject({ method: 'GET', url, headers, cookies: await sessionCookies() })
    const putFlyer = async (app: App, id: string, parts: Parameters<typeof multipartBody>[0]) =>
      app.inject({ method: 'PUT', url: `/api/admin/sessions/${id}/flyer`, ...multipartBody(parts), cookies: await sessionCookies() })

    it('adds the session with its flyer, whose type is told from its contents, and serves it', async () => {
      const app = await buildApp()
      const response = await createSession(app, {}, { flyer: PNG })
      expect(response.statusCode).toBe(200)
      expect(response.json().session.hasFlyer).toBe(true)
      expect(photos.store).toHaveBeenCalledWith({ body: PNG, type: 'image/png', sizes: expect.any(Map) }, 'sessions')
      expect(stored.has(sizeKey('sessions/flyer-1.png', 320))).toBe(true)
      expect(stored.has(sizeKey('sessions/flyer-1.png', 1280))).toBe(true)
      expect(rows[0]).toMatchObject({ flyerKey: 'sessions/flyer-1.png', flyerType: 'image/png' })

      const served = await get(app, '/api/admin/sessions/session-1/flyer')
      expect(served.statusCode).toBe(200)
      expect(served.rawPayload).toEqual(PNG)
      expect(served.headers).toMatchObject({ 'content-type': 'image/png', 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-cache' })

      const kept = await get(app, '/api/admin/sessions/session-1/flyer', { 'if-none-match': served.headers.etag as string })
      expect(kept.statusCode).toBe(304)
    })

    it('serves the sizes of the flyer, with `width`', async () => {
      const app = await buildApp()
      await createSession(app, {}, { flyer: PNG })
      const served = await get(app, '/api/admin/sessions/session-1/flyer?width=320')
      expect(served.statusCode).toBe(200)
      expect(served.rawPayload).toEqual(photos.size('sessions/flyer-1.png', 320))
      expect(served.headers).toMatchObject({ 'content-type': 'image/webp', 'cache-control': 'private, no-cache' })
      expect((await get(app, '/api/admin/sessions/session-1/flyer?width=2')).json()).toEqual({ ok: false, error: '`width` must be 320 or 1280.' })
    })

    it('adds the session without a flyer when its part is empty', async () => {
      const app = await buildApp()
      const response = await createSession(app, {}, { flyer: Buffer.alloc(0) })
      expect(response.json().session.hasFlyer).toBe(false)
      expect(photos.store).not.toHaveBeenCalled()
    })

    it('refuses a flyer that is not a JPEG, PNG or WebP image, or too large, and a malformed request, saving nothing', async () => {
      const app = await buildApp()
      let response = await createSession(app, {}, { flyer: Buffer.from('%PDF-1.7') })
      expect(response.statusCode).toBe(400)
      expect(response.json()).toEqual({ ok: false, error: 'The flyer must be a JPEG, PNG or WebP image' })
      response = await createSession(app, {}, { flyer: Buffer.concat([JPEG, Buffer.alloc(PHOTO_MAX_BYTES)]) })
      expect(response.statusCode).toBe(413)
      expect(response.json()).toEqual({ ok: false, error: 'The flyer is larger than 10 MB' })
      response = await createSession(app, {}, { flyer: UNREADABLE_JPEG })
      expect(response.statusCode).toBe(400)
      expect(response.json()).toEqual({ ok: false, error: "The flyer can't be read: it's damaged, or has more than 100 million pixels" })
      expect(photos.store).not.toHaveBeenCalled()
      expect((await createSession(app, {}, { flyer: Buffer.concat([JPEG, Buffer.alloc(PHOTO_MAX_BYTES - JPEG.length)]) })).statusCode).toBe(200)
      rows = []
      vi.clearAllMocks()

      const cookies = await sessionCookies()
      for (const sent of [
        sessionForm('{not json'),
        multipartBody({ flyer: JPEG }),
        { payload: JSON.stringify(session()), headers: { 'content-type': 'application/json' } },
      ]) {
        response = await app.inject({ method: 'POST', url: '/api/admin/sessions', ...sent, cookies })
        expect(response.statusCode).toBe(400)
        expect(response.json()).toEqual({ ok: false, error: 'Invalid request' })
      }
      expect(rows).toEqual([])
      expect(photos.store).not.toHaveBeenCalled()
    })

    it('ignores fields other than the session and its flyer, but refuses a second flyer', async () => {
      const app = await buildApp()
      const cookies = await sessionCookies()
      const { payload, headers } = multipartBody({ session: JSON.stringify(session()), submit: 'ajouter' })
      expect((await app.inject({ method: 'POST', url: '/api/admin/sessions', payload, headers, cookies })).statusCode).toBe(200)
      const twice = multipartBody([
        ['session', JSON.stringify(session({ start: null }))],
        ['flyer', JPEG],
        ['flyer', PNG],
      ])
      const response = await app.inject({ method: 'POST', url: '/api/admin/sessions', ...twice, cookies })
      expect(response.statusCode).toBe(400)
      expect(rows).toHaveLength(1)
    })

    it("keeps the session's flyer when its fields change", async () => {
      const app = await buildApp()
      await createSession(app, {}, { flyer: JPEG })
      for (const changes of [{ description: 'Nouveau.' }, session({ description: 'Nouveau.' })]) {
        const response = await send(app, 'PATCH', '/api/admin/sessions/session-1', changes)
        expect(response.json().session).toMatchObject({ hasFlyer: true, description: 'Nouveau.', updatedBy: 'admin@example.com' })
      }
      expect(rows[0].flyerKey).toBe('sessions/flyer-1.jpg')
      expect(photos.deleteUnused).not.toHaveBeenCalled()
    })

    it('deletes the new flyer when the session is not added', async () => {
      const app = await buildApp()
      vi.mocked(store.create).mockRejectedValueOnce(new NoSuchReference('No such collective'))
      const response = await createSession(app, {}, { flyer: PNG })
      expect(response.statusCode).toBe(400)
      expect(photos.deleteUnused.mock.calls).toEqual([['sessions/flyer-1.png']])
      expect(rows).toEqual([])
    })

    it('deletes the flyer with its session', async () => {
      const app = await buildApp()
      await createSession(app, {}, { flyer: JPEG })
      expect((await send(app, 'DELETE', '/api/admin/sessions/session-1')).statusCode).toBe(200)
      expect(photos.deleteUnused).toHaveBeenCalledExactlyOnceWith('sessions/flyer-1.jpg')
    })

    it('responds 404 for a session that does not exist, has no flyer, or whose flyer is missing', async () => {
      const app = await buildApp()
      expect((await get(app, '/api/admin/sessions/session-9/flyer')).json()).toEqual({ ok: false, error: 'No such session' })
      await createSession(app)
      let response = await get(app, '/api/admin/sessions/session-1/flyer')
      expect(response.statusCode).toBe(404)
      expect(response.json()).toEqual({ ok: false, error: 'This session has no flyer' })
      await putFlyer(app, 'session-1', { flyer: JPEG })
      stored.clear()
      response = await get(app, '/api/admin/sessions/session-1/flyer')
      expect(response.statusCode).toBe(404)
      expect(response.json()).toEqual({ ok: false, error: 'The flyer of this session is missing' })
      await putFlyer(app, 'session-1', { flyer: PNG })
      stored.delete(sizeKey(rows[0].flyerKey!, 1280))
      response = await get(app, '/api/admin/sessions/session-1/flyer?width=1280')
      expect(response.statusCode).toBe(404)
      expect(response.json()).toEqual({ ok: false, error: 'The flyer of this session has no size 1280 pixels wide' })
    })

    describe('PUT /api/admin/sessions/:id/flyer', () => {
      // What saving only a flyer changes of the session.
      const flyerChange = (key: string, type: string) => ({
        flyer: { key, type, keep: expect.any(Function) },
        updatedBy: 'admin@example.com',
        updatedAt: expect.any(Date),
      })

      it('gives a session a flyer, then replaces it, deleting the one it had, and changes nothing else', async () => {
        const app = await buildApp()
        await sessionWithSet(app)
        const before = (await send(app, 'GET', '/api/admin/sessions/session-1')).json().session
        vi.clearAllMocks()

        let response = await putFlyer(app, 'session-1', { flyer: JPEG })
        expect(response.statusCode).toBe(200)
        // Its flyer is part of the session, so who changed it, and when, are the session's.
        expect(response.json()).toEqual({ ok: true, session: { ...before, hasFlyer: true, updatedBy: 'admin@example.com', updatedAt: expect.any(String) } })
        expect(store.update).toHaveBeenCalledExactlyOnceWith('session-1', flyerChange('sessions/flyer-1.jpg', 'image/jpeg'), null)
        expect(photos.store).toHaveBeenCalledExactlyOnceWith({ body: JPEG, type: 'image/jpeg', sizes: expect.any(Map) }, 'sessions')
        expect(photos.deleteUnused).not.toHaveBeenCalled()
        const served = await get(app, '/api/admin/sessions/session-1/flyer')
        expect(served.headers['content-type']).toBe('image/jpeg')
        expect(served.rawPayload).toEqual(JPEG)

        response = await putFlyer(app, 'session-1', { flyer: PNG })
        expect(response.statusCode).toBe(200)
        expect(store.update).toHaveBeenLastCalledWith('session-1', flyerChange('sessions/flyer-2.png', 'image/png'), null)
        expect(photos.deleteUnused).toHaveBeenCalledExactlyOnceWith('sessions/flyer-1.jpg')
        expect(photos.photos()).toEqual(['sessions/flyer-2.png'])
        // The new flyer has another ETag, so a browser that has the one it replaced gets it.
        const replaced = await get(app, '/api/admin/sessions/session-1/flyer', { 'if-none-match': served.headers.etag as string })
        expect(replaced.statusCode).toBe(200)
        expect(replaced.headers['content-type']).toBe('image/png')
        expect(replaced.rawPayload).toEqual(PNG)
      })

      it('refuses a flyer that is not a JPEG, PNG or WebP image, or too large, no flyer, and a malformed request, storing and deleting nothing', async () => {
        const app = await buildApp()
        await createSession(app, {}, { flyer: JPEG })
        vi.clearAllMocks()
        const cookies = await sessionCookies()
        for (const [sent, status, error] of [
          [multipartBody({ flyer: Buffer.from('%PDF-1.7') }), 400, 'The flyer must be a JPEG, PNG or WebP image'],
          [multipartBody({ flyer: Buffer.concat([JPEG, Buffer.alloc(PHOTO_MAX_BYTES)]) }), 413, 'The flyer is larger than 10 MB'],
          [multipartBody({ flyer: UNREADABLE_JPEG }), 400, "The flyer can't be read: it's damaged, or has more than 100 million pixels"],
          [multipartBody({ submit: 'envoyer' }), 400, 'The request has no flyer'],
          [multipartBody({ flyer: Buffer.alloc(0) }), 400, 'The request has no flyer'],
          [multipartBody([['flyer', JPEG], ['flyer', PNG]]), 400, 'Invalid request'],
          [{ payload: JSON.stringify({ flyer: 'x' }), headers: { 'content-type': 'application/json' } }, 400, 'Invalid request'],
        ] as const) {
          const response = await app.inject({ method: 'PUT', url: '/api/admin/sessions/session-1/flyer', ...sent, cookies })
          expect(response.statusCode, error).toBe(status)
          expect(response.json()).toEqual({ ok: false, error })
        }
        expect(photos.store).not.toHaveBeenCalled()
        expect(photos.deleteUnused).not.toHaveBeenCalled()
        expect(store.update).not.toHaveBeenCalled()
        expect(photos.photos()).toEqual(['sessions/flyer-1.jpg'])
      })

      it("ignores other fields and files, even the session's fields", async () => {
        const app = await buildApp()
        await createSession(app)
        vi.clearAllMocks()
        const response = await putFlyer(app, 'session-1', {
          session: JSON.stringify(session({ description: 'Ignorée.' })),
          flyer: PNG,
          other: JPEG,
          submit: 'envoyer',
        })
        expect(response.statusCode).toBe(200)
        expect(response.json().session).toMatchObject({ description: '', hasFlyer: true })
        expect(store.update).toHaveBeenCalledExactlyOnceWith('session-1', flyerChange('sessions/flyer-1.png', 'image/png'), null)
      })

      it("deletes the new flyer, keeping the session's, when there's no such session, or the session isn't saved", async () => {
        const app = await buildApp()
        await createSession(app, {}, { flyer: JPEG })
        vi.clearAllMocks()
        const response = await putFlyer(app, 'session-9', { flyer: PNG })
        expect(response.statusCode).toBe(404)
        expect(response.json()).toEqual({ ok: false, error: 'No such session' })
        vi.mocked(store.update).mockRejectedValueOnce(new Error('The database is down'))
        expect((await putFlyer(app, 'session-1', { flyer: PNG })).statusCode).toBe(500)
        expect(photos.store).toHaveBeenCalledTimes(2)
        expect(photos.deleteUnused.mock.calls).toEqual([['sessions/flyer-2.png'], ['sessions/flyer-3.png']])
        expect(photos.photos()).toEqual(['sessions/flyer-1.jpg'])
      })

      it('deletes the new flyer when the store refuses the session', async () => {
        const app = await buildApp()
        await createSession(app)
        vi.mocked(store.update).mockRejectedValueOnce(new Conflict('Another session overlaps this one', null))
        await putFlyer(app, 'session-1', { flyer: PNG })
        expect(photos.deleteUnused.mock.calls).toEqual([['sessions/flyer-1.png']])
        expect(rows[0].flyerKey).toBeNull()
      })
    })

    describe('DELETE /api/admin/sessions/:id/flyer', () => {
      it('removes the flyer, deleting it, changes nothing else, and says who changed the session, even when it has none', async () => {
        const app = await buildApp()
        await sessionWithSet(app)
        await putFlyer(app, 'session-1', { flyer: JPEG })
        const before = (await send(app, 'GET', '/api/admin/sessions/session-1')).json().session
        const etag = (await get(app, '/api/admin/sessions/session-1/flyer')).headers.etag as string
        vi.clearAllMocks()
        rows[0].updatedBy = null

        let response = await send(app, 'DELETE', '/api/admin/sessions/session-1/flyer')
        expect(response.statusCode).toBe(200)
        expect(response.json()).toEqual({ ok: true, session: { ...before, hasFlyer: false, updatedBy: 'admin@example.com', updatedAt: expect.any(String) } })
        expect(store.update).toHaveBeenCalledExactlyOnceWith('session-1', { flyer: null, updatedBy: 'admin@example.com', updatedAt: expect.any(Date) }, null)
        expect(photos.deleteUnused).toHaveBeenCalledExactlyOnceWith('sessions/flyer-1.jpg')
        expect(stored.size).toBe(0)
        // A browser that has the flyer doesn't get it anymore.
        expect((await get(app, '/api/admin/sessions/session-1/flyer', { 'if-none-match': etag })).json()).toEqual({ ok: false, error: 'This session has no flyer' })

        rows[0].updatedBy = null
        response = await send(app, 'DELETE', '/api/admin/sessions/session-1/flyer')
        expect(response.json().session).toMatchObject({ hasFlyer: false, updatedBy: 'admin@example.com' })
        expect(photos.deleteUnused).toHaveBeenCalledTimes(1)
      })

      it("removes the flyer even when it can't be deleted, and responds 404 for a session that does not exist", async () => {
        const app = await buildApp()
        await createSession(app, {}, { flyer: JPEG })
        photos.deleteUnused.mockRejectedValueOnce(new Error('S3 is down'))
        expect((await send(app, 'DELETE', '/api/admin/sessions/session-1/flyer')).statusCode).toBe(200)
        expect(rows[0]).toMatchObject({ flyerKey: null, flyerType: null })
        const response = await send(app, 'DELETE', '/api/admin/sessions/session-9/flyer')
        expect(response.statusCode).toBe(404)
        expect(response.json()).toEqual({ ok: false, error: 'No such session' })
      })
    })
  })

  describe('GET /api/admin/sessions', () => {
    it("lists every session, or those with a set an artist played, or a collective's takeovers", async () => {
      const app = await buildApp()
      await sessionWithSet(app, { performers: [{ id: 'artist-1' }], soundcloudTrack: null })
      await createSession(app, { type: 'guest-mixes', takeover: null, start: null })

      const ids = async (query: string) => {
        const { total, sessions } = (await send(app, 'GET', `/api/admin/sessions${query}`)).json()
        expect(total).toBe(sessions.length)
        return sessions.map((row: { id: string }) => row.id)
      }
      expect(await ids('')).toEqual(['session-1', 'session-3'])
      expect(await ids('?artist=artist-1')).toEqual(['session-1'])
      expect((await send(app, 'GET', '/api/admin/sessions?artist=artist-1')).json().total).toBe(1)
      expect(await ids('?artist=artist-2')).toEqual([])
      expect(await ids('?takeover=collective-1')).toEqual(['session-1'])
      expect(store.list).toHaveBeenLastCalledWith({ takeover: 'collective-1' })
    })

    it('lists the sessions that start at or after `from` and before `to`, with an artist or a takeover too', async () => {
      const app = await buildApp()
      const from = new Date('2026-11-09T05:00:00Z')
      const to = new Date('2026-11-16T05:00:00Z')
      for (const [query, filter] of [
        ['from=2026-11-09T00:00-05:00&to=2026-11-16T00:00:00-05:00', { from, to }],
        ['from=2026-11-09T00:00:00.000-05:00', { from }],
        ['to=2026-11-16T00:00-05:00', { to }],
        ['artist=artist-1&from=2026-11-09T00:00-05:00', { artist: 'artist-1', from }],
        ['takeover=collective-1&to=2026-11-16T00:00:00-05:00', { takeover: 'collective-1', to }],
        // The hour before 2:00 happens twice the night the clocks go back, told apart by its offset.
        ['from=2026-11-01T01:30-04:00&to=2026-11-01T01:30-05:00', { from: new Date('2026-11-01T05:30:00Z'), to: new Date('2026-11-01T06:30:00Z') }],
      ] as const) {
        const response = await send(app, 'GET', `/api/admin/sessions?${query}`)
        expect(response.statusCode, query).toBe(200)
        expect(store.list, query).toHaveBeenLastCalledWith(filter)
      }
    })

    it('refuses bounds that are not instants from 2000 to 2999, or given more than once, or `from` not before `to`', async () => {
      const app = await buildApp()
      const offsets = '-05:00, or -04:00 from the second Sunday of March at 2:00 to the first Sunday of November at 2:00'
      const notFrom = `\`from\` must be a single date and time in Québec time, with the offset from UTC in effect then (${offsets}), except a time the clocks skip in spring, e.g. "2026-11-09T00:00-05:00", from the year 2000 to 2999`
      const notTo = `\`to\` must be a single date and time in Québec time, with the offset from UTC in effect then (${offsets}), except a time the clocks skip in spring, e.g. "2026-11-16T00:00-05:00", from the year 2000 to 2999`
      for (const [query, error] of [
        ['from=next-week', notFrom],
        ['from=2026-11-09', notFrom],
        ['from=2026-11-09T00:00', notFrom],
        ['from=2026-02-30T00:00-05:00', notFrom],
        ['from=', notFrom],
        ['from=1999-12-31T18:59-05:00', notFrom],
        ['from=2026-11-09T00:00-05:00&from=2026-11-10T00:00-05:00', notFrom],
        // Other offsets than Québec's then.
        ['from=2026-11-09T05:00Z', notFrom],
        ['from=2026-11-09T05:00%2B00:00', notFrom],
        ['from=2026-11-09T06:00%2B01:00', notFrom],
        ['from=2026-11-09T01:00-04:00', notFrom],
        // Clocks skip from 2:00 to 3:00 that night.
        ['from=2027-03-14T02:30-05:00', notFrom],
        ['to=2027-03-14T02:30-04:00', notTo],
        ['to=2999-12-31T19:00-05:00', notTo],
        ['from=2026-11-09T00:00-05:00&to=2026-11-09T00:00-05:00', '`from` must be before `to`'],
        ['from=2026-11-01T01:30-05:00&to=2026-11-01T01:30-04:00', '`from` must be before `to`'],
      ]) {
        const response = await send(app, 'GET', `/api/admin/sessions?${query}`)
        expect(response.statusCode, query).toBe(400)
        expect(response.json(), query).toEqual({ ok: false, error })
      }
      expect(store.list).not.toHaveBeenCalled()
    })

    it('refuses an artist or a takeover given more than once, or both', async () => {
      const app = await buildApp()
      for (const [query, error] of [
        ['artist=a&artist=b', 'The artist must be a single id'],
        ['takeover=a&takeover=b', 'The takeover must be a single id'],
        ['artist=a&takeover=b', 'Only one of artist and takeover can be given'],
      ]) {
        const response = await send(app, 'GET', `/api/admin/sessions?${query}`)
        expect(response.statusCode).toBe(400)
        expect(response.json()).toEqual({ ok: false, error })
      }
    })
  })

  describe('GET /api/admin/sessions/:id', () => {
    it('returns the session, with its sets, or 404', async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      const found = (await send(app, 'GET', '/api/admin/sessions/session-1')).json().session
      expect(found.id).toBe('session-1')
      expect(found.sets.map((row: { id: string }) => row.id)).toEqual(['set-2'])
      const response = await send(app, 'GET', '/api/admin/sessions/session-9')
      expect(response.statusCode).toBe(404)
      expect(response.json()).toEqual({ ok: false, error: 'No such session' })
    })
  })

  describe('GET /api/admin/sets', () => {
    it('lists the sets, each with a few of its session\'s fields, for every role', async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      await createSession(app, { type: 'guest-mixes', takeover: null, start: null })
      await addSet(app, 'session-3', { soundcloudTrack: null })
      for (const cookies of [await sessionCookies(), await sessionCookies(RESIDENT)]) {
        const response = await app.inject({ method: 'GET', url: '/api/admin/sets', cookies })
        expect(response.statusCode).toBe(200)
        const { ok, total, sets } = response.json()
        expect({ ok, total, ids: sets.map((row: { id: string }) => row.id) }).toEqual({ ok: true, total: 2, ids: ['set-2', 'set-4'] })
        expect(sets[0]).toMatchObject({ performers: [{ id: 'artist-1', name: 'Ana' }, { id: 'artist-2', name: 'Brume' }], status: 'planned', applications: [], createdBy: 'admin@example.com' })
        expect(sets[0].session).toEqual({
          id: 'session-1',
          title: 'HAUTE RIVE TAKEOVER',
          start: '2026-11-14T21:00:00-05:00',
          status: 'planned',
          announced: false,
          takeover: { id: 'collective-1', name: 'Les Ondes' },
          assignees: [],
        })
        expect(sets[1].session).toMatchObject({ id: 'session-3', start: null, takeover: null })
      }
    })

    it('gives the store the filters, genres, statuses and booleans as such, with a time range', async () => {
      const app = await buildApp()
      const from = new Date('2026-11-09T05:00:00Z')
      for (const [query, filter] of [
        ['', {}],
        ['artist=artist-1&takeover=collective-1', { artist: 'artist-1', takeover: 'collective-1' }],
        ['genre=techno', { genres: ['techno'] }],
        ['genre=techno&genre=house', { genres: ['techno', 'house'] }],
        ['status=done', { statuses: ['done'] }],
        ['status=done&status=cancelled', { statuses: ['done', 'cancelled'] }],
        ['recorded=true', { recorded: true }],
        ['recorded=false&from=2026-11-09T00:00-05:00', { recorded: false, from }],
        ['staffPick=true', { staffPick: true }],
        ['staffPick=false&recorded=true', { staffPick: false, recorded: true }],
        ['unlisted=true', { unlisted: true }],
        ['unlisted=false&staffPick=true', { unlisted: false, staffPick: true }],
        // Only the public list takes it.
        ['cancelled=true', {}],
      ] as const) {
        const response = await send(app, 'GET', `/api/admin/sets?${query}`)
        expect(response.statusCode, query).toBe(200)
        expect(store.listSets, query).toHaveBeenLastCalledWith(filter)
      }
    })

    it('refuses filters given more than once, or that are not among their values, and bad time ranges', async () => {
      const app = await buildApp()
      for (const [query, error] of [
        ['artist=a&artist=b', 'The artist must be a single id'],
        ['takeover=a&takeover=b', 'The takeover must be a single id'],
        ['genre=nope', '`genre` must be an id of artists\' genres, e.g. "techno"'],
        ['genre=techno&genre=nope', '`genre` must be an id of artists\' genres, e.g. "techno"'],
        ['status=maybe', 'The status must be one of planned, done, cancelled'],
        ['recorded=yes', '`recorded` must be true or false'],
        ['recorded=true&recorded=false', '`recorded` must be true or false'],
        ['staffPick=1', '`staffPick` must be true or false'],
        ['staffPick=true&staffPick=true', '`staffPick` must be true or false'],
        ['unlisted=1', '`unlisted` must be true or false'],
        ['unlisted=true&unlisted=true', '`unlisted` must be true or false'],
        ['from=2026-11-09T00:00-05:00&to=2026-11-09T00:00-05:00', '`from` must be before `to`'],
      ]) {
        const response = await send(app, 'GET', `/api/admin/sets?${query}`)
        expect(response.statusCode, query).toBe(400)
        expect(response.json(), query).toEqual({ ok: false, error })
      }
      expect(store.listSets).not.toHaveBeenCalled()
    })
  })

  describe('GET /api/admin/sets/:id', () => {
    it('returns the set, with a few of its session\'s fields, or 404', async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      const found = (await send(app, 'GET', '/api/admin/sets/set-2')).json().set
      expect(found).toMatchObject({ id: 'set-2', youtubeVideoOffsetMs: 0, session: { id: 'session-1', announced: false } })
      const response = await send(app, 'GET', '/api/admin/sets/set-9')
      expect(response.statusCode).toBe(404)
      expect(response.json()).toEqual({ ok: false, error: 'No such set' })
    })
  })

  describe('PUT /api/admin/sets/:id/position', () => {
    it('moves the set to its place among its session\'s sets, from 0, and returns the session', async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      await addSet(app, 'session-1', { soundcloudTrack: null, youtubeVideo: null })
      await addSet(app, 'session-1', { soundcloudTrack: null, youtubeVideo: null })
      const ids = async (response: Awaited<ReturnType<typeof send>>) => response.json().session.sets.map(({ id }: { id: string }) => id)
      let response = await send(app, 'PUT', '/api/admin/sets/set-4/position', { position: 0 })
      expect(response.statusCode).toBe(200)
      expect(await ids(response)).toEqual(['set-4', 'set-2', 'set-3'])
      expect(store.moveSet).toHaveBeenLastCalledWith('set-4', 0, null)
      // Past the last, which the store takes care of.
      response = await send(app, 'PUT', '/api/admin/sets/set-4/position', { position: Number.MAX_SAFE_INTEGER })
      expect(response.statusCode).toBe(200)
      expect(store.moveSet).toHaveBeenLastCalledWith('set-4', Number.MAX_SAFE_INTEGER, null)
      expect(await ids(response)).toEqual(['set-2', 'set-3', 'set-4'])
    })

    it('refuses a position that is not a whole number from 0, or other fields', async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      for (const body of [{ position: -1 }, { position: 1.5 }, { position: 1e20 }, { position: '1' }, { position: null }, {}, { position: 0, id: 'set-2' }]) {
        const response = await send(app, 'PUT', '/api/admin/sets/set-2/position', body)
        expect(response.statusCode, JSON.stringify(body)).toBe(400)
      }
      const response = await app.inject({ method: 'PUT', url: '/api/admin/sets/set-2/position', cookies: await sessionCookies() })
      expect(response.statusCode).toBe(400)
      expect(store.moveSet).not.toHaveBeenCalled()
    })

    it('responds 404 when there is no such set', async () => {
      const app = await buildApp()
      for (const id of ['set-9', 'not-a-uuid']) {
        const response = await send(app, 'PUT', `/api/admin/sets/${id}/position`, { position: 0 })
        expect(response.statusCode).toBe(404)
        expect(response.json()).toEqual({ ok: false, error: 'No such set' })
      }
    })
  })

  describe('PUT /api/admin/sets/:id/session', () => {
    it('moves the set to another session, after its sets, as a change to the set, and returns both sessions', async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      await addSet(app, 'session-1', { soundcloudTrack: null, youtubeVideo: null })
      await createSession(app, { start: '2026-11-21T21:00-05:00' })
      await addSet(app, 'session-4', { soundcloudTrack: null, youtubeVideo: null })
      const response = await send(app, 'PUT', '/api/admin/sets/set-2/session', { session: 'session-4' })
      expect(response.statusCode).toBe(200)
      const { session, previousSession } = response.json()
      expect(session.id).toBe('session-4')
      expect(session.sets.map(({ id }: { id: string }) => id)).toEqual(['set-5', 'set-2'])
      expect(session.sets[1]).toMatchObject({ updatedBy: 'admin@example.com', status: 'planned' })
      expect(previousSession.id).toBe('session-1')
      expect(previousSession.sets.map(({ id }: { id: string }) => id)).toEqual(['set-3'])
      expect(store.moveSetToSession).toHaveBeenLastCalledWith('set-2', 'session-4', { updatedBy: 'admin@example.com', updatedAt: expect.any(Date) }, null)
    })

    it("takes the session's id in any case", async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      await send(app, 'PUT', '/api/admin/sets/set-2/session', { session: 'SESSION-1' })
      expect(store.moveSetToSession).toHaveBeenLastCalledWith('set-2', 'session-1', expect.anything(), null)
    })

    it('refuses a session that is not a string, or other fields', async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      for (const body of [{ session: 1 }, { session: null }, {}, { session: 'session-1', position: 0 }, []]) {
        const response = await send(app, 'PUT', '/api/admin/sets/set-2/session', body)
        expect(response.statusCode, JSON.stringify(body)).toBe(400)
      }
      const response = await app.inject({ method: 'PUT', url: '/api/admin/sets/set-2/session', cookies: await sessionCookies() })
      expect(response.statusCode).toBe(400)
      expect(store.moveSetToSession).not.toHaveBeenCalled()
    })

    it('responds 400 when there is no such session, and 404 when there is no such set', async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      let response = await send(app, 'PUT', '/api/admin/sets/set-2/session', { session: 'session-9' })
      expect(response.statusCode).toBe(400)
      expect(response.json()).toEqual({ ok: false, error: 'No such session' })
      response = await send(app, 'PUT', '/api/admin/sets/set-9/session', { session: 'session-1' })
      expect(response.statusCode).toBe(404)
      expect(response.json()).toEqual({ ok: false, error: 'No such set' })
      // The set is checked before the session.
      response = await send(app, 'PUT', '/api/admin/sets/set-9/session', { session: 'session-9' })
      expect(response.statusCode).toBe(404)
      expect(response.json()).toEqual({ ok: false, error: 'No such set' })
    })

    it('responds 409 with the cancelled session in the way', async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      await createSession(app, { start: '2026-11-21T21:00-05:00' })
      vi.mocked(store.moveSetToSession).mockRejectedValueOnce(new Conflict('This session is cancelled', rows[1]))
      const response = await send(app, 'PUT', '/api/admin/sets/set-2/session', { session: 'session-3' })
      expect(response.statusCode).toBe(409)
      expect(response.json()).toMatchObject({ ok: false, error: 'This session is cancelled', session: { id: 'session-3' }, set: null })
    })
  })

  describe('PATCH /api/admin/sessions/:id', () => {
    it('changes only the fields it is sent, keeps its flyer and its sets, and says who changed it', async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      rows[0].flyerKey = 'sessions/flyer.png'
      rows[0].flyerType = 'image/png'
      const response = await send(app, 'PATCH', '/api/admin/sessions/session-1', { start: '2026-11-21T20:00-05:00', raEvent: null })

      expect(response.statusCode).toBe(200)
      expect(response.json().session).toMatchObject({
        start: '2026-11-21T20:00:00-05:00',
        durationMinutes: 240,
        type: 'takeover',
        takeover: { id: 'collective-1' },
        name: 'HAUTE RIVE TAKEOVER',
        raEvent: null,
        hasFlyer: true,
        updatedBy: 'admin@example.com',
        sets: [{ id: 'set-2', durationMinutes: 60, updatedBy: null }],
      })
      expect(store.update).toHaveBeenLastCalledWith('session-1', {
        startAt: new Date('2026-11-22T01:00:00Z'),
        raEventId: null,
        updatedBy: 'admin@example.com',
        updatedAt: expect.any(Date),
      }, null)
    })

    it("changes every field, as the admin pages' form sends them, but not its status or its sets, which can then add up to more than it", async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      await send(app, 'PUT', '/api/admin/sessions/session-1/status', { status: 'done' })
      const response = await send(app, 'PATCH', '/api/admin/sessions/session-1', session({ start: '2026-11-21T20:00-05:00', durationMinutes: 59, type: 'live-performance', takeover: null, name: '' }))

      expect(response.statusCode).toBe(200)
      expect(response.json().session).toMatchObject({
        start: '2026-11-21T20:00:00-05:00',
        end: '2026-11-21T20:59:00-05:00',
        type: 'live-performance',
        takeover: null,
        name: '',
        title: 'LIVE PERFORMANCE',
        status: 'done',
        updatedBy: 'admin@example.com',
        updatedAt: expect.any(String),
        sets: [{ id: 'set-2', durationMinutes: 60, updatedBy: null }],
      })
    })

    it('explains what is wrong with what it is sent, and with the session it would make, without changing it', async () => {
      const app = await buildApp()
      await createSession(app)
      const invalid = [
        [{ durationMinutes: 0 }, 'The duration must be a whole number of minutes, from 1 to 525949920'],
        [{ title: 'X' }, 'Unknown field: `title`'],
        [{ removeFlyer: true }, 'Unknown field: `removeFlyer`'],
        [{}, 'There must be at least one field to change'],
        [[], 'The changes must be an object with the fields to change'],
      ] as const
      for (const [changes, error] of invalid) {
        const response = await send(app, 'PATCH', '/api/admin/sessions/session-1', changes)
        expect(response.statusCode, JSON.stringify(changes)).toBe(400)
        expect(response.json()).toEqual({ ok: false, error })
      }
      // The rules that involve several fields are the store's, which checks them on the session as it is saved.
      vi.mocked(store.update).mockRejectedValueOnce(new BrokenFields('Only a takeover has a collective'))
      const broken = await send(app, 'PATCH', '/api/admin/sessions/session-1', { type: 'guest-mixes' })
      expect(broken.statusCode).toBe(400)
      expect(broken.json()).toEqual({ ok: false, error: 'Only a takeover has a collective' })
      expect(store.update).toHaveBeenCalledTimes(1)
      expect(rows[0].updatedBy).toBeNull()
    })

    it('responds 404 for a session that does not exist, and 409 when it would overlap another one, with that one', async () => {
      const app = await buildApp()
      const { session: before } = (await createSession(app)).json()
      expect((await send(app, 'PATCH', '/api/admin/sessions/session-9', { name: 'X' })).statusCode).toBe(404)
      vi.mocked(store.update).mockRejectedValueOnce(new Conflict('Another session overlaps this one', rows[0]))
      const response = await send(app, 'PATCH', '/api/admin/sessions/session-1', { durationMinutes: 300 })
      expect(response.statusCode).toBe(409)
      expect(response.json()).toEqual({ ok: false, error: 'Another session overlaps this one', session: before, set: null })
    })
  })

  describe('PUT /api/admin/sessions/:id/status', () => {
    it('changes the status, and says who changed it, without changing the session', async () => {
      const app = await buildApp()
      await createSession(app)
      const response = await send(app, 'PUT', '/api/admin/sessions/session-1/status', { status: 'cancelled' })

      expect(response.statusCode).toBe(200)
      expect(response.json().session).toMatchObject({
        status: 'cancelled',
        statusUpdatedBy: 'admin@example.com',
        statusUpdatedAt: expect.any(String),
        updatedBy: null,
        updatedAt: null,
      })
    })

    it('refuses other statuses, and responds 404 or 409', async () => {
      const app = await buildApp()
      await createSession(app)
      let response = await send(app, 'PUT', '/api/admin/sessions/session-1/status', { status: 'scheduled' })
      expect(response.statusCode).toBe(400)
      expect(response.json()).toEqual({ ok: false, error: 'The status must be one of planned, done, cancelled' })
      response = await send(app, 'PUT', '/api/admin/sessions/session-9/status', { status: 'done' })
      expect(response.statusCode).toBe(404)
      vi.mocked(store.setStatus).mockRejectedValueOnce(new Conflict('Another session overlaps this one', rows[0]))
      response = await send(app, 'PUT', '/api/admin/sessions/session-1/status', { status: 'planned' })
      expect(response.statusCode).toBe(409)
      expect(response.json()).toEqual({ ok: false, error: 'Another session overlaps this one', session: expect.objectContaining({ id: 'session-1' }), set: null })
    })
  })

  describe('PUT /api/admin/sessions/:id/announced', () => {
    it('announces the session, or un-announces it, and says who did it, without changing the session', async () => {
      const app = await buildApp()
      await createSession(app)
      let response = await send(app, 'PUT', '/api/admin/sessions/session-1/announced', { announced: true })

      expect(response.statusCode).toBe(200)
      expect(response.json().session).toMatchObject({
        announced: true,
        announcedUpdatedBy: 'admin@example.com',
        announcedUpdatedAt: expect.any(String),
        status: 'planned',
        statusUpdatedBy: null,
        updatedBy: null,
        updatedAt: null,
      })
      response = await send(app, 'PUT', '/api/admin/sessions/session-1/announced', { announced: false })
      expect(response.json().session).toMatchObject({ announced: false, announcedUpdatedBy: 'admin@example.com' })
    })

    it("refuses anything but a boolean, and responds 404, or 400 with the store's refusal", async () => {
      const app = await buildApp()
      await createSession(app)
      for (const body of [{ announced: 'true' }, { announced: null }, {}, { announced: true, status: 'done' }]) {
        const response = await send(app, 'PUT', '/api/admin/sessions/session-1/announced', body)
        expect(response.statusCode, JSON.stringify(body)).toBe(400)
      }
      expect((await send(app, 'PUT', '/api/admin/sessions/session-1/announced', {})).json()).toEqual({ ok: false, error: 'announced must be true or false' })
      expect(store.setAnnounced).not.toHaveBeenCalled()
      let response = await send(app, 'PUT', '/api/admin/sessions/session-9/announced', { announced: true })
      expect(response.statusCode).toBe(404)
      vi.mocked(store.setAnnounced).mockRejectedValueOnce(new BrokenFields('An announced session has a start'))
      response = await send(app, 'PUT', '/api/admin/sessions/session-1/announced', { announced: true })
      expect(response.statusCode).toBe(400)
      expect(response.json()).toEqual({ ok: false, error: 'An announced session has a start' })
    })
  })

  describe('PUT /api/admin/sessions/:id/notes', () => {
    const URL = '/api/admin/sessions/session-1/notes'

    it('replaces the notes, as plain text, or removes them, and says who changed them, but not that the session changed', async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      const response = await send(app, 'PUT', URL, { notes: '  Prévoir :\r\n  le modulaire.\r\rDeux micros. \n' })
      expect(response.statusCode).toBe(200)
      expect(response.json().session).toMatchObject({
        notes: 'Prévoir :\n  le modulaire.\n\nDeux micros.',
        notesUpdatedBy: 'admin@example.com',
        notesUpdatedAt: expect.any(String),
        updatedBy: null,
        updatedAt: null,
        statusUpdatedBy: null,
        announcedUpdatedBy: null,
        sets: [expect.objectContaining({ id: 'set-2' })],
      })
      expect((await send(app, 'GET', '/api/admin/sessions/session-1')).json().session.notes).toBe('Prévoir :\n  le modulaire.\n\nDeux micros.')

      // Blank notes are none.
      expect((await send(app, 'PUT', URL, { notes: ' \n ' })).json().session).toMatchObject({ notes: '', notesUpdatedBy: 'admin@example.com' })
    })

    it('takes up to 2000 characters, once trimmed', async () => {
      const app = await buildApp()
      await createSession(app)
      expect((await send(app, 'PUT', URL, { notes: ` ${'x'.repeat(2000)} ` })).json().session.notes).toHaveLength(2000)
      const response = await send(app, 'PUT', URL, { notes: 'x'.repeat(2001) })
      expect(response.statusCode).toBe(400)
      expect(response.json()).toEqual({ ok: false, error: 'The notes must be text, up to 2000 characters' })
    })

    it('refuses anything but notes', async () => {
      const app = await buildApp()
      await createSession(app)
      const cookies = await sessionCookies()
      const refused = [
        ...[{}, { notes: null }, { notes: 3 }, { notes: ['x'] }].map((payload) => send(app, 'PUT', URL, payload)),
        app.inject({ method: 'PUT', url: URL, payload: 'null', headers: { 'content-type': 'application/json' }, cookies }),
      ]
      for (const response of await Promise.all(refused)) {
        expect(response.statusCode).toBe(400)
        expect(response.json()).toEqual({ ok: false, error: 'The notes must be text, up to 2000 characters' })
      }
      expect((await send(app, 'PUT', URL, { notes: 'x', name: 'x' })).json()).toEqual({ ok: false, error: 'Unknown field: `name`' })
      expect(store.writeNotes).not.toHaveBeenCalled()
      expect(rows[0]).toMatchObject({ notes: '', notesUpdatedBy: null })
    })

    it('responds 404 for a session that does not exist', async () => {
      const app = await buildApp()
      expect((await send(app, 'PUT', '/api/admin/sessions/session-9/notes', { notes: 'x' })).statusCode).toBe(404)
    })

    it('is the only way to change the notes: adding or changing a session refuses them', async () => {
      const app = await buildApp()
      expect((await createSession(app, { notes: 'x' })).json()).toEqual({ ok: false, error: 'Unknown field: `notes`' })
      await createSession(app)
      expect((await send(app, 'PATCH', '/api/admin/sessions/session-1', { notes: 'x' })).json()).toEqual({ ok: false, error: 'Unknown field: `notes`' })
      expect(rows[0].notes).toBe('')
    })
  })

  describe('DELETE /api/admin/sessions/:id', () => {
    it('deletes the session, or responds 404', async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      expect((await send(app, 'DELETE', '/api/admin/sessions/session-1')).json()).toEqual({ ok: true })
      expect(rows).toEqual([])
      const response = await send(app, 'DELETE', '/api/admin/sessions/session-1')
      expect(response.statusCode).toBe(404)
      expect(response.json()).toEqual({ ok: false, error: 'No such session' })
    })
  })

  describe('POST /api/admin/sessions/:id/sets', () => {
    it('adds the set, as planned, with its track resolved through SoundCloud, and returns its session', async () => {
      const app = await buildApp()
      const response = await sessionWithSet(app, { tracklist: ['Ana - Aube', ' ', 'ID - ID'] })

      expect(response.statusCode).toBe(200)
      expect(response.json().session).toMatchObject({ id: 'session-1', start: '2026-11-14T21:00:00-05:00' })
      expect(response.json().session.sets).toEqual([
        {
          id: 'set-2',
          performers: [
            { id: 'artist-1', name: 'Ana' },
            { id: 'artist-2', name: 'Brume' },
          ],
          durationMinutes: 60,
          performanceTypes: ['dj', 'live-performance'],
          otherPerformanceType: 'Synthé modulaire',
          genres: ['ambient'],
          soundcloudTrack: { id: '42', url: 'https://soundcloud.com/parkingdotradio/3tons' },
          youtubeVideo: { id: 'dQw4w9WgXcQ', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
          // Left out, in sync with its track.
          youtubeVideoOffsetMs: 0,
          youtubeBroadcast: null,
          cover: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg',
          applications: [],
          tracklist: ['Ana - Aube', 'ID - ID'],
          createdAt: '2026-11-01T07:00:00-05:00',
          createdBy: 'admin@example.com',
          updatedBy: null,
          updatedAt: null,
          status: 'planned',
          statusUpdatedBy: null,
          statusUpdatedAt: null,
          staffPick: false,
          staffPickUpdatedBy: null,
          staffPickUpdatedAt: null,
          ...LISTED,
        },
      ])
      // The link is reduced before it's resolved.
      expect(resolveTrack).toHaveBeenCalledWith('https://soundcloud.com/parkingdotradio/3tons')
    })

    it('adds a set without a duration, after the others, and gives no times, nor asks SoundCloud without a track', async () => {
      const app = await buildApp()
      await sessionWithSet(app, { soundcloudTrack: null, youtubeVideo: null })
      const response = await addSet(app, 'session-1', { durationMinutes: null, soundcloudTrack: '', youtubeVideo: ' ' })
      expect(response.json().session.sets.map(({ id }: { id: string }) => id)).toEqual(['set-2', 'set-3'])
      expect(response.json().session.sets[1]).toEqual(expect.objectContaining({ durationMinutes: null, soundcloudTrack: null, youtubeVideo: null, cover: null }))
      expect(response.json().session.sets[1]).not.toHaveProperty('start')
      expect(response.json().session.sets[1]).not.toHaveProperty('end')
      expect(resolveTrack).not.toHaveBeenCalled()
    })

    it('responds 404 for a session that does not exist, before asking SoundCloud', async () => {
      const app = await buildApp()
      const response = await addSet(app, 'session-9')
      expect(response.statusCode).toBe(404)
      expect(response.json()).toEqual({ ok: false, error: 'No such session' })
      expect(resolveTrack).not.toHaveBeenCalled()
    })

    it('responds 409 for a cancelled session, before asking SoundCloud', async () => {
      const app = await buildApp()
      await createSession(app)
      await send(app, 'PUT', '/api/admin/sessions/session-1/status', { status: 'cancelled' })
      const response = await addSet(app, 'session-1')
      expect(response.statusCode).toBe(409)
      expect(response.json()).toEqual({
        ok: false,
        error: 'This session is cancelled',
        session: expect.objectContaining({ id: 'session-1', status: 'cancelled' }),
        set: null,
      })
      expect(resolveTrack).not.toHaveBeenCalled()
      expect(store.addSet).not.toHaveBeenCalled()
    })

    it('refuses an invalid set, saying what is wrong, before asking SoundCloud, or performers who do not exist', async () => {
      const app = await buildApp()
      await createSession(app)
      let response = await addSet(app, 'session-1', { durationMinutes: MAX_MINUTES + 1 })
      expect(response.statusCode).toBe(400)
      expect(response.json()).toEqual({ ok: false, error: 'The duration must be a whole number of minutes, from 1 to 525949920, or null' })
      expect(resolveTrack).not.toHaveBeenCalled()
      for (const performer of ['artist-9', 'collective-1']) {
        response = await addSet(app, 'session-1', { performers: [{ id: performer }] })
        expect(response.statusCode).toBe(400)
        expect(response.json()).toEqual({ ok: false, error: 'No such artist' })
      }
      expect(rows[0].sets).toEqual([])
    })

    it('refuses a link where SoundCloud shows no track', async () => {
      const app = await buildApp()
      await createSession(app)
      const response = await addSet(app, 'session-1', { soundcloudTrack: 'https://soundcloud.com/someone/else' })

      expect(response.statusCode).toBe(400)
      expect(response.json()).toEqual({ ok: false, error: 'SoundCloud shows no track at this link' })
      expect(store.addSet).not.toHaveBeenCalled()
    })

    it('responds 409 until the credentials of the SoundCloud app are entered', async () => {
      const app = await buildApp()
      await createSession(app)
      resolveTrack.mockRejectedValue(new NoSoundCloudCredentials())
      const response = await addSet(app, 'session-1')

      expect(response.statusCode).toBe(409)
      // It isn't about a session or a set.
      expect(response.json()).toEqual({ ok: false, error: 'The credentials of the SoundCloud app have not been entered yet', session: null, set: null })
      expect(store.addSet).not.toHaveBeenCalled()
    })

    it("says that SoundCloud's answer isn't JSON, and logs it as an error, without quoting it", async () => {
      vi.stubGlobal('fetch', async () => new Response('s-SeCrEt42 <html>'))
      resolveTrack.mockImplementation(soundCloudClient({ clientId: 'id', clientSecret: 'secret' }).resolveTrack)
      const logs: string[] = []
      const app = await buildApp(logs)
      await createSession(app)
      const response = await addSet(app, 'session-1')
      vi.unstubAllGlobals()

      const why = "SoundCloud's answer to /oauth/token is not JSON"
      const error = `The track cannot be resolved through SoundCloud: ${why}`
      expect(response.statusCode).toBe(503)
      expect(response.json()).toEqual({ ok: false, error })
      const lines = logs.map((line) => JSON.parse(line))
      expect(lines).toContainEqual(expect.objectContaining({ level: 50, msg: 'Failed to resolve a track through SoundCloud', error: why }))
      expect(lines).toContainEqual(expect.objectContaining({ msg: 'request completed', error }))
      expect(logs.join('')).not.toContain('SeCrEt')
    })

    it('responds 503 when SoundCloud cannot be reached, and logs why as a warning', async () => {
      const logs: string[] = []
      const app = await buildApp(logs)
      await createSession(app)
      resolveTrack.mockRejectedValue(new SoundCloudUnreachable('https://api.soundcloud.com/resolve', new TypeError('fetch failed')))
      const response = await addSet(app, 'session-1')

      expect(response.statusCode).toBe(503)
      expect(response.json()).toEqual({ ok: false, error: 'The track cannot be resolved through SoundCloud: fetch failed' })
      expect(logs.map((line) => JSON.parse(line))).toContainEqual(expect.objectContaining({ level: 40, msg: 'Failed to resolve a track through SoundCloud' }))
      expect(store.addSet).not.toHaveBeenCalled()
    })

    it("responds 500, without the query, when the database can't read the credentials of the SoundCloud app", async () => {
      const app = await buildApp()
      await createSession(app)
      resolveTrack.mockRejectedValue(new DrizzleQueryError('select "client_secret" from "soundcloud_credentials"', [], new Error('The database is down')))
      const response = await addSet(app, 'session-1')

      expect(response.statusCode).toBe(500)
      expect(response.json()).toEqual({ ok: false, error: 'Internal server error' })
      expect(store.addSet).not.toHaveBeenCalled()
    })

    it('responds 409 when the set breaks one of the rules of sessions, with what is in the way', async () => {
      const app = await buildApp()
      const { session: other } = (await sessionWithSet(app)).json()
      await createSession(app, { start: null })

      // Another set, with its session.
      vi.mocked(store.addSet).mockRejectedValueOnce(new Conflict("This YouTube video is another set's", rows[0], rows[0].sets[0]))
      let response = await addSet(app, 'session-3')
      expect(response.statusCode).toBe(409)
      expect(response.json()).toEqual({ ok: false, error: "This YouTube video is another set's", session: other, set: other.sets[0] })

      // The set's own session.
      vi.mocked(store.addSet).mockRejectedValueOnce(new Conflict('This session is cancelled', rows[1]))
      response = await addSet(app, 'session-3')
      expect(response.statusCode).toBe(409)
      expect(response.json()).toEqual({ ok: false, error: 'This session is cancelled', session: expect.objectContaining({ id: 'session-3' }), set: null })
    })
  })

  describe('PATCH /api/admin/sets/:id', () => {
    it('changes every field it is sent, as the set form sends them, but not the status, and says who changed it', async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      await send(app, 'PUT', '/api/admin/sets/set-2/status', { status: 'done' })
      const response = await send(app, 'PATCH', '/api/admin/sets/set-2', set({ performers: [{ id: 'artist-2' }], durationMinutes: 90, performanceTypes: [], genres: [] }))

      expect(response.statusCode).toBe(200)
      expect(response.json().session.id).toBe('session-1')
      expect(response.json().session.sets[0]).toMatchObject({
        performers: [{ id: 'artist-2', name: 'Brume' }],
        durationMinutes: 90,
        performanceTypes: [],
        genres: [],
        status: 'done',
        updatedBy: 'admin@example.com',
        updatedAt: expect.any(String),
      })
    })

    it('changes only the fields it is sent, without resolving the track it is not sent, and returns its session', async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      resolveTrack.mockClear()
      const response = await send(app, 'PATCH', '/api/admin/sets/set-2', { genres: ['techno', 'techno'], durationMinutes: 30 })

      expect(response.statusCode).toBe(200)
      expect(response.json().session.sets[0]).toMatchObject({
        performers: [{ id: 'artist-1' }, { id: 'artist-2' }],
        durationMinutes: 30,
        genres: ['techno'],
        soundcloudTrack: { id: '42' },
        youtubeVideo: { id: 'dQw4w9WgXcQ' },
        updatedBy: 'admin@example.com',
      })
      expect(store.updateSet).toHaveBeenLastCalledWith('set-2', { genres: ['techno'], durationMinutes: 30, updatedBy: 'admin@example.com', updatedAt: expect.any(Date) }, null)
      expect(resolveTrack).not.toHaveBeenCalled()
    })

    it("saves a set given another video, without a cover, when YouTube doesn't say within 3 s whether it has its thumbnail", async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      hasThumbnail.mockClear().mockReturnValue(new Promise(() => {}))
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      try {
        const responding = send(app, 'PATCH', '/api/admin/sets/set-2', { youtubeVideo: 'https://youtu.be/aBcDeFgHiJk' })
        await vi.waitFor(() => expect(hasThumbnail).toHaveBeenCalled())
        await vi.advanceTimersByTimeAsync(COVERS_WAIT_MS)
        const response = await responding

        expect(response.statusCode).toBe(200)
        expect(response.json().session.sets[0]).toMatchObject({ youtubeVideo: { id: 'aBcDeFgHiJk' }, cover: null })
        expect(hasThumbnail).toHaveBeenCalledWith('aBcDeFgHiJk', expect.any(AbortSignal))
      } finally {
        vi.useRealTimers()
      }
      // Only a new video is checked.
      await send(app, 'PATCH', '/api/admin/sets/set-2', { youtubeVideo: 'aBcDeFgHiJk', durationMinutes: 30 })
      expect(hasThumbnail).toHaveBeenCalledTimes(1)
    })

    it("doesn't resolve the set's own track again when it is sent, so that it can be changed without SoundCloud", async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      resolveTrack.mockClear()
      resolveTrack.mockRejectedValue(new NoSoundCloudCredentials())

      // The link it returned, or one that reduces to it.
      for (const soundcloudTrack of ['https://soundcloud.com/parkingdotradio/3tons', 'https://m.soundcloud.com/parkingdotradio/3tons?si=x']) {
        const response = await send(app, 'PATCH', '/api/admin/sets/set-2', { soundcloudTrack, genres: [] })
        expect(response.statusCode).toBe(200)
        expect(response.json().session.sets[0].soundcloudTrack).toEqual({ id: '42', url: 'https://soundcloud.com/parkingdotradio/3tons' })
      }
      expect(resolveTrack).not.toHaveBeenCalled()
    })

    it("changes where the set's track starts in its video, and keeps it when other fields change, its video included", async () => {
      const app = await buildApp()
      await sessionWithSet(app, { youtubeVideoOffsetMs: -4500 })
      expect(rows[0].sets[0].youtubeVideoOffsetMs).toBe(-4500)

      const response = await send(app, 'PATCH', '/api/admin/sets/set-2', { youtubeVideoOffsetMs: 1200 })
      expect(response.json().session.sets[0]).toMatchObject({ youtubeVideoOffsetMs: 1200 })
      const changed = await send(app, 'PATCH', '/api/admin/sets/set-2', { youtubeVideo: 'https://youtu.be/aBcDeFgHiJk', genres: [] })
      expect(changed.json().session.sets[0]).toMatchObject({ youtubeVideo: { id: 'aBcDeFgHiJk' }, youtubeVideoOffsetMs: 1200 })
      expect((await send(app, 'PATCH', '/api/admin/sets/set-2', { youtubeVideoOffsetMs: 0.5 })).statusCode).toBe(400)
    })

    it('resolves the track when it is sent, and changes the performers and the video when they are', async () => {
      const app = await buildApp()
      await sessionWithSet(app, { soundcloudTrack: null })
      resolveTrack.mockResolvedValueOnce('43')
      const response = await send(app, 'PATCH', '/api/admin/sets/set-2', {
        soundcloudTrack: 'https://soundcloud.com/parkingdotradio/b2b',
        youtubeVideo: null,
        performers: [{ id: 'artist-3' }],
      })
      expect(response.json().session.sets[0]).toMatchObject({
        soundcloudTrack: { id: '43', url: 'https://soundcloud.com/parkingdotradio/b2b' },
        youtubeVideo: null,
        performers: [{ id: 'artist-3', name: 'Cyan' }],
      })
      resolveTrack.mockRejectedValueOnce(new NoSoundCloudCredentials())
      expect((await send(app, 'PATCH', '/api/admin/sets/set-2', { soundcloudTrack: 'https://soundcloud.com/parkingdotradio/c' })).statusCode).toBe(409)
      expect(rows[0].sets[0].soundcloudTrackUrl).toBe('https://soundcloud.com/parkingdotradio/b2b')
      expect((await send(app, 'PATCH', '/api/admin/sets/set-2', { soundcloudTrack: null })).json().session.sets[0].soundcloudTrack).toBeNull()
    })

    it('explains what is wrong, or responds 404 before asking SoundCloud', async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      resolveTrack.mockClear()
      const invalid = [
        [{ performers: [] }, 'A set has at least one performer'],
        [{ start: '2026-11-14T21:00-05:00' }, 'Unknown field: `start`'],
        [{ offsetMinutes: 30 }, 'Unknown field: `offsetMinutes`'],
        [{ position: 0 }, 'Unknown field: `position`'],
        [{}, 'There must be at least one field to change'],
      ] as const
      for (const [changes, error] of invalid) {
        expect((await send(app, 'PATCH', '/api/admin/sets/set-2', changes)).json(), JSON.stringify(changes)).toEqual({ ok: false, error })
      }
      vi.mocked(store.updateSet).mockRejectedValueOnce(new BrokenFields("Each of a set's applications is one of its performers'"))
      expect((await send(app, 'PATCH', '/api/admin/sets/set-2', { performers: [{ id: 'artist-3' }] })).json()).toEqual({
        ok: false,
        error: "Each of a set's applications is one of its performers'",
      })
      vi.mocked(store.updateSet).mockRejectedValueOnce(new Conflict("This YouTube video is another set's", rows[0], rows[0].sets[0]))
      const conflict = await send(app, 'PATCH', '/api/admin/sets/set-2', { youtubeVideo: 'dQw4w9WgXcQ' })
      expect(conflict.statusCode).toBe(409)
      expect(conflict.json()).toEqual({
        ok: false,
        error: "This YouTube video is another set's",
        session: expect.objectContaining({ id: 'session-1' }),
        set: expect.objectContaining({ id: 'set-2' }),
      })
      const missing = await send(app, 'PATCH', '/api/admin/sets/set-9', { soundcloudTrack: 'https://soundcloud.com/parkingdotradio/x' })
      expect(missing.statusCode).toBe(404)
      expect(resolveTrack).not.toHaveBeenCalled()
    })
  })

  describe('PUT /api/admin/sets/:id/status', () => {
    it('changes the status, says who changed it, without changing the set, and returns its session', async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      const response = await send(app, 'PUT', '/api/admin/sets/set-2/status', { status: 'cancelled' })

      expect(response.statusCode).toBe(200)
      expect(response.json().session.sets[0]).toMatchObject({
        status: 'cancelled',
        statusUpdatedBy: 'admin@example.com',
        statusUpdatedAt: expect.any(String),
        updatedBy: null,
        updatedAt: null,
      })
    })

    it('refuses other statuses, and responds 404 or 409', async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      let response = await send(app, 'PUT', '/api/admin/sets/set-2/status', { status: 'scheduled' })
      expect(response.statusCode).toBe(400)
      expect(response.json()).toEqual({ ok: false, error: 'The status must be one of planned, done, cancelled' })
      response = await send(app, 'PUT', '/api/admin/sets/set-2/status', { status: 'done', by: 'x' })
      expect(response.json()).toEqual({ ok: false, error: 'Unknown field: `by`' })
      response = await send(app, 'PUT', '/api/admin/sets/set-9/status', { status: 'done' })
      expect(response.statusCode).toBe(404)
      expect(response.json()).toEqual({ ok: false, error: 'No such set' })
      vi.mocked(store.setSetStatus).mockRejectedValueOnce(new Conflict('This session is cancelled', rows[0]))
      response = await send(app, 'PUT', '/api/admin/sets/set-2/status', { status: 'planned' })
      expect(response.statusCode).toBe(409)
      expect(response.json()).toEqual({ ok: false, error: 'This session is cancelled', session: expect.objectContaining({ id: 'session-1' }), set: null })
    })
  })

  describe('PUT /api/admin/sets/:id/staff-pick', () => {
    const URL = '/api/admin/sets/set-2/staff-pick'

    it('makes the set a staff pick, or not, says who did, without changing the set, and returns its session', async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      let response = await send(app, 'PUT', URL, { staffPick: true })
      expect(response.statusCode).toBe(200)
      expect(response.json().session.sets[0]).toMatchObject({
        staffPick: true,
        staffPickUpdatedBy: 'admin@example.com',
        staffPickUpdatedAt: expect.any(String),
        updatedBy: null,
        updatedAt: null,
        statusUpdatedBy: null,
      })
      response = await send(app, 'PUT', URL, { staffPick: false })
      expect(response.json().session.sets[0]).toMatchObject({ staffPick: false, staffPickUpdatedBy: 'admin@example.com', updatedBy: null })
      expect(store.setStaffPick).toHaveBeenLastCalledWith('set-2', { staffPick: false, staffPickUpdatedBy: 'admin@example.com', staffPickUpdatedAt: expect.any(Date) })
    })

    it('refuses anything but whether it is one, and responds 404 for a set that does not exist', async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      const cookies = await sessionCookies()
      const refused = [
        ...[{}, { staffPick: null }, { staffPick: 'true' }, { staffPick: 1 }].map((payload) => send(app, 'PUT', URL, payload)),
        app.inject({ method: 'PUT', url: URL, payload: 'null', headers: { 'content-type': 'application/json' }, cookies }),
      ]
      for (const response of await Promise.all(refused)) {
        expect(response.statusCode).toBe(400)
        expect(response.json()).toEqual({ ok: false, error: 'staffPick must be true or false' })
      }
      expect((await send(app, 'PUT', URL, { staffPick: true, by: 'x' })).json()).toEqual({ ok: false, error: 'Unknown field: `by`' })
      expect(store.setStaffPick).not.toHaveBeenCalled()
      const response = await send(app, 'PUT', '/api/admin/sets/set-9/staff-pick', { staffPick: true })
      expect(response.statusCode).toBe(404)
      expect(response.json()).toEqual({ ok: false, error: 'No such set' })
    })

    it('is for staff and admins, not residents', async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      const response = await app.inject({ method: 'PUT', url: URL, payload: { staffPick: true }, cookies: await sessionCookies(RESIDENT) })
      expect(response.statusCode).toBe(403)
      expect(response.json()).toEqual({ ok: false, error: 'Only staff and admins can do this' })
      expect(store.setStaffPick).not.toHaveBeenCalled()
    })

    it('is the only way to make a set a staff pick: adding or changing a set refuses it', async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      expect((await addSet(app, 'session-1', { staffPick: true })).json()).toEqual({ ok: false, error: 'Unknown field: `staffPick`' })
      expect((await send(app, 'PATCH', '/api/admin/sets/set-2', { staffPick: true })).json()).toEqual({ ok: false, error: 'Unknown field: `staffPick`' })
      expect(rows[0].sets[0].staffPick).toBe(false)
    })
  })

  describe('PUT /api/admin/sets/:id/unlisted', () => {
    const URL = '/api/admin/sets/set-2/unlisted'

    it('unlists the set, or lists it again, says who did, without changing the set, and returns its session', async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      let response = await send(app, 'PUT', URL, { unlisted: true })
      expect(response.statusCode).toBe(200)
      expect(response.json().session.sets[0]).toMatchObject({
        unlisted: true,
        unlistedUpdatedBy: 'admin@example.com',
        unlistedUpdatedAt: expect.any(String),
        updatedBy: null,
        updatedAt: null,
        statusUpdatedBy: null,
        staffPickUpdatedBy: null,
      })
      response = await send(app, 'PUT', URL, { unlisted: false })
      expect(response.json().session.sets[0]).toMatchObject({ unlisted: false, unlistedUpdatedBy: 'admin@example.com', updatedBy: null })
      expect(store.setUnlisted).toHaveBeenLastCalledWith('set-2', { unlisted: false, unlistedUpdatedBy: 'admin@example.com', unlistedUpdatedAt: expect.any(Date) }, null)
    })

    it('refuses anything but whether it is unlisted, and responds 404 for a set that does not exist', async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      for (const payload of [{}, { unlisted: null }, { unlisted: 'true' }, { unlisted: 1 }]) {
        const response = await send(app, 'PUT', URL, payload)
        expect(response.statusCode).toBe(400)
        expect(response.json()).toEqual({ ok: false, error: 'unlisted must be true or false' })
      }
      expect((await send(app, 'PUT', URL, { unlisted: true, by: 'x' })).json()).toEqual({ ok: false, error: 'Unknown field: `by`' })
      expect(store.setUnlisted).not.toHaveBeenCalled()
      const response = await send(app, 'PUT', '/api/admin/sets/set-9/unlisted', { unlisted: true })
      expect(response.statusCode).toBe(404)
      expect(response.json()).toEqual({ ok: false, error: 'No such set' })
    })

    it("tells the store that a resident's request is only for their sessions", async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      await app.inject({ method: 'PUT', url: URL, payload: { unlisted: true }, cookies: await sessionCookies(RESIDENT) })
      expect(store.setUnlisted).toHaveBeenLastCalledWith('set-2', expect.objectContaining({ unlistedUpdatedBy: RESIDENT.email }), RESIDENT.id)
    })

    it('is the only way to unlist a set: adding or changing a set refuses it', async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      expect((await addSet(app, 'session-1', { unlisted: true })).json()).toEqual({ ok: false, error: 'Unknown field: `unlisted`' })
      expect((await send(app, 'PATCH', '/api/admin/sets/set-2', { unlisted: true })).json()).toEqual({ ok: false, error: 'Unknown field: `unlisted`' })
      expect(rows[0].sets[0].unlisted).toBe(false)
    })
  })

  describe('DELETE /api/admin/sets/:id', () => {
    it('deletes the set as the team member, and returns its session, or responds 404', async () => {
      const app = await buildApp()
      await sessionWithSet(app)
      const deleted = await send(app, 'DELETE', '/api/admin/sets/set-2')
      expect(deleted.statusCode).toBe(200)
      expect(deleted.json()).toMatchObject({ ok: true, session: { id: 'session-1', sets: [] } })
      expect(store.deleteSet).toHaveBeenLastCalledWith('set-2', { statusUpdatedBy: 'admin@example.com', statusUpdatedAt: expect.any(Date) }, null)
      expect(rows[0].sets).toEqual([])
      const response = await send(app, 'DELETE', '/api/admin/sets/set-2')
      expect(response.statusCode).toBe(404)
      expect(response.json()).toEqual({ ok: false, error: 'No such set' })
    })
  })

  // Which sessions residents change is checked by the store, along with the change (see residents.db.test.ts), and
  // before then by the routes that do something before the store saves the change.
  describe("a resident's requests", () => {
    const NOT_THE_ASSIGNEE = { ok: false, error: "Only staff, admins and the session's assignees can do this" }

    // Session-1, with set-2, which is the resident's, and session-3, with set-4, which isn't.
    async function residentsAndOther(app: App) {
      await sessionWithSet(app)
      await createSession(app, { start: '2026-11-21T21:00-05:00' })
      await addSet(app, 'session-3')
      changeSession('session-1', { assignees: [{ id: 'admin-0', email: 'admin-0@example.com' }, { id: RESIDENT.id, email: RESIDENT.email }] })
      vi.clearAllMocks()
    }

    async function asResident(app: App, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object) {
      return app.inject({ method, url, payload, cookies: await sessionCookies(RESIDENT) })
    }

    async function flyerAsResident(app: App, id: string) {
      return app.inject({ method: 'PUT', url: `/api/admin/sessions/${id}/flyer`, ...multipartBody({ flyer: JPEG }), cookies: await sessionCookies(RESIDENT) })
    }

    it('are refused about a session that is not theirs before SoundCloud or YouTube is asked, or a flyer is stored, but after a 404', async () => {
      const app = await buildApp()
      await residentsAndOther(app)
      hasThumbnail.mockClear()
      for (const response of [
        await asResident(app, 'POST', '/api/admin/sessions/session-3/sets', set()),
        await asResident(app, 'PATCH', '/api/admin/sets/set-4', { soundcloudTrack: 'https://soundcloud.com/parkingdotradio/other', youtubeVideo: 'aBcDeFgHiJk' }),
        await flyerAsResident(app, 'session-3'),
      ]) {
        expect({ status: response.statusCode, body: response.json() }).toEqual({ status: 403, body: NOT_THE_ASSIGNEE })
      }
      expect(resolveTrack).not.toHaveBeenCalled()
      expect(hasThumbnail).not.toHaveBeenCalled()
      expect(photos.store).not.toHaveBeenCalled()
      expect(store.addSet).not.toHaveBeenCalled()
      expect(store.updateSet).not.toHaveBeenCalled()
      expect(store.update).not.toHaveBeenCalled()

      expect((await asResident(app, 'POST', '/api/admin/sessions/session-9/sets', set())).statusCode).toBe(404)
      expect((await asResident(app, 'PATCH', '/api/admin/sets/set-9', { genres: [] })).statusCode).toBe(404)
      expect((await flyerAsResident(app, 'session-9')).json()).toEqual({ ok: false, error: 'No such session' })
      // A flyer that can't be read comes first, since it's read before the session is looked for.
      const unreadable = await app.inject({
        method: 'PUT',
        url: '/api/admin/sessions/session-3/flyer',
        ...multipartBody({ flyer: Buffer.from('%PDF-1.7') }),
        cookies: await sessionCookies(RESIDENT),
      })
      expect(unreadable.statusCode).toBe(400)
    })

    it("are refused about a cancelled session that isn't theirs, rather than told that it's cancelled", async () => {
      const app = await buildApp()
      await residentsAndOther(app)
      changeSession('session-3', { status: 'cancelled' })
      const response = await asResident(app, 'POST', '/api/admin/sessions/session-3/sets', set())
      expect({ status: response.statusCode, body: response.json() }).toEqual({ status: 403, body: NOT_THE_ASSIGNEE })
    })

    it('go through to the store, which is told whose sessions they can change, about their own sessions', async () => {
      const app = await buildApp()
      await residentsAndOther(app)
      expect((await asResident(app, 'POST', '/api/admin/sessions/session-1/sets', set({ soundcloudTrack: null }))).statusCode).toBe(200)
      expect(store.addSet).toHaveBeenLastCalledWith('session-1', expect.anything(), RESIDENT.id)
      expect((await asResident(app, 'PATCH', '/api/admin/sets/set-2', { genres: [] })).statusCode).toBe(200)
      expect(store.updateSet).toHaveBeenLastCalledWith('set-2', expect.anything(), RESIDENT.id)
      expect((await flyerAsResident(app, 'session-1')).statusCode).toBe(200)
      expect(store.update).toHaveBeenLastCalledWith('session-1', expect.objectContaining({ flyer: expect.anything() }), RESIDENT.id)
      for (const [method, url, payload, called] of [
        ['PATCH', '/api/admin/sessions/session-1', { name: 'X' }, store.update],
        ['PUT', '/api/admin/sessions/session-1/status', { status: 'done' }, store.setStatus],
        ['PUT', '/api/admin/sessions/session-1/announced', { announced: true }, store.setAnnounced],
        ['PUT', '/api/admin/sessions/session-1/notes', { notes: 'x' }, store.writeNotes],
        ['PUT', '/api/admin/sets/set-2/status', { status: 'done' }, store.setSetStatus],
        ['PUT', '/api/admin/sets/set-2/position', { position: 0 }, store.moveSet],
        ['PUT', '/api/admin/sets/set-2/session', { session: 'session-1' }, store.moveSetToSession],
        // Last, since it's then gone.
        ['DELETE', '/api/admin/sets/set-2', undefined, store.deleteSet],
      ] as const) {
        expect((await asResident(app, method, url, payload)).statusCode, url).toBe(200)
        expect(vi.mocked(called).mock.lastCall!.at(-1), url).toBe(RESIDENT.id)
      }
      // Staff and admins change every session.
      expect((await send(app, 'PUT', '/api/admin/sessions/session-3/status', { status: 'done' })).statusCode).toBe(200)
      expect(vi.mocked(store.setStatus).mock.lastCall!.at(-1)).toBeNull()
    })

    it("respond 403 with the store's refusal", async () => {
      const app = await buildApp()
      await residentsAndOther(app)
      vi.mocked(store.update).mockRejectedValueOnce(new Forbidden("Only staff and admins can change a session's assignees"))
      const response = await asResident(app, 'PATCH', '/api/admin/sessions/session-1', { assignees: [] })
      expect({ status: response.statusCode, body: response.json() }).toEqual({
        status: 403,
        body: { ok: false, error: "Only staff and admins can change a session's assignees" },
      })
      vi.mocked(store.moveSetToSession).mockRejectedValueOnce(new Forbidden(NOT_THE_ASSIGNEE.error))
      const moved = await asResident(app, 'PUT', '/api/admin/sets/set-2/session', { session: 'session-3' })
      expect({ status: moved.statusCode, body: moved.json() }).toEqual({ status: 403, body: NOT_THE_ASSIGNEE })
    })
  })
})
