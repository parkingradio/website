import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { RECENT_PAST_EVENTS, fromBeforeTo, startRange } from '../api/formats.js'
import { ApiError, ById, Reference, Timestamp, firstIssue, trueOrFalse, zodRoutes } from '../api/schemas.js'
import { PublicSizes, publicSizeRoute, publicSizes, sendPublicSize } from '../artists/photo-form.js'
import type { Photos } from '../artists/store.js'
import { effectiveDescription } from '../sessions/descriptions.js'
import { after, sessionTitle } from '../sessions/fields.js'
import { lineup } from '../sessions/lineup.js'
import { raEventUrl, setCover, youtubeVideoUrl } from '../sessions/links.js'
import { SessionBody, SetBody, SetsQuery, link, soundcloudTrackLink } from '../sessions/routes.js'
import type { StoredSession, StoredSet, StoredSetWithSession } from '../sessions/store.js'
import type { EventsStore } from './store.js'
import { WEEKS_PICKS } from './weekly-staff-picks.js'

// The public schedule: the events, which are the announced sessions, with their sets, their sets on their own, and their
// flyers (see docs/design/server/events.md). Their calendar feed is in calendar.ts.

// A set of an event, as the public sees it.
export const EventSet = SetBody.pick({
  id: true,
  performers: true,
  durationMinutes: true,
  performanceTypes: true,
  otherPerformanceType: true,
  genres: true,
  soundcloudTrack: true,
  youtubeVideo: true,
  youtubeVideoOffsetMs: true,
  cover: true,
  staffPick: true,
})
  .extend({ cancelled: z.boolean() })
  .meta({ id: 'EventSet' })
type EventSet = z.infer<typeof EventSet>

// An event, as the public sees it: an announced session.
export const Event = SessionBody.pick({ id: true, title: true, type: true, takeover: true })
  .extend({
    start: Timestamp.meta({ description: "The session's start" }),
    end: Timestamp.meta({ description: 'Its start plus its duration' }),
    cancelled: z.boolean().meta({ description: 'Whether the session is cancelled, which it stays public as' }),
    description: z.string().meta({ description: 'Its description, or else the one its type gives it, or empty when neither has one' }),
    flyer: PublicSizes.nullable().meta({ description: 'Where the sizes of its flyer are, by width, or null when it has none' }),
    raEvent: z.string().nullable().meta({ description: 'The page of its event on RA, or null when it has none' }),
    sets: z.array(EventSet).meta({ description: 'In their order, cancelled ones included' }),
    lineup: z.array(Reference).meta({
      description: "The performers of its sets that aren't cancelled, in the sets' order then their performers', each artist once: empty when there are none",
    }),
  })
  .meta({ id: 'Event' })
export type Event = z.infer<typeof Event>

// A set of an event on its own, as the public sees it: as its event gives it, with a few of its event's fields.
export const PublicSet = EventSet.extend({
  session: Event.pick({ id: true, title: true, start: true, takeover: true }).meta({ description: "Its session's id, title, start and takeover, as its event gives them" }),
}).meta({ id: 'PublicSet' })
type PublicSet = z.infer<typeof PublicSet>

const Events = z
  .object({
    ok: z.literal(true),
    upcoming: z.array(Event).meta({ description: "Those whose end hasn't passed, the soonest first" }),
    past: z.array(Event).meta({
      description: `Those whose end has passed, the most recent first: without \`from\` and \`to\`, only the ${RECENT_PAST_EVENTS} most recent`,
    }),
  })
  .meta({ id: 'Events' })

// Where the public gets the sizes of events' flyers.
const FLYERS = '/api/events/flyers'

// The set as the public sees it: an unlisted one as if it had never been recorded, so that no field says that it's
// unlisted (see "What's public" in docs/design/server/events.md).
function asPublic(row: StoredSet): StoredSet {
  if (!row.unlisted) return row
  return { ...row, soundcloudTrackId: null, soundcloudTrackUrl: null, youtubeVideoId: null, youtubeVideoOffsetMs: 0, staffPick: false }
}

// The fields are listed one by one, so that nothing the team endpoints give ends up public unless it's added here.
export function eventSet(set: StoredSet): EventSet {
  const row = asPublic(set)
  return {
    id: row.id,
    performers: row.performers,
    durationMinutes: row.durationMinutes,
    performanceTypes: row.performanceTypes,
    otherPerformanceType: row.otherPerformanceType,
    genres: row.genres,
    cancelled: row.status === 'cancelled',
    soundcloudTrack: soundcloudTrackLink(row),
    youtubeVideo: link(row.youtubeVideoId, youtubeVideoUrl),
    youtubeVideoOffsetMs: row.youtubeVideoOffsetMs,
    cover: setCover(row),
    staffPick: row.staffPick,
  }
}

export function publicSet({ set, session }: StoredSetWithSession): PublicSet {
  // Its session is an event, so it has a start (see `sessions_announced` in db/schema.ts).
  return { ...eventSet(set), session: { id: session.id, title: sessionTitle(session), start: session.startAt!.toISOString(), takeover: session.takeover } }
}

// An event always has a start (see `sessions_announced` in db/schema.ts).
export function event(row: StoredSession): Event {
  return {
    id: row.id,
    title: sessionTitle(row),
    type: row.type,
    start: row.startAt!.toISOString(),
    end: after(row.startAt!, row.durationMinutes).toISOString(),
    cancelled: row.status === 'cancelled',
    description: effectiveDescription(row),
    flyer: publicSizes(FLYERS, row.flyerKey),
    raEvent: row.raEventId === null ? null : raEventUrl(row.raEventId),
    takeover: row.takeover,
    sets: row.sets.map(eventSet),
    lineup: lineup(row.sets),
  }
}

type EventsOptions = {
  store: EventsStore
  // Where sessions' flyers are kept.
  photos: Photos
}

export async function eventsRoutes(app: FastifyInstance, { store, photos }: EventsOptions) {
  const api = zodRoutes(app)
  // The messages of these routes' schemas are whole sentences, which are sent as they are.
  app.setSchemaErrorFormatter(firstIssue)

  api.get(
    '/api/events',
    {
      config: { tool: { title: 'Voir les événements publics' } },
      schema: {
        operationId: 'list_events',
        summary: `Parking Radio's public events, which are its announced sessions, upcoming and past: every upcoming one and the ${RECENT_PAST_EVENTS} most recent past ones, or every one that starts in a time range when one is given`,
        tags: ['Events'],
        querystring: z.object(startRange('events')).refine(...fromBeforeTo),
        response: { 200: Events },
      },
    },
    async (request) => {
      const { upcoming, past } = await store.list({ ...request.query, now: new Date() })
      return { ok: true as const, upcoming: upcoming.map(event), past: past.map(event) }
    },
  )

  api.get(
    '/api/sets',
    {
      config: { tool: { title: 'Voir les sets publics' } },
      schema: {
        operationId: 'list_public_sets',
        summary:
          "The public sets, those of Parking Radio's events but the unlisted ones, cancelled ones included, each with a few of its event's fields, or only those that match the filters given, the most recent event first, then in their order",
        tags: ['Events'],
        querystring: z
          .object({
            ...SetsQuery,
            cancelled: trueOrFalse('cancelled').meta({ description: 'true for only the cancelled sets, false for only those that are not: both when it is left out' }),
            ...startRange('sets of the events'),
          })
          .refine(...fromBeforeTo),
        response: { 200: z.object({ ok: z.literal(true), sets: z.array(PublicSet) }) },
      },
    },
    async (request) => {
      const { genre, ...filter } = request.query
      return { ok: true as const, sets: (await store.sets({ ...filter, genres: genre })).map(publicSet) }
    },
  )

  api.get(
    '/api/sets/:id',
    {
      config: { tool: { title: 'Voir un set public' } },
      schema: {
        operationId: 'get_public_set',
        summary: "A public set, a set of one of Parking Radio's events that isn't unlisted, with a few of its event's fields",
        tags: ['Events'],
        params: ById,
        response: { 200: z.object({ ok: z.literal(true), set: PublicSet }), 404: ApiError },
      },
    },
    async (request, reply) => {
      const found = await store.getSet(request.params.id)
      if (!found) return reply.status(404).send({ ok: false as const, error: 'No such set' })
      return { ok: true as const, set: publicSet(found) }
    },
  )

  api.get(
    '/api/weekly-staff-picks',
    {
      config: { tool: { title: 'Voir les ℗picks de la semaine' } },
      schema: {
        operationId: 'get_weekly_staff_picks',
        summary: `The staff picks that the public is shown this week, at most ${WEEKS_PICKS}, as public sets, the most recent event first, then in their order`,
        tags: ['Events'],
        response: { 200: z.object({ ok: z.literal(true), sets: z.array(PublicSet) }) },
      },
    },
    async () => ({ ok: true as const, sets: (await store.weeklyStaffPicks()).map(publicSet) }),
  )

  api.get(
    `${FLYERS}/:image/:size`,
    publicSizeRoute('flyer', { summary: 'One of the sizes of a flyer that an event has', tags: ['Events'] }),
    (request, reply) => sendPublicSize(reply, photos, 'flyer', request.params, store.getFlyer),
  )
}
