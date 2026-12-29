import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import multipart from '@fastify/multipart'
import { z } from 'zod'
import { errorMessage } from '../api/errors.js'
import { fromBeforeTo, startRange } from '../api/formats.js'
import { ApiError, ById, Ok, Reference, TeamMemberReference, Timestamp, Total, changesTo, firstIssue, notesBody, notesChange, notesFields, notesOf, objectError, repeatable, trueOrFalse, zodRoutes } from '../api/schemas.js'
import { photoRoute, readImageForm, readProfileForm, sendPhoto } from '../artists/photo-form.js'
import { GENRES, PHOTO_MAX_BYTES, PHOTO_MAX_PIXELS, PHOTO_RULES } from '../artists/profile.js'
import { forgetPhoto, storePhoto } from '../artists/store.js'
import type { NewPhoto, PhotoErrors, Photos, SizedPhoto } from '../artists/store.js'
import { NoSoundCloudCredentials, soundCloudFailure } from '../radio/soundcloud-app.js'
import { NOT_THE_ASSIGNEE, sessionsLimitedTo } from '../team/roles.js'
import { effectiveDescription } from './descriptions.js'
import {
  BAD_STATUS,
  Genre,
  NO_SUCH_SESSION,
  NewSessionFields,
  PerformanceType,
  SESSION_CHANGE_FIELDS,
  SET_CHANGE_FIELDS,
  SessionType,
  SetFields,
  SetPosition,
  SetSession,
  Status,
  after,
  sessionTitle,
} from './fields.js'
import type { SessionFields } from './fields.js'
import { raEventUrl, setCover, youtubeVideoUrl } from './links.js'
import { BrokenFields, Conflict, Forbidden, NoSuchReference, SESSION_CANCELLED, mayChange } from './store.js'
import type { NewSet, SessionChanges, SessionsStore, SetChanges, SetRow, StatusChangedBy, StoredApplicationLink, StoredSession, StoredSet, StoredSetWithSession } from './store.js'

// The team endpoints of sessions and their sets: add, view, change, mark as planned, done or cancelled, and delete them
// (see docs/design/server/sessions.md).

// A link of a session or a set, as the endpoints return it.
export const Link = z.object({ id: z.string(), url: z.string() }).meta({ id: 'SessionLink' })

// The application a session comes from, as the endpoints return it, and one a set comes from, with its artist.
const ApplicationLink = z
  .object({ id: z.string(), receivedAt: Timestamp })
  .meta({ id: 'ApplicationLink', description: 'The application it comes from, and when it was received' })
const SetApplicationLink = ApplicationLink.extend({ artistId: z.string().meta({ description: 'Its artist, one of the performers' }) }).meta({
  id: 'SetApplicationLink',
  description: 'An application the set comes from, when it was received, and its artist',
})

// Who added a session or a set, and when, who last changed it, and its status, as the endpoints return them.
const Tracked = {
  createdAt: Timestamp,
  createdBy: z.string(),
  updatedBy: z.string().nullable(),
  updatedAt: Timestamp.nullable(),
  status: Status,
  statusUpdatedBy: z.string().nullable(),
  statusUpdatedAt: Timestamp.nullable(),
}

// A set, as the endpoints return it: its fields, as they were saved, and what the server knows of it.
export const SetBody = z
  .object({
    id: z.string(),
    performers: z.array(Reference).meta({ description: 'The artists who played, in order' }),
    durationMinutes: z.number().nullable().meta({ description: "Null while it isn't known" }),
    performanceTypes: z.array(PerformanceType),
    otherPerformanceType: z.string(),
    genres: z.array(Genre),
    soundcloudTrack: Link.nullable().meta({ description: "SoundCloud's id for the track, and the link it was resolved from" }),
    youtubeVideo: Link.nullable(),
    youtubeVideoOffsetMs: z.number().int().meta({ description: "Where the set's track starts in its video, in milliseconds: 0 when they're in sync, or when the set has no video" }),
    youtubeBroadcast: Link.nullable().meta({
      description: "The live created for the set on YouTube, from the admin pages, while it hasn't started as far as the server knows: it then becomes its video. Never public",
    }),
    cover: z
      .string()
      .nullable()
      .meta({ description: "Its cover's URL, its video's thumbnail on YouTube, or null when it has no video, or YouTube doesn't have it, or it isn't known yet" }),
    applications: z
      .array(SetApplicationLink)
      .meta({ description: 'The applications it comes from, at most one per performer, in the order of their artists among the performers' }),
    tracklist: z.array(z.string()).meta({ description: 'Its tracks, in the order they were played, as free text, or empty for none. Never public' }),
    ...Tracked,
    staffPick: z.boolean().meta({ description: "Whether it's one of the team's staff picks, which the team calls ℗picks" }),
    staffPickUpdatedBy: z.string().nullable(),
    staffPickUpdatedAt: Timestamp.nullable(),
    unlisted: z.boolean().meta({ description: "Whether it's unlisted: its recording isn't on the public site, though its event still has the set" }),
    unlistedUpdatedBy: z.string().nullable(),
    unlistedUpdatedAt: Timestamp.nullable(),
  })
  .meta({ id: 'Set' })
type SetBody = z.infer<typeof SetBody>

// What announcing a session does, which its field and its endpoint say, so that the tools do too (see "Announced" in
// docs/design/server/sessions.md).
const WHAT_ANNOUNCING_DOES =
  "which makes it public, as an event, with its sets, and makes public the profiles and photos of its sets' performers, and of the collective whose takeover it is, with its members"

// A session, as the endpoints return it, with its sets.
export const SessionBody = z
  .object({
    id: z.string(),
    start: Timestamp.nullable().meta({ description: "Null while the session's date isn't known" }),
    end: Timestamp.nullable().meta({ description: 'Its start plus its duration. Null when its start is' }),
    durationMinutes: z.number(),
    type: SessionType,
    takeover: Reference.nullable().meta({ description: 'The collective whose takeover the session is, which only takeovers have' }),
    application: ApplicationLink.nullable(),
    name: z.string().meta({ description: 'Its own name, which replaces the one its type gives it, or empty for none: the one to send back' }),
    title: z.string().meta({ description: 'What the session is called: its name, or else the one its type gives it. Never empty' }),
    raEvent: Link.nullable(),
    description: z.string().meta({ description: 'Its own description, which replaces the one its type gives it, or empty for none: the one to send back' }),
    effectiveDescription: z.string().meta({ description: 'Its description, or else the one its type gives it, or empty when neither has one' }),
    hasFlyer: z.boolean(),
    sets: z.array(SetBody).meta({ description: 'In their order, which is the order they take place in, one after the other, cancelled ones included' }),
    ...Tracked,
    announced: z.boolean().meta({ description: `Whether it is announced, ${WHAT_ANNOUNCING_DOES}` }),
    announcedUpdatedBy: z.string().nullable(),
    announcedUpdatedAt: Timestamp.nullable(),
    assignees: z.array(TeamMemberReference).meta({ description: 'The team members who are responsible for running the session, by email, or none' }),
    ...notesFields(
      "What the team notes about the session, for each other, e.g. the equipment it needs, as plain text, or \"\" for none. Never public. They aren't sent when adding or changing a session: only PUT /api/admin/sessions/:id/notes changes them",
    ),
  })
  .meta({ id: 'Session' })
export type SessionBody = z.infer<typeof SessionBody>

export const SessionResponse = z.object({ ok: z.literal(true), session: SessionBody })

// A set's session, as what names the set gives it, e.g. an application's sets: its id, title and start.
export const SessionReference = SessionBody.pick({ id: true, title: true, start: true })

export function sessionReference(session: Omit<StoredSession, 'sets'>): z.infer<typeof SessionReference> {
  return { id: session.id, title: sessionTitle(session), start: session.startAt?.toISOString() ?? null }
}

// A set, as the endpoints that give sets on their own return it, with a few of its session's fields.
const SetWithSession = SetBody.extend({
  session: SessionBody.pick({ id: true, title: true, start: true, status: true, announced: true, takeover: true, assignees: true }).meta({
    description: "Its session's id, title, start, status, whether it is announced, takeover, and assignees",
  }),
}).meta({ id: 'SetWithSession' })
type SetWithSession = z.infer<typeof SetWithSession>

// The query parameters that the lists of sets, the team's and the public's, take alike (see "GET /api/admin/sets" in
// docs/design/server/sessions.md, and "GET /api/sets" in events.md), along with the range their sessions start in (see
// `startRange`).
export const SetsQuery = {
  artist: z
    .string({ error: 'The artist must be a single id' })
    .optional()
    .meta({ description: 'Only the sets with this artist among their performers. An unknown artist has none' }),
  takeover: z
    .string({ error: 'The takeover must be a single id' })
    .optional()
    .meta({ description: "Only the sets of this collective's takeovers. An unknown collective has none" }),
  genre: repeatable(z.enum(GENRES, { error: '`genre` must be an id of artists\' genres, e.g. "techno"' }))
    .optional()
    .meta({ description: 'Only the sets with any of these genres among their genres' }),
  recorded: trueOrFalse('recorded').meta({
    description: 'true for only the sets with a SoundCloud track or a YouTube video, false for only those with neither: both when it is left out',
  }),
  staffPick: trueOrFalse('staffPick').meta({ description: 'true for only the staff picks, false for only the other sets: both when it is left out' }),
}

// What moving a set to another session responds: both sessions, since the one it leaves can change too.
const MovedSetResponse = z
  .object({
    ok: z.literal(true),
    session: SessionBody.meta({ description: "The set's session, which it was moved to, with its sets, as it is then" }),
    previousSession: SessionBody.meta({
      description: 'The session the set was in, with its other sets, as it is then: the same one when the set was moved to the session it was in',
    }),
  })
  .meta({ id: 'MovedSetResponse' })

// A session's flyer follows the rules of artists' photos (see `validatePhoto` in artists/store.ts), with errors in English.
const FLYER_ERRORS: PhotoErrors = {
  wrongType: 'The flyer must be a JPEG, PNG or WebP image',
  tooLarge: `The flyer is larger than ${PHOTO_MAX_BYTES / 1024 / 1024} MB`,
  unreadable: `The flyer can't be read: it's damaged, or has more than ${PHOTO_MAX_PIXELS / 1_000_000} million pixels`,
}
const FlyerFile = z.file().meta({ description: `${PHOTO_RULES}. An empty file is no flyer` })

// What adding a session sends, as multipart/form-data, with its sets. The route reads it itself (see `readSessionForm`):
// only the session's fields are checked against their schema here.
const NewSessionForm = z.object({ session: NewSessionFields, flyer: FlyerFile.optional() })
// What giving a session a flyer, or replacing its flyer, sends, as multipart/form-data, which the route reads itself.
const FlyerForm = z.object({ flyer: FlyerFile })

// What changing some of a session's fields sends, as JSON, and some of a set's.
const SessionChangesBody = changesTo(SESSION_CHANGE_FIELDS)
const SetChangesBody = changesTo(SET_CHANGE_FIELDS)

// What's saved of a session's fields that were sent, all of them, or some of them for a change, whose others are then
// undefined, which leaves them as they are (see `changed` in sessions/store.ts).
function sessionChanges(fields: SessionFields): SessionChanges
function sessionChanges(fields: Partial<SessionFields>): Partial<SessionChanges>
function sessionChanges({ start, durationMinutes, type, takeover, application, name, raEvent, description, assignees }: Partial<SessionFields>): Partial<SessionChanges> {
  return { startAt: start, durationMinutes, type, takeoverId: takeover, applicationId: application, name, raEventId: raEvent, description, assigneeIds: assignees }
}

// Reads the session's fields, as JSON from the "session" part, and the flyer from a request that adds a session, and
// checks them, like an artist's profile and photo (see `readProfileForm`). Returns them, or the error to reply with when
// the request is malformed or invalid, with the `setIndex` of the set it's about, if it's about one of those added with
// the session.
async function readSessionForm(request: FastifyRequest): Promise<{ fields: NewSessionFields; flyer: SizedPhoto | null } | Failure> {
  const sent = await readProfileForm(request, 'session', NewSessionFields, { photoPart: 'flyer', errors: FLYER_ERRORS })
  if (!('error' in sent)) return { fields: sent.profile, flyer: sent.photo }
  const [field, setIndex] = sent.path ?? []
  return { status: sent.status, error: sent.error, ...(field === 'sets' && typeof setIndex === 'number' && { setIndex }) }
}

// What the 409s respond: when a session or a set would break one of the rules of sessions, what's in the way (see
// `Conflict` in sessions/store.ts), and null for the 409s that aren't about a session or a set. Deleting a collective
// that has takeovers responds with it too (see collectives/routes.ts).
export const ConflictError = ApiError.extend({
  session: SessionBody.nullable().meta({ description: "The session in the way, or the set's in the way" }),
  set: SetBody.nullable().meta({ description: 'The set in the way, if it is one' }),
}).meta({ id: 'ConflictError' })

// The errors of adding a session, which say which of the sets added with it they're about, if they're about one.
const SetIndex = z.number().int().nonnegative()
const NewSessionError = ApiError.extend({
  setIndex: SetIndex.optional().meta({ description: 'The place in `sets` of the set the error is about, from 0, only when it is about one of them' }),
}).meta({ id: 'NewSessionError' })
const NewSessionConflictError = ConflictError.extend({
  ...NewSessionError.pick({ setIndex: true }).shape,
  otherSetIndex: SetIndex.optional().meta({
    description: 'The place in `sets` of the set in the way, from 0, when it is another of them, which is not saved: `session` and `set` are then null',
  }),
}).meta({ id: 'NewSessionConflictError' })

export const NO_SUCH_SESSION_ERROR: ApiError = { ok: false, error: NO_SUCH_SESSION }
export const NO_SUCH_SET: ApiError = { ok: false, error: 'No such set' }

// Why a request failed, and what's in the way, when it's about a session or a set, and which of the sets added with a
// session it's about, if it's about one of them, and the one in the way, if that's another one of them.
type Failure = {
  status: 400 | 403 | 409 | 413 | 503
  error: string
  session?: StoredSession | null
  set?: StoredSet | null
  setIndex?: number
  otherSetIndex?: number
}

export function link(id: string | null, url: (id: string) => string): z.infer<typeof Link> | null {
  return id === null ? null : { id, url: url(id) }
}

// A set's track on SoundCloud, as the endpoints give it, with the link it was resolved from.
export function soundcloudTrackLink(row: Pick<StoredSet, 'soundcloudTrackId' | 'soundcloudTrackUrl'>): z.infer<typeof Link> | null {
  return row.soundcloudTrackId === null ? null : { id: row.soundcloudTrackId, url: row.soundcloudTrackUrl! }
}

function applicationLink(application: StoredApplicationLink): z.infer<typeof ApplicationLink> {
  return { id: application.id, receivedAt: application.receivedAt.toISOString() }
}

// The fields are listed one by one, so that a column added to a table doesn't end up in the API unless it's added here.
function tracked(row: StoredSession | StoredSet) {
  return {
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt?.toISOString() ?? null,
    status: row.status,
    statusUpdatedBy: row.statusUpdatedBy,
    statusUpdatedAt: row.statusUpdatedAt?.toISOString() ?? null,
  }
}

// The set `row`.
function setBody(row: StoredSet): SetBody {
  return {
    id: row.id,
    performers: row.performers,
    durationMinutes: row.durationMinutes,
    performanceTypes: row.performanceTypes,
    otherPerformanceType: row.otherPerformanceType,
    genres: row.genres,
    soundcloudTrack: soundcloudTrackLink(row),
    youtubeVideo: link(row.youtubeVideoId, youtubeVideoUrl),
    youtubeVideoOffsetMs: row.youtubeVideoOffsetMs,
    // Not along with a video, which only an older image can have given a set that has one.
    youtubeBroadcast: link(row.youtubeVideoId === null ? row.youtubeBroadcastId : null, youtubeVideoUrl),
    cover: setCover(row),
    applications: row.applications.map((application) => ({ ...applicationLink(application), artistId: application.artistId })),
    tracklist: row.tracklist,
    ...tracked(row),
    staffPick: row.staffPick,
    staffPickUpdatedBy: row.staffPickUpdatedBy,
    staffPickUpdatedAt: row.staffPickUpdatedAt?.toISOString() ?? null,
    unlisted: row.unlisted,
    unlistedUpdatedBy: row.unlistedUpdatedBy,
    unlistedUpdatedAt: row.unlistedUpdatedAt?.toISOString() ?? null,
  }
}

// A set, with a few of its session's fields.
function setWithSession({ set, session }: StoredSetWithSession): SetWithSession {
  const { status, announced, takeover, assignees } = session
  return { ...setBody(set), session: { ...sessionReference(session), status, announced, takeover, assignees } }
}

export function sessionBody(row: StoredSession): SessionBody {
  return {
    id: row.id,
    start: row.startAt?.toISOString() ?? null,
    end: row.startAt && after(row.startAt, row.durationMinutes).toISOString(),
    durationMinutes: row.durationMinutes,
    type: row.type,
    takeover: row.takeover,
    application: row.application && applicationLink(row.application),
    name: row.name,
    title: sessionTitle(row),
    raEvent: link(row.raEventId, raEventUrl),
    description: row.description,
    effectiveDescription: effectiveDescription(row),
    hasFlyer: row.flyerKey !== null,
    sets: row.sets.map(setBody),
    ...tracked(row),
    announced: row.announced,
    announcedUpdatedBy: row.announcedUpdatedBy,
    announcedUpdatedAt: row.announcedUpdatedAt?.toISOString() ?? null,
    assignees: row.assignees,
    ...notesOf(row),
  }
}

// What a 409 responds, with what's in the way (see `ConflictError`).
export function conflictBody({ error, session, set }: { error: string; session?: StoredSession | null; set?: StoredSet | null }) {
  return {
    ok: false as const,
    error,
    session: session ? sessionBody(session) : null,
    // A set in the way always comes with its session.
    set: set && session ? setBody(set) : null,
  }
}

// The sets and the sessions that come from an application, as its endpoints return them (see "Applications" in
// docs/design/server/applications.md).
const ApplicationSession = SessionBody.pick({ id: true, title: true, start: true, end: true, durationMinutes: true, status: true }).meta({ id: 'ApplicationSession' })
const ApplicationSet = SetBody.pick({ id: true, durationMinutes: true, status: true })
  .extend({ session: SessionReference.meta({ description: "The set's session" }) })
  .meta({ id: 'ApplicationSet' })
export const ApplicationLinks = {
  sets: z
    .array(ApplicationSet)
    .meta({ description: "The sets that come from it, which only an artist's application has, in the order of the sessions, then of their sets" }),
  sessions: z
    .array(ApplicationSession)
    .meta({ description: "The sessions that come from it, which only a collective's application has, in the order of the sessions" }),
}
export type ApplicationLinks = { sets: z.infer<typeof ApplicationSet>[]; sessions: z.infer<typeof ApplicationSession>[] }

export const NO_LINKS: ApplicationLinks = { sets: [], sessions: [] }

// The sets and the sessions of `sessions`, in the order of `GET /api/admin/sessions`, that come from an application, by
// the application's id.
export function linksByApplication(sessions: StoredSession[]): Map<string, ApplicationLinks> {
  const links = new Map<string, ApplicationLinks>()
  const of = (applicationId: string) => {
    if (!links.has(applicationId)) links.set(applicationId, { sets: [], sessions: [] })
    return links.get(applicationId)!
  }
  for (const session of sessions) {
    if (session.application) {
      const { id, title, start, end, durationMinutes, status } = sessionBody(session)
      of(session.application.id).sessions.push({ id, title, start, end, durationMinutes, status })
    }
    const ofSession = sessionReference(session)
    for (const set of session.sets) {
      for (const application of set.applications) {
        of(application.id).sets.push({ id: set.id, durationMinutes: set.durationMinutes, status: set.status, session: ofSession })
      }
    }
  }
  return links
}

type SessionsOptions = {
  store: SessionsStore
  // Where sessions' flyers are kept, with artists' photos.
  photos: Photos
  // The id of the track a link to it on soundcloud.com leads to, through the SoundCloud app, or null when SoundCloud
  // shows no track there. Throws a NoSoundCloudCredentials until the app's credentials are entered.
  resolveTrack: (link: string) => Promise<string | null>
  // Checks whether YouTube has the thumbnails of the videos it's given, for their sets' covers, and resolves once it
  // knows, or after `ms` (see `CoverChecks` in covers.ts). Without it, e.g. in tests that
  // aren't about covers, sets are saved without checking.
  checkCovers?: (videoIds: string[], ms: number) => Promise<void>
}

// How long saving sets waits for YouTube to say whether it has their videos' thumbnails, all of them together.
export const COVERS_WAIT_MS = 3000

export async function sessionsRoutes(app: FastifyInstance, { store, photos, resolveTrack, checkCovers }: SessionsOptions) {
  // Needed by `readSessionForm`, which sets its own limits.
  await app.register(multipart)

  const api = zodRoutes(app)
  // The messages of these routes' schemas are whole sentences, which are sent as they are.
  app.setSchemaErrorFormatter(firstIssue)

  // Responds that a request failed: a 409 always has `session` and `set` (see `ConflictError`), and an error about one of
  // the sets added with a session has its `setIndex`, and the `otherSetIndex` of the one in the way, if there's one.
  function fail(reply: FastifyReply, { status, setIndex, otherSetIndex, ...failure }: Failure) {
    if (status !== 409) return reply.status(status).send({ ok: false as const, error: failure.error, setIndex })
    return reply.status(409).send({ ...conflictBody(failure), setIndex, otherSetIndex })
  }

  // Runs `save`, which saves a session or a set, and responds with the session it returns, or 404 with `notFound` when
  // it returns null, or the error it throws when it's expected. When it fails, the flyer stored for it, `newFlyer`, if
  // any, is deleted, unless something uses it (see `forgetPhoto`).
  function saving(reply: FastifyReply, notFound: ApiError, save: () => Promise<StoredSession | null>, newFlyer: string | null = null) {
    return savingAs(reply, notFound, save, (saved) => ({ ok: true as const, session: sessionBody(saved) }), newFlyer)
  }

  // Like `saving`, but responds with what `respond` makes of what `save` returns.
  async function savingAs<Saved, Response>(
    reply: FastifyReply,
    notFound: ApiError,
    save: () => Promise<Saved | null>,
    respond: (saved: Saved) => Response,
    newFlyer: string | null = null,
  ) {
    let saved: Saved | null
    try {
      saved = await save()
    } catch (error) {
      await forgetPhoto(photos, reply.log, newFlyer)
      if (error instanceof Forbidden) return fail(reply, { status: 403, error: error.message })
      if (error instanceof NoSuchReference || error instanceof BrokenFields) return fail(reply, { status: 400, error: error.message, setIndex: error.setIndex })
      if (error instanceof Conflict) {
        const { message, session, set, setIndex, otherSetIndex } = error
        return fail(reply, { status: 409, error: message, session, set, setIndex, otherSetIndex })
      }
      throw error
    }
    if (!saved) {
      await forgetPhoto(photos, reply.log, newFlyer)
      return reply.status(404).send(notFound)
    }
    return respond(saved)
  }

  // The 403 to respond with when `session` isn't one that whoever `onlyAssignedTo` says can change (see `mayChange` in
  // store.ts), or null. The routes that do something before the store saves the change, e.g. resolving a track, check
  // it first, and the store checks it again, along with the change.
  function notAssigned(session: Pick<StoredSession, 'assignees'>, onlyAssignedTo: string | null): Failure | null {
    return mayChange(session, onlyAssignedTo) ? null : { status: 403, error: NOT_THE_ASSIGNEE }
  }

  // The id of the track `link` leads to: the track of the set as it was, `before`, when that's its link, or else the one
  // SoundCloud resolves it to. Or the error to respond with.
  async function trackId(link: string, before: SetRow | null): Promise<string | Failure> {
    if (link === before?.soundcloudTrackUrl) return before.soundcloudTrackId!
    try {
      return (await resolveTrack(link)) ?? { status: 400, error: 'SoundCloud shows no track at this link' }
    } catch (error) {
      if (error instanceof NoSoundCloudCredentials) return { status: 409, error: error.message }
      app.log.error(soundCloudFailure(error), 'Failed to resolve a track through SoundCloud')
      return { status: 503, error: `The track cannot be resolved through SoundCloud: ${errorMessage(error)}` }
    }
  }

  // What's saved of the fields that were sent, all of them, or some of them for a change, whose others are then
  // undefined, which leaves them as they are, for the set as it was, `before`, if it's changed, or the error to respond
  // with. The track is only resolved when it's sent.
  async function setChanges(fields: SetFields, before: null): Promise<SetChanges | Failure>
  async function setChanges(fields: Partial<SetFields>, before: SetRow): Promise<Partial<SetChanges> | Failure>
  async function setChanges(fields: Partial<SetFields>, before: SetRow | null): Promise<Partial<SetChanges> | Failure> {
    const { soundcloudTrack, youtubeVideo, applications, ...rest } = fields
    const changes = { ...rest, youtubeVideoId: youtubeVideo, applicationIds: applications }
    if (soundcloudTrack === undefined) return changes
    const track = soundcloudTrack === null ? null : await trackId(soundcloudTrack, before)
    if (typeof track === 'object' && track !== null) return track
    return { ...changes, soundcloudTrackId: track, soundcloudTrackUrl: soundcloudTrack }
  }

  // Checks the thumbnails of `videoIds`, the new videos of the sets being saved, as they're saved, so that they're saved
  // with their covers (see "Covers" in docs/design/server/sessions.md).
  async function checkThumbnails(videoIds: (string | null | undefined)[]) {
    const videos = videoIds.filter((id) => typeof id === 'string')
    if (checkCovers && videos.length > 0) await checkCovers(videos, COVERS_WAIT_MS)
  }

  function statusChangedBy(by: string): StatusChangedBy {
    return { statusUpdatedBy: by, statusUpdatedAt: new Date() }
  }

  function statusChange(status: z.infer<typeof Status>, by: string) {
    return { status, ...statusChangedBy(by) }
  }

  const StatusBody = z.strictObject({ status: Status }, { error: objectError(BAD_STATUS) })
  const BAD_ANNOUNCED = 'announced must be true or false'
  const AnnouncedBody = z.strictObject({ announced: z.boolean({ error: BAD_ANNOUNCED }) }, { error: objectError(BAD_ANNOUNCED) })
  const BAD_STAFF_PICK = 'staffPick must be true or false'
  const StaffPickBody = z.strictObject({ staffPick: z.boolean({ error: BAD_STAFF_PICK }) }, { error: objectError(BAD_STAFF_PICK) })
  const BAD_UNLISTED = 'unlisted must be true or false'
  const UnlistedBody = z.strictObject({ unlisted: z.boolean({ error: BAD_UNLISTED }) }, { error: objectError(BAD_UNLISTED) })

  api.get(
    '/api/admin/sessions',
    {
      config: { access: 'team', tool: { title: 'Lister les sessions' } },
      schema: {
        operationId: 'list_sessions',
        summary:
          "Every session, or those with a set an artist played, or a collective's takeovers, only those that start in a time range when one is given, the most recent first",
        tags: ['Sessions'],
        querystring: z
          .object({
            artist: SetsQuery.artist.meta({ description: 'Only the sessions with a set this artist played, with all their sets. Not with `takeover`' }),
            takeover: SetsQuery.takeover.meta({ description: "Only this collective's takeovers. Not with `artist`" }),
            ...startRange('sessions', { note: '. Leaves out those without a start' }),
          })
          .refine((query) => query.artist === undefined || query.takeover === undefined, 'Only one of artist and takeover can be given')
          .refine(...fromBeforeTo),
        response: { 200: z.object({ ok: z.literal(true), total: Total, sessions: z.array(SessionBody) }) },
      },
    },
    async (request) => {
      const sessions = (await store.list(request.query)).map(sessionBody)
      return { ok: true as const, total: sessions.length, sessions }
    },
  )

  api.get(
    '/api/admin/sessions/:id',
    {
      config: { access: 'team', tool: { title: 'Voir une session' } },
      schema: {
        operationId: 'get_session',
        summary: 'A session, with its sets',
        tags: ['Sessions'],
        params: ById,
        response: { 200: SessionResponse, 404: ApiError },
      },
    },
    async (request, reply) => {
      const row = await store.get(request.params.id)
      if (!row) return reply.status(404).send(NO_SUCH_SESSION_ERROR)
      return { ok: true as const, session: sessionBody(row) }
    },
  )

  api.get(
    '/api/admin/sessions/:id/flyer',
    photoRoute('session', { summary: "A session's flyer, as it was sent, or one of its sizes", tags: ['Sessions'] }),
    async (request, reply) => {
      const row = await store.get(request.params.id)
      if (!row) return reply.status(404).send(NO_SUCH_SESSION_ERROR)
      return sendPhoto(reply, photos, { photoKey: row.flyerKey, photoType: row.flyerType }, 'session', request.query.width)
    },
  )

  api.post(
    '/api/admin/sessions',
    {
      config: { access: 'staff', tool: { title: 'Ajouter une session' } },
      schema: {
        operationId: 'create_session',
        summary: "Adds a session, as planned, with or without a flyer, and the sets it's given, if any, all of them or nothing",
        tags: ['Sessions'],
        multipart: NewSessionForm,
        response: { 200: SessionResponse, 400: NewSessionError, 409: NewSessionConflictError, 413: ApiError, 503: NewSessionError },
      },
    },
    async (request, reply) => {
      const sent = await readSessionForm(request)
      if ('error' in sent) return fail(reply, sent)
      const { sets: sentSets = [], ...fields } = sent.fields
      const createdBy = request.user!.email
      // Their tracks are resolved once everything that was sent is valid, before anything is stored.
      const sets: NewSet[] = []
      for (const [setIndex, set] of sentSets.entries()) {
        const saved = await setChanges(set, null)
        if ('error' in saved) return fail(reply, { ...saved, setIndex })
        sets.push({ ...saved, createdBy })
      }
      const [flyer] = await Promise.all([storePhoto(photos, sent.flyer, 'sessions'), checkThumbnails(sets.map((set) => set.youtubeVideoId))])
      const session = { ...sessionChanges(fields), flyer, createdBy }
      // It can't be missing once it's added.
      return saving(reply, NO_SUCH_SESSION_ERROR, () => store.create(session, sets), flyer?.key)
    },
  )

  // Saves `fields` to the session with the id of `request`, some of them, or its flyer, `flyer`, a new one or none, as
  // the team member of `request`, and responds with the session as it is then.
  async function updateSession(
    request: FastifyRequest<{ Params: { id: string } }>,
    reply: FastifyReply,
    fields: Partial<SessionFields>,
    flyer?: NewPhoto | null,
  ) {
    const changes = { ...sessionChanges(fields), flyer, updatedBy: request.user!.email, updatedAt: new Date() }
    const update = async () => {
      const changed = await store.update(request.params.id, changes, sessionsLimitedTo(request.user!))
      // The flyer the session had, which was replaced or removed, once the session is saved.
      if (changed && flyer !== undefined) await forgetPhoto(photos, request.log, changed.before.flyerKey)
      return changed?.after ?? null
    }
    return saving(reply, NO_SUCH_SESSION_ERROR, update, flyer?.key)
  }

  api.patch(
    '/api/admin/sessions/:id',
    {
      config: { access: 'assignee', tool: { title: 'Modifier une session' } },
      schema: {
        operationId: 'update_session',
        summary: "Changes a session, only the fields it's given, but not its flyer, its status, whether it's announced, its notes, or its sets, which keep their order",
        tags: ['Sessions'],
        params: ById,
        body: SessionChangesBody,
        response: { 200: SessionResponse, 400: ApiError, 404: ApiError, 409: ConflictError },
      },
    },
    async (request, reply) => updateSession(request, reply, request.body),
  )

  // Not a tool: tools can't send files (see docs/design/server/mcp.md).
  api.put(
    '/api/admin/sessions/:id/flyer',
    {
      config: { access: 'assignee', tool: null },
      schema: {
        summary: 'Gives a session a flyer, or replaces its flyer, which is deleted, and changes nothing else',
        tags: ['Sessions'],
        params: ById,
        multipart: FlyerForm,
        response: { 200: SessionResponse, 400: ApiError, 404: ApiError, 413: ApiError },
      },
    },
    async (request, reply) => {
      const sent = await readImageForm(request, 'flyer', FLYER_ERRORS)
      if ('error' in sent) return fail(reply, sent)
      // A resident's, before the flyer is stored.
      const onlyAssignedTo = sessionsLimitedTo(request.user!)
      if (onlyAssignedTo !== null) {
        const session = await store.get(request.params.id)
        if (!session) return reply.status(404).send(NO_SUCH_SESSION_ERROR)
        const refused = notAssigned(session, onlyAssignedTo)
        if (refused) return fail(reply, refused)
      }
      return updateSession(request, reply, {}, await photos.store(sent.image, 'sessions'))
    },
  )

  api.delete(
    '/api/admin/sessions/:id/flyer',
    {
      config: { access: 'assignee', tool: { title: "Retirer le flyer d'une session" } },
      schema: {
        operationId: 'delete_session_flyer',
        summary: "Removes a session's flyer, which is deleted, and changes nothing else",
        tags: ['Sessions'],
        params: ById,
        response: { 200: SessionResponse, 404: ApiError },
      },
    },
    async (request, reply) => updateSession(request, reply, {}, null),
  )

  api.put(
    '/api/admin/sessions/:id/status',
    {
      config: { access: 'assignee', tool: { title: "Changer le statut d'une session" } },
      schema: {
        operationId: 'update_session_status',
        summary: "Marks a session as planned, done or cancelled: cancelling it cancels its sets, and marking it done marks its planned sets done",
        tags: ['Sessions'],
        params: ById,
        body: StatusBody,
        response: { 200: SessionResponse, 400: ApiError, 404: ApiError, 409: ConflictError },
      },
    },
    async (request, reply) => {
      const change = statusChange(request.body.status, request.user!.email)
      return saving(reply, NO_SUCH_SESSION_ERROR, () => store.setStatus(request.params.id, change, sessionsLimitedTo(request.user!)))
    },
  )

  api.put(
    '/api/admin/sessions/:id/announced',
    {
      config: { access: 'assignee', tool: { title: 'Annoncer une session, ou retirer son annonce' } },
      schema: {
        operationId: 'update_session_announced',
        summary: `Announces a session, ${WHAT_ANNOUNCING_DOES}, or un-announces it`,
        tags: ['Sessions'],
        params: ById,
        body: AnnouncedBody,
        response: { 200: SessionResponse, 400: ApiError, 404: ApiError },
      },
    },
    async (request, reply) => {
      const change = { announced: request.body.announced, announcedUpdatedBy: request.user!.email, announcedUpdatedAt: new Date() }
      return saving(reply, NO_SUCH_SESSION_ERROR, () => store.setAnnounced(request.params.id, change, sessionsLimitedTo(request.user!)))
    },
  )

  // Unlike changing the session, this doesn't set `updatedBy` and `updatedAt`: noting something about it isn't changing it.
  api.put(
    '/api/admin/sessions/:id/notes',
    {
      config: { access: 'assignee', tool: { title: "Modifier les notes d'une session" } },
      schema: {
        operationId: 'update_session_notes',
        summary:
          "Replaces what the team notes about a session, for each other, as a whole: to add to its notes, send them back with the addition. Doesn't count as changing the session (`updatedBy`)",
        tags: ['Sessions'],
        params: ById,
        body: notesBody('session'),
        response: { 200: SessionResponse, 400: ApiError, 404: ApiError },
      },
    },
    async (request, reply) => {
      const change = notesChange(request.body.notes, request.user!.email)
      return saving(reply, NO_SUCH_SESSION_ERROR, () => store.writeNotes(request.params.id, change, sessionsLimitedTo(request.user!)))
    },
  )

  api.delete(
    '/api/admin/sessions/:id',
    {
      config: { access: 'staff', tool: { title: 'Supprimer une session' } },
      schema: {
        operationId: 'delete_session',
        summary: "Deletes a session, its flyer and its sets, which leave the radio's rotation, but not their performers",
        tags: ['Sessions'],
        params: ById,
        response: { 200: Ok, 404: ApiError },
      },
    },
    async (request, reply) => {
      const row = await store.delete(request.params.id)
      if (!row) return reply.status(404).send(NO_SUCH_SESSION_ERROR)
      // The session is gone either way.
      await forgetPhoto(photos, request.log, row.flyerKey)
      return { ok: true as const }
    },
  )

  api.post(
    '/api/admin/sessions/:id/sets',
    {
      config: { access: 'assignee', tool: { title: 'Ajouter un set' } },
      schema: {
        operationId: 'create_set',
        summary: 'Adds a set to a session, as planned, after its other sets, and returns the session, which this can make planned again',
        tags: ['Sessions'],
        params: ById,
        body: SetFields,
        response: { 200: SessionResponse, 400: ApiError, 404: ApiError, 409: ConflictError, 503: ApiError },
      },
    },
    async (request, reply) => {
      // Before the track is resolved, and again once the set is saved, in case the session changes in the meantime.
      const session = await store.get(request.params.id)
      if (!session) return reply.status(404).send(NO_SUCH_SESSION_ERROR)
      const onlyAssignedTo = sessionsLimitedTo(request.user!)
      const refused = notAssigned(session, onlyAssignedTo)
      if (refused) return fail(reply, refused)
      if (session.status === 'cancelled') return fail(reply, { status: 409, error: SESSION_CANCELLED, session })
      // While the track is resolved.
      const checking = checkThumbnails([request.body.youtubeVideo])
      const saved = await setChanges(request.body, null)
      if ('error' in saved) return fail(reply, saved)
      await checking
      const set = { ...saved, createdBy: request.user!.email }
      return saving(reply, NO_SUCH_SESSION_ERROR, () => store.addSet(session.id, set, onlyAssignedTo))
    },
  )

  api.get(
    '/api/admin/sets',
    {
      config: { access: 'team', tool: { title: 'Lister les sets' } },
      schema: {
        operationId: 'list_sets',
        summary:
          "Every set, of any session, with a few of its session's fields, or only those that match the filters given, in the order of their sessions, the most recent first, then in their order within each one",
        tags: ['Sessions'],
        querystring: z
          .object({
            ...SetsQuery,
            status: repeatable(Status).optional().meta({ description: 'Only the sets with any of these statuses' }),
            unlisted: trueOrFalse('unlisted').meta({ description: 'true for only the unlisted sets, false for only the other sets: both when it is left out' }),
            ...startRange('sets of the sessions', { note: '. Leaves out those without a start' }),
          })
          .refine(...fromBeforeTo),
        response: { 200: z.object({ ok: z.literal(true), total: Total, sets: z.array(SetWithSession) }) },
      },
    },
    async (request) => {
      const { genre, status, ...filter } = request.query
      const sets = (await store.listSets({ ...filter, genres: genre, statuses: status })).map(setWithSession)
      return { ok: true as const, total: sets.length, sets }
    },
  )

  api.get(
    '/api/admin/sets/:id',
    {
      config: { access: 'team', tool: { title: 'Voir un set' } },
      schema: {
        operationId: 'get_set',
        summary: "A set, with a few of its session's fields",
        tags: ['Sessions'],
        params: ById,
        response: { 200: z.object({ ok: z.literal(true), set: SetWithSession }), 404: ApiError },
      },
    },
    async (request, reply) => {
      const found = await store.getSetWithSession(request.params.id)
      if (!found) return reply.status(404).send(NO_SUCH_SET)
      return { ok: true as const, set: setWithSession(found) }
    },
  )

  api.patch(
    '/api/admin/sets/:id',
    {
      config: { access: 'assignee', tool: { title: 'Modifier un set' } },
      schema: {
        operationId: 'update_set',
        summary:
          "Changes a set, only the fields it's given, but not its session, its place among the session's sets, its status, or whether it's a staff pick or unlisted, and returns its session. Removing its video resets its video offset to 0",
        tags: ['Sessions'],
        params: ById,
        body: SetChangesBody,
        response: { 200: SessionResponse, 400: ApiError, 404: ApiError, 409: ConflictError, 503: ApiError },
      },
    },
    async (request, reply) => {
      // Before the track is resolved, which it isn't when it's the set's already, and its session is checked again once
      // it's saved, in case it changes in the meantime.
      const before = await store.getSet(request.params.id)
      if (!before) return reply.status(404).send(NO_SUCH_SET)
      const onlyAssignedTo = sessionsLimitedTo(request.user!)
      const refused = notAssigned(before, onlyAssignedTo)
      if (refused) return fail(reply, refused)
      // Only a new video, while the track is resolved.
      const checking = checkThumbnails(request.body.youtubeVideo === before.youtubeVideoId ? [] : [request.body.youtubeVideo])
      const saved = await setChanges(request.body, before)
      if ('error' in saved) return fail(reply, saved)
      await checking
      const changes = { ...saved, updatedBy: request.user!.email, updatedAt: new Date() }
      return saving(reply, NO_SUCH_SET, () => store.updateSet(before.id, changes, onlyAssignedTo))
    },
  )

  api.put(
    '/api/admin/sets/:id/status',
    {
      config: { access: 'assignee', tool: { title: "Changer le statut d'un set" } },
      schema: {
        operationId: 'update_set_status',
        summary: 'Marks a set as planned, done or cancelled, and returns its session, which this can make done, or planned again',
        tags: ['Sessions'],
        params: ById,
        body: StatusBody,
        response: { 200: SessionResponse, 400: ApiError, 404: ApiError, 409: ConflictError },
      },
    },
    async (request, reply) => {
      const change = statusChange(request.body.status, request.user!.email)
      return saving(reply, NO_SUCH_SET, () => store.setSetStatus(request.params.id, change, sessionsLimitedTo(request.user!)))
    },
  )

  // Unlike changing the set, this doesn't set `updatedBy` and `updatedAt`: recommending it isn't changing it.
  api.put(
    '/api/admin/sets/:id/staff-pick',
    {
      config: { access: 'staff', tool: { title: "Faire d'un set un ℗pick, ou l'en retirer" } },
      schema: {
        operationId: 'update_set_staff_pick',
        summary:
          "Makes a set one of the team's staff picks, which it calls ℗picks, or not, whatever its status, without counting as changing the set (`updatedBy`), and returns its session. Only a set with both a SoundCloud track and a YouTube video can be made one",
        tags: ['Sessions'],
        params: ById,
        body: StaffPickBody,
        response: { 200: SessionResponse, 400: ApiError, 404: ApiError, 409: ConflictError },
      },
    },
    async (request, reply) => {
      const change = { staffPick: request.body.staffPick, staffPickUpdatedBy: request.user!.email, staffPickUpdatedAt: new Date() }
      return saving(reply, NO_SUCH_SET, () => store.setStaffPick(request.params.id, change))
    },
  )

  // Nor does this: the set stays as it was, only off the public site, or back on it.
  api.put(
    '/api/admin/sets/:id/unlisted',
    {
      config: { access: 'assignee', tool: { title: 'Unlister un set, ou le remettre sur le site' } },
      schema: {
        operationId: 'update_set_unlisted',
        summary:
          "Unlists a set, or lists it again, without counting as changing the set (`updatedBy`), and returns its session. Unlisting it takes its recording off the public site: the set leaves the public sets and the week's staff picks, and is skipped in the radio's rotation, which can change what's on air, while its event keeps it, without its recording. The recording stays on SoundCloud and YouTube",
        tags: ['Sessions'],
        params: ById,
        body: UnlistedBody,
        response: { 200: SessionResponse, 400: ApiError, 404: ApiError },
      },
    },
    async (request, reply) => {
      const change = { unlisted: request.body.unlisted, unlistedUpdatedBy: request.user!.email, unlistedUpdatedAt: new Date() }
      return saving(reply, NO_SUCH_SET, () => store.setUnlisted(request.params.id, change, sessionsLimitedTo(request.user!)))
    },
  )

  api.put(
    '/api/admin/sets/:id/position',
    {
      config: { access: 'assignee', tool: { title: "Changer la place d'un set dans sa session" } },
      schema: {
        operationId: 'update_set_position',
        summary: "Moves a set to another place among its session's sets, the others keeping their order, and returns its session",
        tags: ['Sessions'],
        params: ById,
        body: SetPosition,
        response: { 200: SessionResponse, 400: ApiError, 404: ApiError },
      },
    },
    async (request, reply) => saving(reply, NO_SUCH_SET, () => store.moveSet(request.params.id, request.body.position, sessionsLimitedTo(request.user!))),
  )

  api.put(
    '/api/admin/sets/:id/session',
    {
      config: { access: 'assignee', tool: { title: 'Déplacer un set dans une autre session' } },
      schema: {
        operationId: 'update_set_session',
        summary:
          "Moves a set to another session, after its sets, without changing its status, and returns that session, and the one it was in, whose statuses this can change",
        tags: ['Sessions'],
        params: ById,
        body: SetSession,
        response: { 200: MovedSetResponse, 400: ApiError, 404: ApiError, 409: ConflictError },
      },
    },
    async (request, reply) => {
      const by = { updatedBy: request.user!.email, updatedAt: new Date() }
      return savingAs(
        reply,
        NO_SUCH_SET,
        () => store.moveSetToSession(request.params.id, request.body.session, by, sessionsLimitedTo(request.user!)),
        ({ session, previousSession }) => ({ ok: true as const, session: sessionBody(session), previousSession: sessionBody(previousSession) }),
      )
    },
  )

  // The other endpoints of sets' broadcasts, which use YouTube, are in video/broadcast-routes.ts. Not a tool, like them.
  api.delete(
    '/api/admin/sets/:id/youtube-broadcast',
    {
      config: { access: 'assignee', tool: null },
      schema: {
        summary: "Takes a set's broadcast off the set, but not off YouTube, and returns its session",
        tags: ['Video'],
        params: ById,
        response: { 200: SessionResponse, 404: ApiError },
      },
    },
    async (request, reply) => {
      const by = { updatedBy: request.user!.email, updatedAt: new Date() }
      return saving(reply, NO_SUCH_SET, () => store.removeBroadcast(request.params.id, by, sessionsLimitedTo(request.user!)))
    },
  )

  api.delete(
    '/api/admin/sets/:id',
    {
      config: { access: 'assignee', tool: { title: 'Supprimer un set' } },
      schema: {
        operationId: 'delete_set',
        summary: "Deletes a set, which leaves the radio's rotation, but not its performers, and returns its session, which this can make done",
        tags: ['Sessions'],
        params: ById,
        response: { 200: SessionResponse, 404: ApiError },
      },
    },
    async (request, reply) => {
      // Who deleted it, and when, which its session's status gets when that makes it done.
      const by = statusChangedBy(request.user!.email)
      return saving(reply, NO_SUCH_SET, () => store.deleteSet(request.params.id, by, sessionsLimitedTo(request.user!)))
    },
  )
}
