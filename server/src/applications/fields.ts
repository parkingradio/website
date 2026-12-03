import { z } from 'zod'
import { DATE_TIME_DESCRIPTION, EARLIEST_INSTANT, TIME_OF_DAY, dateTimeWith, dayWith } from '../api/formats.js'
import { line, text } from '../artists/profile.js'
import type { Status } from '../sessions/fields.js'

// An application's fields: the lists and rules every application has to follow (see
// docs/design/server/applications.md), as the zod schemas the server checks applications with, which openapi.json is
// generated from. These rules only make sure the data is valid: suggestions and limits, like which dates or time slots
// to offer, are up to the forms. The server explains what's wrong with an application in French, because artists see
// its messages.
//
// The client has its own copy of these rules, for its forms to say what's wrong right away (see
// client/src/application-fields.ts): they must be changed together. These are the ones that count.
//
// Responses are checked against the lists below too (see applications/routes.ts), so taking a value out of one, e.g. a
// performance type, takes migrating the applications that have it, and the sets, for performance types (see
// sessions/fields.ts): otherwise, every response with one of them fails with 500.

// What an artist can do in their set. What's stored is their id, which doesn't change, so that applications can be told
// apart by what the artists would do whatever their names, e.g. once they're translated. Their names, in this order,
// are the client's (see client/src/application-fields.ts), and the application emails' (see applications/emails.ts).
export const PERFORMANCE_TYPES = ['dj', 'vinyl', 'live-performance', 'rap', 'full-band'] as const
export const PerformanceTypeId = z.enum(PERFORMANCE_TYPES, { error: "Une des prestations n'est pas dans la liste." }).meta({ id: 'PerformanceTypeId' })
export type PerformanceTypeId = z.infer<typeof PerformanceTypeId>

// What the team decides about an application, which is all that's stored of its status: every application starts as
// "new", then the team accepts or rejects it, or makes it new again. Only the team sees the error.
export const APPLICATION_DECISIONS = ['new', 'accepted', 'rejected'] as const
export const BAD_DECISION = `The decision must be one of ${APPLICATION_DECISIONS.join(', ')}`
export const ApplicationDecision = z
  .enum(APPLICATION_DECISIONS, { error: BAD_DECISION })
  .meta({ id: 'ApplicationDecision', description: 'What the team decides about an application: its status, unless its sets or sessions give it another (see Status)' })
export type ApplicationDecision = z.infer<typeof ApplicationDecision>

// An application's status, worked out from its decision and its sets' or sessions' statuses (see `applicationStatus`), in
// the order applications usually go through them.
export const APPLICATION_STATUSES = ['new', 'accepted', 'planned', 'done', 'rejected'] as const
// Only team members see the error, e.g. when they list the applications with some statuses.
const BAD_STATUS = `The status must be one of ${APPLICATION_STATUSES.join(', ')}`
export const ApplicationStatus = z
  .enum(APPLICATION_STATUSES, { error: BAD_STATUS })
  .meta({ id: 'ApplicationStatus', description: 'Worked out from what the team decided and from the statuses of its sets or sessions' })
export type ApplicationStatus = z.infer<typeof ApplicationStatus>

// The status of an application whose decision is `decision`, and whose sets or sessions have `linked` statuses (see
// "Status" in docs/design/server/applications.md): the first of these that applies. The client has a copy, to offer only
// the decisions that change what an application shows (see client/src/application-fields.ts).
export function applicationStatus(decision: ApplicationDecision, linked: readonly Status[]): ApplicationStatus {
  if (decision === 'rejected') return 'rejected'
  if (linked.includes('planned')) return 'planned'
  if (linked.includes('done')) return 'done'
  // Otherwise, they're all cancelled, if there are any.
  return decision === 'accepted' || linked.length > 0 ? 'accepted' : 'new'
}

// The rule between applications and their sets and sessions (see "Applications" in docs/design/server/sessions.md),
// which every error about it states.
export const REJECTED_APPLICATION = "A rejected application has no set or session that's planned or done"

export const OTHER_PERFORMANCE_TYPE_MAX_LENGTH = 60
const DETAILS_MAX_LENGTH = 2000

export const NO_DATE = 'Choisissez au moins une date.'
const BAD_SLOT = 'Une des plages horaires est invalide.'

const time = z.string({ error: BAD_SLOT }).regex(TIME_OF_DAY, BAD_SLOT)

// A time range when the artist can play, in Québec time, e.g. from 18:00 to 22:00. The end is later the same day.
export const TimeSlot = z
  .object({ start: time, end: time }, { error: BAD_SLOT })
  .refine(({ start, end }) => start < end, BAD_SLOT)
  .meta({ id: 'TimeSlot', description: 'In Québec time, ending later the same day' })
export type TimeSlot = z.infer<typeof TimeSlot>

// An application's fields, as they're sent, by artists and by the team alike, in the order they're checked in, which is
// the order of their errors: the server answers with the first. They're cleaned up as they're checked: dates and time
// slots are sorted, without duplicates, performance types are in the order of PERFORMANCE_TYPES, without duplicates,
// and text is trimmed. Anything that isn't an object gets the error of the dates, which it doesn't have.
export const ApplicationFields = z
  .object(
    {
      // Past days are allowed, e.g. to import old applications.
      dates: z
        .array(dayWith('Une des dates est invalide.'), { error: NO_DATE })
        .overwrite((dates) => [...new Set(dates)].sort())
        .min(1, NO_DATE)
        .meta({ description: 'Saved sorted, without duplicates. Past days are allowed' }),
      // An empty list means any time.
      timeSlots: z
        .array(TimeSlot, { error: 'Les plages horaires sont invalides.' })
        .overwrite((slots) => {
          const unique = new Map(slots.map((slot) => [`${slot.start}-${slot.end}`, slot]))
          return [...unique.keys()].sort().map((key) => unique.get(key)!)
        })
        .meta({ description: 'Saved sorted, without duplicates. None means any time' }),
      performanceTypes: z
        .array(PerformanceTypeId, { error: 'Les prestations sont invalides.' })
        .overwrite((ids) => PERFORMANCE_TYPES.filter((id) => ids.includes(id)))
        .meta({ description: 'In any order, even more than once: saved in the order of the list, without duplicates' }),
      otherPerformanceType: line('La prestation « Autre »', OTHER_PERFORMANCE_TYPE_MAX_LENGTH, 'La prestation « Autre » est invalide.', { canBeEmpty: true }),
      details: text('Le champ « Questions ou détails »', DETAILS_MAX_LENGTH, 'Le champ « Questions ou détails » est invalide.', {
        canBeEmpty: true,
      }),
    },
    { error: NO_DATE },
  )
  .meta({ id: 'ApplicationFields' })
export type ApplicationFields = z.output<typeof ApplicationFields>

// The rule of `QUEBEC_TIME_RULE` in api/formats.ts, in French, like the application's other errors.
const BAD_RECEIVED_AT =
  'La date de réception doit être une date et une heure du Québec, avec le décalage horaire en vigueur alors (-05:00, ou ' +
  '-04:00 du deuxième dimanche de mars à 2 h au premier dimanche de novembre à 2 h), sauf une heure sautée au passage à ' +
  "l'heure avancée, par exemple 2026-11-14T21:00-05:00."

// When a team member says an artist sent an application: a date and time in Québec time, with the offset from UTC in
// effect then (see `dateTimeWith` in api/formats.ts), from the year 2000, in UTC, like every instant requests send,
// that isn't in the future, as a Date.
export const ReceivedAt = dateTimeWith(BAD_RECEIVED_AT)
  .refine((receivedAt) => receivedAt.getTime() >= EARLIEST_INSTANT, "La date de réception doit être en l'an 2000 ou après.")
  .refine((receivedAt) => receivedAt.getTime() <= Date.now(), 'La date de réception ne peut pas être dans le futur.')
  .meta({ description: `${DATE_TIME_DESCRIPTION}. From the year 2000, in UTC, and not in the future` })
