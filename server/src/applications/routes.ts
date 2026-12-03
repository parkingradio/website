import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import { queryDay, toNotBeforeFrom } from '../api/formats.js'
import { ApiError, ById, Day, Ok, Timestamp, Total, changesTo, firstIssue, multilineText, objectError, repeatable, zodRoutes } from '../api/schemas.js'
import { EMAIL_MAX_LENGTH, isEmailAddress } from '../artists/profile.js'
import { ApplicationLinks, NO_LINKS, linksByApplication } from '../sessions/routes.js'
import type { SessionsStore, StoredSession } from '../sessions/store.js'
import {
  ApplicationDecision,
  ApplicationFields,
  ApplicationStatus,
  BAD_DECISION,
  NO_DATE,
  PerformanceTypeId,
  REJECTED_APPLICATION,
  ReceivedAt,
  TimeSlot,
  applicationStatus,
} from './fields.js'
import type { ApplicationsSettings, ApplicationsSettingsStore } from './settings.js'
import { NoSuchArtist, NoSuchCollective, RejectedWhileBooked } from './store.js'
import type { ApplicationOwner, ApplicationsStore, StoredApplication } from './store.js'

// The team endpoints of applications: create, view, change, accept or reject, and delete them, and choose who the ones
// artists send are emailed to (see docs/design/server/applications.md).

// An application, as the endpoints return it: its fields, as they were saved, and what the server knows of it.
const Application = z
  .object({
    id: z.string(),
    artistId: z.string().nullable().meta({ description: "The artist who applied, or null for a collective's application" }),
    collectiveId: z.string().nullable().meta({ description: "The collective that applied, or null for an artist's application" }),
    receivedAt: Timestamp,
    createdAt: Timestamp,
    createdBy: z.string().nullable(),
    dates: z.array(Day),
    timeSlots: z.array(TimeSlot),
    performanceTypes: z.array(PerformanceTypeId),
    otherPerformanceType: z.string(),
    details: z.string(),
    updatedBy: z.string().nullable(),
    updatedAt: Timestamp.nullable(),
    status: ApplicationStatus,
    decision: ApplicationDecision,
    decisionUpdatedBy: z.string().nullable(),
    decisionUpdatedAt: Timestamp.nullable(),
    notes: z.string().meta({
      description:
        "What the team notes about the application, for each other, e.g. why they rejected it, as plain text, or \"\" for none. Artists never see them. They aren't sent when applying, or when creating or changing an application: only PUT /api/admin/applications/:id/notes changes them",
    }),
    notesUpdatedBy: z.string().nullable(),
    notesUpdatedAt: Timestamp.nullable(),
    ...ApplicationLinks,
  })
  .meta({ id: 'Application' })
type Application = z.infer<typeof Application>

const ApplicationResponse = z.object({ ok: z.literal(true), application: Application })

const NO_SUCH_APPLICATION: z.infer<typeof ApiError> = { ok: false, error: 'No such application' }
const NO_SUCH_ARTIST: z.infer<typeof ApiError> = { ok: false, error: 'No such artist' }
const NO_SUCH_COLLECTIVE: z.infer<typeof ApiError> = { ok: false, error: 'No such collective' }
const REJECTED_WHILE_BOOKED: z.infer<typeof ApiError> = { ok: false, error: REJECTED_APPLICATION }
const ONE_OWNER = 'An application belongs to either an artist or a collective: send either artistId or collectiveId'

// What the team sends to change some of an application's fields, and to create one, with the artist or the collective
// it's for. Their errors are those of the first field that's wrong (see `firstIssue`), in the order the fields are
// checked in: the application's, when it was received, in French like the application's, then the artist or the
// collective, in English, since only the team sends ids. Unlike artists applying, the team can't send other fields (see
// `objectError`), which are in English too. When creating one, anything that isn't an object gets the error of the
// dates, which it doesn't have, like `ApplicationFields`.
const APPLICATION_FIELDS = { ...ApplicationFields.shape, receivedAt: ReceivedAt.optional() }
const ApplicationChanges = changesTo(APPLICATION_FIELDS)
const NewApplication = z.strictObject(APPLICATION_FIELDS, { error: objectError(NO_DATE) }).extend({
  artistId: z.string({ error: NO_SUCH_ARTIST.error }).optional().meta({ description: 'The artist who applies. Not with `collectiveId`' }),
  collectiveId: z
    .string({ error: NO_SUCH_COLLECTIVE.error })
    .optional()
    .meta({ description: 'The collective that applies. Not with `artistId`' }),
}).refine((sent) => (sent.artistId === undefined) !== (sent.collectiveId === undefined), ONE_OWNER)

// Who an application is for, from the ids that were sent, of which there's at most one, or nobody.
function ownerOf(artistId: string | undefined, collectiveId: string | undefined): ApplicationOwner | undefined {
  if (artistId !== undefined) return { artistId }
  return collectiveId !== undefined ? { collectiveId } : undefined
}

// The fields are listed one by one, so that a column added to the table doesn't end up in the API unless it's added here.
// With the sets and the sessions that come from it, which its status is worked out from too.
function application(row: StoredApplication, links: ApplicationLinks): Application {
  return {
    id: row.id,
    artistId: row.artistId,
    collectiveId: row.collectiveId,
    receivedAt: row.receivedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy,
    dates: row.dates,
    timeSlots: row.timeSlots,
    performanceTypes: row.performanceTypes,
    otherPerformanceType: row.otherPerformanceType,
    details: row.details,
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt?.toISOString() ?? null,
    status: applicationStatus(row.decision, [...links.sets, ...links.sessions].map(({ status }) => status)),
    decision: row.decision,
    decisionUpdatedBy: row.decisionUpdatedBy,
    decisionUpdatedAt: row.decisionUpdatedAt?.toISOString() ?? null,
    notes: row.notes,
    notesUpdatedBy: row.notesUpdatedBy,
    notesUpdatedAt: row.notesUpdatedAt?.toISOString() ?? null,
    ...links,
  }
}

// What the team notes about an application, which only it writes, so its error is in English. The client has its own
// copy of the length, for its field (see client/src/application-fields.ts).
const NOTES_MAX_LENGTH = 2000
const BAD_NOTES = `The notes must be text, up to ${NOTES_MAX_LENGTH} characters`
const Notes = multilineText(NOTES_MAX_LENGTH, BAD_NOTES).meta({
  description: `The application's notes, as plain text, which replace its notes as a whole: to add to them, send them back with the addition. Each \\r\\n or \\r becomes \\n, and it is trimmed, then up to ${NOTES_MAX_LENGTH} characters. Empty for none`,
})

// The client has its own copy, for its form (see client/src/pages/admin/configuration/recipients.tsx).
const MAX_RECIPIENTS = 10
const NOT_RECIPIENTS = 'The recipients must be a list of email addresses'

// The recipients that were sent: trimmed, without blank entries or duplicates, ignoring case, keeping the first spelling
// of each. What's wrong is about the first of them that's wrong, which is either not an email address, or one too many.
// It says which one by its position in the list, rather than repeating it, since it can be someone's address.
const Recipients = z
  .array(z.string({ error: NOT_RECIPIENTS }), { error: NOT_RECIPIENTS })
  .transform((sent, context) => {
    const recipients = new Map<string, string>()
    for (const [index, sentRecipient] of sent.entries()) {
      const recipient = sentRecipient.trim()
      if (!recipient) continue
      // Like an artist's email (see artists/profile.ts).
      if (!isEmailAddress(recipient)) {
        context.addIssue({ code: 'custom', message: `Recipient ${index + 1} isn't an email address` })
        return z.NEVER
      }
      if (!recipients.has(recipient.toLowerCase())) recipients.set(recipient.toLowerCase(), recipient)
      if (recipients.size > MAX_RECIPIENTS) {
        context.addIssue({ code: 'custom', message: `There can be at most ${MAX_RECIPIENTS} recipients` })
        return z.NEVER
      }
    }
    return [...recipients.values()]
  })
  .meta({
    description:
      'Email addresses, which are trimmed, and blank ones and duplicates, whatever their case, are dropped. Then up to ' +
      `${MAX_RECIPIENTS}, each up to ${EMAIL_MAX_LENGTH} characters`,
  })

const ApplicationRecipients = z
  .object({
    ok: z.literal(true),
    recipients: z.array(z.string()),
    updatedBy: z.string().nullable(),
    updatedAt: Timestamp.nullable(),
  })
  .meta({ id: 'ApplicationRecipients' })
type ApplicationRecipients = z.infer<typeof ApplicationRecipients>

function recipientsResponse(settings: ApplicationsSettings | null): ApplicationRecipients {
  return {
    ok: true,
    recipients: settings?.recipients ?? [],
    updatedBy: settings?.updatedBy ?? null,
    updatedAt: settings?.updatedAt.toISOString() ?? null,
  }
}

type ApplicationsOptions = {
  store: ApplicationsStore
  settings: ApplicationsSettingsStore
  // Where the sets and the sessions that come from applications are found.
  sessions: Pick<SessionsStore, 'ofApplications'>
}

export async function applicationsRoutes(app: FastifyInstance, { store, settings, sessions }: ApplicationsOptions) {
  const api = zodRoutes(app)
  // The messages of these routes' schemas are whole sentences, e.g. in French for applications, which are sent as they are.
  app.setSchemaErrorFormatter(firstIssue)

  // The applications `rows`, as the endpoints return them, with their sets and sessions, which are found in `linked`.
  function withLinks(rows: StoredApplication[], linked: StoredSession[]): Application[] {
    const links = linksByApplication(linked)
    return rows.map((row) => application(row, links.get(row.id) ?? NO_LINKS))
  }

  // Responds with the application `id` that `found` finds, or changes, or 404 when there's none. Its sets and sessions are
  // found at the same time, since changing an application doesn't change them.
  async function respond(reply: FastifyReply, id: string, found: Promise<StoredApplication | null>) {
    const [row, linked] = await Promise.all([found, sessions.ofApplications([id])])
    if (!row) return reply.status(404).send(NO_SUCH_APPLICATION)
    return { ok: true as const, application: withLinks([row], linked)[0] }
  }

  api.get(
    '/api/admin/applications',
    {
      config: { access: 'team', tool: { title: 'Lister les candidatures' } },
      schema: {
        operationId: 'list_applications',
        summary:
          "Every application, or an artist's or a collective's, the most recently received first: when they're given, only those with one of the statuses and with at least one of their dates in the range of days",
        tags: ['Applications'],
        querystring: z
          .object({
            artist: z
              .string({ error: 'The artist must be a single id' })
              .optional()
              .meta({ description: "Only this artist's applications. An unknown artist has none. Not with `collective`" }),
            collective: z
              .string({ error: 'The collective must be a single id' })
              .optional()
              .meta({ description: "Only this collective's applications. An unknown collective has none. Not with `artist`" }),
            status: repeatable(ApplicationStatus)
              .optional()
              .meta({ description: 'Only the applications with any of these statuses' }),
            from: queryDay(
              'from',
              'The first day of a range of days, YYYY-MM-DD, in Québec, e.g. "2026-12-01": a day, not an instant. Only the applications with at least one of their dates from `from` to `to`, both included, either of which can be left out',
            ).optional(),
            to: queryDay(
              'to',
              'The last day of the range, YYYY-MM-DD, in Québec, included: a day, not an instant. E.g. `from` and `to` both "2026-12-12" give the applications with December 12 among their dates',
            ).optional(),
          })
          .refine((query) => query.artist === undefined || query.collective === undefined, 'Only one of artist and collective can be given')
          .refine(...toNotBeforeFrom),
        response: { 200: z.object({ ok: z.literal(true), total: Total, applications: z.array(Application) }) },
      },
    },
    async (request) => {
      const { status, ...filter } = request.query
      const rows = await store.list(filter)
      const listed = withLinks(rows, await sessions.ofApplications(rows.map(({ id }) => id)))
      const applications = status ? listed.filter((application) => status.includes(application.status)) : listed
      return { ok: true as const, total: applications.length, applications }
    },
  )

  // Fastify matches this path before `/api/admin/applications/:id`, and `recipients` isn't an application's id anyway.
  api.get(
    '/api/admin/applications/recipients',
    {
      config: { access: 'admin', tool: { title: 'Voir les destinataires des candidatures' } },
      schema: {
        operationId: 'get_application_recipients',
        summary: 'Who applications from artists are emailed to',
        tags: ['Applications'],
        response: { 200: ApplicationRecipients },
      },
    },
    async () => recipientsResponse(await settings.load()),
  )

  api.put(
    '/api/admin/applications/recipients',
    {
      config: { access: 'admin', tool: null },
      schema: {
        summary: 'Chooses who applications from artists are emailed to',
        tags: ['Applications'],
        body: z.strictObject({ recipients: Recipients }, { error: objectError(NOT_RECIPIENTS) }),
        response: { 200: ApplicationRecipients },
      },
    },
    async (request) => {
      const saved = { recipients: request.body.recipients, updatedBy: request.user!.email, updatedAt: new Date() }
      await settings.save(saved)
      return recipientsResponse(saved)
    },
  )

  api.get(
    '/api/admin/applications/:id',
    {
      config: { access: 'team', tool: { title: 'Voir une candidature' } },
      schema: {
        operationId: 'get_application',
        summary: 'An application',
        tags: ['Applications'],
        params: ById,
        response: { 200: ApplicationResponse, 404: ApiError },
      },
    },
    async (request, reply) => respond(reply, request.params.id, store.get(request.params.id)),
  )

  // Unlike applications that artists send, these aren't emailed to the recipients, nor confirmed to the artist: the
  // team member who creates one already knows about it, and may be bringing in an old one.
  api.post(
    '/api/admin/applications',
    {
      config: { access: 'team', tool: { title: 'Ajouter une candidature' } },
      schema: {
        operationId: 'create_application',
        summary: 'Creates an application for an artist or a collective',
        tags: ['Applications'],
        body: NewApplication,
        response: { 200: ApplicationResponse, 400: ApiError },
      },
    },
    async (request, reply) => {
      const { artistId, collectiveId, ...fields } = request.body
      // There's exactly one of them (see `NewApplication`).
      const owner = ownerOf(artistId, collectiveId)!
      try {
        const row = await store.create({ ...fields, ...owner, createdBy: request.user!.email })
        // A new application has no sets or sessions.
        return { ok: true as const, application: application(row, NO_LINKS) }
      } catch (error) {
        if (error instanceof NoSuchArtist) return reply.status(400).send(NO_SUCH_ARTIST)
        if (error instanceof NoSuchCollective) return reply.status(400).send(NO_SUCH_COLLECTIVE)
        throw error
      }
    },
  )

  api.patch(
    '/api/admin/applications/:id',
    {
      config: { access: 'team', tool: { title: 'Modifier une candidature' } },
      schema: {
        operationId: 'update_application',
        summary: "Changes an application, only the fields it's given",
        tags: ['Applications'],
        params: ById,
        body: ApplicationChanges,
        response: { 200: ApplicationResponse, 404: ApiError },
      },
    },
    async (request, reply) => {
      const changes = { ...request.body, updatedBy: request.user!.email, updatedAt: new Date() }
      return respond(reply, request.params.id, store.update(request.params.id, changes))
    },
  )

  api.put(
    '/api/admin/applications/:id/decision',
    {
      config: { access: 'team', tool: { title: 'Retenir ou refuser une candidature' } },
      schema: {
        operationId: 'update_application_decision',
        summary: 'Accepts or rejects an application, or makes it new again: its status, unless its sets or sessions give it another (see Status)',
        tags: ['Applications'],
        params: ById,
        body: z.strictObject({ decision: ApplicationDecision }, { error: objectError(BAD_DECISION) }),
        response: { 200: ApplicationResponse, 404: ApiError, 409: ApiError },
      },
    },
    async (request, reply) => {
      const change = { decision: request.body.decision, decisionUpdatedBy: request.user!.email, decisionUpdatedAt: new Date() }
      try {
        return await respond(reply, request.params.id, store.decide(request.params.id, change))
      } catch (error) {
        if (error instanceof RejectedWhileBooked) return reply.status(409).send(REJECTED_WHILE_BOOKED)
        throw error
      }
    },
  )

  // Unlike changing the application, this doesn't set `updatedBy` and `updatedAt`: noting something about it isn't
  // changing what the artist asked for.
  api.put(
    '/api/admin/applications/:id/notes',
    {
      config: { access: 'team', tool: { title: "Modifier les notes d'une candidature" } },
      schema: {
        operationId: 'update_application_notes',
        summary:
          "Replaces what the team notes about an application, for each other, as a whole: to add to its notes, send them back with the addition. Doesn't count as changing the application (`updatedBy`)",
        tags: ['Applications'],
        params: ById,
        body: z.strictObject({ notes: Notes }, { error: objectError(BAD_NOTES) }),
        response: { 200: ApplicationResponse, 404: ApiError },
      },
    },
    async (request, reply) => {
      const change = { notes: request.body.notes, notesUpdatedBy: request.user!.email, notesUpdatedAt: new Date() }
      return respond(reply, request.params.id, store.writeNotes(request.params.id, change))
    },
  )

  api.delete(
    '/api/admin/applications/:id',
    {
      config: { access: 'staff', tool: { title: 'Supprimer une candidature' } },
      schema: {
        operationId: 'delete_application',
        summary: 'Deletes an application, but not its sets and sessions, which stay without it',
        tags: ['Applications'],
        params: ById,
        response: { 200: Ok, 404: ApiError },
      },
    },
    async (request, reply) => {
      if (!(await store.delete(request.params.id))) return reply.status(404).send(NO_SUCH_APPLICATION)
      return { ok: true as const }
    },
  )
}
