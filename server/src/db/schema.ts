import { sql } from 'drizzle-orm'
import { pgTable, uuid, text, timestamp, uniqueIndex, index, smallint, integer, check, jsonb, date, boolean, primaryKey, foreignKey } from 'drizzle-orm/pg-core'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import { APPLICATION_DECISIONS } from '../applications/fields.js'
import type { ApplicationDecision, PerformanceTypeId, TimeSlot } from '../applications/fields.js'
import { KEY_EXTENSIONS } from '../images/keys.js'
import { FEED_KINDS } from '../calendar/fields.js'
import type { FeedKind } from '../calendar/fields.js'
import type { PhotoFolder } from '../images/keys.js'
import type { Country, GenreId, LinkSiteId } from '../artists/profile.js'
import { MAX_VIDEO_OFFSET_MS, SESSION_TYPES, STATUSES } from '../sessions/fields.js'
import type { SessionType, Status } from '../sessions/fields.js'
import { TRACK_STATES } from '../radio/track-states.js'
import type { TrackState } from '../radio/track-states.js'
import { ROLES } from '../team/roles.js'
import type { Role } from '../team/roles.js'

// A check that `column` is one of `values`.
function oneOf(column: AnyPgColumn, values: readonly string[]) {
  return sql`${column} in (${sql.raw(values.map((value) => `'${value}'`).join(', '))})`
}

// A check that `column` is null or a key made from a photo's content, in `folder` (see `photoKey` in images/keys.ts).
function contentKey(column: AnyPgColumn, folder: PhotoFolder) {
  return sql`${column} ~ ${sql.raw(`'^${folder}/[0-9a-f]{64}[.](${KEY_EXTENSIONS.join('|')})$'`)}`
}

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull(),
    passwordHash: text('password_hash'), // null until the invite is accepted
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    // The email of the team member who invited them, or null when they were created with the create-admin command.
    invitedBy: text('invited_by'),
    // Only the sessions that started with this version are valid. Sessions get it when they start, and choosing a new
    // password increments it, which ends the sessions that started with the old one.
    sessionVersion: integer('session_version').notNull().default(0),
    // The token in the links of the team member's calendars, or null until they first ask for it (see
    // team-calendars/store.ts). Unlike other tokens, it's kept as it is, rather than hashed, so that the admin pages can
    // show the links again.
    icsSubscriptionToken: text('ics_subscription_token').unique(),
    // What they can do (see team/roles.ts).
    role: text('role').$type<Role>().notNull(),
  },
  (table) => [uniqueIndex('users_email_lower_idx').on(sql`lower(${table.email})`), check('users_role_check', oneOf(table.role, ROLES))],
)

export const invites = pgTable('invites', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(), // sha256 hex; raw token is never stored
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
})

// The credentials of the SoundCloud app the server reads SoundCloud through, as entered on the admin pages. There is only
// ever one row, and none until they've been entered.
export const soundcloudCredentials = pgTable(
  'soundcloud_credentials',
  {
    id: smallint('id').primaryKey().default(1),
    clientId: text('client_id').notNull(),
    clientSecret: text('client_secret').notNull(),
    // Parking Radio's account, found through them when they were checked: SoundCloud's URN for it, e.g.
    // soundcloud:users:1, which a rename keeps, and its link, by the name it had then, e.g.
    // https://soundcloud.com/parkingdotradio. Null while it isn't known.
    accountUrn: text('account_urn'),
    accountUrl: text('account_url'),
    updatedBy: text('updated_by').notNull(), // the email of the team member who last changed them
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (table) => [check('soundcloud_credentials_single_row', sql`${table.id} = 1`)],
)

// The OAuth client that the server logs in to Google with, as entered on the admin pages. There is only ever one row, and
// none until it's been entered.
export const googleClient = pgTable(
  'google_client',
  {
    id: smallint('id').primaryKey().default(1),
    clientId: text('client_id').notNull(),
    clientSecret: text('client_secret').notNull(),
    updatedBy: text('updated_by').notNull(), // the email of the team member who last changed it
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (table) => [check('google_client_single_row', sql`${table.id} = 1`)],
)

// The Google login with which the server reads the YouTube channel, and acts as it. There is only ever one row, and
// none while the channel isn't connected.
export const youtubeLogin = pgTable(
  'youtube_login',
  {
    id: smallint('id').primaryKey().default(1),
    refreshToken: text('refresh_token').notNull(),
    channelId: text('channel_id').notNull(), // the channel of the account that logged in
    handle: text('handle'), // its handle then, e.g. @parkingdotradio, or null when it had none
    uploadsPlaylistId: text('uploads_playlist_id').notNull(), // the playlist of the channel's uploads
    clientId: text('client_id').notNull(), // the ID of the client it was made with, the only one it works with
    connectedBy: text('connected_by').notNull(), // the email of the team member who made it
    connectedAt: timestamp('connected_at', { withTimezone: true }).notNull(),
  },
  (table) => [check('youtube_login_single_row', sql`${table.id} = 1`)],
)

// The units of the YouTube Data API's daily quota that the server's requests have cost (see video/quota.ts), on the last
// day that it sent any. There is only ever one row, and none until then.
export const youtubeQuota = pgTable(
  'youtube_quota',
  {
    id: smallint('id').primaryKey().default(1),
    day: date('day').notNull(), // the day in Pacific Time, whose midnight renews the quota
    used: integer('used').notNull(),
  },
  (table) => [check('youtube_quota_single_row', sql`${table.id} = 1`)],
)

// The token of the Discord bot the server reaches the chat through, and the channel it reaches, as entered on the admin
// pages. There is only ever one row, and none until they've been entered.
export const discordCredentials = pgTable(
  'discord_credentials',
  {
    id: smallint('id').primaryKey().default(1),
    botToken: text('bot_token').notNull(),
    channelId: text('channel_id').notNull(),
    // The bot's and the channel's names on Discord, as they were when the credentials were checked.
    botName: text('bot_name').notNull(),
    channelName: text('channel_name').notNull(),
    // The id of the channel's server, and its name then, each null for credentials entered before it was kept.
    serverId: text('server_id'),
    serverName: text('server_name'),
    updatedBy: text('updated_by').notNull(), // the email of the team member who last changed them
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (table) => [check('discord_credentials_single_row', sql`${table.id} = 1`)],
)

// Artists. Two of them can't have the same email address, whatever its case. See the profile's schemas in
// artists/profile.ts for what each field may contain. The team can leave out the country, city, genres, bio, links and
// phone, which are then empty, and the email, which is then null.
export const artists = pgTable(
  'artists',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    // The email of the team member who added the artist, or null when they came through the form, alone or with a
    // collective.
    createdBy: text('created_by'),
    email: text('email'),
    name: text('name').notNull(),
    country: text('country').$type<Country | ''>().notNull(), // one of COUNTRIES, e.g. "CA", or "" when a team member left it out
    city: text('city').notNull(),
    genres: text('genres').array().$type<GenreId[]>().notNull(), // ids, most important first
    bio: text('bio').notNull(),
    links: jsonb('links').$type<Partial<Record<LinkSiteId, string>>>().notNull(), // by site, profile names, or the address for "web"
    phone: text('phone').notNull(),
    // Where the photo is stored (see `Photos` in images/store.ts), and its MIME type, as checked from its contents.
    // Both null when the artist has no photo.
    photoKey: text('photo_key'),
    photoType: text('photo_type'),
    // The email of the team member who last changed the artist, and when (null until then).
    updatedBy: text('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('artists_email_lower_idx').on(sql`lower(${table.email})`),
    check('artists_photo', sql`(${table.photoKey} is null) = (${table.photoType} is null)`),
    check('artists_photo_key', contentKey(table.photoKey, 'artists')),
  ],
)

// Collectives, whose members are artists. Two of them can't have the same email address, whatever its case, but a
// collective can have an artist's. See the profile's schema in collectives/profile.ts for what each field may contain.
// The team can leave out the country, city, description, links and phone, which are then empty, and the email, which is
// then null.
export const collectives = pgTable(
  'collectives',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    // The email of the team member who added the collective, or null when it added itself, by applying.
    createdBy: text('created_by'),
    name: text('name').notNull(),
    country: text('country').$type<Country | ''>().notNull(), // one of COUNTRIES, e.g. "CA", or "" when a team member left it out
    city: text('city').notNull(),
    description: text('description').notNull(),
    links: jsonb('links').$type<Partial<Record<LinkSiteId, string>>>().notNull(), // by site, profile names, or the address for "web"
    email: text('email'), // the contact's
    phone: text('phone').notNull(), // the contact's
    // Where the photo is stored (see `Photos` in images/store.ts), and its MIME type, as checked from its contents.
    // Both null when the collective has no photo.
    photoKey: text('photo_key'),
    photoType: text('photo_type'),
    // The email of the team member who last changed the collective, and when (null until then).
    updatedBy: text('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('collectives_email_lower_idx').on(sql`lower(${table.email})`),
    check('collectives_photo', sql`(${table.photoKey} is null) = (${table.photoType} is null)`),
    check('collectives_photo_key', contentKey(table.photoKey, 'collectives')),
  ],
)

// The artists of each collective, in order. An artist can be in several collectives, but only once in each. Deleting a
// collective or an artist deletes their memberships.
export const collectiveMembers = pgTable(
  'collective_members',
  {
    collectiveId: uuid('collective_id')
      .notNull()
      .references(() => collectives.id, { onDelete: 'cascade' }),
    artistId: uuid('artist_id')
      .notNull()
      .references(() => artists.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(), // the collective's members are in the order of their position
  },
  (table) => [primaryKey({ columns: [table.collectiveId, table.artistId] }), index('collective_members_artist_id_idx').on(table.artistId)],
)

// Applications for a set. Each one belongs to either an artist or a collective, never both, and is deleted with them.
// See `ApplicationFields` in applications/fields.ts for what each field can contain.
export const applications = pgTable(
  'applications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    // The email of the team member who created the application, or null if the artist sent it themselves.
    createdBy: text('created_by'),
    // Exactly one of them isn't null (see `applications_owner` below).
    artistId: uuid('artist_id').references(() => artists.id, { onDelete: 'cascade' }),
    collectiveId: uuid('collective_id').references(() => collectives.id, { onDelete: 'cascade' }),
    // When the artist sent the application: when it was created, unless the team member who created it said otherwise,
    // e.g. for one that came by email.
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    dates: date('dates').array().notNull(), // sorted
    timeSlots: jsonb('time_slots').$type<TimeSlot[]>().notNull(), // sorted; empty means any time
    performanceTypes: text('performance_types').array().$type<PerformanceTypeId[]>().notNull(), // ids, in the order of PERFORMANCE_TYPES
    otherPerformanceType: text('other_performance_type').notNull(),
    details: text('details').notNull(),
    // The email of the team member who last changed the application, and when (null until then).
    updatedBy: text('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true }),
    // What the team decided about the application, which its status is worked out from, along with its sets' and
    // sessions' (see `applicationStatus` in applications/fields.ts), and the email of the team member who last changed
    // it, and when (null until then).
    decision: text('decision').$type<ApplicationDecision>().notNull().default('new'),
    decisionUpdatedBy: text('decision_updated_by'),
    decisionUpdatedAt: timestamp('decision_updated_at', { withTimezone: true }),
    // What the team notes about the application, for each other, "" for none, and the email of the team member who last
    // changed it, and when (null until then).
    notes: text('notes').notNull().default(''),
    notesUpdatedBy: text('notes_updated_by'),
    notesUpdatedAt: timestamp('notes_updated_at', { withTimezone: true }),
  },
  (table) => [
    index('applications_artist_id_idx').on(table.artistId),
    index('applications_collective_id_idx').on(table.collectiveId),
    check('applications_owner', sql`(${table.artistId} is null) <> (${table.collectiveId} is null)`),
    check('applications_decision', oneOf(table.decision, APPLICATION_DECISIONS)),
  ],
)

// Sessions: the occasions at the studio, e.g. an evening of three artists, or a collective's takeover. See
// `SESSION_FIELDS` in sessions/fields.ts for what each field can contain.
//
// Sessions with a start can't overlap, unless one of them is cancelled. That's the exclusion constraint
// `sessions_no_overlap`, which drizzle can't declare, so it's only in the migration that adds it (0005_sessions.sql),
// with the function it uses:
//   EXCLUDE USING gist (session_period(start_at, duration_minutes) WITH &&)
//     WHERE (status <> 'cancelled' AND start_at IS NOT NULL)
// session_period(start, minutes) is tstzrange(start, start + minutes), from the start, included, to the end, excluded,
// so that sessions can follow each other. The transactions that write sessions or sets take a lock first, which keeps
// them from deadlocking on it, and lets the server check the rules that span both tables (see sessions/store.ts).
export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: text('created_by').notNull(), // the email of the team member who added the session
    startAt: timestamp('start_at', { withTimezone: true }), // null until its date is known
    durationMinutes: integer('duration_minutes').notNull(), // minutes that actually pass, whatever the clocks say
    type: text('type').$type<SessionType>().notNull(),
    name: text('name').notNull(), // free text, "" for none, which a session of type "other" can't be
    // The collective whose takeover the session is, which only takeovers have, and they always do. So a collective can't
    // be deleted while it has takeovers, which the server checks first, under the sessions' lock (see sessions/store.ts).
    takeoverId: uuid('takeover_id').references(() => collectives.id, { onDelete: 'restrict' }),
    // The application the session comes from, which is its takeover's collective's, as the server checks, under the
    // sessions' lock (see sessions/store.ts). Deleting the application takes it from the session, which stays.
    applicationId: uuid('application_id').references(() => applications.id, { onDelete: 'set null' }),
    raEventId: text('ra_event_id'),
    description: text('description').notNull().default(''), // plain text, "" for none, which its type's then replaces
    // Where the flyer is stored (see `Photos` in images/store.ts), and its MIME type, as checked from its contents. Both
    // null when the session has no flyer.
    flyerKey: text('flyer_key'),
    flyerType: text('flyer_type'),
    // The email of the team member who last changed the session, and when (null until then), which not every change
    // counts as (see `updatedBy` in docs/design/server/sessions.md).
    updatedBy: text('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true }),
    // The status the team gave the session, and the email of the team member who last changed it, and when (null until
    // then).
    status: text('status').$type<Status>().notNull().default('planned'),
    statusUpdatedBy: text('status_updated_by'),
    statusUpdatedAt: timestamp('status_updated_at', { withTimezone: true }),
    // Whether the team announced the session, which only a session with a start can be, and the email of the team
    // member who last announced or un-announced it, and when (null until then).
    announced: boolean('announced').notNull().default(false),
    announcedUpdatedBy: text('announced_updated_by'),
    announcedUpdatedAt: timestamp('announced_updated_at', { withTimezone: true }),
    // What the team notes about the session, for each other, "" for none, and the email of the team member who last
    // changed it, and when (null until then).
    notes: text('notes').notNull().default(''),
    notesUpdatedBy: text('notes_updated_by'),
    notesUpdatedAt: timestamp('notes_updated_at', { withTimezone: true }),
  },
  (table) => [
    index('sessions_takeover_id_idx').on(table.takeoverId),
    index('sessions_application_id_idx').on(table.applicationId),
    check('sessions_duration', sql`${table.durationMinutes} >= 1`),
    check('sessions_status', oneOf(table.status, STATUSES)),
    check('sessions_type', oneOf(table.type, SESSION_TYPES)),
    check('sessions_takeover', sql`(${table.type} = 'takeover') = (${table.takeoverId} is not null)`),
    check('sessions_named', sql`${table.type} <> 'other' or ${table.name} <> ''`),
    check('sessions_flyer', sql`(${table.flyerKey} is null) = (${table.flyerType} is null)`),
    check('sessions_flyer_key', contentKey(table.flyerKey, 'sessions')),
    check('sessions_announced', sql`not ${table.announced} or ${table.startAt} is not null`),
  ],
)

// The assignees of each session: the team members who are responsible for running it, who have accepted their invite, as
// the server checks, under the sessions' lock (see sessions/store.ts), in no order. Deleting the session deletes its
// rows, and so does revoking a team member, which takes that lock too, and which the index on the team member finds
// them for.
export const sessionAssignees = pgTable(
  'session_assignees',
  {
    sessionId: uuid('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.sessionId, table.userId] }), index('session_assignees_user_id_idx').on(table.userId)],
)

// Sets: the performances of a session, each streamed as its own YouTube live and uploaded as its own SoundCloud track.
// See `SetFields` in sessions/fields.ts for what each field can contain. Deleting a session deletes its sets.
//
// A session's sets are in an order, their positions, which are 0 to n - 1 for its n sets: the server keeps them so, under
// the sessions' lock (see sessions/store.ts). Each one is once in its session, which a unique constraint that drizzle
// can't declare, since it's deferrable, enforces: it's only in the migration that adds it (0014_ordered_sets.sql),
//   CONSTRAINT sets_session_id_position_key UNIQUE (session_id, position) DEFERRABLE INITIALLY IMMEDIATE
// so that a single statement can shift several sets, e.g. to move one. Its index also finds a session's sets. A session's
// sets are meant to add up to no more than it, but they don't have to, so nothing checks it (see "Sets' order" in
// docs/design/server/sessions.md). That a cancelled session only has cancelled sets is checked by the server, since it
// spans both tables (see sessions/store.ts).
export const sets = pgTable(
  'sets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: text('created_by').notNull(), // the email of the team member who added the set
    sessionId: uuid('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    // Its place among its session's sets, from 0 (see above).
    position: integer('position').notNull(),
    // How long it lasts, in minutes that actually pass, or null until it's known.
    durationMinutes: integer('duration_minutes'),
    performanceTypes: text('performance_types').array().$type<PerformanceTypeId[]>().notNull(), // ids, in the order of PERFORMANCE_TYPES
    otherPerformanceType: text('other_performance_type').notNull(), // free text, "" for none
    genres: text('genres').array().$type<GenreId[]>().notNull(), // ids, most important first
    tracklist: text('tracklist').array().notNull().default([]), // free text, a track each, in order; never public
    // SoundCloud's id for the track, and the link it was resolved from, both null when the set has no track.
    soundcloudTrackId: text('soundcloud_track_id'),
    soundcloudTrackUrl: text('soundcloud_track_url'),
    youtubeVideoId: text('youtube_video_id'),
    // The live that was created for the set on YouTube, by its video's id, until it has started, when it becomes the set's
    // video (see "Broadcasts" in docs/design/server/video.md). A set never has both, which the server sees to, under the
    // sessions' lock, rather than a constraint, with which an older image, which doesn't know of broadcasts, would fail to
    // give the set a video.
    youtubeBroadcastId: text('youtube_broadcast_id'),
    // Where the set's track starts in its video, in milliseconds, 0 when they're in sync, or when it has no video (see
    // SET_FIELDS).
    youtubeVideoOffsetMs: integer('youtube_video_offset_ms').notNull().default(0),
    // The email of the team member who last changed the set, and when (null until then). Status changes don't count.
    updatedBy: text('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true }),
    // The status the team gave the set, and the email of the team member who last changed it, and when (null until
    // then).
    status: text('status').$type<Status>().notNull().default('planned'),
    statusUpdatedBy: text('status_updated_by'),
    statusUpdatedAt: timestamp('status_updated_at', { withTimezone: true }),
    // Whether the set is one of the team's staff picks, and the email of the team member who last made it one, or not,
    // and when (null until then).
    staffPick: boolean('staff_pick').notNull().default(false),
    staffPickUpdatedBy: text('staff_pick_updated_by'),
    staffPickUpdatedAt: timestamp('staff_pick_updated_at', { withTimezone: true }),
    // When the set last joined a week's staff picks, those the public is shown that week, or null when it never did. It's
    // kept even once it isn't a staff pick anymore (see events/weekly-staff-picks.ts).
    staffPickShownAt: timestamp('staff_pick_shown_at', { withTimezone: true }),
    // Whether the set is unlisted, i.e. its recording isn't on the public site, and the email of the team member who last
    // unlisted it, or listed it again, and when (null until then).
    unlisted: boolean('unlisted').notNull().default(false),
    unlistedUpdatedBy: text('unlisted_updated_by'),
    unlistedUpdatedAt: timestamp('unlisted_updated_at', { withTimezone: true }),
  },
  (table) => [
    // A track, or a video, belongs to at most one set.
    uniqueIndex('sets_soundcloud_track_id_idx').on(table.soundcloudTrackId),
    uniqueIndex('sets_youtube_video_id_idx').on(table.youtubeVideoId),
    // Only so that what was read of a set's track can refer to the set with its track (see "set_track_reads" below).
    uniqueIndex('sets_id_soundcloud_track_id_idx').on(table.id, table.soundcloudTrackId),
    check('sets_position', sql`${table.position} >= 0`),
    check('sets_duration', sql`${table.durationMinutes} >= 1`),
    check('sets_soundcloud_track', sql`(${table.soundcloudTrackId} is null) = (${table.soundcloudTrackUrl} is null)`),
    check('sets_youtube_video_offset', sql`abs(${table.youtubeVideoOffsetMs}) <= ${sql.raw(String(MAX_VIDEO_OFFSET_MS))}`),
    // A set without a video has an offset of 0.
    check('sets_youtube_video_offset_without_video', sql`${table.youtubeVideoId} is not null or ${table.youtubeVideoOffsetMs} = 0`),
    check('sets_status', oneOf(table.status, STATUSES)),
  ],
)

// The performers of each set, in order: artists, each only once in each set. Deleting a set or an artist deletes their
// rows, so the set stays without them.
export const setPerformers = pgTable(
  'set_performers',
  {
    setId: uuid('set_id')
      .notNull()
      .references(() => sets.id, { onDelete: 'cascade' }),
    artistId: uuid('artist_id')
      .notNull()
      .references(() => artists.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(), // the set's performers are in the order of their position
  },
  (table) => [
    primaryKey({ columns: [table.setId, table.position] }),
    // With the artist first, so that it also finds an artist's sets.
    uniqueIndex('set_performers_artist_id_set_id_idx').on(table.artistId, table.setId),
  ],
)

// The applications each set comes from, in no order: each one of its performers', at most one per performer, as the
// server checks, under the sessions' lock (see sessions/store.ts), since that spans set_performers and applications.
// Deleting the set or the application deletes their rows, so the set stays without it. The index on the application
// finds its sets.
export const setApplications = pgTable(
  'set_applications',
  {
    setId: uuid('set_id')
      .notNull()
      .references(() => sets.id, { onDelete: 'cascade' }),
    applicationId: uuid('application_id')
      .notNull()
      .references(() => applications.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.setId, table.applicationId] }), index('set_applications_application_id_idx').on(table.applicationId)],
)

// The radio's rotation of sets: its sets, in the order of their positions (see "The rotation of sets" in
// docs/design/server/radio.md). Each set is there at most once, and deleting it takes it out. Changing the rotation
// rewrites every row, with positions from 0, but deleting sets can leave gaps, which don't change the order.
export const rotationSets = pgTable(
  'rotation_sets',
  {
    setId: uuid('set_id')
      .primaryKey()
      .references(() => sets.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
  },
  (table) => [uniqueIndex('rotation_sets_position_idx').on(table.position), check('rotation_sets_position', sql`${table.position} >= 0`)],
)

// Who last changed the radio's rotation of sets, and the set on air on it. There is only ever one row, which the
// migration that adds it inserts, so that changing what's on air can always lock it (see radio/rotation-store.ts).
export const radioRotation = pgTable(
  'radio_rotation',
  {
    id: smallint('id').primaryKey().default(1),
    // The email of the team member who last changed the rotation, and when, null until then.
    updatedBy: text('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true }),
    // The set on air, with the track it went on air with, when it went on air, and its place in the rotation, from which
    // the radio goes on when the set isn't in the rotation anymore, or is skipped (see `Saved` in radio/rotation.ts). Once
    // the radio goes off air, the set that was on air last, without when it went on air. All null until a set has been on
    // air, and once the rotation is changed so that none can be played. The set has no foreign key, since it stays here
    // once it's deleted, and so that deleting it never waits for this row.
    onAirSetId: uuid('on_air_set_id'),
    onAirTrackId: text('on_air_track_id'),
    onAirStartedAt: timestamp('on_air_started_at', { withTimezone: true }),
    onAirPosition: integer('on_air_position'),
  },
  (table) => [
    check('radio_rotation_single_row', sql`${table.id} = 1`),
    check(
      'radio_rotation_on_air',
      sql`(${table.onAirSetId} is null) = (${table.onAirTrackId} is null) and (${table.onAirSetId} is null) = (${table.onAirPosition} is null) and (${table.onAirSetId} is not null or ${table.onAirStartedAt} is null)`,
    ),
  ],
)

// What was last read from SoundCloud of each set's track, in the radio's rotation or not (see "Reading the tracks" in
// docs/design/server/radio.md). It's the set's, while it has that track only: its foreign key deletes it with the set, and
// keeps the set's track from changing while it's there, so the server deletes it first, when the track changes or is
// removed (see `updateSet` in sessions/store.ts), and a read that ends once the set has another track, or is gone, can't be
// kept.
export const setTrackReads = pgTable(
  'set_track_reads',
  {
    setId: uuid('set_id').primaryKey(),
    // SoundCloud's id for the track, as sets.soundcloud_track_id has it.
    trackId: text('track_id').notNull(),
    // What SoundCloud said of the track, as of the last read that got an answer: "playable", or why it isn't (see
    // radio/track-states.ts), and its length in milliseconds, if it's known. Null until a read gets one.
    state: text('state').$type<TrackState>(),
    durationMs: integer('duration_ms'),
    // When the track was last asked for on its own, or read with the rotation's, which only moves it now and then while
    // nothing changes, and not when that fails (see radio/track-reads.ts).
    attemptedAt: timestamp('attempted_at', { withTimezone: true }).notNull(),
    // Why the last read failed, the server's own message, or null when it didn't.
    error: text('error'),
  },
  (table) => [
    foreignKey({ name: 'set_track_reads_set_fk', columns: [table.setId, table.trackId], foreignColumns: [sets.id, sets.soundcloudTrackId] }).onDelete('cascade'),
    check('set_track_reads_state', oneOf(table.state, TRACK_STATES)),
    check('set_track_reads_duration', sql`${table.durationMs} > 0`),
  ],
)

// Whether YouTube has the 1280 × 720 size of each video's thumbnail, which a set with that video then has as its cover
// (see "Covers" in docs/design/server/sessions.md), as of the last answer YouTube gave: one row per video, whichever set
// has it, and none until YouTube has answered. Without a foreign key, so that sets and their videos change without
// touching it, and a set given back a video it had finds its answer.
export const videoThumbnails = pgTable('video_thumbnails', {
  videoId: text('video_id').primaryKey(),
  found: boolean('found').notNull(),
  // When YouTube last answered.
  checkedAt: timestamp('checked_at', { withTimezone: true }).notNull(),
})

// Whether the chat's relay is connected, as the team chose on the admin pages (see chat/relay.ts). There is only ever one
// row, and none until it's first connected or disconnected.
export const chatRelay = pgTable(
  'chat_relay',
  {
    id: smallint('id').primaryKey().default(1),
    connected: boolean('connected').notNull(),
    updatedBy: text('updated_by').notNull(), // the email of the team member who last connected or disconnected it
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (table) => [check('chat_relay_single_row', sql`${table.id} = 1`)],
)

// Who the applications artists send are emailed to, as chosen on the admin pages. There is only ever one row, and none
// until they've been chosen.
export const applicationsSettings = pgTable(
  'applications_settings',
  {
    id: smallint('id').primaryKey().default(1),
    recipients: text('recipients').array().notNull(), // email addresses; empty means nobody
    updatedBy: text('updated_by').notNull(), // the email of the team member who last changed them
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (table) => [check('applications_settings_single_row', sql`${table.id} = 1`)],
)

// The feature flags that the team turned on or off on the admin pages (see features/store.ts). A flag without a row
// is off, and rows for flags that were retired are ignored.
export const featureFlags = pgTable('feature_flags', {
  id: text('id').primaryKey(), // one of FEATURES
  enabled: boolean('enabled').notNull(),
  updatedBy: text('updated_by').notNull(), // the email of the team member who last turned it on or off
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
})

// The calendars that the studio's unavailabilities and holds are read from (see calendar/feeds.ts). A feed's link is a
// secret, which nothing gives back once it's added. Two feeds can't have the same link, as the server keeps it (see
// calendar/fields.ts). What's read from them is only kept in memory.
export const calendarFeeds = pgTable(
  'calendar_feeds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    // One of FEED_KINDS, which the API always gives: there's no default.
    kind: text('kind').$type<FeedKind>().notNull(),
    link: text('link').notNull(),
    createdBy: text('created_by').notNull(), // the email of the team member who added it
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    // Who last changed it, and when, or null until it's changed.
    updatedBy: text('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true }),
  },
  (table) => [uniqueIndex('calendar_feeds_link_idx').on(table.link), check('calendar_feeds_kind', oneOf(table.kind, FEED_KINDS))],
)

// The approvals of the calendar's conflicts, each kept by what its conflict is about (see calendar/approvals.ts).
export const calendarConflictApprovals = pgTable(
  'calendar_conflict_approvals',
  {
    sessionId: uuid('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    feedId: uuid('feed_id')
      .notNull()
      .references(() => calendarFeeds.id, { onDelete: 'cascade' }),
    unavailabilityStart: timestamp('unavailability_start', { withTimezone: true }).notNull(),
    unavailabilityEnd: timestamp('unavailability_end', { withTimezone: true }).notNull(),
    unavailabilityWholeDay: boolean('unavailability_whole_day').notNull(),
    unavailabilityTitle: text('unavailability_title').notNull(),
    reason: text('reason').notNull(),
    approvedBy: text('approved_by').notNull(), // the email of the team member who last approved it
    approvedAt: timestamp('approved_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({
      name: 'calendar_conflict_approvals_pk',
      columns: [table.sessionId, table.feedId, table.unavailabilityStart, table.unavailabilityEnd, table.unavailabilityWholeDay, table.unavailabilityTitle],
    }),
    index('calendar_conflict_approvals_feed_id_idx').on(table.feedId),
  ],
)

// The apps that team members allowed to act as them, e.g. Claude, through the MCP server (see oauth/store.ts and
// docs/design/server/oauth.md). An app uses its connection with an access token, whose hash is here, and a refresh token
// (see oauthRefreshTokens).
export const oauthConnections = pgTable(
  'oauth_connections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    clientId: text('client_id').notNull(), // one of OAUTH_CLIENTS
    scopes: text('scopes').array().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }).notNull().defaultNow(),
    // When the connection ends unless it's used before then: when its latest refresh token expires.
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    accessTokenHash: text('access_token_hash').notNull().unique(), // sha256 hex; the token itself is never stored
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [index('oauth_connections_user_id_idx').on(table.userId)],
)

// The codes that a team member's allowing an app gives it, which it exchanges for the tokens of a new connection. A
// used code is kept until it expires, with the connection it made, so that using it again ends that connection.
export const oauthCodes = pgTable(
  'oauth_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    codeHash: text('code_hash').notNull().unique(), // sha256 hex; the code itself is never stored
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    clientId: text('client_id').notNull(),
    redirectUri: text('redirect_uri').notNull(),
    codeChallenge: text('code_challenge').notNull(), // PKCE's, with S256
    scopes: text('scopes').array().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    connectionId: uuid('connection_id').references(() => oauthConnections.id, { onDelete: 'set null' }),
  },
  (table) => [index('oauth_codes_user_id_idx').on(table.userId), index('oauth_codes_connection_id_idx').on(table.connectionId)],
)

// The refresh tokens of connections. Each one can be used once, for the next one, and a used one is kept until it
// expires, so that using it again ends its connection.
export const oauthRefreshTokens = pgTable(
  'oauth_refresh_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tokenHash: text('token_hash').notNull().unique(), // sha256 hex; the token itself is never stored
    connectionId: uuid('connection_id')
      .notNull()
      .references(() => oauthConnections.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
  },
  (table) => [index('oauth_refresh_tokens_connection_id_idx').on(table.connectionId)],
)
