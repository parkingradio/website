import { z } from 'zod'
import { DATE_TIME_DESCRIPTION, EARLIEST_INSTANT, LATEST_INSTANT, QUEBEC_TIME_RULE, instantWith } from '../api/formats.js'
import { multilineText, objectError } from '../api/schemas.js'
import { OTHER_PERFORMANCE_TYPE_MAX_LENGTH, PERFORMANCE_TYPES } from '../applications/fields.js'
import { GENRES } from '../artists/profile.js'
import { isPrivateTrackLink, raEventId, soundcloudTrackLink, youtubeVideoId } from './links.js'

// The fields of sessions and sets: the rules every session and set has to follow (see docs/design/server/sessions.md),
// as the zod schemas the server checks them with, which openapi.json is generated from. Only the team sends them, so
// their errors are in English. Each error is a whole sentence, and the server answers with the first one, in the order
// of the fields.
//
// Responses are checked against the lists that sets' performance types and genres are from too, which are applications'
// and artists' (see applications/fields.ts and artists/profile.ts).

// The team follows sessions and sets on the admin pages: every one starts as "planned", then is "done" once it's been
// played, or "cancelled". The team can change a status to any other, except that a cancelled session only has cancelled
// sets (see sessions/store.ts).
export const STATUSES = ['planned', 'done', 'cancelled'] as const
export const BAD_STATUS = `The status must be one of ${STATUSES.join(', ')}`
export const Status = z.enum(STATUSES, { error: BAD_STATUS }).meta({ id: 'SessionStatus', description: "A session's or a set's status" })
export type Status = z.infer<typeof Status>

// What kind of session a session is, which gives it its name, except for "other" (see "Types and names" in
// docs/design/server/sessions.md). In the order the admin pages offer them.
export const SESSION_TYPES = ['guest-mixes', 'live-performance', 'takeover', 'synth-meetup', 'other'] as const
export type SessionType = (typeof SESSION_TYPES)[number]
const BAD_TYPE = `The type must be one of ${SESSION_TYPES.join(', ')}`
export const SessionType = z.enum(SESSION_TYPES, { error: BAD_TYPE }).meta({
  id: 'SessionType',
  description:
    "What kind of session it is, which gives it its name: GUEST MIXES, LIVE PERFORMANCE, <COLLECTIVE> TAKEOVER from its collective's name in upper case, SYNTH MEETUPS, or none for other",
})

const NAMES: Record<Exclude<SessionType, 'takeover' | 'other'>, string> = {
  'guest-mixes': 'GUEST MIXES',
  'live-performance': 'LIVE PERFORMANCE',
  'synth-meetup': 'SYNTH MEETUPS',
}

// What a session is called: its own name, or else the one its type gives it, from the name of the collective whose
// takeover it is, for a takeover. Never empty, since a session of type "other" has a name, and a takeover a collective,
// whose name isn't empty.
export function sessionTitle({ type, name, takeover }: { type: SessionType; name: string; takeover: { name: string } | null }): string {
  if (name) return name
  if (type === 'takeover') return `${takeover!.name.toUpperCase()} TAKEOVER`
  // A session of type "other" has a name.
  return type === 'other' ? '' : NAMES[type]
}

export const NO_SUCH_SESSION = 'No such session'
export const NO_SUCH_ARTIST = 'No such artist'
export const NO_SUCH_COLLECTIVE = 'No such collective'
export const NO_SUCH_APPLICATION = 'No such application'
export const NO_SUCH_TEAM_MEMBER = 'No such team member'
export const NOT_AN_ACTIVE_TEAM_MEMBER = 'The assignees must be team members who have accepted their invite'
export const NOT_THE_SETS_APPLICATION = "Each of a set's applications is one of its performers'"
export const ONE_APPLICATION_PER_PERFORMER = 'A set has at most one application per performer'
export const NOT_THE_SESSIONS_APPLICATION = "A session's application is that of the collective whose takeover it is"

// A session takes place within the years 2000 to 2999, in UTC: it starts in them, and ends by the start of 3000 (see
// "Times" in docs/design/server/sessions.md). So a duration, a session's or a set's, is at most the time from the start of
// 2000 to the start of 3000, in minutes, which also keeps it within the database's integers.
const MINUTE_MS = 60 * 1000
export const MAX_MINUTES = (LATEST_INSTANT - EARLIEST_INSTANT) / MINUTE_MS

// `minutes` after `date`, in minutes that actually pass, e.g. a session's end.
export function after(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * MINUTE_MS)
}
const ENDS_BY_3000 = 'A session ends by the start of the year 3000, in UTC'

// Turns what's sent, trimmed, into what's kept with `parse`, which gives null when it isn't one, which fails with
// `message`, as a blank string does, or with why `refusal` says it isn't one, if it does.
function parsing<T>(parse: (sent: string) => T | null, message: string, refusal?: (sent: string) => string | null) {
  return (sent: string, context: z.RefinementCtx): T => {
    const trimmed = sent.trim()
    // The NUL character is refused, rather than dropped, as parsing a link would at either end (see "Text" in
    // docs/design/server/README.md): what's kept can't have it, but what's sent can't either.
    const parsed = !trimmed || trimmed.includes('\0') ? null : parse(trimmed)
    if (parsed === null) {
      context.addIssue({ code: 'custom', message: refusal?.(trimmed) ?? message })
      return z.NEVER
    }
    return parsed
  }
}

// A value, or null, or a blank string, for none, that's sent as a string, which `parse` turns into what's kept, or null
// when it isn't one, which fails with `message`, or why `refusal` says (see `parsing`). It's trimmed first.
function orNone<T>(parse: (sent: string) => T | null, message: string, description: string, refusal?: (sent: string) => string | null) {
  const kept = parsing(parse, message, refusal)
  return z
    .string({ error: message })
    .nullable()
    .meta({ description: `${description}. Null, or blank, for none` })
    .transform((sent, context) => (sent?.trim() ? kept(sent, context) : null))
}

// Ids are UUIDs, whatever their case, so they're lower-cased, as the database returns them, so that the same id in two
// cases is the same artist or collective.
const lowerCase = (id: string) => id.toLowerCase()

// The application a session comes from, by its id (see "Applications" in docs/design/server/sessions.md).
function application(description: string) {
  return orNone(lowerCase, "The application must be an application's id, or null", `The id of the application ${description}`)
}

const APPLICATIONS = "The applications must be a list of applications' ids"

// A number of minutes, from `min` to `max`.
function minutes(message: string, min: number, max: number) {
  return z.number({ error: message }).int(message).min(min, message).max(max, message)
}

// Free text on a single line: each run of spaces, tabs or line breaks becomes a single space, like a name's (see `line`
// in artists/profile.ts), and it's trimmed, then up to `maxLength` characters, or empty for none.
function line(maxLength: number, message: string) {
  return z
    .string({ error: message })
    .overwrite((value) => value.replace(/\s+/g, ' '))
    .trim()
    .max(maxLength, message)
    .meta({ description: `Each run of spaces, tabs or line breaks becomes a single space, and it is trimmed, then up to ${maxLength} characters. Empty for none` })
}

const ASSIGNEES = "The assignees must be a list of team members' ids"

const START = `The start must be a date and time ${QUEBEC_TIME_RULE}, e.g. "2026-11-14T21:00-05:00", from the year 2000 to 2999, or null`
const startTime = instantWith(START)

const NAME_MAX_LENGTH = 100
const DESCRIPTION_MAX_LENGTH = 5000
const DESCRIPTION = `The description must be text, up to ${DESCRIPTION_MAX_LENGTH} characters`

const OWN_NAME = `Its own name, which replaces the one its type gives it, kept as sent, its case included. A session of type other has one. Each run of spaces, tabs or line breaks becomes a single space, and it is trimmed, then up to ${NAME_MAX_LENGTH} characters. Empty for none`
const OWN_DESCRIPTION = `Its own description, as plain text, which replaces the one its type gives it. Each \\r\\n or \\r becomes \\n, and it is trimmed, then up to ${DESCRIPTION_MAX_LENGTH} characters. Empty for none`

// The rule involving several fields of a session or a set that it breaks, if any: its message, and the field it's
// about. The schemas below check them, and so does the store, on what a change would make of the session or the set,
// with the fields it doesn't send as they are (see "Changes" in docs/design/server/README.md).
export type BrokenRule = { message: string; field: string }

// The rules of a session's start and duration, of its type, its takeover's collective and its application, by their ids,
// and its name (see "Times", "Types and names" and "Applications" in docs/design/server/sessions.md). The store checks the
// rest of its application's rule, which needs the application (see `checkSessionApplication` in sessions/store.ts).
export function brokenSessionRule({
  start,
  durationMinutes,
  type,
  takeover,
  application,
  name,
}: {
  start: Date | null
  durationMinutes: number
  type: SessionType
  takeover: string | null
  application: string | null
  name: string
}): BrokenRule | null {
  if (start && after(start, durationMinutes).getTime() > LATEST_INSTANT) return { message: ENDS_BY_3000, field: 'durationMinutes' }
  if (type === 'takeover' && takeover === null) return { message: 'A takeover has a collective', field: 'takeover' }
  if (type !== 'takeover' && takeover !== null) return { message: 'Only a takeover has a collective', field: 'takeover' }
  if (type === 'other' && name === '') return { message: 'A session of type other has a name', field: 'name' }
  if (type !== 'takeover' && application !== null) return { message: 'Only a takeover has an application', field: 'application' }
  return null
}

// Checks the rule that `broken` finds, as a schema's refinement.
function checking<T>(broken: (value: T) => BrokenRule | null) {
  return (value: T, context: z.RefinementCtx) => {
    const rule = broken(value)
    if (rule) context.addIssue({ code: 'custom', message: rule.message, path: [rule.field] })
  }
}

const RA_EVENT = 'The RA event must be its id, or a link to it, e.g. "https://ra.co/events/6683745"'
const RA_EVENT_DESCRIPTION = "The event's id on RA, or a link to it"

// An event on RA, which can't be none, e.g. the one the bookmarklet created for a session (see
// docs/design/server/ra-publication.md), reduced to its id.
export const SentRaEvent = z.string({ error: RA_EVENT }).meta({ description: RA_EVENT_DESCRIPTION }).transform(parsing(raEventId, RA_EVENT))

// A session's fields, as the team sends them, cleaned up as they're checked: links are reduced to what's kept (see
// sessions/links.ts). Each one on its own, as a change can send some of them (see `changesTo` in api/schemas.ts), then,
// when a session is added, together, in `NewSessionFields`, while a change's are checked together on the session as it
// would then be (see `brokenSessionRule`, which the store checks too). Their descriptions are those of adding one (see
// `SESSION_CHANGE_FIELDS`).
export const SESSION_FIELDS = {
  start: orNone(
    (sent) => {
      const parsed = startTime.safeParse(sent)
      return parsed.success ? parsed.data : null
    },
    START,
    `${DATE_TIME_DESCRIPTION}, from 2000 to 2999 in UTC`,
  ),
  durationMinutes: minutes(`The duration must be a whole number of minutes, from 1 to ${MAX_MINUTES}`, 1, MAX_MINUTES).meta({
    description: `Minutes that actually pass, whatever the clocks say. ${ENDS_BY_3000}`,
  }),
  type: SessionType,
  takeover: orNone(
    lowerCase,
    "The takeover must be a collective's id, or null",
    'The id of the collective whose takeover the session is: a takeover has one, and the other types none',
  ),
  application: application('the session comes from: a collective\'s, whose takeover the session is'),
  name: line(NAME_MAX_LENGTH, `The name must be text, up to ${NAME_MAX_LENGTH} characters`).meta({ description: OWN_NAME }),
  raEvent: orNone(raEventId, RA_EVENT, RA_EVENT_DESCRIPTION),
  description: multilineText(DESCRIPTION_MAX_LENGTH, DESCRIPTION).meta({ description: OWN_DESCRIPTION }),
  // In no order, so that the same team members in another order are the same assignees.
  assignees: z
    .array(z.string({ error: ASSIGNEES }).toLowerCase(), { error: ASSIGNEES })
    .overwrite((ids) => ids.filter((id, i) => ids.indexOf(id) === i))
    .meta({
      description:
        "The ids of the team members who are responsible for running the session, who have accepted their invite, as the list of the team gives them, in any order. An id that's there more than once, whatever its case, counts once. Empty for none",
    }),
}

// What changing a session takes (see "Types and names" and "Descriptions" in docs/design/server/sessions.md).
export const SESSION_CHANGE_FIELDS = {
  ...SESSION_FIELDS,
  name: SESSION_FIELDS.name.meta({ description: `${OWN_NAME}. Send back the session's \`name\`, not its \`title\`` }),
  description: SESSION_FIELDS.description.meta({ description: `${OWN_DESCRIPTION}. Send back the session's \`description\`, not its \`effectiveDescription\`` }),
}

const NOT_A_SESSION = objectError('A session must be an object with its fields')

const NO_PERFORMER = 'A set has at least one performer'

// A performer, as it's sent: an artist, by their id. Other fields are ignored, so that the performers a set returns can
// be sent back as they are.
const SentPerformer = z
  .object({ id: z.string({ error: NO_SUCH_ARTIST }).toLowerCase() }, { error: NO_SUCH_ARTIST })
  .meta({ id: 'SentPerformer' })
export type SentPerformer = z.output<typeof SentPerformer>

// The performers, in order, at least one. Each one is only once in a set, so one that's there twice is dropped, keeping
// the first.
const Performers = z
  .array(SentPerformer, { error: NO_PERFORMER })
  .overwrite((performers) => performers.filter((performer, i) => performers.findIndex((other) => other.id === performer.id) === i))
  .min(1, NO_PERFORMER)
  .meta({ description: 'Artists, in order, at least one, once those that are there twice, whatever the case of their ids, are dropped' })

// Applications' performance types and artists' genres, with errors in English. Their schemas there have French errors,
// and the ids that openapi.json names them by, so these have none.
const BAD_PERFORMANCE_TYPE = `The performance types must be ids among ${PERFORMANCE_TYPES.join(', ')}`
export const PerformanceType = z.enum(PERFORMANCE_TYPES, { error: BAD_PERFORMANCE_TYPE })
const BAD_GENRE = "The genres must be ids of artists' genres, e.g. \"techno\""
export const Genre = z.enum(GENRES, { error: BAD_GENRE })

// How far a set's track can start from its video's start, either way, in milliseconds: a day (see "Links" in
// docs/design/server/sessions.md).
export const MAX_VIDEO_OFFSET_MS = 24 * 60 * 60 * 1000
const VIDEO_OFFSET = `The video offset must be a whole number of milliseconds, from -${MAX_VIDEO_OFFSET_MS} to ${MAX_VIDEO_OFFSET_MS}`

// The rule of a set's video and its offset, the offset being 0 when it's left out (see "Links" in
// docs/design/server/sessions.md).
export function brokenSetRule({ youtubeVideo, youtubeVideoOffsetMs = 0 }: { youtubeVideo: string | null; youtubeVideoOffsetMs?: number }): BrokenRule | null {
  if (youtubeVideo === null && youtubeVideoOffsetMs !== 0) return { message: 'A set without a video has a video offset of 0', field: 'youtubeVideoOffsetMs' }
  return null
}

// Without the link, whose secret mustn't end up in the log.
const PRIVATE_TRACK = 'Only public SoundCloud tracks are supported, and this link is private'

const SET_APPLICATIONS =
  "The ids of the applications the set comes from, in any order: each one of its performers', at most one per performer. An id that's there more than once, whatever its case, counts once. Empty for none"

const TRACK_MAX_LENGTH = 300
const MAX_TRACKS = 500
const TRACKLIST = `The tracklist must be a list of up to ${MAX_TRACKS} tracks, each one text, up to ${TRACK_MAX_LENGTH} characters`

// A set's fields, as the team sends them, cleaned up as they're checked: links are reduced to what's kept (see
// sessions/links.ts), performance types are in the order of PERFORMANCE_TYPES, and performance types and genres are
// without duplicates. Each one on its own, like a session's, then together, in `SetFields`. A set's place among its
// session's sets isn't one of them: it's changed on its own (see `SetPosition`). Their descriptions are those of adding
// one (see `SET_CHANGE_FIELDS`).
export const SET_FIELDS = {
  performers: Performers,
  durationMinutes: minutes(`The duration must be a whole number of minutes, from 1 to ${MAX_MINUTES}, or null`, 1, MAX_MINUTES)
    .nullable()
    .meta({ description: "Null while it isn't known, which counts for nothing: see \"Sets' order\" in the rules" }),
  performanceTypes: z
    .array(PerformanceType, { error: BAD_PERFORMANCE_TYPE })
    .overwrite((ids) => PERFORMANCE_TYPES.filter((id) => ids.includes(id)))
    .meta({ description: 'In any order, even more than once: saved in the order of the list, without duplicates' }),
  otherPerformanceType: line(OTHER_PERFORMANCE_TYPE_MAX_LENGTH, `The other performance type must be text, up to ${OTHER_PERFORMANCE_TYPE_MAX_LENGTH} characters`),
  genres: z
    .array(Genre, { error: BAD_GENRE })
    .overwrite((ids) => ids.filter((id, i) => ids.indexOf(id) === i))
    .meta({ description: 'Most important first. Those that are there twice are dropped, keeping the first' }),
  soundcloudTrack: orNone(
    soundcloudTrackLink,
    'The SoundCloud track must be a link to it on soundcloud.com, e.g. "https://soundcloud.com/parkingdotradio/3tons"',
    'A link to a public track on soundcloud.com: a private link is refused',
    (sent) => (isPrivateTrackLink(sent) ? PRIVATE_TRACK : null),
  ),
  youtubeVideo: orNone(youtubeVideoId, 'The YouTube video must be a link to it, or its id', 'A link to the video on YouTube, or its id'),
  youtubeVideoOffsetMs: z
    .number({ error: VIDEO_OFFSET })
    .int(VIDEO_OFFSET)
    .min(-MAX_VIDEO_OFFSET_MS, VIDEO_OFFSET)
    .max(MAX_VIDEO_OFFSET_MS, VIDEO_OFFSET)
    .optional()
    .meta({
      description:
        "Where the set's track starts in its video, in milliseconds: at any point of the track, the video is that much further, e.g. 4500 when the track starts 4.5 s into the video, or -4500 when the video starts 4.5 s into the track. Left out when the set is added, 0, which has them in sync. A set without a video has 0, which removing its video resets it to: another offset without a video is refused",
    }),
  // In no order, like a session's assignees: responses give them in the order of their artists among the performers.
  applications: z
    .array(z.string({ error: APPLICATIONS }).toLowerCase(), { error: APPLICATIONS })
    .overwrite((ids) => ids.filter((id, i) => ids.indexOf(id) === i))
    .meta({ description: SET_APPLICATIONS }),
  tracklist: z
    .array(line(TRACK_MAX_LENGTH, TRACKLIST), { error: TRACKLIST })
    .overwrite((tracks) => tracks.filter((track) => track !== ''))
    .max(MAX_TRACKS, TRACKLIST)
    .optional()
    .meta({
      description: `The set's tracks, in the order they were played, one per item, without their numbers, e.g. "Artist - Track (Remix) [Label]". In each one, each run of spaces, tabs or line breaks becomes a single space, and it is trimmed, then up to ${TRACK_MAX_LENGTH} characters. Blank ones are dropped, then up to ${MAX_TRACKS}. Empty for none, as it is when left out when the set is added. Never public`,
    }),
}

// What changing a set takes (see "Applications" in docs/design/server/sessions.md).
export const SET_CHANGE_FIELDS = {
  ...SET_FIELDS,
  applications: SET_FIELDS.applications.meta({
    description: `${SET_APPLICATIONS}. Sent, it replaces those the set has, so giving it another one takes sending those it has along with it, and taking a performer out takes sending them without theirs`,
  }),
}

export const SetFields = z
  .strictObject(SET_FIELDS, { error: objectError('A set must be an object with its fields') })
  .superRefine(checking(brokenSetRule))
  .meta({ id: 'SetFields' })
export type SetFields = z.output<typeof SetFields>

// Where a set goes among its session's sets, when it's moved (see "Sets' order" in docs/design/server/sessions.md): from 0,
// cancelled ones included. Past the last, it goes last, which the store sees to, since it's checked against what's saved.
const BAD_POSITION = 'The position must be a whole number, from 0'
export const SetPosition = z
  .strictObject(
    {
      position: z
        .number({ error: BAD_POSITION })
        .int(BAD_POSITION)
        .min(0, BAD_POSITION)
        .meta({ description: "The set's new place among its session's `sets`, from 0 for the first, cancelled ones included. Past the last, it goes last" }),
    },
    { error: objectError(BAD_POSITION) },
  )
  .meta({ id: 'SetPosition' })

// The session a set is moved to (see "Sets' order" in docs/design/server/sessions.md), by its id, lower-cased like the
// other ids, so that its own session's id in another case leaves it where it is.
const BAD_SESSION = "The session must be a session's id"
export const SetSession = z
  .strictObject(
    {
      session: z
        .string({ error: BAD_SESSION })
        .toLowerCase()
        .meta({ description: "The id of the session to move the set to, after that session's sets" }),
    },
    { error: objectError(BAD_SESSION) },
  )
  .meta({ id: 'SetSession' })

// What adding a session sends: its fields, which are checked together, and the sets to add with it, in order, each with
// the fields that adding a set takes. Leaving them out adds none.
export const NewSessionFields = z
  .strictObject(
    {
      ...SESSION_FIELDS,
      sets: z
        .array(SetFields, { error: 'The sets must be a list of sets' })
        .optional()
        .meta({
          description:
            "The sets to add with the session, in order, each with the fields a new set takes. If one of them can't be added, nothing is saved, and the error's `setIndex` is its place in the list, from 0. Left out, none",
        }),
    },
    { error: NOT_A_SESSION },
  )
  .superRefine(checking(brokenSessionRule))
  .meta({ id: 'NewSessionFields' })
export type NewSessionFields = z.output<typeof NewSessionFields>
// A session's fields, as adding one sends them, without its sets.
export type SessionFields = Omit<NewSessionFields, 'sets'>
