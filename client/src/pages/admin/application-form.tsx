import { useId, useState } from 'react'
import type { Body } from '../../api/client'
import {
  DETAILS_MAX_LENGTH,
  PERFORMANCE_TYPES,
  checkApplication,
  checkReceivedAt,
  isDay,
  isTime,
} from '../../application-fields'
import type { ApplicationFields, TimeSlot } from '../../application-fields'
import type { Artist } from '../../artist-profile'
import type { Checked } from '../../checks'
import type { Collective } from '../../collective-profile'
import { Combobox } from '../../combobox'
import type { ComboboxOption } from '../../combobox'
import { quebecDateTime, quebecDayAndTime, quebecInstant } from '../../quebec-time'
import { Button } from './button'
import { leaving, useCheckedForm } from './checked-form'
import { KIND_LABELS, artistOption, collectiveOption, entryPath } from './describe'
import type { Owner } from './describe'
import { compareText } from './list'
import { FieldError, FormActions, Labeled, PerformanceTypesField, TimeInput, TypedInput } from './fields'

// A form for an application's fields, to create an application or change one. Each field is checked as the server
// checks it (see `checkApplication`), and says what's wrong as the admin forms do (see `useCheckedForm`). The
// server's error is shown if it refuses the application anyway.

// What the form sends, besides who a new application is for: its fields, and when it was received, if that was picked or
// changed.
type ApplicationChanges = Omit<Body<'post', '/api/admin/applications'>, 'artistId' | 'collectiveId'>

const EMPTY: ApplicationFields = { dates: [], timeSlots: [], performanceTypes: [], otherPerformanceType: '', details: '' }

type Field = keyof ApplicationFields | 'owner' | 'receivedAt'

// The dates and the time slots are rows that can be removed, each with an id of its own, so that removing one keeps what's
// typed in the others where it is, even what can't be read (see `TypedInput`).
let rowIds = 0
const row = <T extends object>(fields: T): T & { id: number } => ({ ...fields, id: rowIds++ })

// Whether anything is typed in a time slot, even what can't be read.
const filled = ({ start, end }: TimeSlot) => start !== '' || end !== ''

type ApplicationFormProps = {
  // The application to change, with when it was received, or nothing for a new one.
  application?: ApplicationChanges
  // For a new application: the artists and collectives it can be for, and the one picked at first, if any.
  owners?: { artists: Artist[]; collectives: Collective[]; initial: Owner | null }
  submitLabel: string
  // Sends the application, as the server saves it, with who it's for for a new one, and returns the error, if it failed.
  // `receivedAt` is left out unless the day it was received was picked, or changed.
  onSubmit: (fields: ApplicationChanges, owner: Owner) => Promise<string | null>
  onCancel?: () => void
}

// The artists and collectives a new application can be for, by name, where collectives say so.
function ownerOptions(artists: Artist[], collectives: Collective[]): (ComboboxOption & { owner: Owner })[] {
  return [
    ...artists.map((artist) => ({ ...artistOption(artist), owner: { kind: 'artist' as const, id: artist.id } })),
    ...collectives.map((collective) => {
      const option = collectiveOption(collective)
      const detail = [KIND_LABELS.collective, option.detail].filter(Boolean).join(', ')
      return { ...option, detail, owner: { kind: 'collective' as const, id: collective.id } }
    }),
  ]
    // Keyed by the address of their page, which tells artists and collectives apart.
    .map((option) => ({ ...option, key: entryPath(option.owner.kind, option.owner.id) }))
    .sort((a, b) => compareText(a.label, b.label))
}

// When an application was received, to send, from the day picked, in Québec time: its midnight there, with Québec's
// offset then, or nothing if it's still `initialDay`, so that the time it was received at is kept. Returns what's wrong
// with the day instead, if anything.
function checkReceivedDay(day: string, initialDay: string): Checked<string | undefined> {
  if (day === initialDay) return { value: undefined }
  // Only a new application can be left without a day, as received now.
  if (!day) return { error: 'Choisissez le jour où la candidature a été reçue.' }
  // Browsers let years have more than 4 digits, which aren't dates the server takes.
  const receivedAt = isDay(day) ? quebecInstant(day, '00:00') : null
  if (!receivedAt) return { error: 'La date de réception est invalide.' }
  const error = checkReceivedAt(receivedAt)
  return error === null ? { value: quebecDateTime(receivedAt) } : { error }
}

export function ApplicationForm({ application = EMPTY, owners, submitLabel, onSubmit, onCancel }: ApplicationFormProps) {
  const ownerId = useId()
  const options = owners ? ownerOptions(owners.artists, owners.collectives) : []
  // An artist or a collective that isn't one of those listed, e.g. from an outdated link, isn't picked.
  const [ownerPicked, setOwnerPicked] = useState(owners?.initial ? entryPath(owners.initial.kind, owners.initial.id) : null)
  const owner = options.find((option) => option.key === ownerPicked)?.owner
  // The day the application was received, in Québec time, as "YYYY-MM-DD", or empty for a new one, which was received now.
  const initialDay = application.receivedAt ? quebecDayAndTime(new Date(application.receivedAt)).day : ''
  const [receivedDay, setReceivedDay] = useState(initialDay)
  // Days as "YYYY-MM-DD", or empty for a field that's not filled yet.
  const [dates, setDates] = useState(() => (application.dates.length > 0 ? application.dates : ['']).map((date) => row({ date })))
  const [timeSlots, setTimeSlots] = useState(() => application.timeSlots.map(row))
  const [performanceTypes, setPerformanceTypes] = useState(application.performanceTypes)
  const [otherPerformanceType, setOtherPerformanceType] = useState(application.otherPerformanceType)
  const [details, setDetails] = useState(application.details)
  // The id of the date or the time slot added last, whose field gets the focus.
  const [added, setAdded] = useState<number | null>(null)

  const fields: ApplicationFields = {
    // An empty date is wrong rather than dropped, unless they're all empty, which is having none.
    dates: dates.every(({ date }) => !date) ? [] : dates.map(({ date }) => date),
    // A slot left entirely empty is dropped, but one that's half filled is wrong.
    timeSlots: timeSlots.filter(filled).map(({ start, end }) => ({ start, end })),
    // In the order of the list, like the server keeps them.
    performanceTypes: PERFORMANCE_TYPES.filter((id) => performanceTypes.includes(id)),
    otherPerformanceType,
    details,
  }
  const { value: receivedAt, error: receivedAtError } = checkReceivedDay(receivedDay, initialDay)
  const checked = checkApplication(fields)
  const errors: Partial<Record<Field, string>> = { ...checked.errors }
  if (owners && !owner) errors.owner = "Choisissez l'artiste ou le collectif."
  if (receivedAtError) errors.receivedAt = receivedAtError
  const empty = {
    owner: !owner,
    receivedAt: !receivedDay,
    dates: fields.dates.length === 0,
    timeSlots: fields.timeSlots.length === 0,
    otherPerformanceType: !otherPerformanceType.trim(),
    details: !details.trim(),
  }
  // What's saved of the application, and an owner for a new one, since there are no errors by then.
  const { form, submit, busy, error, shown, leave, unpicked } = useCheckedForm(errors, empty, () => onSubmit({ ...checked.application!, receivedAt }, owner!))

  const changeSlot = (id: number, changes: Partial<TimeSlot>) =>
    setTimeSlots((timeSlots) => timeSlots.map((slot) => (slot.id === id ? { ...slot, ...changes } : slot)))

  const addDate = () => {
    const date = row({ date: '' })
    setDates([...dates, date])
    setAdded(date.id)
  }
  const addSlot = () => {
    const slot = row({ start: '', end: '' })
    setTimeSlots([...timeSlots, slot])
    setAdded(slot.id)
  }

  // Whether a slot that's been filled is wrong, to tell which one when the time slots are.
  const wrongSlot = (slot: TimeSlot) => !!shown('timeSlots') && filled(slot) && !(isTime(slot.start) && isTime(slot.end) && slot.start < slot.end)

  return (
    <form ref={form} className="admin-form admin-form-wide" onSubmit={submit} noValidate>
      {owners && (
        <div className="admin-field">
          <label htmlFor={ownerId}>Artiste ou collectif</label>
          <Combobox
            id={ownerId}
            options={options}
            selected={ownerPicked}
            onSelect={setOwnerPicked}
            onBlur={leave('owner')}
            unpickedError="Choisissez un artiste ou un collectif dans la liste."
            onUnpicked={unpicked('owner')}
            invalid={!!shown('owner')}
            placeholder="choisir un artiste ou un collectif…"
          />
          <FieldError message={shown('owner')} />
        </div>
      )}

      <Labeled label="Reçue le" error={shown('receivedAt')}>
        <TypedInput
          type="date"
          value={receivedDay}
          aria-invalid={shown('receivedAt') ? true : undefined}
          onChange={setReceivedDay}
          onBlur={leave('receivedAt')}
        />
      </Labeled>
      <p className="admin-hint">Le jour où l'artiste a envoyé sa candidature.{!application.receivedAt && " Sans date, c'est aujourd'hui."}</p>

      <fieldset className="admin-fields" onBlur={leaving(leave('dates'))}>
        <legend>Dates souhaitées</legend>
        {dates.map(({ id, date }, index) => (
          <div className="admin-row" key={id}>
            <TypedInput
              type="date"
              aria-label={`Date ${index + 1}`}
              aria-invalid={shown('dates') && (!date || !isDay(date)) ? true : undefined}
              value={date}
              autoFocus={id === added}
              onChange={(typed) => setDates((dates) => dates.map((other) => (other.id === id ? { id, date: typed } : other)))}
            />
            {dates.length > 1 && (
              <button type="button" aria-label={`retirer la date ${index + 1}`} onClick={() => setDates(dates.filter((_, i) => i !== index))}>
                ×
              </button>
            )}
          </div>
        ))}
        <Button unavailable={dates.at(-1)!.date ? null : "Remplissez d'abord la dernière date."} onClick={addDate}>
          ajouter une date
        </Button>
        <FieldError message={shown('dates')} />
      </fieldset>

      <fieldset className="admin-fields" onBlur={leaving(leave('timeSlots'))}>
        <legend>Plages horaires</legend>
        <p className="admin-hint">Heure du Québec. Sans plage horaire, l'artiste peut jouer à toute heure.</p>
        {timeSlots.map((slot, index) => (
          <div className="admin-row" key={slot.id}>
            <TimeInput
              aria-label={`Début de la plage ${index + 1}`}
              invalid={wrongSlot(slot)}
              value={slot.start}
              autoFocus={slot.id === added}
              onChange={(start) => changeSlot(slot.id, { start })}
            />
            à
            <TimeInput aria-label={`Fin de la plage ${index + 1}`} invalid={wrongSlot(slot)} value={slot.end} onChange={(end) => changeSlot(slot.id, { end })} />
            <button type="button" aria-label={`retirer la plage ${index + 1}`} onClick={() => setTimeSlots(timeSlots.filter((_, i) => i !== index))}>
              ×
            </button>
          </div>
        ))}
        <Button unavailable={timeSlots.length === 0 || filled(timeSlots.at(-1)!) ? null : "Remplissez d'abord la dernière plage horaire."} onClick={addSlot}>
          ajouter une plage horaire
        </Button>
        <FieldError message={shown('timeSlots')} />
      </fieldset>

      <PerformanceTypesField
        legend="Type de prestation"
        performanceTypes={performanceTypes}
        otherPerformanceType={otherPerformanceType}
        onChange={setPerformanceTypes}
        onOtherChange={setOtherPerformanceType}
        error={shown('otherPerformanceType')}
        onLeave={leave('otherPerformanceType')}
      />

      <Labeled label="Questions ou détails" error={shown('details')}>
        <textarea
          value={details}
          rows={5}
          maxLength={DETAILS_MAX_LENGTH}
          aria-invalid={shown('details') ? true : undefined}
          onChange={(event) => setDetails(event.target.value)}
          onBlur={leave('details')}
        />
      </Labeled>

      <FormActions error={error} busy={busy} submitLabel={submitLabel} onCancel={onCancel} />
    </form>
  )
}
