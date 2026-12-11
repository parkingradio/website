import { useId, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { loadedValue } from '../../api/use-api'
import type { Loaded } from '../../api/use-api'
import type { Schema } from '../../api/client'
import type { Application } from '../../application-fields'
import { pickedPhotoError } from '../../artist-profile'
import type { Collective } from '../../collective-profile'
import { Combobox } from '../../combobox'
import type { ComboboxFilter, ComboboxOption } from '../../combobox'
import { formatLongQuebecDay } from '../../quebec-time'
import {
  DESCRIPTION_MAX_LENGTH,
  SESSION_TYPES,
  TYPE_DESCRIPTIONS,
  applicationLink,
  checkSession,
  collectivesApplications,
  durationOf,
  emptySessionFields,
  pickedApplication,
  pickedSlot,
  sessionTimes,
  slotChanges,
  startChanges,
  typeName,
} from '../../session-fields'
import type { ListedSet, RaEventLink, Reference, SessionFields, SessionFormValues, SessionStatus, SessionType, TeamMemberReference } from '../../session-fields'
import { raEventId, withScheme } from '../../session-links'
import { TIME_SLOTS } from '../../time-slots'
import type { TimeSlot, TimeSlotId } from '../../time-slots'
import { ApplicationField } from './application-field'
import { Button } from './button'
import { leaving, useCheckedForm } from './checked-form'
import { SESSION_TYPE_LABELS, collectiveOption, formatDuration, raEventName, teamMemberName } from './describe'
import { DurationField, FieldError, FormActions, Labeled, PickedLink, TimeInput, TypedInput } from './fields'
import { ListedSets } from './listed-sets'
import type { OpenListedSet } from './listed-sets'
import { compareText, search } from './list'
import { useCantAssign, useLoggedInUser } from './logged-in'
import { PickedList } from './ordered-list'
import { isAssigned } from './roles'
import { PhotoField } from './profile-fields'
import type { GroupProps, ImageChange, UnpickedProps } from './profile-fields'

// A form for a session and its flyer, to add a session, with the sets listed to be added with it, or change one, but not
// its sets. Like the artist form (see artist-form.tsx), each field is checked as the server checks it (see
// `checkSession`), and says what's wrong as the admin forms do (see `useCheckedForm`), and the server's error is
// shown if it refuses the session anyway.

// The lists its fields pick from are given as they load, since the form doesn't wait for them (see "Forms" in
// docs/design/client/admin/layout.md): until they're loaded, or when they can't be, the session's own value stays.
export type SessionFormProps = {
  // What the form starts with: a session's, to change it, or what a new one starts with.
  initial: SessionFormValues
  // Whether the session is announced, which it has to have a date for.
  announced?: boolean
  // The session's status, which a new one has as planned.
  status?: SessionStatus
  // The address of the session's flyer, if it has one.
  flyer?: string | null
  // The collectives a takeover's is picked from.
  collectives: Loaded<Collective[]>
  // The applications a takeover's is picked from.
  applications: Loaded<Application[]>
  // The team members its assignees are picked from.
  team: Loaded<Schema<'TeamMember'>[]>
  // Every one of Parking Radio's events, read from RA, which the form doesn't wait for.
  raEvents: Loaded<Schema<'RaEvents'>>
  // For a new session: the sets listed to be added with it at first, which can be changed in the form, and are sent
  // with it.
  sets?: ListedSet[]
  submitLabel: string
  // Sends the session's fields, as `PATCH /api/admin/sessions/:id` takes them, and `POST /api/admin/sessions` too, with
  // the listed sets for a new session, and what changes of its flyer, which is never 'remove'
  // for a new session, and returns the error, if it failed.
  onSubmit: (session: SessionFields, flyer: ImageChange, sets: ListedSet[]) => Promise<ReactNode | null>
  onCancel?: () => void
}

export function SessionForm({
  initial,
  announced = false,
  status = 'planned',
  flyer: current = null,
  collectives,
  applications,
  team,
  raEvents,
  sets: initialSets,
  submitLabel,
  onSubmit,
  onCancel,
}: SessionFormProps) {
  const formId = useId()
  const [form, setForm] = useState(initial)
  const [sets, setSets] = useState(initialSets)
  const update = (changes: Partial<SessionFormValues>) => setForm((form) => ({ ...form, ...changes }))
  const [flyer, setFlyer] = useState<File | null>(null)
  // Whether to remove the session's flyer, which only happens once the form is sent.
  const [removeFlyer, setRemoveFlyer] = useState(false)
  const times = sessionTimes(form)
  const checked = checkSession(form, times, announced)
  const errors: Partial<Record<keyof SessionFormValues | 'flyer', string>> = { ...checked.errors }
  const flyerProblem = pickedPhotoError(flyer, 'flyer')
  if (flyerProblem) errors.flyer = flyerProblem
  // The listed set whose form is open, if any.
  const [openSet, setOpenSet] = useState<OpenListedSet | null>(null)
  const collectiveList = loadedValue(collectives)
  const applicationList = loadedValue(applications)
  // The collective whose artists the listed sets' forms offer first, for a takeover.
  const takeover = (form.type === 'takeover' && collectiveList?.find((collective) => collective.id === form.takeover?.id)) || null
  const { form: formRef, submit, busy, error, shown, leave, unpicked } = useCheckedForm(errors, emptySessionFields(form), () => {
    // There are fields, since there are no errors by then.
    return onSubmit(checked.fields!, flyer ?? (removeFlyer ? 'remove' : null), sets ?? [])
  })

  return (
    <>
      <form id={formId} ref={formRef} className="admin-form admin-form-wide" onSubmit={submit} noValidate>
        <TimesField
          form={form}
          times={times}
          canBeUndated
          onChange={(changes) => {
            update(changes)
            // So that it says right away when an announced session is left without a date.
            if ('undated' in changes) leave('undated')()
          }}
          errors={{
            undated: shown('undated'),
            day: shown('day'),
            start: shown('start'),
            endDay: shown('endDay'),
            end: shown('end'),
            duration: shown('duration'),
          }}
          onLeave={leave('day', 'start', 'endDay', 'end', 'duration')}
        />

        <AssigneesField
          assignees={form.assignees}
          team={loadedValue(team)}
          onChange={(assignees) => update({ assignees })}
          error={shown('assignees')}
          onLeave={leave('assignees')}
          onUnpicked={unpicked('assignees')}
        />

        <TypeField type={form.type} onChange={(type) => update({ type })} error={shown('type')} onLeave={leave('type')} />

        {form.type === 'takeover' && (
          <>
            <TakeoverField
              takeover={form.takeover}
              // Until the applications are loaded too, since it picks the application.
              collectives={applications.kind === 'loading' ? null : collectiveList}
              onChange={(takeover) => {
                const candidates = applicationList && collectivesApplications(applicationList, takeover)
                update({ takeover, application: pickedApplication(form.application, candidates, status === 'planned') })
              }}
              error={shown('takeover')}
              onLeave={leave('takeover')}
              onUnpicked={unpicked('takeover')}
            />
            <ApplicationField
              candidates={collectivesApplications(applicationList, form.takeover)}
              applications={applications}
              own={initial.application}
              selected={form.application}
              linkOf={applicationLink}
              cancelled={status === 'cancelled'}
              empty={form.takeover ? 'Aucune candidature de ce collectif.' : "Choisissez d'abord le collectif."}
              onChange={(application) => update({ application })}
              error={shown('application')}
              onLeave={leave('application')}
              onUnpicked={unpicked('application')}
            />
          </>
        )}

        <NameField name={form.name} type={form.type} takeover={form.takeover} onChange={(name) => update({ name })} error={shown('name')} onLeave={leave('name')} />

        <DescriptionField form={form} onChange={(description) => update({ description })} error={shown('description')} onLeave={leave('description')} />

        <PhotoField
          image="flyer"
          current={current}
          removed={removeFlyer}
          onRemove={() => setRemoveFlyer(true)}
          photo={flyer}
          onChange={(flyer) => {
            setFlyer(flyer)
            leave('flyer')()
          }}
          error={shown('flyer')}
        />

        <RaEventField
          event={form.raEvent}
          own={initial.raEvent}
          raEvents={raEvents}
          onChange={(raEvent) => update({ raEvent })}
          error={shown('raEvent')}
          onLeave={leave('raEvent')}
          onUnpicked={unpicked('raEvent')}
        />

        {!sets && <FormActions error={error} busy={busy} submitLabel={submitLabel} onCancel={onCancel} />}
      </form>
      {sets && (
        <>
          <ListedSets
            sets={sets}
            durationMinutes={'errors' in times ? null : times.durationMinutes}
            open={openSet}
            takeover={takeover}
            busy={busy}
            onChange={setSets}
            onOpen={setOpenSet}
          />
          {/* After the sets, whose forms can't be within the session's. */}
          <div className="admin-form admin-form-wide">
            <FormActions
              form={formId}
              error={error}
              busy={busy}
              submitLabel={submitLabel}
              onCancel={onCancel}
              unavailable={openSet ? `${openSet.index === null ? 'Ajoutez' : 'Enregistrez'} d'abord le set, ou annulez-le.` : null}
            />
          </div>
        </>
      )}
    </>
  )
}

// « Quand »: the days and times the session starts and ends at, in Québec time, then how long it lasts, once they're
// valid. Or, when the session can be left undated (`canBeUndated`), "date à déterminer", which, checked, leaves only its
// duration.
export function TimesField({
  form,
  times,
  canBeUndated = false,
  onChange,
  errors,
  onLeave,
}: {
  form: SessionFormValues
  times: ReturnType<typeof sessionTimes>
  canBeUndated?: boolean
  onChange: (changes: Partial<SessionFormValues>) => void
  errors: Partial<Record<'undated' | 'day' | 'start' | 'endDay' | 'end' | 'duration', string>>
  onLeave: () => void
}) {
  // How long the session lasts, once its days and times are valid.
  const lasts = 'start' in times && times.start ? times.durationMinutes : null
  // Checking "date à déterminer" keeps how long the session lasts, when its times say it.
  const setUndated = (undated: boolean) => {
    const dated = sessionTimes({ ...form, undated: false })
    onChange(undated && 'start' in dated ? { undated, duration: durationOf(dated.durationMinutes) } : { undated })
  }
  return (
    <fieldset className="admin-fields" onBlur={leaving(onLeave)}>
      <legend>Quand</legend>
      {canBeUndated && (
        <>
          <div className="admin-choices">
            <label>
              <input
                type="checkbox"
                checked={form.undated}
                aria-invalid={errors.undated ? true : undefined}
                onChange={(event) => setUndated(event.target.checked)}
              />
              date à déterminer
            </label>
          </div>
          <FieldError message={errors.undated} alert />
        </>
      )}
      {form.undated ? (
        <DurationField label="Durée" value={form.duration} onChange={(duration) => onChange({ duration })} error={errors.duration} />
      ) : (
        <div className="admin-session-times">
          <DayAndTime
            label="Début"
            day={form.day}
            time={form.start}
            onDay={(day) => onChange(startChanges(form, { day }))}
            onTime={(start) => onChange(startChanges(form, { start }))}
            dayError={errors.day}
            timeError={errors.start}
          />
          <To />
          <DayAndTime
            label="Fin"
            day={form.endDay}
            time={form.end}
            onDay={(endDay) => onChange({ endDay })}
            onTime={(end) => onChange({ end })}
            dayError={errors.endDay}
            timeError={errors.end}
          />
        </div>
      )}
      <SlotChoices picked={pickedSlot(form)} onPick={(slot) => onChange(slotChanges(form, slot))} />
      {lasts !== null && (
        <p className="admin-hint" role="status">
          Dure {formatDuration(lasts)}.
        </p>
      )}
    </fieldset>
  )
}

// What goes between a session's start and its end, which screen readers name "Début" and "Fin", rather than labels.
const To = () => <span className="admin-times-to">à</span>

// The programmation's time slots, as suggestions under a session's times, which they fill in, with the one `picked`, if
// any, pressed (see "The session form" in docs/design/client/admin/sessions.md). Pressing one doesn't take the focus, e.g.
// from a time, whose error would then show and move the slots down before the click lands. The click then takes it, once
// the times are filled in, so that an hour typed in part (e.g. "1" for 18) isn't finished by what's typed next.
function SlotChoices({ picked, onPick }: { picked: TimeSlotId | null; onPick: (slot: TimeSlot) => void }) {
  return (
    <div className="admin-slots admin-status-buttons" role="group" aria-label="Plages horaires">
      {TIME_SLOTS.map((slot) => (
        <Button
          key={slot.id}
          aria-pressed={slot.id === picked}
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            onPick(slot)
            event.currentTarget.focus()
          }}
        >
          {slot.label}
        </Button>
      ))}
    </div>
  )
}

// A day and a time, in Québec time, which screen readers name `label`, with what's wrong with either under them.
function DayAndTime({
  label,
  day,
  time,
  onDay,
  onTime,
  dayError,
  timeError,
}: {
  label: string
  day: string
  time: string
  onDay: (day: string) => void
  onTime: (time: string) => void
  dayError: string | undefined
  timeError: string | undefined
}) {
  return (
    <div className="admin-field">
      <div className="admin-row admin-times" role="group" aria-label={label}>
        <TypedInput type="date" aria-label="date" value={day} aria-invalid={dayError ? true : undefined} onChange={onDay} />
        <TimeInput aria-label="heure" value={time} invalid={!!timeError} onChange={onTime} />
      </div>
      <FieldError message={dayError ?? timeError} />
    </div>
  )
}

// The session's type, one of which is picked.
export function TypeField({ type, onChange, error, onLeave }: GroupProps<SessionType> & { type: SessionType | null }) {
  const name = useId()
  return (
    <fieldset className="admin-fields" onBlur={leaving(onLeave)}>
      <legend>Type</legend>
      <div className="admin-choices">
        {SESSION_TYPES.map((value) => (
          <label key={value}>
            <input type="radio" name={name} checked={type === value} aria-invalid={error ? true : undefined} onChange={() => onChange(value)} />
            {SESSION_TYPE_LABELS[value]}
          </label>
        ))}
      </div>
      <FieldError message={error} />
    </fieldset>
  )
}

// The collective whose takeover the session is, which a takeover has to have. Until the collectives are loaded, or when
// they couldn't be (null), the session's stays.
export function TakeoverField({
  takeover,
  collectives,
  onChange,
  error,
  onLeave,
  onUnpicked,
}: GroupProps<Reference> & UnpickedProps & { takeover: Reference | null; collectives: Collective[] | null }) {
  const id = useId()
  const listed = collectives ? collectives.map(collectiveOption).sort((a, b) => compareText(a.label, b.label)) : takeover ? [{ key: takeover.id, label: takeover.name }] : []
  return (
    <div className="admin-field">
      <label htmlFor={id}>Collectif</label>
      <Combobox
        id={id}
        options={listed}
        onBlur={onLeave}
        unpickedError="Choisissez un collectif dans la liste."
        onUnpicked={onUnpicked}
        invalid={!!error}
        selected={takeover?.id ?? null}
        onSelect={(key) => {
          const collective = collectives?.find((collective) => collective.id === key)
          if (collective) onChange({ id: collective.id, name: collective.name })
        }}
        placeholder="choisir un collectif…"
        disabled={!collectives}
      />
      <FieldError message={error} />
    </div>
  )
}

// The session's assignees, one per line, each with its ×, then the field that adds one, picked from those of the `team`
// who have accepted their invite and aren't among them, which can't be used while they're not loaded yet, or when they
// couldn't be (null) (see "Assignees" in docs/design/server/sessions.md). Once they're loaded, an assignee who isn't one
// of them anymore, e.g. revoked while the page was open, isn't shown, as the server has already taken them from the
// session: the form keeps them until the assignees are changed, so that it isn't a change, and then drops them, since
// the server would refuse them. One that's picked goes in its place in the team's list, which has the server's order.
// Once one is removed, the focus goes to the next one's ×, or else to the field that adds one, or to the group while
// that field can't be used. Residents, who can't change them, see the ×s greyed out, and the field as a button that
// looks like it, like a status that can't be changed (see StatusSelect in list-controls.tsx).
export function AssigneesField({
  assignees,
  team,
  onChange,
  error,
  onLeave,
  onUnpicked,
}: GroupProps<TeamMemberReference[]> & UnpickedProps & { assignees: TeamMemberReference[]; team: Schema<'TeamMember'>[] | null }) {
  const pickerId = useId()
  const groupId = useId()
  const you = useLoggedInUser()?.id
  const cant = useCantAssign()
  const active = team?.filter(({ status }) => status === 'active') ?? null
  const shown = active ? assignees.filter(({ id }) => active.some((teamMember) => teamMember.id === id)) : assignees
  const options = (active ?? [])
    .filter((teamMember) => !isAssigned({ assignees }, teamMember.id))
    .map((teamMember) => ({ key: teamMember.id, label: teamMemberName(teamMember, you) }))
  const pick = (key: string) => {
    if (!active) return
    const picked = active.filter(({ id }) => id === key || isAssigned({ assignees: shown }, id))
    onChange(picked.map(({ id, email }) => ({ id, email })))
  }
  const placeholder = "choisir un membre de l'équipe…"
  return (
    <fieldset id={groupId} className="admin-fields" tabIndex={-1} onBlur={leaving(onLeave)}>
      <legend>Responsables</legend>
      {shown.length === 0 && <p className="admin-placeholder">Aucun responsable</p>}
      <PickedList
        items={shown}
        keyOf={(assignee) => assignee.id}
        label={(assignee) => teamMemberName(assignee, you)}
        onChange={onChange}
        nextFocus={team ? pickerId : groupId}
        unavailable={cant}
      />
      <div className="admin-field">
        <label htmlFor={pickerId}>Ajouter un responsable</label>
        {cant ? (
          <Button id={pickerId} className="admin-status-select" role="combobox" aria-expanded={false} unavailable={cant}>
            {placeholder}
          </Button>
        ) : (
          <Combobox
            id={pickerId}
            options={options}
            selected={null}
            onSelect={pick}
            placeholder={placeholder}
            unpickedError="Choisissez un responsable dans la liste."
            onUnpicked={onUnpicked}
            invalid={!!error}
            disabled={!team}
          />
        )}
      </div>
      <FieldError message={error} />
    </fieldset>
  )
}

// The session's own name, which a session of type "other" needs, and which replaces the one the other types give it,
// which the empty field shows.
export function NameField({
  name,
  type,
  takeover,
  onChange,
  error,
  onLeave,
}: GroupProps<string> & { name: string; type: SessionType | null; takeover: Reference | null }) {
  const placeholder = (type && typeName(type, takeover)) ?? (type === 'takeover' ? 'NOM DU COLLECTIF TAKEOVER' : 'p. ex. LISTENING PARTY')
  return (
    <Labeled label="Nom" error={error}>
      <input
        value={name}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onLeave}
      />
    </Labeled>
  )
}

// The session's own description, which replaces the one its type gives it, which the empty field shows, and which can be
// taken as a start, to change a few words of it.
function DescriptionField({ form, onChange, error, onLeave }: GroupProps<string> & { form: SessionFormValues }) {
  const id = useId()
  const typed = form.type && TYPE_DESCRIPTIONS[form.type]
  return (
    <div className="admin-field">
      <label htmlFor={id}>Description</label>
      <textarea
        id={id}
        value={form.description}
        rows={8}
        maxLength={DESCRIPTION_MAX_LENGTH}
        placeholder={typed || undefined}
        aria-invalid={error ? true : undefined}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onLeave}
      />
      <FieldError message={error} />
      {typed && form.description !== typed && (
        <p className="admin-hint">
          Vide, c'est celle de son type.{' '}
          <button type="button" onClick={() => onChange(typed)}>
            reprendre le texte par défaut
          </button>
        </p>
      )}
    </div>
  )
}

const NO_EVENT: ComboboxOption = { key: '', label: 'Aucun événement RA' }

// The options of the event on RA, keyed by their event's number (see "The session form" in
// docs/design/client/admin/sessions.md), with each one's event and what it's searched by.
function raEventChoices(loaded: Loaded<Schema<'RaEvents'>>, own: RaEventLink | null) {
  const read = loaded.kind === 'loaded' ? [...loaded.value.upcoming, ...loaded.value.past] : []
  const choices = new Map<string, { event: RaEventLink; searched: string[] }>(
    read.map((event) => [event.id, { event: { id: event.id, url: event.url }, searched: [event.title, formatLongQuebecDay(event.start)] }]),
  )
  const options = [NO_EVENT]
  if (own && !choices.has(own.id)) {
    options.push({ key: own.id, label: `Événement RA n° ${own.id}` })
    // Its number is searched exactly, like the others'.
    choices.set(own.id, { event: own, searched: ['Événement RA'] })
  }
  options.push(...read.map((event) => ({ key: event.id, label: raEventName(event), detail: `n° ${event.id}` })))
  // A link to its page, with or without its `https://`, stands for the event, which leaving the field picks, or finds
  // nothing when it isn't offered. Only what's typed as a link is taken as one: a bare number is searched as a number.
  const linked = (query: string) => {
    const typed = query.trim()
    return /^\d+$/.test(typed) ? null : raEventId(withScheme(typed))
  }
  const typedOption = (query: string) => {
    const id = linked(query)
    return (id && options.find((option) => option.key === id)) || null
  }
  // As the lists are searched, by title and day, and, when only digits are typed, by its number too, or part of it,
  // exactly, since Parking Radio's are close to each other.
  const filter: ComboboxFilter = (options, query) => {
    if (linked(query)) return []
    const typed = query.trim()
    const found = search(options, typed, (option) => choices.get(option.key)?.searched ?? [option.label])
    if (!/^\d+$/.test(typed)) return found
    const searched = new Set(found)
    return options.filter((option) => searched.has(option) || option.key.includes(typed))
  }
  return { options, choices, filter, typedOption }
}

// The event on RA, picked among Parking Radio's events, or the session's own (`own`), or none, with a link to its page.
function RaEventField({
  event,
  own,
  raEvents: loaded,
  onChange,
  error,
  onLeave,
  onUnpicked,
}: GroupProps<RaEventLink | null> & UnpickedProps & { event: RaEventLink | null; own: RaEventLink | null; raEvents: Loaded<Schema<'RaEvents'>> }) {
  const id = useId()
  const { options, choices, filter, typedOption } = useMemo(() => raEventChoices(loaded, own), [loaded, own])
  return (
    <div className="admin-field">
      <label htmlFor={id}>Événement RA</label>
      <Combobox
        id={id}
        options={options}
        selected={event?.id ?? ''}
        onSelect={(key) => onChange(choices.get(key)?.event ?? null)}
        filter={filter}
        typedOption={typedOption}
        placeholder={loaded.kind === 'loading' ? 'chargement des événements…' : 'choisir un événement…'}
        onBlur={onLeave}
        unpickedError="Choisissez un événement RA dans la liste."
        onUnpicked={onUnpicked}
        invalid={!!error}
      />
      <FieldError message={error} />
      <PickedLink href={event?.url ?? null} />
      {loaded.kind === 'error' && <p className="admin-hint">Les événements n'ont pas pu être lus sur RA&nbsp;: {loaded.message.replace(/\.$/, '')}.</p>}
    </div>
  )
}
