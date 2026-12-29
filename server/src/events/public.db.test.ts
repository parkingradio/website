import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import Fastify from 'fastify'
import fastifyCookie from '@fastify/cookie'
import { eq, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { useZodSchemas } from '../api/schemas.js'
import { multipartBody } from '../api/test-multipart.js'
import { acceptSessions, sessionCookies } from '../team/test-sessions.js'
import { artistsRoutes } from '../artists/routes.js'
import { artistsStore } from '../artists/store.js'
import { JPEG, PNG, memoryPhotos } from '../artists/test-photos.js'
import { collectivesRoutes } from '../collectives/routes.js'
import { collectivesStore } from '../collectives/store.js'
import { artists, sessions } from '../db/schema.js'
import { testDatabase } from '../db/test-database.js'
import type { TestDatabase } from '../db/test-database.js'
import { DEFAULT_DESCRIPTIONS } from '../sessions/descriptions.js'
import { sessionsRoutes } from '../sessions/routes.js'
import { sessionsStore } from '../sessions/store.js'
import { calendarRoutes } from './calendar.js'
import { eventsRoutes } from './routes.js'
import { eventsStore } from './store.js'
import type { EventsStore } from './store.js'

// What's public, against a real database: the events, which are the announced sessions, and the artists and collectives
// they make public, with their photos and flyers (see docs/design/server/events.md, "Public profiles" in artists.md and
// collectives.md, and "Public sizes" in images.md). Sessions, artists and collectives are added and changed through the
// team endpoints, and the public ones are asked without a session.

// The photos and flyers, as the bucket would keep them, by key, named with 64 hex digits, which the database takes as
// keys made from their content (see `contentKey` in db/schema.ts).
const named = (count: number) => count.toString(16).padStart(64, '0')
const photos = memoryPhotos(named)
const stored = photos.stored

const NOBODY = '00000000-0000-4000-8000-000000000000'

let database: TestDatabase
let app: FastifyInstance
let events: EventsStore

beforeAll(async () => {
  process.env.JWT_SECRET = 'test-secret'
  database = await testDatabase()
  // YouTube has the thumbnail of the sets' video, which is then their cover (see sessions/covers.ts).
  await database.db.execute(sql`insert into video_thumbnails values ('dQw4w9WgXcQ', true, now())`)
  app = Fastify()
  useZodSchemas(app)
  await app.register(fastifyCookie)
  acceptSessions(app)
  // Each link is its own track.
  const resolveTrack = async (link: string) => `track:${link}`
  await app.register(sessionsRoutes, { store: sessionsStore(database.db), photos, resolveTrack })
  await app.register(artistsRoutes, { store: artistsStore(database.db), photos })
  await app.register(collectivesRoutes, { store: collectivesStore(database.db), photos })
  events = eventsStore(database.db)
  await app.register(eventsRoutes, { store: events, photos })
  await app.register(calendarRoutes, { store: events, siteOrigin: 'https://parking.radio' })
})

afterAll(async () => {
  await app?.close()
  await database?.drop()
})

beforeEach(async () => {
  await database.db.execute(sql`truncate sessions, artists, collectives cascade`)
  photos.reset()
})

// A team member's request, which has to succeed, with a JSON body.
async function admin(method: 'PUT' | 'PATCH', url: string, payload: object) {
  const response = await app.inject({ method, url, payload, cookies: await sessionCookies() })
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}

// A team member's request that adds something, which has to succeed, as multipart/form-data, with these parts.
async function adminForm(url: string, parts: Parameters<typeof multipartBody>[0]) {
  const response = await app.inject({ method: 'POST', url, ...multipartBody(parts), cookies: await sessionCookies() })
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}

// A public request, without a session.
function get(url: string, headers: Record<string, string> = {}) {
  return app.inject({ method: 'GET', url, headers })
}

// The URLs of the sizes of the photo or flyer at `url`, e.g. `/api/events/flyers/<name>`, as the public gets them.
const sizes = (url: string) => ({ 320: `${url}/w320.v2.webp`, 1280: `${url}/w1280.v2.webp` })

const artistStatus = async (id: string) => (await get(`/api/artists/${id}`)).statusCode
const collectiveStatus = async (id: string) => (await get(`/api/collectives/${id}`)).statusCode

const emailOf = (name: string) => `${name.toLowerCase().replace(/[^a-z]/g, '')}@example.com`

const PROFILE = { country: 'CA', city: 'Québec', genres: ['techno', 'house'], bio: 'Une bio', links: { soundcloud: 'someone' }, phone: '418 555 0100' }

async function createArtist(name: string, photo?: Buffer): Promise<string> {
  const artist = JSON.stringify({ name, ...PROFILE, email: emailOf(name) })
  return (await adminForm('/api/admin/artists', { artist, photo })).artist.id
}

async function createCollective(name: string, members: string[], photo?: Buffer): Promise<string> {
  const collective = JSON.stringify({ name, members: members.map((id) => ({ id })), country: 'CA', description: 'Un collectif', email: emailOf(name) })
  return (await adminForm('/api/admin/collectives', { collective, photo })).collective.id
}

function set(performers: string[], fields: object = {}) {
  return {
    performers: performers.map((id) => ({ id })),
    durationMinutes: 60,
    performanceTypes: ['dj'],
    otherPerformanceType: '',
    genres: ['techno'],
    soundcloudTrack: null,
    youtubeVideo: null,
    applications: [],
    ...fields,
  }
}

type Session = { id: string; sets: { id: string }[] }

// Adds a session, which starts at `start`, with `sets`, announced unless told otherwise.
async function createSession(start: string, sets: object[] = [], { announced = true, flyer, ...fields }: { announced?: boolean; flyer?: Buffer; [field: string]: unknown } = {}) {
  const session = JSON.stringify({
    start,
    durationMinutes: 120,
    type: 'guest-mixes',
    takeover: null,
    application: null,
    name: '',
    raEvent: null,
    description: '',
    assignees: [],
    ...fields,
    sets,
  })
  const created: Session = (await adminForm('/api/admin/sessions', { session, flyer })).session
  if (announced) await announce(created.id, true)
  return created
}

function announce(id: string, announced: boolean) {
  return admin('PUT', `/api/admin/sessions/${id}/announced`, { announced })
}

// Days long past, and far in the future, which sessions can still end before the year 3000 in (see "Times" in
// docs/design/server/sessions.md).
const PAST = (day: number) => `2020-01-${String(day).padStart(2, '0')}T21:00-05:00`
const FUTURE = (day: number) => `2990-01-${String(day).padStart(2, '0')}T21:00-05:00`

describe('GET /api/events', () => {
  it('gives the announced sessions, whatever their status, with their sets, and nothing that is not public', async () => {
    const [ana, brume, cyan] = [await createArtist('Ana'), await createArtist('Brume'), await createArtist('Cyan')]
    const ondes = await createCollective('Les Ondes', [ana])
    const takeover = await createSession(
      FUTURE(10),
      [
        set([brume, ana], {
          soundcloudTrack: 'https://soundcloud.com/parking/public-set',
          youtubeVideo: 'dQw4w9WgXcQ',
          youtubeVideoOffsetMs: 4500,
          otherPerformanceType: 'Synthé',
          durationMinutes: null,
          // Which only the team sees.
          tracklist: ['Brume - Brouillard', 'ID - ID'],
        }),
        set([cyan], { soundcloudTrack: 'https://soundcloud.com/parking/other-set', youtubeVideo: 'aaaaaaaaaaa', genres: [] }),
        set([ana], { performanceTypes: ['live-performance', 'dj'] }),
      ],
      { type: 'takeover', takeover: ondes, raEvent: '6683745', description: 'Une soirée', flyer: JPEG },
    )
    await admin('PUT', `/api/admin/sets/${takeover.sets[1].id}/status`, { status: 'cancelled' })
    // A staff pick, cancelled, though who made it one isn't public.
    await admin('PUT', `/api/admin/sets/${takeover.sets[1].id}/staff-pick`, { staffPick: true })
    // Which only the team sees.
    await admin('PUT', `/api/admin/sessions/${takeover.id}/notes`, { notes: 'Prévoir le modulaire.' })
    await createSession(FUTURE(11), [set([cyan])], { announced: false })
    const cancelled = await createSession(FUTURE(12), [], { type: 'synth-meetup' })
    await admin('PUT', `/api/admin/sessions/${cancelled.id}/status`, { status: 'cancelled' })

    const response = await get('/api/events')
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({
      ok: true,
      upcoming: [
        {
          id: takeover.id,
          title: 'LES ONDES TAKEOVER',
          type: 'takeover',
          start: '2990-01-10T21:00:00-05:00',
          end: '2990-01-10T23:00:00-05:00',
          cancelled: false,
          description: 'Une soirée',
          flyer: sizes(`/api/events/flyers/${named(1)}`),
          raEvent: 'https://ra.co/events/6683745',
          takeover: { id: ondes, name: 'Les Ondes' },
          sets: [
            {
              id: takeover.sets[0].id,
              performers: [
                { id: brume, name: 'Brume' },
                { id: ana, name: 'Ana' },
              ],
              durationMinutes: null,
              performanceTypes: ['dj'],
              otherPerformanceType: 'Synthé',
              genres: ['techno'],
              cancelled: false,
              soundcloudTrack: { id: 'track:https://soundcloud.com/parking/public-set', url: 'https://soundcloud.com/parking/public-set' },
              youtubeVideo: { id: 'dQw4w9WgXcQ', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
              youtubeVideoOffsetMs: 4500,
              cover: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg',
              staffPick: false,
            },
            {
              id: takeover.sets[1].id,
              performers: [{ id: cyan, name: 'Cyan' }],
              durationMinutes: 60,
              performanceTypes: ['dj'],
              otherPerformanceType: '',
              genres: [],
              cancelled: true,
              soundcloudTrack: { id: 'track:https://soundcloud.com/parking/other-set', url: 'https://soundcloud.com/parking/other-set' },
              youtubeVideo: { id: 'aaaaaaaaaaa', url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa' },
              youtubeVideoOffsetMs: 0,
              cover: null,
              staffPick: true,
            },
            {
              id: takeover.sets[2].id,
              performers: [{ id: ana, name: 'Ana' }],
              durationMinutes: 60,
              performanceTypes: ['dj', 'live-performance'],
              otherPerformanceType: '',
              genres: ['techno'],
              cancelled: false,
              soundcloudTrack: null,
              youtubeVideo: null,
              youtubeVideoOffsetMs: 0,
              cover: null,
              staffPick: false,
            },
          ],
          // Cyan's set is cancelled, and Ana is in it once.
          lineup: [
            { id: brume, name: 'Brume' },
            { id: ana, name: 'Ana' },
          ],
        },
        {
          id: cancelled.id,
          title: 'SYNTH MEETUPS',
          type: 'synth-meetup',
          start: '2990-01-12T21:00:00-05:00',
          end: '2990-01-12T23:00:00-05:00',
          cancelled: true,
          description: DEFAULT_DESCRIPTIONS['synth-meetup'],
          flyer: null,
          raEvent: null,
          takeover: null,
          sets: [],
          lineup: [],
        },
      ],
      past: [],
    })
  })

  it('leaves out a session once it is un-announced', async () => {
    const session = await createSession(PAST(10))
    expect((await get('/api/events')).json().past.map(({ id }: { id: string }) => id)).toEqual([session.id])
    await announce(session.id, false)
    expect((await get('/api/events')).json()).toEqual({ ok: true, upcoming: [], past: [] })
  })

  it('splits the events into upcoming and past, in a time range when one is given', async () => {
    const ids = [await createSession(PAST(10)), await createSession(PAST(11)), await createSession(FUTURE(10)), await createSession(FUTURE(11))].map(({ id }) => id)
    expect((await get('/api/events')).json()).toMatchObject({ upcoming: [{ id: ids[2] }, { id: ids[3] }], past: [{ id: ids[1] }, { id: ids[0] }] })
    const ranged = await get(`/api/events?from=${encodeURIComponent('2020-01-11T00:00-05:00')}&to=${encodeURIComponent(FUTURE(11))}`)
    expect(ranged.json()).toMatchObject({ upcoming: [{ id: ids[2] }], past: [{ id: ids[1] }] })
  })
})

describe('GET /api/sets', () => {
  it('gives the sets of the announced sessions, cancelled ones included, each with a few of its event\'s fields, and nothing that is not public', async () => {
    const [ana, cyan] = [await createArtist('Ana'), await createArtist('Cyan')]
    const ondes = await createCollective('Les Ondes', [ana])
    const takeover = await createSession(
      PAST(10),
      [set([ana], { youtubeVideo: 'dQw4w9WgXcQ', youtubeVideoOffsetMs: -4500, tracklist: ['Ana - Aube'] }), set([cyan], { soundcloudTrack: 'https://soundcloud.com/parking/other-set', youtubeVideo: 'aaaaaaaaaaa' })],
      { type: 'takeover', takeover: ondes },
    )
    await admin('PUT', `/api/admin/sets/${takeover.sets[1].id}/status`, { status: 'cancelled' })
    // A staff pick, cancelled, though who made it one isn't public.
    await admin('PUT', `/api/admin/sets/${takeover.sets[1].id}/staff-pick`, { staffPick: true })
    await createSession(PAST(11), [set([cyan])], { announced: false })
    const cancelled = await createSession(PAST(9), [set([cyan])])
    await admin('PUT', `/api/admin/sessions/${cancelled.id}/status`, { status: 'cancelled' })

    const response = await get('/api/sets')
    expect(response.statusCode).toBe(200)
    const event = { id: takeover.id, title: 'LES ONDES TAKEOVER', start: '2020-01-10T21:00:00-05:00', takeover: { id: ondes, name: 'Les Ondes' } }
    expect(response.json()).toEqual({
      ok: true,
      sets: [
        {
          id: takeover.sets[0].id,
          performers: [{ id: ana, name: 'Ana' }],
          durationMinutes: 60,
          performanceTypes: ['dj'],
          otherPerformanceType: '',
          genres: ['techno'],
          cancelled: false,
          soundcloudTrack: null,
          youtubeVideo: { id: 'dQw4w9WgXcQ', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
          youtubeVideoOffsetMs: -4500,
          cover: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg',
          staffPick: false,
          session: event,
        },
        {
          id: takeover.sets[1].id,
          performers: [{ id: cyan, name: 'Cyan' }],
          durationMinutes: 60,
          performanceTypes: ['dj'],
          otherPerformanceType: '',
          genres: ['techno'],
          cancelled: true,
          soundcloudTrack: { id: 'track:https://soundcloud.com/parking/other-set', url: 'https://soundcloud.com/parking/other-set' },
          youtubeVideo: { id: 'aaaaaaaaaaa', url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa' },
          youtubeVideoOffsetMs: 0,
          cover: null,
          staffPick: true,
          session: event,
        },
        // The set of a cancelled event is cancelled with it.
        expect.objectContaining({ id: cancelled.sets[0].id, cancelled: true, session: expect.objectContaining({ id: cancelled.id }) }),
      ],
    })
    // As each one is on its own.
    for (const listed of response.json().sets) expect((await get(`/api/sets/${listed.id}`)).json()).toEqual({ ok: true, set: listed })
  })

  it('leaves out a set once its session is un-announced, or once it is moved to a session that is not announced', async () => {
    const ana = await createArtist('Ana')
    const session = await createSession(PAST(10), [set([ana]), set([ana])])
    const other = await createSession(PAST(11), [set([ana])])
    const hidden = await createSession(PAST(12), [], { announced: false })
    const ids = async () => (await get('/api/sets')).json().sets.map(({ id }: { id: string }) => id)
    expect(await ids()).toEqual([other.sets[0].id, ...session.sets.map(({ id }) => id)])

    // Moved to another event, it goes after its sets.
    await admin('PUT', `/api/admin/sets/${session.sets[0].id}/session`, { session: other.id })
    expect(await ids()).toEqual([other.sets[0].id, session.sets[0].id, session.sets[1].id])
    expect((await get(`/api/sets/${session.sets[0].id}`)).json().set.session.id).toBe(other.id)

    await admin('PUT', `/api/admin/sets/${session.sets[0].id}/session`, { session: hidden.id })
    expect(await ids()).toEqual([other.sets[0].id, session.sets[1].id])
    await announce(other.id, false)
    expect(await ids()).toEqual([session.sets[1].id])
    for (const id of [session.sets[0].id, other.sets[0].id]) {
      expect(await get(`/api/sets/${id}`)).toMatchObject({ statusCode: 404, body: JSON.stringify({ ok: false, error: 'No such set' }) })
    }
  })
})

describe('an unlisted set', () => {
  const unlist = (id: string, unlisted: boolean) => admin('PUT', `/api/admin/sets/${id}/unlisted`, { unlisted })

  it('is no longer public on its own, but stays in its event, as if it had never been recorded, until it is listed again', async () => {
    const [ana, brume] = [await createArtist('Ana'), await createArtist('Brume')]
    const session = await createSession(PAST(10), [
      set([ana], { soundcloudTrack: 'https://soundcloud.com/parking/public-set', youtubeVideo: 'dQw4w9WgXcQ', youtubeVideoOffsetMs: 4500 }),
      set([brume], { soundcloudTrack: 'https://soundcloud.com/parking/other-set' }),
    ])
    const [unlisted, listed] = session.sets.map(({ id }) => id)
    await admin('PUT', `/api/admin/sets/${unlisted}/staff-pick`, { staffPick: true })
    const event = async () => (await get('/api/events')).json().past[0]
    const ids = async (query = '') => (await get(`/api/sets${query}`)).json().sets.map(({ id }: { id: string }) => id)
    const before = await event()
    const publicSet = (await get(`/api/sets/${unlisted}`)).json()
    expect(before.sets[0]).toMatchObject({ cover: expect.any(String), youtubeVideoOffsetMs: 4500, staffPick: true })

    await unlist(unlisted, true)
    // Everything else of the event is as it was, its lineup included, and nothing says that the set is unlisted.
    expect(await event()).toEqual({
      ...before,
      sets: [{ ...before.sets[0], soundcloudTrack: null, youtubeVideo: null, youtubeVideoOffsetMs: 0, cover: null, staffPick: false }, before.sets[1]],
    })
    for (const query of ['', '?recorded=true', '?recorded=false', '?staffPick=true', '?staffPick=false']) expect(await ids(query), query).not.toContain(unlisted)
    expect(await ids()).toEqual([listed])
    expect(await get(`/api/sets/${unlisted}`)).toMatchObject({ statusCode: 404, body: JSON.stringify({ ok: false, error: 'No such set' }) })
    // Its performers' profiles stay public.
    expect(await artistStatus(ana)).toBe(200)

    await unlist(unlisted, false)
    expect(await event()).toEqual(before)
    expect(await ids()).toEqual([unlisted, listed])
    expect((await get(`/api/sets/${unlisted}`)).json()).toEqual(publicSet)
  })

  it('leaves the calendar feed as it is', async () => {
    const session = await createSession(FUTURE(10), [set([await createArtist('Ana')])])
    const lineup = async () => (await get('/calendar.ics')).body.match(/^DESCRIPTION:.*$/m)![0]
    const before = await lineup()
    expect(before).toContain('Ana')
    await unlist(session.sets[0].id, true)
    expect(await lineup()).toBe(before)
  })
})

describe('GET /api/sets/:id', () => {
  it('finds a public set by its id, whatever its case, and no set otherwise', async () => {
    const ana = await createArtist('Ana')
    const session = await createSession(PAST(10), [set([ana])])
    const { id } = session.sets[0]
    const found = (await get(`/api/sets/${id.toUpperCase()}`)).json()
    expect(found).toMatchObject({ ok: true, set: { id, session: { id: session.id } } })
    for (const unknown of [NOBODY, 'not-a-uuid']) {
      const response = await get(`/api/sets/${unknown}`)
      expect(response.statusCode, unknown).toBe(404)
      expect(response.json()).toEqual({ ok: false, error: 'No such set' })
    }
  })
})

// Upcoming and past, as worked out at `now`, which the route gives as the time of the request.
describe('EventsStore.list', () => {
  const idsOf = ({ upcoming, past }: Awaited<ReturnType<EventsStore['list']>>) => ({ upcoming: upcoming.map(({ id }) => id), past: past.map(({ id }) => id) })

  it('has an event as upcoming until its end, then as past', async () => {
    // From 21:00 to 23:00.
    const { id } = await createSession('2026-11-14T21:00-05:00')
    expect(idsOf(await events.list({ now: new Date('2026-11-14T20:59-05:00') }))).toEqual({ upcoming: [id], past: [] })
    expect(idsOf(await events.list({ now: new Date('2026-11-14T22:59:59.999-05:00') }))).toEqual({ upcoming: [id], past: [] })
    expect(idsOf(await events.list({ now: new Date('2026-11-14T23:00-05:00') }))).toEqual({ upcoming: [], past: [id] })
  })

  it('works it out from the time, not from the status', async () => {
    const done = await createSession('2026-11-14T21:00-05:00')
    await admin('PUT', `/api/admin/sessions/${done.id}/status`, { status: 'done' })
    expect(idsOf(await events.list({ now: new Date('2026-11-14T22:00-05:00') }))).toEqual({ upcoming: [done.id], past: [] })
  })

  it('has every upcoming event, the soonest first, but only the 20 most recent past ones, the most recent first', async () => {
    const past: string[] = []
    for (let day = 1; day <= 22; day++) past.push((await createSession(PAST(day))).id)
    const later = await createSession(FUTURE(2))
    const sooner = await createSession(FUTURE(1))
    // A cancelled session can start when another one does, and is then ordered by when it was added: the first added
    // first among upcoming events, and last among past ones.
    async function cancelledAlongside(start: string, elsewhere: string) {
      const session = await createSession(elsewhere)
      await admin('PUT', `/api/admin/sessions/${session.id}/status`, { status: 'cancelled' })
      await admin('PATCH', `/api/admin/sessions/${session.id}`, { start })
      return session.id
    }
    const upcomingAlongside = await cancelledAlongside(FUTURE(1), FUTURE(3))
    const pastAlongside = await cancelledAlongside(PAST(22), PAST(25))
    const listed = idsOf(await events.list({ now: new Date('2026-11-14T21:00-05:00') }))
    expect(listed.upcoming).toEqual([sooner.id, upcomingAlongside, later.id])
    expect(listed.past).toEqual([pastAlongside, ...past.toReversed().slice(0, 19)])
  })

  it('has every event that starts in the time range, upcoming or past', async () => {
    const past: string[] = []
    for (let day = 1; day <= 22; day++) past.push((await createSession(PAST(day))).id)
    const upcoming = (await createSession(FUTURE(1))).id
    const now = new Date('2026-11-14T21:00-05:00')
    expect(idsOf(await events.list({ from: new Date(PAST(1)), now }))).toEqual({ upcoming: [upcoming], past: past.toReversed() })
    expect(idsOf(await events.list({ to: new Date(PAST(3)), now }))).toEqual({ upcoming: [], past: [past[1], past[0]] })
    // From `from`, included, to `to`, excluded, by start: an event going on at `from` isn't in it.
    expect(idsOf(await events.list({ from: new Date(PAST(2)), to: new Date(PAST(4)), now }))).toEqual({ upcoming: [], past: [past[2], past[1]] })
    expect(idsOf(await events.list({ from: new Date('2020-01-02T22:00-05:00'), to: new Date(PAST(4)), now }))).toEqual({ upcoming: [], past: [past[2]] })
  })

  it('leaves out the sessions that are not announced', async () => {
    await createSession(PAST(1), [], { announced: false })
    await createSession(FUTURE(1), [], { announced: false })
    expect(idsOf(await events.list({ now: new Date('2026-11-14T21:00-05:00') }))).toEqual({ upcoming: [], past: [] })
  })
})

describe('GET /calendar.ics', () => {
  it('has the announced sessions, as events, with their lineups, until they are un-announced', async () => {
    const [ana, brume] = [await createArtist('Ana'), await createArtist('Brume')]
    const session = await createSession(FUTURE(10), [set([ana, brume]), set([ana])], { description: 'Une soirée' })
    await createSession(FUTURE(11), [set([brume])], { announced: false })
    // Long past.
    await createSession(PAST(10))

    const response = await get('/calendar.ics')
    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe('text/calendar; charset=utf-8')
    const vevents = response.body.match(/BEGIN:VEVENT[^]*?END:VEVENT/g)
    expect(vevents).toHaveLength(1)
    expect(vevents![0]).toContain(`UID:${session.id}@parking.radio\r\n`)
    expect(vevents![0]).toContain('DTSTART:29900111T020000Z\r\nDTEND:29900111T040000Z\r\nSUMMARY:GUEST MIXES\r\nTRANSP:TRANSPARENT\r\n')
    expect(vevents![0]).toContain('DESCRIPTION:Ana\\nBrume\\n\\nUne soirée\r\nURL:https://parking.radio/programmation\r\n')

    await announce(session.id, false)
    expect((await get('/calendar.ics')).body).not.toContain('BEGIN:VEVENT')
  })
})

describe('EventsStore.feed', () => {
  const since = new Date('2025-11-14T00:00-05:00')

  it('has the events that end after `since`, whatever their status, however far ahead', async () => {
    // One that started before `since` and ends a minute after it, cancelled, so that another can take its time, and one
    // that starts then.
    const ids = [
      (await createSession('2025-11-13T23:00-05:00', [], { durationMinutes: 61 })).id,
      (await createSession('2025-11-14T00:01-05:00')).id,
      (await createSession('2026-06-01T21:00-04:00')).id,
      (await createSession(FUTURE(1))).id,
    ]
    await admin('PUT', `/api/admin/sessions/${ids[0]}/status`, { status: 'cancelled' })
    // One that ends at `since`, exactly, and one that isn't announced.
    await createSession('2025-11-13T23:00-05:00', [], { durationMinutes: 60 })
    await createSession('2026-01-01T21:00-05:00', [], { announced: false })
    expect((await events.feed(since)).map(({ id }) => id).toSorted()).toEqual(ids.toSorted())
  })
})

describe('GET /api/artists/:id', () => {
  it("gives a public artist's profile, without their contact details, their collectives, or who added them", async () => {
    const ana = await createArtist('Ana', JPEG)
    const brume = await createArtist('Brume')
    // A collective that isn't public, which their profile mustn't name.
    await createCollective('Privé', [ana])
    await createSession(FUTURE(1), [set([ana]), set([brume])])
    expect((await get(`/api/artists/${ana}`)).json()).toEqual({
      ok: true,
      artist: {
        id: ana,
        name: 'Ana',
        country: 'CA',
        city: 'Québec',
        genres: ['techno', 'house'],
        bio: 'Une bio',
        links: { soundcloud: 'someone' },
        photo: sizes(`/api/artists/photos/${named(1)}`),
      },
    })
    expect((await get(`/api/artists/${brume}`)).json().artist.photo).toBeNull()
  })

  it('is not found for an artist who is private, like one who does not exist', async () => {
    const alone = await createArtist('Ana')
    const unannounced = await createArtist('Brume')
    await createSession(FUTURE(1), [set([unannounced])], { announced: false })
    for (const id of [alone, unannounced, NOBODY, 'nope']) {
      const response = await get(`/api/artists/${id}`)
      expect(response.statusCode, id).toBe(404)
      expect(response.json()).toEqual({ ok: false, error: 'No such artist' })
    }
  })

  it('makes the performers of an event public, even of a cancelled set, or of a cancelled event, and private again once it is un-announced', async () => {
    const [ana, brume] = [await createArtist('Ana'), await createArtist('Brume')]
    const session = await createSession(FUTURE(1), [set([ana]), set([brume])], { announced: false })
    expect([await artistStatus(ana), await artistStatus(brume)]).toEqual([404, 404])
    await announce(session.id, true)
    await admin('PUT', `/api/admin/sets/${session.sets[1].id}/status`, { status: 'cancelled' })
    expect([await artistStatus(ana), await artistStatus(brume)]).toEqual([200, 200])
    await admin('PUT', `/api/admin/sessions/${session.id}/status`, { status: 'cancelled' })
    expect([await artistStatus(ana), await artistStatus(brume)]).toEqual([200, 200])
    await announce(session.id, false)
    expect([await artistStatus(ana), await artistStatus(brume)]).toEqual([404, 404])
  })

  it('makes an artist private once their set is moved to a session that is not announced', async () => {
    const ana = await createArtist('Ana')
    const announced = await createSession(FUTURE(1), [set([ana])])
    const unannounced = await createSession(FUTURE(2), [], { announced: false })
    expect(await artistStatus(ana)).toBe(200)
    await admin('PUT', `/api/admin/sets/${announced.sets[0].id}/session`, { session: unannounced.id })
    expect(await artistStatus(ana)).toBe(404)
  })

  it('makes the members of a public collective public, even those who do not play, until they leave it', async () => {
    const [ana, brume] = [await createArtist('Ana'), await createArtist('Brume')]
    const ondes = await createCollective('Les Ondes', [ana, brume])
    await createSession(FUTURE(1), [set([ana])], { type: 'takeover', takeover: ondes })
    expect(await artistStatus(brume)).toBe(200)
    await admin('PATCH', `/api/admin/collectives/${ondes}`, { members: [{ id: ana }] })
    expect(await artistStatus(brume)).toBe(404)
  })

  it('leaves the members of a collective whose only takeover is not announced private', async () => {
    const ana = await createArtist('Ana')
    const ondes = await createCollective('Les Ondes', [ana])
    await createSession(FUTURE(1), [], { type: 'takeover', takeover: ondes, announced: false })
    expect(await artistStatus(ana)).toBe(404)
  })
})

describe('GET /api/collectives/:id', () => {
  it("gives a public collective's profile, with its members in order, without its contact's details, or who added it", async () => {
    const [ana, brume] = [await createArtist('Ana'), await createArtist('Brume')]
    const ondes = await createCollective('Les Ondes', [brume, ana], JPEG)
    await createSession(FUTURE(1), [], { type: 'takeover', takeover: ondes })
    expect((await get(`/api/collectives/${ondes}`)).json()).toEqual({
      ok: true,
      collective: {
        id: ondes,
        name: 'Les Ondes',
        country: 'CA',
        city: '',
        description: 'Un collectif',
        links: {},
        members: [
          { id: brume, name: 'Brume' },
          { id: ana, name: 'Ana' },
        ],
        photo: sizes(`/api/collectives/photos/${named(1)}`),
      },
    })
  })

  it('is not found for a collective that is private, like one that does not exist', async () => {
    const ana = await createArtist('Ana')
    const without = await createCollective('Sans', [ana])
    const unannounced = await createCollective('Pas annoncé', [ana])
    // Its artist is public, but that doesn't make it public.
    await createSession(FUTURE(1), [set([ana])])
    await createSession(FUTURE(2), [], { type: 'takeover', takeover: unannounced, announced: false })
    for (const id of [without, unannounced, NOBODY, 'nope']) {
      const response = await get(`/api/collectives/${id}`)
      expect(response.statusCode, id).toBe(404)
      expect(response.json()).toEqual({ ok: false, error: 'No such collective' })
    }
  })

  it('is public while it has a takeover that is an event, even a cancelled one', async () => {
    const ana = await createArtist('Ana')
    const ondes = await createCollective('Les Ondes', [ana])
    const takeover = await createSession(FUTURE(1), [], { type: 'takeover', takeover: ondes })
    await admin('PUT', `/api/admin/sessions/${takeover.id}/status`, { status: 'cancelled' })
    expect(await collectiveStatus(ondes)).toBe(200)
    await announce(takeover.id, false)
    expect(await collectiveStatus(ondes)).toBe(404)
  })

  it('is private, and so are its members, once its takeover is another type of session', async () => {
    const ana = await createArtist('Ana')
    const ondes = await createCollective('Les Ondes', [ana])
    const takeover = await createSession(FUTURE(1), [], { type: 'takeover', takeover: ondes })
    expect([await collectiveStatus(ondes), await artistStatus(ana)]).toEqual([200, 200])
    await admin('PATCH', `/api/admin/sessions/${takeover.id}`, { type: 'guest-mixes', takeover: null })
    expect([await collectiveStatus(ondes), await artistStatus(ana)]).toEqual([404, 404])
  })
})

describe('the photos and flyers of what is public', () => {
  // The URLs of the sizes of the photo of the public artist or collective at `url`, e.g. `/api/artists/<id>`.
  async function photoOf(url: string): Promise<Record<string, string>> {
    const body = (await get(url)).json()
    return (body.artist ?? body.collective).photo
  }

  // The URLs of the sizes of the flyers of the upcoming events, in their order.
  async function flyers(): Promise<Record<string, string>[]> {
    return (await get('/api/events')).json().upcoming.map((event: { flyer: Record<string, string> }) => event.flyer)
  }

  // Expects the public to get a 404, which isn't kept, at each of `urls`.
  async function expectNotFound(urls: string[], error: string) {
    for (const url of urls) {
      const response = await get(url)
      expect(response.statusCode, url).toBe(404)
      expect(response.json()).toEqual({ ok: false, error })
      expect(response.headers['cache-control'], url).toBe('no-store')
    }
  }

  // Gives the artist with `id` the photo of the one with `from`, as if the same photo had been sent for both.
  async function sharePhoto(id: string, from: string) {
    const [{ photoKey, photoType }] = await database.db.select().from(artists).where(eq(artists.id, from))
    await database.db.update(artists).set({ photoKey, photoType }).where(eq(artists.id, id))
  }

  // Gives the session with `id` the flyer of the one with `from`, as if the same flyer had been sent for both.
  async function shareFlyer(id: string, from: string) {
    const [{ flyerKey, flyerType }] = await database.db.select().from(sessions).where(eq(sessions.id, from))
    await database.db.update(sessions).set({ flyerKey, flyerType }).where(eq(sessions.id, id))
  }

  it('are served to anyone as their sizes, never as they were sent, at URLs named after them, which browsers can keep for good, and shared caches for 4 hours', async () => {
    const ana = await createArtist('Ana', JPEG)
    const ondes = await createCollective('Les Ondes', [ana], JPEG)
    await createSession(FUTURE(1), [], { type: 'takeover', takeover: ondes, flyer: JPEG })
    // Stored in that order.
    const [anaPhoto, ondesPhoto, flyer] = photos.photos()
    const [eventFlyer] = await flyers()
    expect(eventFlyer).toEqual(sizes(`/api/events/flyers/${named(3)}`))
    for (const [urls, key] of [
      [await photoOf(`/api/artists/${ana}`), anaPhoto],
      [await photoOf(`/api/collectives/${ondes}`), ondesPhoto],
      [eventFlyer, flyer],
    ] as const) {
      for (const width of [320, 1280] as const) {
        const response = await get(urls[width])
        expect(response.statusCode, urls[width]).toBe(200)
        expect(response.rawPayload).toEqual(photos.size(key, width))
        expect(response.headers).toMatchObject({
          'content-type': 'image/webp',
          'x-content-type-options': 'nosniff',
          'cache-control': 'public, max-age=31536000, s-maxage=14400, immutable',
        })
        expect(response.headers.etag).toBeUndefined()
      }
    }
    expect(photos.read).not.toHaveBeenCalled()
  })

  it("aren't served once what they're of is private, or once they're replaced", async () => {
    const ana = await createArtist('Ana', JPEG)
    const ondes = await createCollective('Les Ondes', [ana], JPEG)
    const takeover = await createSession(FUTURE(1), [], { type: 'takeover', takeover: ondes, flyer: JPEG })
    const [photo, collectivePhoto, [flyer]] = [await photoOf(`/api/artists/${ana}`), await photoOf(`/api/collectives/${ondes}`), await flyers()]
    // The flyer is replaced by another one: its URLs change, and the old ones aren't served anymore.
    const replaced = await app.inject({ method: 'PUT', url: `/api/admin/sessions/${takeover.id}/flyer`, ...multipartBody({ flyer: PNG }), cookies: await sessionCookies() })
    expect(replaced.statusCode).toBe(200)
    const [replacement] = await flyers()
    expect(replacement).not.toEqual(flyer)
    expect((await get(replacement[320])).statusCode).toBe(200)
    await expectNotFound(Object.values(flyer), 'No such flyer')
    // Un-announced, nothing is public anymore.
    await announce(takeover.id, false)
    await expectNotFound([...Object.values(photo), ...Object.values(collectivePhoto)], 'No such photo')
    await expectNotFound(Object.values(replacement), 'No such flyer')
  })

  it('are served while something public of their kind has them, whatever else has them too', async () => {
    const ana = await createArtist('Ana', JPEG)
    const brume = await createArtist('Brume')
    const first = await createSession(FUTURE(1), [set([ana])], { flyer: JPEG })
    const second = await createSession(FUTURE(2), [], { flyer: JPEG })
    // Brume, who's private, has Ana's photo, and the second session the first's flyer.
    await sharePhoto(brume, ana)
    await shareFlyer(second.id, first.id)
    const photo = await photoOf(`/api/artists/${ana}`)
    const [flyer, same] = await flyers()
    // Events with the same flyer give the same URLs.
    expect(same).toEqual(flyer)

    // Ana's photo is served, though Brume, who's private, has it too, but only as an artist's photo.
    expect((await get(photo[320])).statusCode).toBe(200)
    await expectNotFound([photo[320].replace('/api/artists/', '/api/collectives/')], 'No such photo')
    await expectNotFound([photo[320].replace('/api/artists/photos/', '/api/events/flyers/')], 'No such flyer')
    // The flyer is served while an event has it.
    await announce(second.id, false)
    expect((await get(flyer[320])).statusCode).toBe(200)
    // Once neither session is announced, neither Ana nor Brume is public, and neither the photo nor the flyer is served.
    await announce(first.id, false)
    await expectNotFound(Object.values(photo), 'No such photo')
    await expectNotFound(Object.values(flyer), 'No such flyer')
  })

  it("aren't found when nothing public has them, or when the size is missing", async () => {
    const brume = await createArtist('Brume', JPEG)
    await createSession(FUTURE(1), [set([brume])])
    await createSession(FUTURE(2), [], { flyer: JPEG })
    const photo = await photoOf(`/api/artists/${brume}`)
    const [, flyer] = await flyers()
    stored.clear()
    await expectNotFound([photo[1280]], 'This photo has no size 1280 pixels wide')
    await expectNotFound([flyer[320]], 'This flyer has no size 320 pixels wide')
    await expectNotFound(['/api/artists/photos/photo-9/w320.v2.webp', `/api/artists/photos/${'0'.repeat(64)}/w320.v2.webp`], 'No such photo')
    await expectNotFound([`/api/events/flyers/${'0'.repeat(64)}/w320.v2.webp`], 'No such flyer')
  })
})
