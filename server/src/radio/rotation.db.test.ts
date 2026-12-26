import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { multipartBody } from '../api/test-multipart.js'
import { TEST_ADMIN, sessionCookies } from '../team/test-sessions.js'
import type { TestDatabase } from '../db/test-database.js'
import { NO_CREDENTIALS } from './soundcloud-app.js'
import { SoundCloudStatusError } from './soundcloud.js'
import type { SoundCloudClient, TrackRead } from './soundcloud.js'
import { rotationStore } from './rotation-store.js'
import { HLS_STREAM, resetRotation, rotationTestApp, together, trackIdOf } from './test-rotation.js'
import type { RotationTestApp } from './test-rotation.js'
import type { TrackReads } from './track-reads.js'

// The rotation of sets, against a real database (see "The rotation of sets" in docs/design/server/radio.md): its sets are
// added and changed through the team endpoints of sessions, and SoundCloud is faked.

const HOUR = 60 * 60 * 1000
const MINUTE = 60 * 1000
// How long requests wait for the reads of tracks.
const READ_WAIT_MS = 4000

// What SoundCloud says of the tracks, by the link that made their ids (see `trackIdOf`): by default, that they're playable,
// and last an hour. Together, it leaves out those that are missing, and fails when it fails for one of them.
const answers = new Map<string, TrackRead | Error>()
async function readAnswer(trackId: string): Promise<TrackRead> {
  const answer = answers.get(trackId.slice(trackIdOf('').length))
  if (answer instanceof Error) throw answer
  return answer ?? { state: 'playable', durationMs: HOUR }
}
const readAnswers = together(readAnswer)
const readTrack = vi.fn<SoundCloudClient['readTrack']>(readAnswer)
const readTracks = vi.fn<SoundCloudClient['readTracks']>(readAnswers)
// SoundCloud's streams: by default, one on cdn.test for each track (see `rotationTestApp`).
const hlsStream = vi.fn<SoundCloudClient['hlsStream']>(HLS_STREAM)
// The links that lead to the track of another link, by link.
const renamed = new Map<string, string>()
// Whether the credentials of the SoundCloud app are entered.
let entered = true
let testApp: RotationTestApp
let database: TestDatabase
let app: FastifyInstance
let reads: TrackReads
// The app's log's lines, since the test began.
const logs: string[] = []

beforeAll(async () => {
  // Requests stop waiting for the reads of tracks after 4 seconds, rather than 8, for the reads that don't end in time.
  testApp = await rotationTestApp({ readTrack, readTracks }, { entered: () => entered, hlsStream, readWaitMs: READ_WAIT_MS, renamed, logs })
  ;({ database, app, reads } = testApp)
})

afterAll(async () => {
  await app?.close()
  await database?.drop()
})

beforeEach(async () => {
  await resetRotation(testApp)
  logs.length = 0
  answers.clear()
  renamed.clear()
  readTrack.mockReset()
  readTrack.mockImplementation(readAnswer)
  readTracks.mockReset()
  readTracks.mockImplementation(readAnswers)
  hlsStream.mockReset()
  hlsStream.mockImplementation(HLS_STREAM)
  entered = true
})

async function request(method: 'GET' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object) {
  return app.inject({ method, url, payload, cookies: url.startsWith('/api/admin/') ? await sessionCookies() : undefined })
}

// A request that has to succeed.
async function ok(method: 'GET' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object) {
  const response = await request(method, url, payload)
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}

let created = 0
const trackLink = (n: number) => `https://soundcloud.com/parking/set-${n}`
const video = (n: number) => `vid${String(n).padStart(8, '0')}`

type Session = { id: string; title: string; start: string; sets: { id: string; soundcloudTrack: { id: string; url: string } | null }[] }

// Adds an announced session of `count` sets, unless told otherwise, each by its own artist, with a track and a video.
async function createSession(count: number, { announced = true, fields = {} as Record<string, unknown>, day = 1 } = {}): Promise<Session> {
  const sets = []
  for (let i = 0; i < count; i++) {
    const n = ++created
    const artist = JSON.stringify({ name: `Artist ${n}`, country: 'CA', city: 'Québec', genres: ['techno'], bio: '', links: {}, phone: '', email: null })
    const response = await app.inject({ method: 'POST', url: '/api/admin/artists', ...multipartBody({ artist }), cookies: await sessionCookies() })
    expect(response.statusCode, response.body).toBe(200)
    sets.push({
      performers: [{ id: response.json().artist.id }],
      durationMinutes: 60,
      performanceTypes: ['dj'],
      otherPerformanceType: '',
      genres: ['techno'],
      soundcloudTrack: trackLink(n),
      youtubeVideo: video(n),
      applications: [],
      // Which only the team sees.
      tracklist: ['ID - ID'],
      ...fields,
    })
  }
  const session = JSON.stringify({
    start: `2026-10-${String(day).padStart(2, '0')}T21:00-04:00`,
    durationMinutes: 600,
    type: 'guest-mixes',
    takeover: null,
    application: null,
    name: '',
    raEvent: null,
    description: '',
    assignees: [],
    sets,
  })
  const response = await app.inject({ method: 'POST', url: '/api/admin/sessions', ...multipartBody({ session }), cookies: await sessionCookies() })
  expect(response.statusCode, response.body).toBe(200)
  const added: Session = response.json().session
  if (announced) await ok('PUT', `/api/admin/sessions/${added.id}/announced`, { announced: true })
  return added
}

// Why a set can't be streamed.
const NOT_PLAYABLE = { ok: false, error: 'Not a public set that can be played' }
const UNAVAILABLE = { ok: false, error: 'This set cannot be played right now' }

const setIds = (session: Session) => session.sets.map(({ id }) => id)
const linkOf = (session: Session, index: number) => session.sets[index].soundcloudTrack!.url
const putRotation = (sets: string[]) => request('PUT', '/api/admin/radio/rotation', { sets })
const rotation = () => ok('GET', '/api/admin/radio/rotation')
const onAir = (query = '') => ok('GET', `/api/on-air${query}`)
const onAirId = async () => (await onAir()).current?.set.id ?? null

// Makes YouTube have the thumbnails of every set's video, which are then their covers (see sessions/covers.ts).
async function thumbnailsFound() {
  await database.db.execute(
    sql`insert into video_thumbnails select youtube_video_id, true, now() from sets where youtube_video_id is not null on conflict do nothing`,
  )
}

// Makes the set on air have started `ms` earlier than it did.
async function rewind(ms: number) {
  await database.db.execute(sql`update radio_rotation set on_air_started_at = on_air_started_at - ${`${ms} milliseconds`}::interval`)
}

describe('the rotation of sets', () => {
  it('is empty at first, and the radio off air', async () => {
    expect(await onAir()).toEqual({ ok: true, live: null, current: null, upcoming: [] })
    expect(await rotation()).toEqual({ ok: true, updatedBy: null, updatedAt: null, current: null, sets: [] })
  })

  it('puts its first set on air once it is filled, and its tracks read, and gives its sets as their events do', async () => {
    const session = await createSession(3)
    const [a, b, c] = setIds(session)
    await ok('PATCH', `/api/admin/sets/${b}`, { youtubeVideoOffsetMs: -4500 })
    const before = Date.now()
    const changed = (await putRotation([b, a, c])).json()

    expect(readTracks).toHaveBeenCalledExactlyOnceWith([b, a, c].map((id) => session.sets.find((set) => set.id === id)!.soundcloudTrack!.id), expect.anything())
    expect(readTrack).not.toHaveBeenCalled()
    expect(changed).toMatchObject({ ok: true, updatedBy: 'admin@example.com', current: { setId: b } })
    const logged = logs.map((line) => JSON.parse(line)).find((line) => line.msg === 'Changed the rotation of sets of the radio')
    expect(logged).toMatchObject({ sets: 3, by: TEST_ADMIN.id })
    expect(logs.join('')).not.toContain(TEST_ADMIN.email)
    expect(changed.sets.map(({ id, skipped, durationMs }: { id: string; skipped: string[]; durationMs: number }) => [id, skipped, durationMs])).toEqual([
      [b, [], HOUR],
      [a, [], HOUR],
      [c, [], HOUR],
    ])
    const starts = changed.sets.map(({ startsAt }: { startsAt: string }) => Date.parse(startsAt))
    expect(starts[0]).toBeGreaterThanOrEqual(Math.floor(before / 1000) * 1000)
    expect(starts.slice(1)).toEqual([starts[0] + HOUR, starts[0] + 2 * HOUR])
    expect(changed.sets[1].soundcloudTrack.url).toBe(linkOf(session, 0))

    await thumbnailsFound()
    const now = await onAir('?upcoming=4')
    expect(now.current).toEqual({
      set: {
        id: b,
        performers: [{ id: expect.any(String), name: `Artist ${created - 1}` }],
        durationMinutes: 60,
        performanceTypes: ['dj'],
        otherPerformanceType: '',
        genres: ['techno'],
        cancelled: false,
        soundcloudTrack: { id: session.sets[1].soundcloudTrack!.id, url: linkOf(session, 1) },
        youtubeVideo: { id: video(created - 1), url: `https://www.youtube.com/watch?v=${video(created - 1)}` },
        youtubeVideoOffsetMs: -4500,
        cover: `https://i.ytimg.com/vi/${video(created - 1)}/maxresdefault.jpg`,
        staffPick: false,
        session: { id: session.id, title: 'GUEST MIXES', start: '2026-10-01T21:00:00-04:00', takeover: null },
      },
      startedAt: changed.current.startedAt,
      durationMs: HOUR,
    })
    expect(now.upcoming.map(({ set, startsAt }: { set: { id: string }; startsAt: string }) => [set.id, Date.parse(startsAt) - starts[0]])).toEqual([
      [a, HOUR],
      [c, 2 * HOUR],
      [b, 3 * HOUR],
      [a, 4 * HOUR],
    ])
    expect(now.upcoming[0].set.youtubeVideoOffsetMs).toBe(0)
  })

  it('moves along as sets end', async () => {
    const [a, b] = setIds(await createSession(2))
    await putRotation([a, b])
    await rewind(HOUR + MINUTE)
    expect(await onAirId()).toBe(b)
    const moved = await rotation()
    expect(moved.current.setId).toBe(b)
    // From the set on air.
    expect(moved.sets.map(({ id }: { id: string }) => id)).toEqual([b, a])
  })

  it("gives each set's genres, in order, in the rotation, among the sets that can be added, and for one of them", async () => {
    const [a] = setIds(await createSession(1, { fields: { genres: ['ambient', 'techno'] } }))
    const [b] = setIds(await createSession(1, { day: 2, fields: { genres: [] } }))
    const [c] = setIds(await createSession(1, { day: 3, fields: { genres: ['deep-house', 'house'] } }))
    await putRotation([a, b])

    expect((await rotation()).sets.map(({ id, genres }: { id: string; genres: string[] }) => [id, genres])).toEqual([
      [a, ['ambient', 'techno']],
      [b, []],
    ])
    expect(await ok('GET', '/api/admin/radio/rotation/candidates')).toMatchObject({ sets: [{ id: c, genres: ['deep-house', 'house'] }] })
    expect((await ok('GET', `/api/admin/radio/rotation/candidates/${c}`)).set).toMatchObject({ id: c, genres: ['deep-house', 'house'] })
  })

  it('refuses a set twice, a set that does not exist, and one that cannot be added, saying why, and changes nothing then', async () => {
    const [a, b] = setIds(await createSession(2))
    const [hidden] = setIds(await createSession(1, { announced: false, day: 2, fields: { youtubeVideo: null } }))
    const cancelled = setIds(await createSession(1, { day: 3 }))[0]
    await ok('PUT', `/api/admin/sets/${cancelled}/status`, { status: 'cancelled' })
    await putRotation([a])
    const before = await rotation()

    const cases: [string[], number, object][] = [
      [[a, b, a.toUpperCase()], 400, { error: 'A set is only once in the rotation', setIndex: 2 }],
      [[a, 'not-an-id'], 400, { error: 'No such set', setIndex: 1 }],
      [[a, '00000000-0000-4000-8000-000000000000'], 400, { error: 'No such set', setIndex: 1 }],
      [[a, b, hidden], 409, { error: "This set can't be added to the rotation", setIndex: 2, reasons: ['no-youtube-video', 'not-announced'] }],
      [[cancelled], 409, { setIndex: 0, reasons: ['cancelled'] }],
    ]
    for (const [sets, status, body] of cases) {
      const response = await putRotation(sets)
      expect(response.statusCode, JSON.stringify(sets)).toBe(status)
      expect(response.json()).toMatchObject({ ok: false, ...body })
    }
    for (const payload of [{}, { sets: a }, { sets: [a], extra: 1 }]) {
      const response = await request('PUT', '/api/admin/radio/rotation', payload)
      expect(response.statusCode, JSON.stringify(payload)).toBe(400)
    }
    expect(await rotation()).toEqual(before)
    // The candidates are the sets that can be added, and aren't in the rotation.
    expect(await ok('GET', '/api/admin/radio/rotation/candidates')).toMatchObject({ ok: true, total: 1, sets: [{ id: b }] })
  })

  it('keeps a set that cannot be added anymore in its place, skipped, saying why, and puts the next set on air', async () => {
    const session = await createSession(3)
    const [a, b, c] = setIds(session)
    await putRotation([a, b, c])
    const announced = (value: boolean) => ok('PUT', `/api/admin/sessions/${session.id}/announced`, { announced: value })
    await announced(false)
    // Nothing is public anymore.
    expect(await onAir()).toEqual({ ok: true, live: null, current: null, upcoming: [] })
    // From where it comes back on air: after a, the set that was on air last.
    expect((await rotation()).sets.map(({ id, skipped }: { id: string; skipped: string[] }) => [id, skipped])).toEqual([
      [b, ['not-announced']],
      [c, ['not-announced']],
      [a, ['not-announced']],
    ])
    await announced(true)
    expect(await onAirId()).toBe(b)
    await announced(false)
    // The rotation can still be changed without taking them out, and comes back at its first set.
    expect((await putRotation([c, b, a])).statusCode).toBe(200)
    await announced(true)
    expect(await onAirId()).toBe(c)

    await ok('PUT', `/api/admin/sets/${c}/status`, { status: 'cancelled' })
    expect(await onAirId()).toBe(b)
    await ok('PATCH', `/api/admin/sets/${b}`, { youtubeVideo: null })
    expect(await onAirId()).toBe(a)
    expect((await rotation()).sets.map(({ id, skipped, startsAt }: { id: string; skipped: string[]; startsAt: string | null }) => [id, skipped, startsAt !== null])).toEqual([
      [a, [], true],
      [c, ['cancelled'], false],
      [b, ['no-youtube-video'], false],
    ])
  })

  it('skips a set once it is unlisted, going on with the next one, and has it on air again in its place once it is listed', async () => {
    const session = await createSession(3)
    const [a, b, c] = setIds(session)
    await putRotation([a, b])
    const unlist = (id: string, unlisted: boolean) => ok('PUT', `/api/admin/sets/${id}/unlisted`, { unlisted })
    await unlist(a, true)
    expect(await onAir()).toMatchObject({ current: { set: { id: b } }, upcoming: [] })
    expect((await rotation()).sets).toMatchObject([
      { id: b, skipped: [] },
      { id: a, skipped: ['unlisted'], startsAt: null },
    ])
    expect((await request('GET', `/api/sets/${a}/stream`)).statusCode).toBe(404)
    // The only one that can be played.
    await unlist(b, true)
    expect((await onAir()).current).toBeNull()
    await unlist(a, false)
    expect(await onAirId()).toBe(a)

    // Nor can one be added, but one that's there already stays.
    await unlist(c, true)
    expect((await ok('GET', '/api/admin/radio/rotation/candidates')).sets).toEqual([])
    const refused = await putRotation([a, b, c])
    expect(refused.statusCode).toBe(409)
    expect(refused.json()).toMatchObject({ setIndex: 2, reasons: ['unlisted'] })
    expect((await putRotation([b, a])).statusCode).toBe(200)
  })

  it('takes a deleted set, or the sets of a deleted session, out of the rotation, and puts the next one on air', async () => {
    const [a, b] = setIds(await createSession(2))
    const other = await createSession(1, { day: 2 })
    const [c] = setIds(other)
    await putRotation([a, b, c])
    await ok('DELETE', `/api/admin/sets/${a}`)
    expect(await onAirId()).toBe(b)
    expect((await rotation()).sets.map(({ id }: { id: string }) => id)).toEqual([b, c])
    await ok('DELETE', `/api/admin/sessions/${other.id}`)
    expect((await rotation()).sets.map(({ id }: { id: string }) => id)).toEqual([b])
  })

  it('keeps the set on air on air when it stays first, and puts another first set on air from its start', async () => {
    const [a, b, c, d] = setIds(await createSession(4))
    await putRotation([a, b, c, d])
    const { startedAt } = (await rotation()).current
    expect((await putRotation([a, d, c])).json().current).toEqual({ setId: a, startedAt })
    // Given back as it's given, nothing changes.
    const given = await rotation()
    expect((await putRotation(given.sets.map(({ id }: { id: string }) => id))).json()).toMatchObject({ current: { setId: a, startedAt }, sets: given.sets })
    const before = Date.now()
    const other = (await putRotation([c, a, d])).json()
    expect(other.current.setId).toBe(c)
    expect(Date.parse(other.current.startedAt)).toBeGreaterThanOrEqual(Math.floor(before / 1000) * 1000)
    // Taken out: the set after it goes on air.
    expect((await putRotation([a, d])).json().current.setId).toBe(a)
  })

  it('gives when each set goes on air from when the set on air started, as it gives it, to the second', async () => {
    const session = await createSession(4)
    const [a, p, b, c] = setIds(session)
    // Tracks that last an hour and 700 milliseconds, p's too, which is skipped, so that its length isn't counted.
    const length = HOUR + 700
    const states = ['playable', 'preview', 'playable', 'playable'] as const
    states.forEach((state, i) => answers.set(linkOf(session, i), { state, durationMs: length }))
    await putRotation([a, p, b, c])
    // a went on air 600 milliseconds into a second, which the API drops.
    const startedAt = Math.floor(Date.now() / 1000) * 1000 - 10_000
    await database.db.execute(sql`update radio_rotation set on_air_started_at = ${new Date(startedAt + 600).toISOString()}::timestamptz`)
    // When the set k after a goes on air: a's start as given, plus k lengths, to the second.
    const after = (k: number) => Math.floor((startedAt + k * length) / 1000) * 1000

    for (const given of [await rotation(), (await putRotation([a, p, b, c])).json()]) {
      expect(given.current.setId).toBe(a)
      expect(Date.parse(given.current.startedAt)).toBe(startedAt)
      const starts = given.sets.map(({ id, startsAt }: { id: string; startsAt: string | null }) => [id, startsAt && Date.parse(startsAt)])
      expect(starts).toEqual([
        [a, startedAt],
        [p, null],
        [b, after(1)],
        [c, after(2)],
      ])
    }

    const now = await onAir('?upcoming=4')
    expect(Date.parse(now.current.startedAt)).toBe(startedAt)
    expect(now.upcoming.map(({ set, startsAt }: { set: { id: string }; startsAt: string }) => [set.id, Date.parse(startsAt)])).toEqual(
      [b, c, a, b].map((id, i) => [id, after(i + 1)]),
    )
  })

  it('puts a set just added first on air once its track is read, by the time it responds', async () => {
    const [a, b] = setIds(await createSession(2))
    const [x, y] = setIds(await createSession(2, { day: 2 }))
    await putRotation([a, b])
    // a, which comes after it, stays on air until x is read.
    const added = (await putRotation([x, a, b])).json()
    expect(added.current.setId).toBe(x)
    expect(added.sets.map(({ id, skipped }: { id: string; skipped: string[] }) => [id, skipped])).toEqual([
      [x, []],
      [a, []],
      [b, []],
    ])
    // b, which comes after it, goes on air until y is read.
    expect((await putRotation([y, b, a, x])).json().current.setId).toBe(y)
    expect(await onAirId()).toBe(y)
  })

  it('skips a set whose track cannot be played in full, or whose new track has not been read, and only streams the others', async () => {
    const session = await createSession(2)
    const [a, b] = setIds(session)
    answers.set(linkOf(session, 0), { state: 'preview', durationMs: 30_000 })
    await putRotation([a, b])
    // From b, on air.
    expect((await rotation()).sets.map(({ id, skipped }: { id: string; skipped: string[] }) => [id, skipped])).toEqual([
      [b, []],
      [a, ['preview']],
    ])

    // Their streams, as what was read of their tracks for the rotation says, without reading them again.
    readTrack.mockClear()
    expect((await request('GET', `/api/sets/${a}/stream`)).json()).toEqual(NOT_PLAYABLE)
    const stream = await request('GET', `/api/sets/${b}/stream`)
    expect(stream.statusCode, stream.body).toBe(200)
    expect(stream.json()).toEqual({ ok: true, url: expect.stringContaining('https://cdn.test/'), format: 'aac', expiresAt: expect.any(String) })
    expect(readTrack).not.toHaveBeenCalled()

    // Another track: unread until it's read, and its read failing is kept, with why.
    const link = trackLink(999)
    answers.set(link, new Error(`Something quoting ${link}`))
    await ok('PATCH', `/api/admin/sets/${b}`, { soundcloudTrack: link })
    const [, changed] = (await rotation()).sets
    expect(changed).toMatchObject({ skipped: ['unread'], durationMs: null, readError: null })
    await reads.readRotation()
    const [, failed] = (await rotation()).sets
    expect(failed).toMatchObject({ skipped: ['unread'], readError: "SoundCloud can't be reached, or answered unexpectedly" })
    expect(JSON.stringify(await rotation())).not.toContain('Something quoting')
    expect(await onAir()).toEqual({ ok: true, live: null, current: null, upcoming: [] })
  })

  it('responds once it has waited long enough for a read that hangs, which goes on, and is kept once it ends', async () => {
    const [a, b] = setIds(await createSession(2))
    let answer!: () => void
    const held = new Promise<void>((resolve) => (answer = resolve))
    readTracks.mockImplementationOnce(async (trackIds) => {
      await held
      return readAnswers(trackIds)
    })
    // The read ends anyway a while after requests should have stopped waiting for it.
    const late = setTimeout(answer, 2 * READ_WAIT_MS)
    const changed = await putRotation([a, b])
    clearTimeout(late)
    expect(changed.statusCode, changed.body).toBe(200)
    expect(changed.json()).toMatchObject({ current: null, sets: [{ id: a, skipped: ['unread'] }, { id: b, skipped: ['unread'] }] })

    answer()
    await vi.waitFor(async () => expect((await rotation()).sets).toMatchObject([{ skipped: [] }, { skipped: [] }]))
    expect(await onAirId()).toBe(a)
    expect(readTracks).toHaveBeenCalledTimes(1)
  })

  it('goes on as it does anyway once the tracks of a change are read, when it has been changed again meanwhile', async () => {
    const [a, b] = setIds(await createSession(2))
    const [x] = setIds(await createSession(1, { day: 2 }))
    await putRotation([a, b])
    const store = rotationStore(database.db)
    const t1 = Date.now()
    // x, first, is unread, so a goes on.
    const first = await store.replace([x, a], 'admin@example.com', () => t1)
    expect(first.saved).toMatchObject({ setId: a })
    // Then b is put first, before x is read.
    const t2 = t1 + 1000
    expect((await store.replace([b, x, a], 'admin@example.com', () => t2)).saved).toMatchObject({ setId: b, startedAt: t2 })
    await reads.readRotation()
    // Once the first change's reads are done, b has ended: x comes after it, rather than b going on air again.
    const { saved } = await store.afterReads(first, t2 + HOUR + 1)
    expect(saved).toMatchObject({ setId: x, startedAt: t2 + HOUR })
  })

  it('changes the rotation at a time taken once nothing else can change what is on air', async () => {
    const [a, b] = setIds(await createSession(2))
    await putRotation([a, b])
    const clock = vi.fn(() => Date.now())
    let locked!: () => void
    let release!: () => void
    const isLocked = new Promise<void>((resolve) => (locked = resolve))
    const released = new Promise<void>((resolve) => (release = resolve))
    // As a request that's keeping what's on air would.
    const holding = database.db.transaction(async (tx) => {
      await tx.execute(sql`select id from radio_rotation for update`)
      locked()
      await released
    })
    await isLocked
    // Taking a out puts b on air, from then on.
    const replacing = rotationStore(database.db).replace([b], 'admin@example.com', clock)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(clock).not.toHaveBeenCalled()
    release()
    await holding
    const { updatedAt, saved } = await replacing
    expect(clock).toHaveBeenCalledTimes(1)
    const now = clock.mock.results[0].value as number
    expect(updatedAt!.getTime()).toBe(now)
    expect(saved).toMatchObject({ setId: b, startedAt: now })
  })

  it('keeps what was read of a track when reading it again fails', async () => {
    const session = await createSession(1)
    const [a] = setIds(session)
    await putRotation([a])
    answers.set(linkOf(session, 0), new Error('SoundCloud is down'))
    await reads.readRotation()
    const [set] = (await rotation()).sets
    expect(set).toMatchObject({ skipped: [], durationMs: HOUR, readError: "SoundCloud can't be reached, or answered unexpectedly" })
    expect(await onAirId()).toBe(a)
  })

  it('stays consistent when the rotation changes while sets are deleted and what is on air is asked for', async () => {
    const sessions = await Promise.all([1, 2, 3].map((day) => createSession(3, { day })))
    const all = sessions.flatMap(setIds)
    await putRotation(all)
    const results = await Promise.all([
      ...all.slice(0, 6).map((id, i) => putRotation(i % 2 === 0 ? all.slice(i) : all.toReversed())),
      ...all.slice(6).map((id) => request('DELETE', `/api/admin/sets/${id}`)),
      ...all.map(() => request('GET', '/api/on-air')),
    ])
    // A PUT can find that a set it sends was deleted, but nothing fails otherwise, e.g. with a deadlock.
    for (const response of results) expect([200, 400], response.body).toContain(response.statusCode)
    const final = await rotation()
    expect(final.sets.every(({ id }: { id: string }) => !all.slice(6).includes(id))).toBe(true)
    if (final.current) expect(final.sets.map(({ id }: { id: string }) => id)).toContain(final.current.setId)
  })
})

describe("a public set's stream", () => {
  const stream = (id: string) => request('GET', `/api/sets/${id}/stream`)

  it('is got once its track is read, and shared', async () => {
    const session = await createSession(1)
    const [a] = setIds(session)

    const response = await stream(a.toUpperCase())
    expect(response.statusCode, response.body).toBe(200)
    expect(response.json()).toEqual({ ok: true, url: expect.stringContaining('https://cdn.test/'), format: 'aac', expiresAt: expect.any(String) })
    expect(readTrack).toHaveBeenCalledExactlyOnceWith(session.sets[0].soundcloudTrack!.id, expect.anything())
    expect(hlsStream).toHaveBeenCalledExactlyOnceWith(session.sets[0].soundcloudTrack!.id)

    // Within the hour, its track isn't read again, even once it's in the rotation, and its stream is shared.
    await putRotation([a])
    readTrack.mockClear()
    hlsStream.mockClear()
    expect((await stream(a)).json()).toEqual(response.json())
    expect(readTrack).not.toHaveBeenCalled()
    expect(hlsStream).not.toHaveBeenCalled()
  })

  it('says that it is in MP3 when SoundCloud gives it so', async () => {
    const [a] = setIds(await createSession(1))
    hlsStream.mockImplementation(async (trackId) => ({ ...(await HLS_STREAM(trackId)), format: 'mp3' }))
    expect((await stream(a)).json()).toMatchObject({ ok: true, format: 'mp3' })
  })

  it('is got for a cancelled set too, and for a set given another track once that one is read', async () => {
    const [a] = setIds(await createSession(1))
    await ok('PUT', `/api/admin/sets/${a}/status`, { status: 'cancelled' })
    expect((await stream(a)).statusCode).toBe(200)

    const link = trackLink(902)
    await ok('PATCH', `/api/admin/sets/${a}`, { soundcloudTrack: link })
    readTrack.mockClear()
    expect((await stream(a)).statusCode).toBe(200)
    expect(readTrack).toHaveBeenCalledExactlyOnceWith(trackIdOf(link), expect.anything())
    expect(hlsStream).toHaveBeenLastCalledWith(trackIdOf(link))
  })

  it('is not found when the set is not public, has no track, or its track cannot be played in full', async () => {
    const [hidden] = setIds(await createSession(1, { announced: false }))
    const [noTrack] = setIds(await createSession(1, { day: 2, fields: { soundcloudTrack: null } }))
    const [unlisted] = setIds(await createSession(1, { day: 9 }))
    await ok('PUT', `/api/admin/sets/${unlisted}/unlisted`, { unlisted: true })
    for (const id of ['nope', '00000000-0000-4000-8000-000000000000', hidden, noTrack, unlisted]) {
      const response = await stream(id)
      expect(response.statusCode, id).toBe(404)
      expect(response.json()).toEqual(NOT_PLAYABLE)
    }
    expect(readTrack).not.toHaveBeenCalled()

    for (const [i, state] of (['missing', 'unexpected', 'preview', 'blocked', 'not-streamable'] as const).entries()) {
      const session = await createSession(1, { day: 3 + i })
      answers.set(linkOf(session, 0), { state, durationMs: state === 'missing' ? null : 30_000 })
      const response = await stream(setIds(session)[0])
      expect(response.statusCode, state).toBe(404)
      expect(response.json()).toEqual(NOT_PLAYABLE)
    }
    expect(hlsStream).not.toHaveBeenCalled()
  })

  it('goes on with what was last read of its track while it is read again, without waiting for it, and follows it once read', async () => {
    const session = await createSession(1)
    const [a] = setIds(session)
    expect((await stream(a)).statusCode).toBe(200)

    // An hour later, reading it again fails: it goes on as it was read.
    answers.set(linkOf(session, 0), new Error('SoundCloud is down'))
    await database.db.execute(sql`update set_track_reads set attempted_at = attempted_at - interval '1 hour'`)
    expect((await stream(a)).statusCode).toBe(200)
    const [failed] = await vi.waitFor(async () => {
      const rows = await database.db.execute(sql`select error from set_track_reads where error is not null`)
      expect(rows.rows).toHaveLength(1)
      return rows.rows
    })
    expect(failed).toEqual({ error: "SoundCloud can't be reached, or answered unexpectedly" })

    // A minute later, it's read again, while the stream is given as it was read before, until that read ends.
    let answer!: (read: TrackRead) => void
    readTrack.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    await database.db.execute(sql`update set_track_reads set attempted_at = attempted_at - interval '1 minute'`)
    const started = Date.now()
    expect((await stream(a)).statusCode).toBe(200)
    expect(Date.now() - started).toBeLessThan(READ_WAIT_MS / 2)
    await vi.waitFor(() => expect(readTrack).toHaveBeenCalledTimes(3))
    answer({ state: 'preview', durationMs: 30_000 })
    await vi.waitFor(async () => expect((await database.db.execute(sql`select state from set_track_reads`)).rows).toEqual([{ state: 'preview' }]))
    expect((await stream(a)).json()).toEqual(NOT_PLAYABLE)
    expect(readTrack).toHaveBeenCalledTimes(3)
  })

  it('is unavailable while nothing has been read of its track, until it is', async () => {
    const session = await createSession(1)
    const [a] = setIds(session)
    entered = false
    expect((await stream(a)).json()).toEqual(UNAVAILABLE)
    expect(readTrack).not.toHaveBeenCalled()

    // Once the credentials are entered, the track is read again a minute later.
    entered = true
    answers.set(linkOf(session, 0), new Error('SoundCloud is down'))
    await database.db.execute(sql`update set_track_reads set attempted_at = attempted_at - interval '1 minute'`)
    const failed = await stream(a)
    expect(failed.statusCode).toBe(503)
    expect(failed.json()).toEqual(UNAVAILABLE)
    expect(readTrack).toHaveBeenCalledOnce()

    // A read that doesn't end in time goes on, and the stream is got once it has.
    let answer!: (read: TrackRead) => void
    readTrack.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    await database.db.execute(sql`update set_track_reads set attempted_at = attempted_at - interval '1 minute'`)
    expect((await stream(a)).statusCode).toBe(503)
    answer({ state: 'playable', durationMs: HOUR })
    await vi.waitFor(async () => expect((await database.db.execute(sql`select state from set_track_reads`)).rows).toEqual([{ state: 'playable' }]))
    expect((await stream(a)).statusCode).toBe(200)
    expect(hlsStream).toHaveBeenCalledOnce()
  })

  it("is unavailable when SoundCloud doesn't give it, e.g. past its limit, which is logged once", async () => {
    const session = await createSession(2)
    const [a, b] = setIds(session)
    const limited = (trackId: string) => `SoundCloud responded to /tracks/soundcloud:tracks:${trackId}/streams with 429`
    hlsStream.mockImplementation(async (trackId) => {
      throw new SoundCloudStatusError(limited(trackId), 429)
    })
    const errors = vi.spyOn(app.log, 'error')
    try {
      const failed = await stream(a)
      expect(failed.statusCode).toBe(503)
      expect(failed.json()).toEqual(UNAVAILABLE)
      expect((await stream(a)).json()).toEqual(UNAVAILABLE)
      expect((await stream(b)).json()).toEqual(UNAVAILABLE)
      const [trackA, trackB] = session.sets.map(({ soundcloudTrack }) => soundcloudTrack!.id)
      expect(errors.mock.calls).toEqual([
        [{ trackId: trackA, error: limited(trackA) }, expect.any(String)],
        [{ trackId: trackB, error: limited(trackB) }, expect.any(String)],
      ])
    } finally {
      errors.mockRestore()
    }
  })
})

describe('a set that can be added to the rotation', () => {
  const candidate = (id: string) => request('GET', `/api/admin/radio/rotation/candidates/${id}`)
  const candidateSet = async (id: string) => (await ok('GET', `/api/admin/radio/rotation/candidates/${id}`)).set

  it('is given as it would be once added, its track read and kept, so that adding it first puts it on air without reading it again', async () => {
    const [a, b] = setIds(await createSession(2))
    const added = await createSession(1, { day: 2 })
    const [x] = setIds(added)
    await putRotation([a, b])
    readTrack.mockClear()
    answers.set(linkOf(added, 0), { state: 'playable', durationMs: 2 * HOUR })

    await thumbnailsFound()
    const response = await ok('GET', `/api/admin/radio/rotation/candidates/${x.toUpperCase()}`)
    expect(response).toEqual({
      ok: true,
      set: {
        id: x,
        performers: [{ id: expect.any(String), name: `Artist ${created}` }],
        genres: ['techno'],
        soundcloudTrack: { id: added.sets[0].soundcloudTrack!.id, url: linkOf(added, 0) },
        youtubeVideo: { id: video(created), url: `https://www.youtube.com/watch?v=${video(created)}` },
        cover: `https://i.ytimg.com/vi/${video(created)}/maxresdefault.jpg`,
        session: { id: added.id, title: 'GUEST MIXES', start: '2026-10-02T21:00:00-04:00' },
        durationMs: 2 * HOUR,
        readError: null,
        skipped: [],
      },
    })
    expect(readTrack).toHaveBeenCalledTimes(1)
    // Within the hour, it isn't read on its own again, neither when it's asked for, nor when it's added.
    expect(await candidateSet(x)).toEqual(response.set)
    const changed = (await putRotation([x, a, b])).json()
    expect(changed.current.setId).toBe(x)
    expect(changed.sets[0]).toMatchObject({ id: x, durationMs: 2 * HOUR, skipped: [] })
    expect(readTrack).toHaveBeenCalledTimes(1)
  })

  it('says why it would be skipped, and why its read failed, which is tried again a minute later, and read again an hour later', async () => {
    const preview = await createSession(1)
    answers.set(linkOf(preview, 0), { state: 'preview', durationMs: 30_000 })
    expect(await candidateSet(setIds(preview)[0])).toMatchObject({ durationMs: 30_000, readError: null, skipped: ['preview'] })

    const session = await createSession(1, { day: 2 })
    const [x] = setIds(session)
    answers.set(linkOf(session, 0), new Error(`Something quoting ${linkOf(session, 0)}`))
    readTrack.mockClear()
    const failed = await candidateSet(x)
    expect(failed).toMatchObject({ durationMs: null, readError: "SoundCloud can't be reached, or answered unexpectedly", skipped: ['unread'] })
    expect(JSON.stringify(failed)).not.toContain('Something quoting')
    expect(await candidateSet(x)).toEqual(failed)
    expect(readTrack).toHaveBeenCalledTimes(1)

    answers.delete(linkOf(session, 0))
    await database.db.execute(sql`update set_track_reads set attempted_at = attempted_at - ${`${MINUTE} milliseconds`}::interval`)
    expect(await candidateSet(x)).toMatchObject({ durationMs: HOUR, readError: null, skipped: [] })
    expect(readTrack).toHaveBeenCalledTimes(2)

    answers.set(linkOf(session, 0), { state: 'blocked', durationMs: HOUR })
    await database.db.execute(sql`update set_track_reads set attempted_at = attempted_at - interval '1 hour'`)
    expect(await candidateSet(x)).toMatchObject({ skipped: ['blocked'] })
    expect(readTrack).toHaveBeenCalledTimes(3)
  })

  it('says that its track could not be read while the credentials of the SoundCloud app are not entered', async () => {
    const [x] = setIds(await createSession(1))
    entered = false
    expect(await candidateSet(x)).toMatchObject({ durationMs: null, readError: NO_CREDENTIALS, skipped: ['unread'] })
    expect(readTrack).not.toHaveBeenCalled()
  })

  it('is not found when it is not one of the sets that can be added, whose tracks are then not read', async () => {
    const [a] = setIds(await createSession(1))
    const [hidden] = setIds(await createSession(1, { announced: false, day: 2 }))
    const cancelled = setIds(await createSession(1, { day: 3 }))[0]
    await ok('PUT', `/api/admin/sets/${cancelled}/status`, { status: 'cancelled' })
    const [noTrack] = setIds(await createSession(1, { day: 4, fields: { soundcloudTrack: null } }))
    await putRotation([a])
    readTrack.mockClear()
    for (const id of [a, hidden, cancelled, noTrack, 'not-an-id', '00000000-0000-4000-8000-000000000000']) {
      const response = await candidate(id)
      expect(response.statusCode, id).toBe(404)
      expect(response.json()).toEqual({ ok: false, error: 'Not a set that can be added to the rotation' })
    }
    expect(readTrack).not.toHaveBeenCalled()
  })

  it('is read with the rotation when it is changed to add it while it is still being read on its own, and put on air', async () => {
    const [a] = setIds(await createSession(1))
    const [x] = setIds(await createSession(1, { day: 2 }))
    await putRotation([a])
    let answer!: (read: TrackRead) => void
    readTrack.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const asked = candidate(x)
    await vi.waitFor(() => expect(readTrack).toHaveBeenCalledTimes(1))
    expect((await putRotation([x, a])).json().current.setId).toBe(x)
    answer({ state: 'playable', durationMs: HOUR })
    // It's in the rotation by then.
    expect((await asked).statusCode).toBe(404)
    expect(readTrack).toHaveBeenCalledTimes(1)
  })
})

describe("what's read of a set's track", () => {
  // What's kept of what was read, by set: the track it's of, and when it was last asked for.
  async function kept() {
    const { rows } = await database.db.execute<{ set_id: string; track_id: string; attempted_at: string }>(
      sql`select set_id, track_id, attempted_at::text from set_track_reads order by track_id`,
    )
    return rows.map(({ set_id, track_id, attempted_at }) => ({ set: set_id, track: track_id, attemptedAt: attempted_at }))
  }
  const skippedOf = async (id: string) => (await rotation()).sets.find((set: { id: string }) => set.id === id).skipped

  it('is forgotten when the set gets another track, even one it had before, or loses it, or when it or its session is deleted', async () => {
    const session = await createSession(3)
    const [a, b, c] = setIds(session)
    const other = await createSession(1, { day: 2 })
    const [d] = setIds(other)
    await putRotation([a, b, c, d])
    const before = linkOf(session, 0)
    expect((await kept()).map(({ set }) => set).sort()).toEqual([a, b, c, d].sort())

    const link = trackLink(900)
    await ok('PATCH', `/api/admin/sets/${a}`, { soundcloudTrack: link })
    expect((await kept()).map(({ set }) => set)).not.toContain(a)
    expect(await skippedOf(a)).toEqual(['unread'])
    await reads.readRotation()
    expect((await kept()).filter(({ set }) => set === a)).toEqual([{ set: a, track: trackIdOf(link), attemptedAt: expect.any(String) }])
    // Back to the track it had: read again.
    await ok('PATCH', `/api/admin/sets/${a}`, { soundcloudTrack: before })
    expect(await skippedOf(a)).toEqual(['unread'])
    await reads.readRotation()

    await ok('PATCH', `/api/admin/sets/${b}`, { soundcloudTrack: null })
    await ok('DELETE', `/api/admin/sets/${c}`)
    await ok('DELETE', `/api/admin/sessions/${other.id}`)
    expect(await kept()).toEqual([{ set: a, track: trackIdOf(before), attemptedAt: expect.any(String) }])
  })

  it('is kept while the set has its track: when its link is sent again, it is otherwise changed or moved, or taken out of the rotation', async () => {
    const session = await createSession(2)
    const [a, b] = setIds(session)
    const other = await createSession(1, { day: 2 })
    await putRotation([a, b])
    const before = await kept()
    expect(before).toHaveLength(2)

    await ok('PATCH', `/api/admin/sets/${a}`, { soundcloudTrack: linkOf(session, 0), durationMinutes: 90 })
    await ok('PATCH', `/api/admin/sets/${b}`, { durationMinutes: 45 })
    await ok('PUT', `/api/admin/sets/${b}/session`, { session: other.id })
    await putRotation([b])
    await putRotation([a, b])
    expect(await kept()).toEqual(before)
    expect((await rotation()).sets.map(({ skipped }: { skipped: string[] }) => skipped)).toEqual([[], []])
  })

  it('is kept when the set is given another link to its track, which stays on air, where it is, once the track is renamed', async () => {
    const session = await createSession(2)
    const [a, b] = setIds(session)
    await putRotation([a, b])
    await rewind(10 * MINUTE)
    const { current } = await rotation()
    const [before, track, old] = [await kept(), session.sets[0].soundcloudTrack!.id, linkOf(session, 0)]
    const link = `${old}-renamed`
    renamed.set(link, old)

    // SoundCloud can't be reached meanwhile, but by its id, the track is still known.
    readTracks.mockRejectedValue(new Error('SoundCloud is down'))
    const { session: saved } = await ok('PATCH', `/api/admin/sets/${a}`, { soundcloudTrack: link })
    expect(saved.sets[0].soundcloudTrack).toEqual({ id: track, url: link })
    expect(await kept()).toEqual(before)
    expect((await rotation()).current).toEqual(current)
    expect((await request('GET', `/api/sets/${a}/stream`)).statusCode).toBe(200)
  })

  it('takes a deleted track off air once its own request says so too, and keeps one that was only left out', async () => {
    const session = await createSession(2)
    const [a, b] = setIds(session)
    await putRotation([b, a])
    const [trackA, trackB] = session.sets.map(({ soundcloudTrack }) => soundcloudTrack!.id)
    answers.set(linkOf(session, 1), { state: 'missing', durationMs: null })
    readTracks.mockResolvedValue(new Map())
    await reads.readRotation()
    expect(readTrack.mock.calls.map(([trackId]) => trackId)).toEqual([trackB, trackA])
    expect(await skippedOf(b)).toEqual(['missing'])
    expect(await onAirId()).toBe(a)
  })

  it('keeps nothing of a read that ends once its set has another track, or is gone, but keeps the others', async () => {
    const session = await createSession(3)
    const [a, b, c] = setIds(session)
    await putRotation([a, b, c])
    const link = trackLink(901)
    let answer!: () => void
    const held = new Promise<void>((resolve) => (answer = resolve))
    const asked = vi.waitFor(() => expect(readTracks).toHaveBeenCalledTimes(2))
    readTracks.mockImplementationOnce(async (trackIds) => {
      await held
      return new Map(trackIds.map((id) => [id, { state: 'preview', durationMs: 30_000 }]))
    })
    const errors = vi.spyOn(app.log, 'error')
    try {
      const reading = reads.readRotation()
      await asked
      await ok('PATCH', `/api/admin/sets/${a}`, { soundcloudTrack: link })
      await ok('DELETE', `/api/admin/sets/${b}`)
      // Read meanwhile, with its new track.
      await reads.readRotation()
      const fresh = (await kept()).filter(({ set }) => set === a)
      expect(fresh).toEqual([{ set: a, track: trackIdOf(link), attemptedAt: expect.any(String) }])

      answer()
      await reading
      expect((await kept()).map(({ set }) => set).sort()).toEqual([a, c].sort())
      expect((await kept()).filter(({ set }) => set === a)).toEqual(fresh)
      expect(await skippedOf(a)).toEqual([])
      expect(await skippedOf(c)).toEqual(['preview'])
      expect(errors).not.toHaveBeenCalled()
    } finally {
      errors.mockRestore()
    }
  })
})
