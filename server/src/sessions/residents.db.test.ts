import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import Fastify from 'fastify'
import fastifyCookie from '@fastify/cookie'
import { and, eq, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { useZodSchemas } from '../api/schemas.js'
import { multipartBody } from '../api/test-multipart.js'
import { NO_PHOTOS } from '../artists/test-photos.js'
import { artists, sessionAssignees, sessions, sets, users } from '../db/schema.js'
import { testDatabase } from '../db/test-database.js'
import type { TestDatabase } from '../db/test-database.js'
import { acceptSessions, sessionCookies } from '../team/test-sessions.js'
import { sessionsRoutes } from './routes.js'
import { SESSIONS_LOCK, lockSessions, sessionsStore } from './store.js'

// What residents change of sessions, against a real database (see "Assignees" in docs/design/server/sessions.md): only
// the sessions they're among the assignees of, and their sets, but never their assignees, which are checked along with
// the change.
// Which endpoints are for residents at all is checked by team/access.test.ts.

let database: TestDatabase
let app: FastifyInstance
// The resident, another team member, and an artist, who plays the sets, by their ids.
let resident: string
let other: string
let artist: string

const NOT_THE_ASSIGNEE = { ok: false, error: "Only staff, admins and the session's assignees can do this" }
const ASSIGNEES_FOR_STAFF = { ok: false, error: "Only staff and admins can change a session's assignees" }

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

// A request as an admin, or as the resident.
async function asAdmin(method: Method, url: string, payload?: object) {
  return app.inject({ method, url, payload, cookies: await sessionCookies() })
}
async function asResident(method: Method, url: string, payload?: object) {
  return app.inject({ method, url, payload, cookies: await sessionCookies({ id: resident, email: 'resident@example.com', sessionVersion: 0 }) })
}

// A new set, played by the artist `performer`, by their id.
function newSet(performer: string) {
  return { performers: [{ id: performer }], durationMinutes: 60, performanceTypes: [], otherPerformanceType: '', genres: [], soundcloudTrack: null, youtubeVideo: null, applications: [] }
}

// Adds a session with a set, as an admin, assigned to `assignees`, and returns their ids.
let day = 1
async function sessionWithSet(assignees: string[], fields: object = {}): Promise<{ session: string; set: string; start: string }> {
  const start = `2026-11-${String(day++).padStart(2, '0')}T21:00-05:00`
  const session = { start, durationMinutes: 120, type: 'guest-mixes', takeover: null, application: null, name: '', raEvent: null, description: '', assignees, ...fields }
  const added = await app.inject({
    method: 'POST',
    url: '/api/admin/sessions',
    ...multipartBody({ session: JSON.stringify({ ...session, sets: [newSet(artist)] }) }),
    cookies: await sessionCookies(),
  })
  expect(added.statusCode, added.body).toBe(200)
  const { id, sets } = added.json().session
  return { session: id, set: sets[0].id, start }
}

// Every session, with its assignees, and set, as the database has them, to tell that a request changed nothing.
async function everything() {
  return {
    sessions: await database.db.select().from(sessions).orderBy(sessions.id),
    assignees: await database.db.select().from(sessionAssignees).orderBy(sessionAssignees.sessionId, sessionAssignees.userId),
    sets: await database.db.select().from(sets).orderBy(sets.id),
  }
}

// Every request a resident can send about the session `session` and its set `set`, whose sets can be moved to `to`,
// but deleting the set, which the tests send on its own.
function requests({ session, set }: { session: string; set: string }, to: string): [Method, string, object?][] {
  return [
    ['PATCH', `/api/admin/sessions/${session}`, { name: 'SOIRÉE' }],
    ['DELETE', `/api/admin/sessions/${session}/flyer`],
    ['PUT', `/api/admin/sessions/${session}/status`, { status: 'done' }],
    ['PUT', `/api/admin/sessions/${session}/announced`, { announced: true }],
    ['PUT', `/api/admin/sessions/${session}/notes`, { notes: 'Deux platines' }],
    ['PATCH', `/api/admin/sets/${set}`, { durationMinutes: 45 }],
    ['PUT', `/api/admin/sets/${set}/status`, { status: 'done' }],
    ['PUT', `/api/admin/sets/${set}/unlisted`, { unlisted: true }],
    ['PUT', `/api/admin/sets/${set}/position`, { position: 0 }],
    ['PUT', `/api/admin/sets/${set}/session`, { session: to }],
    // Last, since the set's session is then another one.
    ['POST', `/api/admin/sessions/${session}/sets`, newSet('00000000-0000-4000-8000-000000000000')],
  ]
}

// Waits until `request` waits for the sessions' lock, which the test holds, in this test's own database, since the
// other test files run on the same server meanwhile. Fails if it's answered first, without having waited for it.
async function untilWaitingForTheLock(request: Promise<unknown>) {
  let answered = false
  request.then(
    () => (answered = true),
    () => (answered = true),
  )
  for (;;) {
    const { rows } = await database.db.execute<{ waiting: boolean }>(
      sql`select exists (select from pg_locks where locktype = 'advisory' and not granted and objid = ${SESSIONS_LOCK} and database = (select oid from pg_database where datname = current_database())) as waiting`,
    )
    if (rows[0].waiting) return
    if (answered) throw new Error("The request was answered without waiting for the sessions' lock")
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

beforeAll(async () => {
  process.env.JWT_SECRET = 'test-secret'
  database = await testDatabase()
  ;[{ id: resident }, { id: other }] = await database.db
    .insert(users)
    .values([
      { email: 'resident@example.com', passwordHash: 'hash', role: 'resident' },
      { email: 'other@example.com', passwordHash: 'hash', role: 'resident' },
    ])
    .returning({ id: users.id })
  ;[{ id: artist }] = await database.db
    .insert(artists)
    .values({ name: 'Ana', country: 'CA', city: 'Québec', genres: [], bio: '', links: {}, phone: '' })
    .returning({ id: artists.id })
  app = Fastify()
  useZodSchemas(app)
  await app.register(fastifyCookie)
  acceptSessions(app, { [resident]: 'resident' })
  await app.register(sessionsRoutes, { store: sessionsStore(database.db), photos: NO_PHOTOS, resolveTrack: async () => null })
})

afterAll(async () => {
  await app?.close()
  await database?.drop()
})

beforeEach(async () => {
  await database.db.execute(sql`truncate sessions cascade`)
})

describe("a resident's requests", () => {
  it('change the sessions they are among the assignees of, and their sets, moved between two of them, and deleted, included', async () => {
    const mine = await sessionWithSet([resident])
    // Along with another team member.
    const alsoMine = await sessionWithSet([other, resident])
    for (const [method, url, payload] of requests(mine, alsoMine.session)) {
      const response = await asResident(method, url, payload)
      // The performer of the set that's added doesn't exist, which is only checked once the session is.
      if (method === 'POST') expect({ status: response.statusCode, body: response.json() }, url).toEqual({ status: 400, body: { ok: false, error: 'No such artist' } })
      else expect(response.statusCode, `${method} ${url}: ${response.body}`).toBe(200)
    }
    const [changed] = await database.db.select().from(sessions).where(eq(sessions.id, mine.session))
    expect(changed).toMatchObject({ name: 'SOIRÉE', status: 'done', announced: true, notes: 'Deux platines', updatedBy: 'resident@example.com' })
    const [set] = await database.db.select().from(sets).where(eq(sets.id, mine.set))
    expect(set).toMatchObject({ sessionId: alsoMine.session, durationMinutes: 45, status: 'done', unlisted: true, unlistedUpdatedBy: 'resident@example.com' })

    // A set of their own artist's, which plans the session again.
    const added = await asResident('POST', `/api/admin/sessions/${mine.session}/sets`, newSet(artist))
    expect(added.statusCode, added.body).toBe(200)
    expect(added.json().session).toMatchObject({ status: 'planned', sets: [{ performers: [{ id: artist }], status: 'planned', createdBy: 'resident@example.com' }] })

    // The other session's own set, which was planned, which leaves it with the set that was moved to it, which is done,
    // which makes it done.
    const deleted = await asResident('DELETE', `/api/admin/sets/${alsoMine.set}`)
    expect(deleted.statusCode, deleted.body).toBe(200)
    expect(deleted.json().session).toMatchObject({ id: alsoMine.session, status: 'done', sets: [{ id: mine.set }] })
    expect(await database.db.select().from(sets).where(eq(sets.id, alsoMine.set))).toEqual([])
    const [done] = await database.db.select().from(sessions).where(eq(sessions.id, alsoMine.session))
    expect(done).toMatchObject({ status: 'done', statusUpdatedBy: 'resident@example.com' })
  })

  it("are refused about another team member's session, or one without assignees, changing nothing", async () => {
    const mine = await sessionWithSet([resident])
    for (const assignees of [[other], []]) {
      const theirs = await sessionWithSet(assignees)
      const before = await everything()
      for (const [method, url, payload] of [...requests(theirs, theirs.session), ['DELETE', `/api/admin/sets/${theirs.set}`] as const]) {
        const response = await asResident(method, url, payload)
        expect({ status: response.statusCode, body: response.json() }, `${method} ${url}`).toEqual({ status: 403, body: NOT_THE_ASSIGNEE })
      }
      // A set is moved neither from one of their sessions to another's, nor the other way around.
      for (const [set, to] of [
        [mine.set, theirs.session],
        [theirs.set, mine.session],
      ]) {
        const response = await asResident('PUT', `/api/admin/sets/${set}/session`, { session: to })
        expect({ status: response.statusCode, body: response.json() }).toEqual({ status: 403, body: NOT_THE_ASSIGNEE })
      }
      expect(await everything()).toEqual(before)
    }
  })

  it("can't change the assignees of a session, even their own, but can send them as they are, in any order", async () => {
    const mine = await sessionWithSet([other, resident])
    const before = await everything()
    for (const assignees of [[resident], [other], [], [other, resident, 'not-an-id'], [other, resident, '00000000-0000-4000-8000-000000000000']]) {
      const response = await asResident('PATCH', `/api/admin/sessions/${mine.session}`, { name: 'SOIRÉE', assignees })
      expect({ status: response.statusCode, body: response.json() }, String(assignees)).toEqual({ status: 403, body: ASSIGNEES_FOR_STAFF })
    }
    expect(await everything()).toEqual(before)
    const kept = await asResident('PATCH', `/api/admin/sessions/${mine.session}`, { name: 'SOIRÉE', assignees: [resident.toUpperCase(), other, resident] })
    expect(kept.statusCode, kept.body).toBe(200)
    expect(kept.json().session.name).toBe('SOIRÉE')
    expect(kept.json().session.assignees.map(({ id }: { id: string }) => id).toSorted()).toEqual([other, resident].toSorted())
    // Staff and admins change them.
    expect((await asAdmin('PATCH', `/api/admin/sessions/${mine.session}`, { assignees: [other] })).json().session.assignees).toMatchObject([{ id: other }])
  })

  it('are refused once the session, or the set, is found, before anything else is checked against what is saved', async () => {
    const mine = await sessionWithSet([resident])
    const theirs = await sessionWithSet([other])
    // A 404 comes first.
    const missing = '00000000-0000-4000-8000-000000000000'
    expect((await asResident('PATCH', `/api/admin/sessions/${missing}`, { name: 'X' })).statusCode).toBe(404)
    expect((await asResident('PUT', `/api/admin/sets/${missing}/session`, { session: mine.session })).statusCode).toBe(404)
    expect((await asResident('DELETE', `/api/admin/sets/${missing}`)).statusCode).toBe(404)
    // Then the set's session, then whether the other one exists, then whether it's theirs.
    expect((await asResident('PUT', `/api/admin/sets/${theirs.set}/session`, { session: missing })).json()).toEqual(NOT_THE_ASSIGNEE)
    expect((await asResident('PUT', `/api/admin/sets/${mine.set}/session`, { session: missing })).json()).toEqual({ ok: false, error: 'No such session' })
    // Before the rules: their session overlapping another, and a session of type other without a name, with an assignee
    // that's no team member's. Whether the session is theirs comes before whether its assignees change.
    for (const [url, payload, error] of [
      [`/api/admin/sessions/${theirs.session}`, { start: mine.start }, NOT_THE_ASSIGNEE],
      [`/api/admin/sessions/${mine.session}`, { assignees: [resident, missing], type: 'other' }, ASSIGNEES_FOR_STAFF],
      [`/api/admin/sessions/${theirs.session}`, { assignees: [resident] }, NOT_THE_ASSIGNEE],
    ] as const) {
      const response = await asResident('PATCH', url, payload)
      expect({ status: response.statusCode, body: response.json() }, url).toEqual({ status: 403, body: error })
    }
    // A set of a cancelled session that isn't theirs is refused, rather than said to be in a cancelled session.
    await asAdmin('PUT', `/api/admin/sessions/${theirs.session}/status`, { status: 'cancelled' })
    const uncancelled = await asResident('PUT', `/api/admin/sets/${theirs.set}/status`, { status: 'planned' })
    expect({ status: uncancelled.statusCode, body: uncancelled.json() }).toEqual({ status: 403, body: NOT_THE_ASSIGNEE })
  })

  it('are refused about a session they are taken from the assignees of while they wait to be saved', async () => {
    // Each request, about the resident's session and its set, which can be moved to their session `to`, and which of the
    // two is reassigned.
    type Request = (mine: { session: string; set: string }, to: string) => [Method, string, object?]
    for (const [request, assigned] of [
      [({ session }) => ['PATCH', `/api/admin/sessions/${session}`, { name: 'SOIRÉE' }], 'session'],
      // The routes that add or change a set check the session before the lock too, which they find theirs then.
      [({ session }) => ['POST', `/api/admin/sessions/${session}/sets`, newSet(artist)], 'session'],
      [({ set }) => ['PATCH', `/api/admin/sets/${set}`, { durationMinutes: 45 }], 'session'],
      [({ set }) => ['PUT', `/api/admin/sets/${set}/status`, { status: 'done' }], 'session'],
      [({ set }) => ['DELETE', `/api/admin/sets/${set}`], 'session'],
      // The session the set is moved to.
      [({ set }, to) => ['PUT', `/api/admin/sets/${set}/session`, { session: to }], 'to'],
    ] satisfies [Request, 'session' | 'to'][]) {
      const mine = await sessionWithSet([resident])
      const to = (await sessionWithSet([other, resident])).session
      const [method, path, payload] = request(mine, to)
      const before = await everything()
      const reassigned = assigned === 'session' ? mine.session : to
      let pending: ReturnType<typeof asResident> | undefined
      await database.db.transaction(async (tx) => {
        await lockSessions(tx)
        await tx.delete(sessionAssignees).where(and(eq(sessionAssignees.sessionId, reassigned), eq(sessionAssignees.userId, resident)))
        await tx.insert(sessionAssignees).values({ sessionId: reassigned, userId: other }).onConflictDoNothing()
        pending = asResident(method, path, payload)
        await untilWaitingForTheLock(pending)
      })
      const response = await pending!
      expect({ status: response.statusCode, body: response.json() }, path).toEqual({ status: 403, body: NOT_THE_ASSIGNEE })
      const assignees = before.assignees.filter((row) => row.sessionId !== reassigned)
      const after = await everything()
      expect(after).toEqual({ ...before, assignees: expect.arrayContaining([...assignees, { sessionId: reassigned, userId: other }]) })
      expect(after.assignees).toHaveLength(assignees.length + 1)
    }
  })
})
