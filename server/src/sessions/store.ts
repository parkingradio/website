import { and, arrayOverlaps, asc, count, desc, eq, exists, gt, gte, inArray, isNotNull, isNull, lt, ne, not, or, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { violatesConstraint } from '../api/errors.js'
import { forgetApprovalsNoLongerOverlapping } from '../calendar/approvals.js'
import type { NotesChange, Reference, TeamMemberReference } from '../api/schemas.js'
import { REJECTED_APPLICATION } from '../applications/fields.js'
import type { ApplicationDecision } from '../applications/fields.js'
import type { GenreId } from '../artists/profile.js'
import type { NewPhoto } from '../artists/store.js'
import type { Queryable } from '../db/connection.js'
import { applications, artists, collectives, sessionAssignees, sessions, setApplications, setPerformers, sets, setTrackReads, users, videoThumbnails } from '../db/schema.js'
import { ASSIGNEES_FOR_STAFF, NOT_THE_ASSIGNEE } from '../team/roles.js'
import { isUuid } from '../db/uuid.js'
import {
  NOT_AN_ACTIVE_TEAM_MEMBER,
  NOT_THE_SESSIONS_APPLICATION,
  NOT_THE_SETS_APPLICATION,
  NO_SUCH_APPLICATION,
  ONE_APPLICATION_PER_PERFORMER,
  NO_SUCH_ARTIST,
  NO_SUCH_COLLECTIVE,
  NO_SUCH_SESSION,
  NO_SUCH_TEAM_MEMBER,
  brokenSessionRule,
  brokenSetRule,
} from './fields.js'
import type { BrokenRule, SentPerformer, Status } from './fields.js'

// Keeps sessions, their sets and the sets' performers in the database (see docs/design/server/sessions.md).

// The application a session comes from, as it gives it, and one a set comes from, with its artist.
export type StoredApplicationLink = { id: string; receivedAt: Date }
export type StoredSetApplication = StoredApplicationLink & { artistId: string }

// A set, as the database keeps it, with its performers, in order, its applications, in the order of their artists among
// its performers, and whether YouTube was last found to have its video's thumbnail, for its cover (see sessions/covers.ts).
// Its position is its place among its session's sets, from 0 (see "sets" in db/schema.ts).
export type SetRow = typeof sets.$inferSelect
export type StoredSet = SetRow & { performers: Reference[]; applications: StoredSetApplication[]; hasCover: boolean }

// A session, as the database keeps it, with the collective whose takeover it is, its application, its assignees, by
// email, as the team's list has them, and its sets, in order.
export type SessionRow = typeof sessions.$inferSelect
export type StoredSession = SessionRow & {
  takeover: Reference | null
  application: StoredApplicationLink | null
  assignees: TeamMemberReference[]
  sets: StoredSet[]
}
// A set, with its session.
export type StoredSetWithSession = { set: StoredSet; session: StoredSession }
// A session's row, with its assignees.
type AssignedSessionRow = SessionRow & Pick<StoredSession, 'assignees'>
// A session without its sets, which the calendar only counts (see `forCalendar`).
export type SessionWithoutSets = Omit<StoredSession, 'sets'>

// What a session stores of `flyer`, a flyer that was stored, or null for none: where it's stored (see `Photos` in
// artists/store.ts), and its MIME type, or nulls.
export function flyerColumns(flyer: Pick<NewPhoto, 'key' | 'type'> | null) {
  return { flyerKey: flyer?.key ?? null, flyerType: flyer?.type ?? null }
}

// What's saved of a session, or a set, when it's added or changed: everything but who did it, and its status, a
// session's flyer (see `flyerColumns`), and a set's position, which the store gives it. A session's assignees, and a
// set's applications, by their ids, without duplicates, in any order, are saved apart from its row, like a set's
// performers.
export type SessionChanges = Pick<
  SessionRow,
  'startAt' | 'durationMinutes' | 'type' | 'name' | 'takeoverId' | 'applicationId' | 'raEventId' | 'description'
> & { assigneeIds: string[] }
export type SetChanges = Pick<
  SetRow,
  | 'durationMinutes'
  | 'performanceTypes'
  | 'otherPerformanceType'
  | 'genres'
  | 'soundcloudTrackId'
  | 'soundcloudTrackUrl'
  | 'youtubeVideoId'
> &
  // Left out when a set is added, 0 and none.
  Partial<Pick<SetRow, 'youtubeVideoOffsetMs' | 'tracklist'>> & { performers: SentPerformer[]; applicationIds: string[] }
// Who changes a status, and when, and to what.
export type StatusChangedBy = { statusUpdatedBy: string; statusUpdatedAt: Date }
export type StatusChange = StatusChangedBy & { status: Status }
export type AnnouncedChange = Pick<SessionRow, 'announced'> & { announcedUpdatedBy: string; announcedUpdatedAt: Date }
export type StaffPickChange = Pick<SetRow, 'staffPick'> & { staffPickUpdatedBy: string; staffPickUpdatedAt: Date }
export type UnlistedChange = Pick<SetRow, 'unlisted'> & { unlistedUpdatedBy: string; unlistedUpdatedAt: Date }
export type NewSet = SetChanges & { createdBy: string }

// Thrown when a session or a set can't be saved. When it's about one of the sets added with a session, `setIndex` is that
// set's place among them, from 0.
class Refused extends Error {
  setIndex?: number
}

// Thrown when a session or a set can't be saved because the takeover's collective, one of its performers, its
// applications, or one of its assignees, doesn't exist. The message says which.
export class NoSuchReference extends Refused {}

// Thrown when a change would make a session or a set break a rule that involves several of its fields, with the fields
// it doesn't change as they are (see `brokenSessionRule` in sessions/fields.ts, and `checkAnnounced`), its applications
// (see `checkSessionApplication` and `checkSetApplications`), or its assignees (see `checkAssignees`). The message says
// which.
export class BrokenFields extends Refused {}

// `row` as `changes` would leave it: a field they don't have, or have as undefined, stays as it is, as Drizzle leaves a
// column when it's given undefined.
function changed<Row extends object>(row: Row, changes: Partial<Row>): Row {
  return { ...row, ...Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined)) }
}

// Throws a BrokenFields with the rule that's `broken`, if there's one.
function check(broken: BrokenRule | null) {
  if (broken) throw new BrokenFields(broken.message)
}

// Thrown when saving a session or a set, or deleting a collective that has takeovers, would break one of the rules of
// sessions. The message says which, and `session` and `set` are what's in the way: `set` is a set, if it's one, and
// `session` is the session in the way, or that set's. Both are null when what's in the way isn't another session or set,
// e.g. a rejected application (see `checkUncancelled`), when it's another of the sets added with a session, which isn't
// saved, whose place among them is then `otherSetIndex`, and otherwise only if it can't be found anymore, which only
// something outside the server could cause (see `checkingRules`).
export class Conflict extends Refused {
  session: StoredSession | null
  set: StoredSet | null
  otherSetIndex?: number

  constructor(message: string, session: StoredSession | null, set: StoredSet | null = null, otherSetIndex?: number) {
    super(message)
    this.session = session
    this.set = set
    this.otherSetIndex = otherSetIndex
  }
}

// Thrown when a resident's request is about a session they aren't among the assignees of, or changes a session's
// assignees (see "Assignees" in docs/design/server/sessions.md). The message says which.
export class Forbidden extends Error {}

// Whether the team member `userId` is among the assignees of `session`.
export const isAssignee = (session: Pick<StoredSession, 'assignees'>, userId: string): boolean => session.assignees.some(({ id }) => id === userId)

// Whether `session` can be changed by whoever `onlyAssignedTo` says, as `sessionsLimitedTo` in team/roles.ts gives it:
// anyone when it's null, and otherwise only its assignees.
export function mayChange(session: Pick<StoredSession, 'assignees'>, onlyAssignedTo: string | null): boolean {
  return onlyAssignedTo === null || isAssignee(session, onlyAssignedTo)
}

// Throws a Forbidden unless `session` can be changed by whoever `onlyAssignedTo` says (see `mayChange`). The methods of
// the store that change a session, or its sets, check it in their transaction, which holds the sessions' lock, so that
// the session's assignees can't change in the meantime (see `lockSessions`).
function checkAssigned(session: Pick<StoredSession, 'assignees'>, onlyAssignedTo: string | null) {
  if (!mayChange(session, onlyAssignedTo)) throw new Forbidden(NOT_THE_ASSIGNEE)
}

// Whether `a` and `b` have the same ids, whatever their order, e.g. a session's assignees. Neither has duplicates.
function sameIds(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id))
}

export const SESSION_CANCELLED = 'This session is cancelled'
export const ANNOUNCED_HAS_START = 'An announced session has a start'
export const HAS_RA_EVENT = 'This session already has an event on RA'
export const STAFF_PICK_NEEDS_LINKS = 'A set needs a SoundCloud track and a YouTube video to be made a staff pick'
export const HAS_BROADCAST = "This set has a live planned on YouTube, which has to be deleted first, from the set's page"

// The rules of sessions that the database enforces, by the constraint that enforces each one, with how to find what's
// in the way of the session or the set that broke it, as it would have been saved.
type SetLinks = Pick<SetRow, 'soundcloudTrackId' | 'youtubeVideoId'>
type Rule<Saved> = { message: string; other: (saved: Saved) => SQL }

const SESSION_RULES: Record<string, Rule<Pick<SessionRow, 'startAt' | 'durationMinutes'>>> = {
  sessions_no_overlap: {
    message: 'Another session overlaps this one',
    // Like the constraint, which only fails for a session with a start.
    other: ({ startAt, durationMinutes }) =>
      sql`${sessions.status} <> 'cancelled' and session_period(${sessions.startAt}, ${sessions.durationMinutes}) && session_period(${startAt!.toISOString()}::timestamptz, ${durationMinutes}::integer)`,
  },
}

const SET_RULES: Record<string, Rule<SetLinks>> = {
  sets_soundcloud_track_id_idx: {
    message: "This SoundCloud track is another set's",
    // A unique index never fails on null.
    other: (set) => eq(sets.soundcloudTrackId, set.soundcloudTrackId!),
  },
  sets_youtube_video_id_idx: {
    message: "This YouTube video is another set's",
    other: (set) => eq(sets.youtubeVideoId, set.youtubeVideoId!),
  },
}

// The sessions, and their sets, as the admin pages manage them. Each method that's about one session or set returns null
// when there's no such session or set, which is the case of any id that isn't a UUID. Those that save a set return its
// session, as it is then. Those that change a session, or its sets, take `onlyAssignedTo`, which says whose sessions
// they can change, and throw a Forbidden, once the session is found, before anything else, when it isn't one of them
// (see `checkAssigned`).
export type SessionsStore = {
  // Those without a start first, the most recently added first, then the others, the most recent first, by start, then
  // by when they were added. With `artist`, only the sessions with a set that artist played, and with `takeover`, only
  // that collective's takeovers: none when there's no such artist or collective. With `from` or `to`, only those that
  // start at or after `from` and before `to`, which leaves out those without a start.
  list(filter?: { artist?: string; takeover?: string; from?: Date; to?: Date }): Promise<StoredSession[]>
  // What the calendar needs, each in the order of `list` (see "The calendar" in docs/design/server/calendar.md): the
  // sessions it gives in full, with their sets, those with a start that take some of the time from `range.from` to
  // `range.to`, whatever their status, and those without a start that aren't cancelled, and, without their sets, the
  // others that count toward its conflicts, those with a start that aren't cancelled and take some of `window`.
  forCalendar(range: { from: Date; to: Date }, window: { from: Date; to: Date }): Promise<{ given: StoredSession[]; others: SessionWithoutSets[] }>
  // The sessions that count toward the calendar's conflicts and take some of `window`, those with a start that aren't
  // cancelled, without their sets, in the order of `list`.
  counted(window: { from: Date; to: Date }): Promise<SessionWithoutSets[]>
  get(id: string): Promise<StoredSession | null>
  // Adds a session, as "planned", and `sets` to it, in order, as `addSet` would add each one, all of them or none.
  // Throws a NoSuchReference, a BrokenFields or a Conflict, with the `setIndex` of the set it's about, if it's about
  // one. `flyer` is its flyer, once it's stored, or null for none.
  create(session: SessionChanges & { flyer: NewPhoto | null; createdBy: string }, sets: NewSet[]): Promise<StoredSession>
  // Changes the session's fields that `changes` has, and its flyer when it has one: a new one, once it's stored, or
  // null to remove it, but not its status, whether it's announced, or its sets. Returns the session as it was, so that
  // a flyer that was replaced or removed can be deleted, and as it is then. Throws a BrokenFields, a NoSuchReference or
  // a Conflict.
  // A Forbidden too when `onlyAssignedTo` isn't null, and `changes` has other assignees than the session's.
  update(
    id: string,
    changes: Partial<SessionChanges> & { flyer?: NewPhoto | null; updatedBy: string; updatedAt: Date },
    onlyAssignedTo: string | null,
  ): Promise<{ before: SessionRow; after: StoredSession } | null>
  // Cancelling a session cancels its sets that aren't, and marking it done marks its planned sets done, as the same
  // team member, at the same time. Throws a Conflict.
  setStatus(id: string, change: StatusChange, onlyAssignedTo: string | null): Promise<StoredSession | null>
  // Announces the session, or un-announces it. Throws a BrokenFields when it's announced without a start.
  setAnnounced(id: string, change: AnnouncedChange, onlyAssignedTo: string | null): Promise<StoredSession | null>
  // Replaces what the team notes about the session, which changes nothing else.
  writeNotes(id: string, change: NotesChange, onlyAssignedTo: string | null): Promise<StoredSession | null>
  // Sets the session's event on RA, only while it has none, as a change to the session, by `updatedBy`, at `updatedAt`.
  // Throws a Conflict, without a session in the way, when it already has one, even the same. Returns the session as the
  // database keeps it, without its sets.
  setRaEvent(id: string, change: { raEventId: string; updatedBy: string; updatedAt: Date }): Promise<SessionRow | null>
  // Returns the session as it was, so that its flyer can be deleted too, or null if it didn't exist. Its sets are deleted
  // with it, but not their performers. Throws a Conflict when one of them has a broadcast.
  delete(id: string): Promise<SessionRow | null>
  // The set as the database keeps it, without its performers, and its session's assignees.
  getSet(id: string): Promise<(SetRow & Pick<StoredSession, 'assignees'>) | null>
  // Adds a set to the session `sessionId`, as "planned", after its other sets, which plans the session again if it's
  // done, as whoever adds the set, when they do (see `followSets`). Throws a NoSuchReference, a BrokenFields or a
  // Conflict.
  addSet(sessionId: string, set: NewSet, onlyAssignedTo: string | null): Promise<StoredSession | null>
  // Changes the set's fields that `changes` has, and its performers and its applications when it has them, but not its
  // session (see `moveSetToSession`), its position or its status. Throws a BrokenFields, a NoSuchReference or a Conflict.
  updateSet(
    id: string,
    changes: Partial<SetChanges> & { updatedBy: string; updatedAt: Date },
    onlyAssignedTo: string | null,
  ): Promise<StoredSession | null>
  // Makes the set's session follow its sets, as the same team member, at the same time (see `followSets`). Throws a
  // Conflict.
  setSetStatus(id: string, change: StatusChange, onlyAssignedTo: string | null): Promise<StoredSession | null>
  // Makes the set a staff pick, or not, which changes nothing else. Throws a Conflict when it's made one without both a
  // track and a video.
  setStaffPick(id: string, change: StaffPickChange): Promise<StoredSession | null>
  // Unlists the set, or lists it again, which changes nothing else.
  setUnlisted(id: string, change: UnlistedChange, onlyAssignedTo: string | null): Promise<StoredSession | null>
  // Moves the set to `position` among its session's sets, or last when that's past the last, the others keeping their
  // order. Doesn't count as changing it.
  moveSet(id: string, position: number, onlyAssignedTo: string | null): Promise<StoredSession | null>
  // Moves the set to the session `sessionId`, after its sets, as a change to the set, `by`, the sets of the session it
  // leaves keeping their order. Then both sessions follow their sets, as the same team member, at the same time (see
  // `followSets`). Moved to the session it's in, it stays where it is, but still counts as changed. Returns the set's
  // session, and the one it was in, as they are then: the same one when it didn't move. Throws a NoSuchReference when
  // there's no such session, or a Conflict when the set isn't cancelled and that session is. Both sessions are checked
  // against `onlyAssignedTo`: the set's once the set is found, and the other once it's found.
  moveSetToSession(
    id: string,
    sessionId: string,
    by: { updatedBy: string; updatedAt: Date },
    onlyAssignedTo: string | null,
  ): Promise<{ session: StoredSession; previousSession: StoredSession } | null>
  // Returns the set's session as it is then, or null if the set didn't exist. Its performers stay, and the session's
  // other sets keep their order. Makes the session follow its sets, as `by` says (see `followSets`). Throws a Conflict
  // when the set has a broadcast.
  deleteSet(id: string, by: StatusChangedBy, onlyAssignedTo: string | null): Promise<StoredSession | null>
  // Gives the set the broadcast that was just created for it on YouTube, as a change to the set. Returns null too when the
  // set has a video or a broadcast by then. Nothing else is checked again: a set that was e.g. cancelled while its broadcast
  // was being created still gets it, so that the team doesn't lose track of it.
  giveBroadcast(id: string, change: { youtubeBroadcastId: string; updatedBy: string; updatedAt: Date }): Promise<StoredSession | null>
  // Takes the broadcast `videoId` off the set, now that it's deleted on YouTube, as a change to the set, unless the set
  // doesn't have it anymore, and returns the set's session either way. Whoever deleted it could change the set then, which
  // isn't checked again, since the broadcast is gone.
  removeBroadcast(id: string, videoId: string, by: { updatedBy: string; updatedAt: Date }): Promise<StoredSession | null>
  // The sets' broadcasts, by their videos' ids: only the first `limit`, those of the latest sessions first.
  pendingBroadcasts(limit: number): Promise<string[]>
  // Makes those of `videoIds` that are sets' broadcasts their videos, now that they have started, which doesn't count as
  // changing the sets. A set that has a video, or whose broadcast is another set's video, only loses its broadcast. Returns
  // the sets it was done for, with whether each one got the video.
  startBroadcasts(videoIds: string[]): Promise<{ setId: string; videoId: string; given: boolean }[]>
  // The sessions that come from one of the applications `applicationIds`, or that have a set that does, in the order of
  // `list`, with all their sets.
  ofApplications(applicationIds: string[]): Promise<StoredSession[]>
  // The sets that match `filter` (see `setsWhere`), of any session, each with its session.
  listSets(filter: SetsFilter): Promise<StoredSetWithSession[]>
  // The set, with its session.
  getSetWithSession(id: string): Promise<StoredSetWithSession | null>
}

// What lists of sets can be narrowed to: the sets that match all of those given. `artist` and `takeover` are the ids of
// an artist among their performers, and of the collective whose takeover their session is, `genres` and `statuses` are
// those they have any of, `recorded` whether they have a track or a video, `cancelled` whether they're cancelled,
// `staffPick` whether they're staff picks, `unlisted` whether they're unlisted, and `from` and `to` the range their
// session starts in, which leaves out the sessions without a start.
export type SetsFilter = {
  artist?: string
  takeover?: string
  genres?: GenreId[]
  statuses?: Status[]
  recorded?: boolean
  cancelled?: boolean
  staffPick?: boolean
  unlisted?: boolean
  from?: Date
  to?: Date
}

// The sets that match `filter`, and `where`, a condition on them and their sessions, each with its session: those of the
// sessions without a start first, then the others, in the order of `list`, then each session's sets in their order.
// None when the artist or the collective of `filter` isn't a UUID, since there's no such artist or collective.
export async function setsWhere(db: Queryable, filter: SetsFilter, where?: SQL): Promise<StoredSetWithSession[]> {
  const { artist, takeover, genres, statuses, recorded, cancelled, staffPick, unlisted, from, to } = filter
  if ((artist !== undefined && !isUuid(artist)) || (takeover !== undefined && !isUuid(takeover))) return []
  const conditions: (SQL | undefined)[] = [where]
  if (artist !== undefined) {
    conditions.push(inArray(sets.id, db.select({ id: setPerformers.setId }).from(setPerformers).where(eq(setPerformers.artistId, artist))))
  }
  if (takeover !== undefined) conditions.push(eq(sessions.takeoverId, takeover))
  if (genres?.length) conditions.push(arrayOverlaps(sets.genres, genres))
  if (statuses?.length) conditions.push(inArray(sets.status, statuses))
  if (recorded !== undefined) {
    const isRecorded = or(isNotNull(sets.soundcloudTrackId), isNotNull(sets.youtubeVideoId))!
    conditions.push(recorded ? isRecorded : not(isRecorded))
  }
  if (cancelled !== undefined) conditions.push(cancelled ? eq(sets.status, 'cancelled') : ne(sets.status, 'cancelled'))
  if (staffPick !== undefined) conditions.push(eq(sets.staffPick, staffPick))
  if (unlisted !== undefined) conditions.push(eq(sets.unlisted, unlisted))
  // A session without a start matches neither, since comparing null gives null.
  if (from !== undefined) conditions.push(gte(sessions.startAt, from))
  if (to !== undefined) conditions.push(lt(sessions.startAt, to))
  const matching = await db
    .select({ id: sets.id, sessionId: sets.sessionId })
    .from(sets)
    .innerJoin(sessions, eq(sessions.id, sets.sessionId))
    .where(and(...conditions))
  if (matching.length === 0) return []
  const ids = new Set(matching.map(({ id }) => id))
  const ofSessions = await sessionsWhere(db, inArray(sessions.id, [...new Set(matching.map(({ sessionId }) => sessionId))]))
  return ofSessions.flatMap((session) => session.sets.filter((set) => ids.has(set.id)).map((set) => ({ set, session })))
}

// The application with `id`, and when it was received, as a session gives it, or null for none.
function storedApplicationLink(id: string | null, receivedAt: Date | null): StoredApplicationLink | null {
  return id === null ? null : { id, receivedAt: receivedAt! }
}

// `rows`, without their `setId`, by set, in their order.
function bySet<T extends { setId: string }>(rows: T[]): Map<string, Omit<T, 'setId'>[]> {
  const found = new Map<string, Omit<T, 'setId'>[]>()
  for (const { setId, ...row } of rows) {
    if (!found.has(setId)) found.set(setId, [])
    found.get(setId)!.push(row)
  }
  return found
}

// The sets of the sessions `sessionIds`, by session, in order, with their performers and their applications.
async function setsOf(db: Queryable, sessionIds: string[]): Promise<Map<string, StoredSet[]>> {
  const rows = await db
    .select({ set: sets, hasCover: videoThumbnails.found })
    .from(sets)
    .leftJoin(videoThumbnails, eq(videoThumbnails.videoId, sets.youtubeVideoId))
    .where(inArray(sets.sessionId, sessionIds))
    .orderBy(asc(sets.position))
  if (rows.length === 0) return new Map()
  const setIds = rows.map(({ set }) => set.id)
  const [performers, applicationRows] = await Promise.all([
    db
      .select({ setId: setPerformers.setId, id: artists.id, name: artists.name })
      .from(setPerformers)
      .innerJoin(artists, eq(artists.id, setPerformers.artistId))
      .where(inArray(setPerformers.setId, setIds))
      .orderBy(asc(setPerformers.position)),
    // In the order of their artists among the performers, which they are (see `checkSetApplications`): a set's
    // applications are artists'.
    db
      .select({ setId: setApplications.setId, id: applications.id, receivedAt: applications.receivedAt, artistId: sql<string>`${applications.artistId}` })
      .from(setApplications)
      .innerJoin(applications, eq(applications.id, setApplications.applicationId))
      .leftJoin(setPerformers, and(eq(setPerformers.setId, setApplications.setId), eq(setPerformers.artistId, applications.artistId)))
      .where(inArray(setApplications.setId, setIds))
      .orderBy(asc(setPerformers.position), asc(applications.id)),
  ])
  const performersOf = bySet(performers)
  const applicationsOf = bySet(applicationRows)
  const found = new Map<string, StoredSet[]>()
  for (const { set, hasCover } of rows) {
    if (!found.has(set.sessionId)) found.set(set.sessionId, [])
    found.get(set.sessionId)!.push({
      ...set,
      performers: performersOf.get(set.id) ?? [],
      applications: applicationsOf.get(set.id) ?? [],
      hasCover: hasCover ?? false,
    })
  }
  return found
}

// Whether a session has a start, and takes some of the time from `from` to `to`.
const takesSomeOf = ({ from, to }: { from: Date; to: Date }) =>
  sql`(${sessions.startAt} is not null and session_period(${sessions.startAt}, ${sessions.durationMinutes}) && tstzrange(${from.toISOString()}::timestamptz, ${to.toISOString()}::timestamptz))`

const notCancelled = ne(sessions.status, 'cancelled')

// Whether a session with a start has ended at `now`: it's past from its end on, which its period excludes.
export const hasEnded = (now: Date) => sql`upper(session_period(${sessions.startAt}, ${sessions.durationMinutes})) <= ${now.toISOString()}::timestamptz`

// Whether a session has a start and ends after `since`, e.g. a year back (see "A year back" in
// docs/design/server/README.md).
export const endsAfter = (since: Date): SQL => and(isNotNull(sessions.startAt), not(hasEnded(since)))!

// The sessions that match `where`, in the order of `list`, or only the first `limit` of them, with their takeovers and
// their sets.
export async function sessionsWhere(db: Queryable, where: SQL | undefined, limit?: number): Promise<StoredSession[]> {
  return addSets(db, await sessionRowsWhere(db, where, limit))
}

// A session's assignees, in a query about the session, by email, as the team's list has them (see `members` in
// team/store.ts). Its columns are named in full, since Drizzle leaves them unqualified in a query of a single table,
// e.g. of sessions alone, where the session's "id" would then be its assignee's.
const assignees = sql<TeamMemberReference[]>`coalesce((
  select json_agg(json_build_object('id', "users"."id", 'email', "users"."email") order by lower("users"."email"))
  from ${sessionAssignees} join ${users} on "users"."id" = "session_assignees"."user_id"
  where "session_assignees"."session_id" = "sessions"."id"
), '[]'::json)`

// Like `sessionsWhere`, but without their sets.
async function sessionRowsWhere(db: Queryable, where: SQL | undefined, limit?: number): Promise<Omit<StoredSession, 'sets'>[]> {
  const query = db
    .select({ session: sessions, takeoverName: collectives.name, receivedAt: applications.receivedAt, assignees })
    .from(sessions)
    .leftJoin(collectives, eq(collectives.id, sessions.takeoverId))
    .leftJoin(applications, eq(applications.id, sessions.applicationId))
    .where(where)
    .orderBy(sql`${sessions.startAt} desc nulls first`, desc(sessions.createdAt))
  const rows = await (limit === undefined ? query : query.limit(limit))
  return rows.map(({ session, takeoverName, receivedAt, assignees }) => ({
    ...session,
    takeover: session.takeoverId === null ? null : { id: session.takeoverId, name: takeoverName! },
    application: storedApplicationLink(session.applicationId, receivedAt),
    assignees,
  }))
}

// The sessions `rows`, in the same order, with their sets.
async function addSets(db: Queryable, rows: Omit<StoredSession, 'sets'>[]): Promise<StoredSession[]> {
  if (rows.length === 0) return []
  const setsBySession = await setsOf(
    db,
    rows.map(({ id }) => id),
  )
  return rows.map((row) => ({ ...row, sets: setsBySession.get(row.id) ?? [] }))
}

// One of the takeovers of the collective `collectiveId`, the first in the order of `list`, or null when it has none.
// Deleting a collective checks it, in a transaction that holds the sessions' lock (see `lockSessions`), so that no
// takeover can be added in the meantime.
export async function takeoverOf(tx: Queryable, collectiveId: string): Promise<StoredSession | null> {
  return (await sessionsWhere(tx, eq(sessions.takeoverId, collectiveId), 1))[0] ?? null
}

async function sessionWithId(db: Queryable, id: string): Promise<StoredSession | null> {
  return (await sessionsWhere(db, eq(sessions.id, id)))[0] ?? null
}

// The set with `id`, whatever its case, and its session.
async function setWithId(db: Queryable, id: string): Promise<StoredSetWithSession | null> {
  const [session] = await sessionsWhere(db, inArray(sessions.id, db.select({ id: sets.sessionId }).from(sets).where(eq(sets.id, id))))
  const set = session?.sets.find((set) => set.id === id.toLowerCase())
  return set ? { session, set } : null
}

// Every transaction that writes sessions, sets, their performers or their applications takes this lock first, and so
// do deleting an artist, which writes them too, by deleting the artist's rows in set_performers, and their applications
// (see below), deleting a collective, which mustn't have takeovers, deleting an application, which takes it from its
// sets and sessions, revoking a team member, which takes them from the assignees of sessions, changing a team member's
// role, which mustn't happen along with revoking, or with another one, so that there's always an admin, and changing
// what the team decided about an application, since a rejected one mustn't have sets or sessions that are planned or
// done (see artists/store.ts, collectives/store.ts, applications/store.ts and team/store.ts). They're done one at a
// time, so that:
// - Two sessions that would overlap can't both be inserted into the index of the exclusion constraint sessions_no_overlap,
//   then each wait for the other to end before it could tell whether they overlap, which Postgres would end as a
//   deadlock, rather than with the constraint's error. Taking an application from a session rewrites its row, which
//   checks the constraint again too.
// - What a write reads can't change until it's done: the rule that spans sessions and sets (a cancelled session only has
//   cancelled sets), whether the session, the set, the takeover's collective, the performers, the applications and the
//   assignees exist, and so whether the foreign keys hold, rather than failing unexpectedly once they're checked,
//   without locking their rows, which would keep their profiles from being changed in the meantime, whether a
//   collective that's deleted has takeovers, the statuses of a session's sets, which its own follows (see `followSets`),
//   who an application belongs to and whether it's rejected, which its rules are about (see "Applications" in
//   docs/design/server/sessions.md), a set's performers and its applications, which go together, whether an
//   application has sets or sessions that are planned or done, which rejecting it is about, a session's assignees, whom
//   a resident's change is checked against, a set's track and its video, which making it a staff pick needs, which staff
//   picks can be shown, which choosing the week's is about (see `eventsStore` in events/store.ts), and a session's sets'
//   positions and how many there are, which adding, moving and deleting a set work from, so that the positions stay 0 to
//   n - 1 (see "sets" in db/schema.ts).
// - Deleting a session and deleting an artist can't take the artist's rows in set_performers in opposite orders, and
//   deadlock. Nor can saving a session, which takes a lock on its application's row to check its foreign key once its
//   own row is written, and deleting that application, which writes the session's row once it has locked its own. Nor
//   can saving a set's applications, which takes locks on the set's row and theirs to check the foreign keys of
//   set_applications, and deleting the set, or one of them, which deletes their rows in set_applications once it has
//   locked its own. Nor can saving a session's assignees, which takes a lock on the session's row and their rows in
//   users to check the foreign keys of session_assignees, and deleting the session, or revoking one of them, which
//   deletes their rows in session_assignees once it has locked the session's row or theirs.
// Every transaction that takes it takes it before any other lock, so it can't be part of a deadlock itself. The
// constraints still hold for anything that doesn't take it.
export const SESSIONS_LOCK = 0x5e55 // "sess"

export async function lockSessions(tx: Queryable) {
  await tx.execute(sql`select pg_advisory_xact_lock(${SESSIONS_LOCK})`)
}

// Checks that the rows of `table` with `ids` exist, which they do until the transaction `tx`, which holds the sessions'
// lock, ends, since deleting them takes it too (see `lockSessions`). Throws a NoSuchReference with `error` otherwise.
async function checkAll(tx: Queryable, table: typeof artists | typeof collectives, ids: string[], error: string) {
  if (ids.length === 0) return
  if (!ids.every(isUuid)) throw new NoSuchReference(error)
  const found = await tx.select({ id: table.id }).from(table).where(inArray(table.id, ids))
  if (found.length < ids.length) throw new NoSuchReference(error)
}

// Checks that a session's assignees, by their ids, without duplicates, are team members who have accepted their invite,
// which they stay until the transaction `tx`, which holds the sessions' lock, ends, since revoking them takes it too (see
// `lockSessions`), and accepting an invite never makes a team member who had chosen their password lose it. Throws a
// NoSuchReference or a BrokenFields.
async function checkAssignees(tx: Queryable, assigneeIds: string[]) {
  if (assigneeIds.length === 0) return
  if (!assigneeIds.every(isUuid)) throw new NoSuchReference(NO_SUCH_TEAM_MEMBER)
  const found = await tx.select({ passwordHash: users.passwordHash }).from(users).where(inArray(users.id, assigneeIds))
  if (found.length < assigneeIds.length) throw new NoSuchReference(NO_SUCH_TEAM_MEMBER)
  if (found.some(({ passwordHash }) => passwordHash === null)) throw new BrokenFields(NOT_AN_ACTIVE_TEAM_MEMBER)
}

// Makes `assigneeIds`, without duplicates, the assignees of the session `sessionId`, once they're checked (see
// `checkAssignees`).
async function saveAssignees(tx: Queryable, sessionId: string, assigneeIds: string[]) {
  await tx.delete(sessionAssignees).where(eq(sessionAssignees.sessionId, sessionId))
  if (assigneeIds.length > 0) await tx.insert(sessionAssignees).values(assigneeIds.map((userId) => ({ sessionId, userId })))
}

// Checks that the collective whose takeover a session is, if any, exists (see `checkAll`).
function checkTakeover(tx: Queryable, takeoverId: string | null) {
  return checkAll(tx, collectives, takeoverId === null ? [] : [takeoverId], NO_SUCH_COLLECTIVE)
}

// Checks that a set's performers exist (see `checkAll`).
function checkPerformers(tx: Queryable, performers: SentPerformer[]) {
  return checkAll(
    tx,
    artists,
    performers.map((performer) => performer.id),
    NO_SUCH_ARTIST,
  )
}

// Who the applications `ids`, without duplicates, belong to, and what the team decided about them, which stay as they
// are until the transaction `tx`, which holds the sessions' lock, ends, since deleting them and changing their decisions
// take it too (see `lockSessions`), and their owners don't change. Throws a NoSuchReference when one of them doesn't
// exist.
async function savedApplications(tx: Queryable, ids: string[]): Promise<Pick<typeof applications.$inferSelect, 'artistId' | 'collectiveId' | 'decision'>[]> {
  if (ids.length === 0) return []
  if (!ids.every(isUuid)) throw new NoSuchReference(NO_SUCH_APPLICATION)
  const found = await tx
    .select({ artistId: applications.artistId, collectiveId: applications.collectiveId, decision: applications.decision })
    .from(applications)
    .where(inArray(applications.id, ids))
  if (found.length < ids.length) throw new NoSuchReference(NO_SUCH_APPLICATION)
  return found
}

// Whether a set or a session whose application has `decision`, which would have `status`, would break the rule that a
// rejected application has no set or session that's planned or done (see "Applications" in
// docs/design/server/sessions.md).
function breaksRejection({ decision }: { decision: ApplicationDecision }, status: Status): boolean {
  return decision === 'rejected' && status !== 'cancelled'
}

// Checks that a session's application, if it has one, is that of the collective whose takeover it is, and isn't rejected
// unless the session, with `status`, is cancelled (see "Applications" in docs/design/server/sessions.md), once its fields
// are checked, so that it's a takeover (see `brokenSessionRule`), and its collective exists. Throws a NoSuchReference or a
// BrokenFields.
async function checkSessionApplication(tx: Queryable, { applicationId, takeoverId, status }: Pick<SessionRow, 'applicationId' | 'takeoverId' | 'status'>) {
  if (applicationId === null) return
  const [application] = await savedApplications(tx, [applicationId])
  if (application.collectiveId !== takeoverId) throw new BrokenFields(NOT_THE_SESSIONS_APPLICATION)
  if (breaksRejection(application, status)) throw new BrokenFields(REJECTED_APPLICATION)
}

// Checks that a set's applications, `applicationIds`, without duplicates, are each one of its performers',
// `performerIds`, once they're checked, at most one per performer, and that none is rejected unless the set, with
// `status`, is cancelled, in that order. Throws a NoSuchReference or a BrokenFields.
async function checkSetApplications(tx: Queryable, applicationIds: string[], performerIds: string[], status: Status) {
  const found = await savedApplications(tx, applicationIds)
  if (found.some(({ artistId }) => artistId === null || !performerIds.includes(artistId))) throw new BrokenFields(NOT_THE_SETS_APPLICATION)
  if (new Set(found.map(({ artistId }) => artistId)).size < found.length) throw new BrokenFields(ONE_APPLICATION_PER_PERFORMER)
  if (found.some((application) => breaksRejection(application, status))) throw new BrokenFields(REJECTED_APPLICATION)
}

// Saves `applicationIds`, without duplicates, as applications of the set `setId`, which has none, once they're checked
// (see `checkSetApplications`).
async function addSetApplications(tx: Queryable, setId: string, applicationIds: string[]) {
  if (applicationIds.length > 0) await tx.insert(setApplications).values(applicationIds.map((applicationId) => ({ setId, applicationId })))
}

// The ids of the applications of the set `setId`, as they're saved.
async function savedApplicationIds(tx: Queryable, setId: string): Promise<string[]> {
  const rows = await tx.select({ id: setApplications.applicationId }).from(setApplications).where(eq(setApplications.setId, setId))
  return rows.map(({ id }) => id)
}

// Whether the application `id` has a set or a session that's planned or done, which can't change until the transaction
// `tx`, which holds the sessions' lock, ends.
export async function isBooked(tx: Queryable, id: string): Promise<boolean> {
  const set = tx
    .select()
    .from(setApplications)
    .innerJoin(sets, eq(sets.id, setApplications.setId))
    .where(and(eq(setApplications.applicationId, id), ne(sets.status, 'cancelled')))
  const session = tx.select().from(sessions).where(and(eq(sessions.applicationId, id), ne(sessions.status, 'cancelled')))
  const { rows } = await tx.execute<{ found: boolean }>(sql`select ${or(exists(set), exists(session))} as found`)
  return rows[0].found
}

// Throws a Conflict when a set or a session with the applications that `applicationIds` finds can't go from status `from`
// to `to` because one of them is rejected, which only happens when it stops being cancelled, since one that isn't can't
// have a rejected application, so they're only looked for then. In a transaction that holds the sessions' lock, so that
// they can't be rejected in the meantime.
async function checkUncancelled(tx: Queryable, applicationIds: () => Promise<string[]>, from: Status, to: Status) {
  if (from !== 'cancelled' || to === 'cancelled') return
  const found = await savedApplications(tx, await applicationIds())
  if (found.some((application) => breaksRejection(application, to))) throw new Conflict(REJECTED_APPLICATION, null)
}

// The ids of the performers of the set `setId`, as they're saved.
async function savedPerformerIds(tx: Queryable, setId: string): Promise<string[]> {
  const rows = await tx.select({ id: setPerformers.artistId }).from(setPerformers).where(eq(setPerformers.setId, setId))
  return rows.map(({ id }) => id)
}

const idsOf = (performers: SentPerformer[]) => performers.map(({ id }) => id)

// Saves the performers of the set `setId`, which has none, in order, once checkPerformers has checked them.
async function addPerformers(tx: Queryable, setId: string, performers: SentPerformer[]) {
  await tx.insert(setPerformers).values(performers.map(({ id }, position) => ({ setId, artistId: id, position })))
}

// Runs `write` in a savepoint of the transaction `tx`, and when it breaks the constraint of one of `rules`, throws a
// Conflict with what `inTheWay` finds in the way. That's looked for in `tx`, which holds the sessions' lock (see
// `lockSessions`), so it can only be missing if something outside the server, which doesn't take that lock, removed it
// in the meantime.
async function checkingRules<T, Saved>(
  tx: Queryable,
  rules: Record<string, Rule<Saved>>,
  inTheWay: (rule: Rule<Saved>) => Promise<Pick<Conflict, 'session' | 'set' | 'otherSetIndex'>>,
  write: (savepoint: Queryable) => Promise<T>,
): Promise<T> {
  try {
    return await tx.transaction(write)
  } catch (error) {
    const constraint = Object.keys(rules).find((name) => violatesConstraint(error, name))
    if (!constraint) throw error
    const { session, set, otherSetIndex } = await inTheWay(rules[constraint])
    throw new Conflict(rules[constraint].message, session, set, otherSetIndex)
  }
}

// Runs `write`, which saves the session `id`, or a new one when it's null, as `session` says it then is, and throws a
// Conflict with the other session when it breaks a rule (see `checkingRules`).
function checkingSessionRules<T>(
  tx: Queryable,
  id: string | null,
  session: Pick<SessionRow, 'startAt' | 'durationMinutes'>,
  write: (savepoint: Queryable) => Promise<T>,
) {
  return checkingRules(
    tx,
    SESSION_RULES,
    async (rule) => {
      const [other] = await sessionsWhere(tx, and(rule.other(session), id === null ? undefined : ne(sessions.id, id)))
      return { session: other ?? null, set: null }
    },
    write,
  )
}

// Runs `write`, which saves the set `id`, or a new one when it's null, as `set` says it then is, and throws a Conflict
// with the other set, and its session, when it breaks a rule (see `checkingRules`), or with the other set's place among
// `added`, the sets added with the same session, by id, when it's one of them. A video that's another set's broadcast is
// also that set's, which no constraint says, and none of `added` has one.
async function checkingSetRules<T>(
  tx: Queryable,
  id: string | null,
  set: SetLinks,
  write: (savepoint: Queryable) => Promise<T>,
  added: Map<string, number> = new Map(),
) {
  if (set.youtubeVideoId) {
    const [other] = await setsWhere(tx, {}, and(eq(sets.youtubeBroadcastId, set.youtubeVideoId), id === null ? undefined : ne(sets.id, id)))
    if (other) throw new Conflict(SET_RULES.sets_youtube_video_id_idx.message, other.session, other.set)
  }
  return checkingRules(
    tx,
    SET_RULES,
    async (rule) => {
      const [other] = await tx
        .select({ id: sets.id })
        .from(sets)
        .where(and(rule.other(set), id === null ? undefined : ne(sets.id, id)))
        .limit(1)
      if (other && added.has(other.id)) return { session: null, set: null, otherSetIndex: added.get(other.id) }
      return (other && (await setWithId(tx, other.id))) ?? { session: null, set: null }
    },
    write,
  )
}

// How many sets the session `sessionId` has, which is the position of the one that's added next.
async function setCount(tx: Queryable, sessionId: string): Promise<number> {
  const [{ sets: found }] = await tx.select({ sets: count() }).from(sets).where(eq(sets.sessionId, sessionId))
  return found
}

// Moves the sets of the session `sessionId` after `position` up by one, once its set there is gone, so that its positions
// are still 0 to n - 1.
async function closeGap(tx: Queryable, sessionId: string, position: number) {
  await tx
    .update(sets)
    .set({ position: sql`${sets.position} - 1` })
    .where(and(eq(sets.sessionId, sessionId), gt(sets.position, position)))
}

// Adds `set` to the session `sessionId`, after its other sets, in the transaction `tx`, which holds the sessions' lock,
// with `added` and its `position` as `create` gives them when the set is added with its session, and returns its id.
// Throws a NoSuchReference, a BrokenFields or a Conflict.
async function insertSet(
  tx: Queryable,
  sessionId: string,
  { performers, applicationIds, ...set }: NewSet,
  { added, position }: { added?: Map<string, number>; position?: number } = {},
): Promise<string> {
  await checkPerformers(tx, performers)
  // A new set is planned.
  await checkSetApplications(tx, applicationIds, idsOf(performers), 'planned')
  const row = { ...set, sessionId, position: position ?? (await setCount(tx, sessionId)) }
  const [{ id }] = await checkingSetRules(tx, null, row, (savepoint) => savepoint.insert(sets).values(row).returning({ id: sets.id }), added)
  await addPerformers(tx, id, performers)
  await addSetApplications(tx, id, applicationIds)
  return id
}

// Checks that a session, as it would be, isn't announced without a start (see "Announced" in
// docs/design/server/sessions.md), in a transaction that holds the sessions' lock, so that it can't be announced, or lose
// its start, in the meantime. Throws a BrokenFields otherwise.
function checkAnnounced(session: Pick<SessionRow, 'announced' | 'startAt'>) {
  if (session.announced && session.startAt === null) throw new BrokenFields(ANNOUNCED_HAS_START)
}

// Makes the status of the session `sessionId` follow its sets', as `by` says (see "Status" in
// docs/design/server/sessions.md): planned again if it's done, with a set that's planned, or done if it's planned, with
// at least one set that's done, and none that's planned. In a transaction that holds the sessions' lock, so that its sets
// can't change in the meantime: two of its sets marked done at the same time can't each see the other still planned.
// Called whenever one of its sets is added, its status is set, or it's deleted, or a set is moved into it or out of it.
async function followSets(tx: Queryable, sessionId: string, by: { statusUpdatedBy: string; statusUpdatedAt: Date | SQL }) {
  const hasSet = (status: Status) => exists(tx.select().from(sets).where(and(eq(sets.sessionId, sessionId), eq(sets.status, status))))
  // In one statement, which only ever matches one of the two.
  await tx
    .update(sessions)
    .set({ ...by, status: sql`case when ${sessions.status} = 'done' then 'planned' else 'done' end` })
    .where(
      and(
        eq(sessions.id, sessionId),
        or(and(eq(sessions.status, 'done'), hasSet('planned')), and(eq(sessions.status, 'planned'), hasSet('done'), not(hasSet('planned')))),
      ),
    )
}

// The session `id`, with its assignees, or null when there's no such session.
async function sessionRow(tx: Queryable, id: string): Promise<AssignedSessionRow | null> {
  const [found] = await tx.select({ session: sessions, assignees }).from(sessions).where(eq(sessions.id, id))
  return found ? { ...found.session, assignees: found.assignees } : null
}

// Throws a Conflict with the first of the sets that match `where`, a session's, or a single one, that has a broadcast,
// which would be left behind on YouTube if the set was cancelled or deleted (see "Broadcasts" in
// docs/design/server/video.md). In a transaction that holds the sessions' lock, so that none can be given one in the
// meantime.
async function checkNoBroadcast(tx: Queryable, where: SQL) {
  const [found] = await setsWhere(tx, {}, and(where, isNotNull(sets.youtubeBroadcastId)))
  if (found) throw new Conflict(HAS_BROADCAST, found.session, found.set)
}

// The set `id`, without its performers, and its session, with its assignees, or null when there's no such set.
async function setAndSession(tx: Queryable, id: string): Promise<{ set: SetRow; session: AssignedSessionRow } | null> {
  const [found] = await tx.select({ set: sets, session: sessions, assignees }).from(sets).innerJoin(sessions, eq(sessions.id, sets.sessionId)).where(eq(sets.id, id))
  return found ? { set: found.set, session: { ...found.session, assignees: found.assignees } } : null
}

export function sessionsStore(db: Queryable): SessionsStore {
  return {
    async list({ artist, takeover, from, to } = {}) {
      if ((artist !== undefined && !isUuid(artist)) || (takeover !== undefined && !isUuid(takeover))) return []
      const conditions: SQL[] = []
      if (artist !== undefined) {
        const played = db
          .select({ id: sets.sessionId })
          .from(sets)
          .innerJoin(setPerformers, eq(setPerformers.setId, sets.id))
          .where(eq(setPerformers.artistId, artist))
        conditions.push(inArray(sessions.id, played))
      }
      if (takeover !== undefined) conditions.push(eq(sessions.takeoverId, takeover))
      // A session without a start matches neither, since comparing null gives null.
      if (from !== undefined) conditions.push(gte(sessions.startAt, from))
      if (to !== undefined) conditions.push(lt(sessions.startAt, to))
      return sessionsWhere(db, and(...conditions))
    },

    async forCalendar(range, window) {
      const inRange = takesSomeOf(range)
      // Only those the calendar gives in full have their sets loaded, rather than those of a year of sessions.
      const [given, others] = await Promise.all([
        sessionsWhere(db, or(inRange, and(notCancelled, isNull(sessions.startAt)))),
        sessionRowsWhere(db, and(notCancelled, takesSomeOf(window), not(inRange))),
      ])
      return { given, others }
    },

    counted: (window) => sessionRowsWhere(db, and(notCancelled, takesSomeOf(window))),

    async get(id) {
      return isUuid(id) ? sessionWithId(db, id) : null
    },

    create({ flyer, assigneeIds, ...fields }, newSets) {
      const session = { ...fields, ...flyerColumns(flyer) }
      return db.transaction(async (tx) => {
        await lockSessions(tx)
        // Right after the sessions' lock (see `Photos` in artists/store.ts).
        await flyer?.keep(tx)
        await checkTakeover(tx, session.takeoverId)
        // A new session is planned.
        await checkSessionApplication(tx, { ...session, status: 'planned' })
        await checkAssignees(tx, assigneeIds)
        const [row] = await checkingSessionRules(tx, null, session, (savepoint) => savepoint.insert(sessions).values(session).returning({ id: sessions.id }))
        await saveAssignees(tx, row.id, assigneeIds)
        // The sets added so far, by id, with their place among them.
        const added = new Map<string, number>()
        for (const [setIndex, set] of newSets.entries()) {
          try {
            // A new session's sets are in the order they're sent.
            added.set(await insertSet(tx, row.id, set, { added, position: setIndex }), setIndex)
          } catch (error) {
            if (error instanceof Refused) error.setIndex = setIndex
            throw error
          }
        }
        return (await sessionWithId(tx, row.id))!
      })
    },

    async update(id, { flyer, assigneeIds, ...fields }, onlyAssignedTo) {
      if (!isUuid(id)) return null
      const changes = { ...fields, ...(flyer === undefined ? {} : flyerColumns(flyer)) }
      return db.transaction(async (tx) => {
        await lockSessions(tx)
        // Right after the sessions' lock (see `Photos` in artists/store.ts).
        await flyer?.keep(tx)
        const before = await sessionRow(tx, id)
        if (!before) return null
        checkAssigned(before, onlyAssignedTo)
        // Sending the assignees it has, in any order, isn't changing them.
        if (onlyAssignedTo !== null && assigneeIds !== undefined && !sameIds(assigneeIds, before.assignees.map(({ id }) => id))) {
          throw new Forbidden(ASSIGNEES_FOR_STAFF)
        }
        // The rules are about the session as it will be, with the fields that aren't changed as they are.
        const session = changed(before, changes)
        check(
          brokenSessionRule({
            start: session.startAt,
            durationMinutes: session.durationMinutes,
            type: session.type,
            takeover: session.takeoverId,
            application: session.applicationId,
            name: session.name,
          }),
        )
        checkAnnounced(session)
        await checkTakeover(tx, session.takeoverId)
        await checkSessionApplication(tx, session)
        // Those it keeps are still team members who have accepted their invite (see `checkAssignees`).
        if (assigneeIds !== undefined) await checkAssignees(tx, assigneeIds)
        // Even when only its assignees change, which sets who changed it, and when.
        await checkingSessionRules(tx, id, session, (savepoint) => savepoint.update(sessions).set(changes).where(eq(sessions.id, id)))
        if (assigneeIds !== undefined) await saveAssignees(tx, id, assigneeIds)
        // The approvals of the conflicts it no longer has (see "Approving conflicts" in docs/design/server/calendar.md).
        if (changes.startAt !== undefined || changes.durationMinutes !== undefined) await forgetApprovalsNoLongerOverlapping(tx, id)
        return { before, after: (await sessionWithId(tx, id))! }
      })
    },

    async setStatus(id, change, onlyAssignedTo) {
      if (!isUuid(id)) return null
      return db.transaction(async (tx) => {
        await lockSessions(tx)
        // With its start and duration, which the status doesn't change.
        const before = await sessionRow(tx, id)
        if (!before) return null
        checkAssigned(before, onlyAssignedTo)
        if (change.status === 'cancelled') await checkNoBroadcast(tx, eq(sets.sessionId, id))
        await checkUncancelled(tx, async () => (before.applicationId === null ? [] : [before.applicationId]), before.status, change.status)
        await checkingSessionRules(tx, id, before, (savepoint) => savepoint.update(sessions).set(change).where(eq(sessions.id, id)))
        // Cancelling it cancels its sets that aren't, and marking it done marks those that are planned.
        if (change.status !== 'planned') {
          const marked = change.status === 'cancelled' ? ne(sets.status, 'cancelled') : eq(sets.status, 'planned')
          await tx
            .update(sets)
            .set(change)
            .where(and(eq(sets.sessionId, id), marked))
        }
        return sessionWithId(tx, id)
      })
    },

    async setAnnounced(id, change, onlyAssignedTo) {
      if (!isUuid(id)) return null
      return db.transaction(async (tx) => {
        await lockSessions(tx)
        const before = await sessionRow(tx, id)
        if (!before) return null
        checkAssigned(before, onlyAssignedTo)
        checkAnnounced({ ...before, ...change })
        await tx.update(sessions).set(change).where(eq(sessions.id, id))
        return sessionWithId(tx, id)
      })
    },

    async writeNotes(id, change, onlyAssignedTo) {
      if (!isUuid(id)) return null
      return db.transaction(async (tx) => {
        // Like every write to sessions, even though no rule is about the notes (see `lockSessions`).
        await lockSessions(tx)
        const before = await sessionRow(tx, id)
        if (!before) return null
        checkAssigned(before, onlyAssignedTo)
        await tx.update(sessions).set(change).where(eq(sessions.id, id))
        return sessionWithId(tx, id)
      })
    },

    async setRaEvent(id, change) {
      if (!isUuid(id)) return null
      return db.transaction(async (tx) => {
        await lockSessions(tx)
        const before = await sessionRow(tx, id)
        if (!before) return null
        if (before.raEventId !== null) throw new Conflict(HAS_RA_EVENT, null)
        const [after] = await tx.update(sessions).set(change).where(eq(sessions.id, id)).returning()
        return after
      })
    },

    async delete(id) {
      if (!isUuid(id)) return null
      return db.transaction(async (tx) => {
        await lockSessions(tx)
        await checkNoBroadcast(tx, eq(sets.sessionId, id))
        const [deleted] = await tx.delete(sessions).where(eq(sessions.id, id)).returning()
        return deleted ?? null
      })
    },

    async getSet(id) {
      if (!isUuid(id)) return null
      const found = await setAndSession(db, id)
      return found && { ...found.set, assignees: found.session.assignees }
    },

    async addSet(sessionId, set, onlyAssignedTo) {
      if (!isUuid(sessionId)) return null
      return db.transaction(async (tx) => {
        await lockSessions(tx)
        const session = await sessionRow(tx, sessionId)
        if (!session) return null
        checkAssigned(session, onlyAssignedTo)
        if (session.status === 'cancelled') throw new Conflict(SESSION_CANCELLED, await sessionWithId(tx, sessionId))
        await insertSet(tx, sessionId, set)
        // Its session, if it's done, is planned again, as whoever added the set, when they did: now() is when the
        // transaction started, which the set's created_at is too.
        await followSets(tx, sessionId, { statusUpdatedBy: set.createdBy, statusUpdatedAt: sql`now()` })
        return sessionWithId(tx, sessionId)
      })
    },

    async updateSet(id, { performers, applicationIds, ...changes }, onlyAssignedTo) {
      if (!isUuid(id)) return null
      return db.transaction(async (tx) => {
        await lockSessions(tx)
        // Locked, so that a read of its track that ends meanwhile can't be kept between deleting what was read of it and
        // changing its track below, which would then fail.
        const [before] = await tx.select().from(sets).where(eq(sets.id, id)).for('update')
        if (!before) return null
        // Not with `setAndSession`, which doesn't lock the set's row.
        checkAssigned((await sessionRow(tx, before.sessionId))!, onlyAssignedTo)
        // Removing its video resets its offset, unless one is sent (see "Links" in docs/design/server/sessions.md).
        if (changes.youtubeVideoId === null) changes.youtubeVideoOffsetMs ??= 0
        // The rules are about the set as it will be, with the fields that aren't changed as they are, its performers
        // included, which stay as they are when they're left out.
        const set = changed(before, changes)
        check(brokenSetRule({ youtubeVideo: set.youtubeVideoId, youtubeVideoOffsetMs: set.youtubeVideoOffsetMs }))
        // What was read of its track goes with it, whatever its link (see "set_track_reads" in db/schema.ts).
        if (changes.soundcloudTrackId !== undefined && changes.soundcloudTrackId !== before.soundcloudTrackId) {
          await tx.delete(setTrackReads).where(eq(setTrackReads.setId, id))
        }
        if (performers) await checkPerformers(tx, performers)
        // Its new applications, or else those it has, against its new performers, or else those it has, when either
        // changes, since a change keeps its status.
        if (performers || applicationIds) {
          await checkSetApplications(
            tx,
            applicationIds ?? (await savedApplicationIds(tx, id)),
            performers ? idsOf(performers) : await savedPerformerIds(tx, id),
            set.status,
          )
        }
        // Only its broadcast's own video can take its broadcast's place, once the set isn't planned anymore: before, the live
        // hasn't started, and would be public.
        if (changes.youtubeVideoId && (changes.youtubeVideoId !== before.youtubeBroadcastId || before.status === 'planned')) await checkNoBroadcast(tx, eq(sets.id, id))
        const saved = changes.youtubeVideoId ? { ...changes, youtubeBroadcastId: null } : changes
        await checkingSetRules(tx, id, set, (savepoint) => savepoint.update(sets).set(saved).where(eq(sets.id, id)))
        if (performers) {
          await tx.delete(setPerformers).where(eq(setPerformers.setId, id))
          await addPerformers(tx, id, performers)
        }
        if (applicationIds) {
          await tx.delete(setApplications).where(eq(setApplications.setId, id))
          await addSetApplications(tx, id, applicationIds)
        }
        return sessionWithId(tx, before.sessionId)
      })
    },

    async setSetStatus(id, change, onlyAssignedTo) {
      if (!isUuid(id)) return null
      return db.transaction(async (tx) => {
        await lockSessions(tx)
        const found = await setAndSession(tx, id)
        if (!found) return null
        const { session, set } = found
        checkAssigned(session, onlyAssignedTo)
        if (session.status === 'cancelled' && change.status !== 'cancelled') {
          throw new Conflict(SESSION_CANCELLED, await sessionWithId(tx, session.id))
        }
        if (change.status === 'cancelled') await checkNoBroadcast(tx, eq(sets.id, id))
        await checkUncancelled(tx, () => savedApplicationIds(tx, id), set.status, change.status)
        await tx.update(sets).set(change).where(eq(sets.id, id))
        await followSets(tx, session.id, change)
        return sessionWithId(tx, session.id)
      })
    },

    async setStaffPick(id, change) {
      if (!isUuid(id)) return null
      return db.transaction(async (tx) => {
        await lockSessions(tx)
        const found = await setAndSession(tx, id)
        if (!found) return null
        const { set, session } = found
        // Only checked here: a staff pick stays one when it loses either (see "Staff picks" in
        // docs/design/server/sessions.md).
        if (change.staffPick && (set.soundcloudTrackId === null || set.youtubeVideoId === null)) throw new Conflict(STAFF_PICK_NEEDS_LINKS, null)
        await tx.update(sets).set(change).where(eq(sets.id, id))
        return sessionWithId(tx, session.id)
      })
    },

    async setUnlisted(id, change, onlyAssignedTo) {
      if (!isUuid(id)) return null
      return db.transaction(async (tx) => {
        await lockSessions(tx)
        const found = await setAndSession(tx, id)
        if (!found) return null
        checkAssigned(found.session, onlyAssignedTo)
        await tx.update(sets).set(change).where(eq(sets.id, id))
        return sessionWithId(tx, found.session.id)
      })
    },

    async moveSet(id, position, onlyAssignedTo) {
      if (!isUuid(id)) return null
      return db.transaction(async (tx) => {
        await lockSessions(tx)
        const found = await setAndSession(tx, id)
        if (!found) return null
        const { set } = found
        checkAssigned(found.session, onlyAssignedTo)
        // Past the last, it goes last, before anything reaches the database, whose integers are smaller than some that are
        // sent.
        const to = Math.min(position, (await setCount(tx, set.sessionId)) - 1)
        const from = set.position
        if (to !== from) {
          // The sets in between shift by one towards where it was. In a single statement, since each position is only
          // once in a session, which is checked at the end of each statement (see "sets" in db/schema.ts).
          const shift = to < from ? sql`${sets.position} + 1` : sql`${sets.position} - 1`
          await tx
            .update(sets)
            .set({ position: sql`case when ${sets.id} = ${id} then ${to}::integer else ${shift} end` })
            .where(and(eq(sets.sessionId, set.sessionId), sql`${sets.position} between ${Math.min(from, to)} and ${Math.max(from, to)}`))
        }
        return sessionWithId(tx, set.sessionId)
      })
    },

    async moveSetToSession(id, sessionId, by, onlyAssignedTo) {
      if (!isUuid(id)) return null
      return db.transaction(async (tx) => {
        await lockSessions(tx)
        const moved = await setAndSession(tx, id)
        if (!moved) return null
        const { set } = moved
        checkAssigned(moved.session, onlyAssignedTo)
        const from = set.sessionId
        if (sessionId === from) {
          await tx.update(sets).set(by).where(eq(sets.id, id))
          const session = (await sessionWithId(tx, from))!
          return { session, previousSession: session }
        }
        const to = isUuid(sessionId) ? await sessionRow(tx, sessionId) : null
        if (!to) throw new NoSuchReference(NO_SUCH_SESSION)
        checkAssigned(to, onlyAssignedTo)
        if (to.status === 'cancelled' && set.status !== 'cancelled') throw new Conflict(SESSION_CANCELLED, await sessionWithId(tx, to.id))
        // After the sets of the session it joins.
        await tx
          .update(sets)
          .set({ ...by, sessionId: to.id, position: await setCount(tx, to.id) })
          .where(eq(sets.id, id))
        await closeGap(tx, from, set.position)
        // Both as the same team member, at the same time, when the set was moved.
        const statusBy = { statusUpdatedBy: by.updatedBy, statusUpdatedAt: by.updatedAt }
        await followSets(tx, from, statusBy)
        await followSets(tx, to.id, statusBy)
        const both = await sessionsWhere(tx, inArray(sessions.id, [to.id, from]))
        const found = (sessionId: string) => both.find((session) => session.id === sessionId)!
        return { session: found(to.id), previousSession: found(from) }
      })
    },

    async deleteSet(id, by, onlyAssignedTo) {
      if (!isUuid(id)) return null
      return db.transaction(async (tx) => {
        await lockSessions(tx)
        const found = await setAndSession(tx, id)
        if (!found) return null
        const { set, session } = found
        checkAssigned(session, onlyAssignedTo)
        await checkNoBroadcast(tx, eq(sets.id, id))
        await tx.delete(sets).where(eq(sets.id, id))
        await closeGap(tx, session.id, set.position)
        await followSets(tx, session.id, by)
        return sessionWithId(tx, session.id)
      })
    },

    async giveBroadcast(id, change) {
      if (!isUuid(id)) return null
      return db.transaction(async (tx) => {
        await lockSessions(tx)
        const [given] = await tx
          .update(sets)
          .set(change)
          .where(and(eq(sets.id, id), isNull(sets.youtubeVideoId), isNull(sets.youtubeBroadcastId)))
          .returning({ sessionId: sets.sessionId })
        return given ? sessionWithId(tx, given.sessionId) : null
      })
    },

    async removeBroadcast(id, videoId, by) {
      if (!isUuid(id)) return null
      return db.transaction(async (tx) => {
        await lockSessions(tx)
        await tx
          .update(sets)
          .set({ ...by, youtubeBroadcastId: null })
          .where(and(eq(sets.id, id), eq(sets.youtubeBroadcastId, videoId)))
        return (await setWithId(tx, id))?.session ?? null
      })
    },

    async pendingBroadcasts(limit) {
      const rows = await db
        .select({ videoId: sets.youtubeBroadcastId })
        .from(sets)
        .innerJoin(sessions, eq(sessions.id, sets.sessionId))
        .where(isNotNull(sets.youtubeBroadcastId))
        .orderBy(sql`${sessions.startAt} desc nulls last`, desc(sets.createdAt))
        .limit(limit)
      return rows.map(({ videoId }) => videoId!)
    },

    async startBroadcasts(videoIds) {
      return db.transaction(async (tx) => {
        await lockSessions(tx)
        const started = await tx.select().from(sets).where(inArray(sets.youtubeBroadcastId, videoIds))
        const done: Awaited<ReturnType<SessionsStore['startBroadcasts']>> = []
        for (const { id: setId, youtubeBroadcastId, youtubeVideoId } of started) {
          const videoId = youtubeBroadcastId!
          const [taken] = await tx.select({ id: sets.id }).from(sets).where(eq(sets.youtubeVideoId, videoId))
          const given = youtubeVideoId === null && !taken
          await tx
            .update(sets)
            .set({ youtubeBroadcastId: null, youtubeVideoId: given ? videoId : youtubeVideoId })
            .where(eq(sets.id, setId))
          done.push({ setId, videoId, given })
        }
        return done
      })
    },

    async ofApplications(applicationIds) {
      const ids = applicationIds.filter(isUuid)
      if (ids.length === 0) return []
      const ofTheirSets = db
        .select({ id: sets.sessionId })
        .from(sets)
        .innerJoin(setApplications, eq(setApplications.setId, sets.id))
        .where(inArray(setApplications.applicationId, ids))
      return sessionsWhere(db, or(inArray(sessions.applicationId, ids), inArray(sessions.id, ofTheirSets)))
    },

    listSets: (filter) => setsWhere(db, filter),

    async getSetWithSession(id) {
      return isUuid(id) ? setWithId(db, id) : null
    },
  }
}
