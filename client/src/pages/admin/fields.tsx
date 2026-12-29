import { useEffect, useEffectEvent, useId, useRef, useState } from 'react'
import type { InputHTMLAttributes, KeyboardEvent, ReactNode } from 'react'
import { parseTime } from '@internationalized/date'
import type { Time } from '@internationalized/date'
import { DateInput, DateSegment, I18nProvider, Label, TimeField } from 'react-aria-components'
import type { DateFieldState } from 'react-aria-components'
import { OTHER_PERFORMANCE_TYPE_MAX_LENGTH, PERFORMANCE_TYPES, isTime, performanceTypeName } from '../../application-fields'
import type { PerformanceTypeId } from '../../application-fields'
import type { Duration } from '../../session-fields'
import { Button } from './button'

// What the forms of the admin sections are made of.

// What's wrong with a field, under it. `alert` for an error that shows while the focus stays on the field, e.g. a photo's
// as soon as it's chosen, for screen readers to announce it.
export function FieldError({ message, alert = false }: { message: string | null | undefined; alert?: boolean }) {
  return message ? (
    <p className="admin-field-error" role={alert ? 'alert' : undefined}>
      {message}
    </p>
  ) : null
}

// The link to what a search field picked, e.g. a set's track, under it, on a single line that's kept while nothing is
// picked, so that picking something as the field is left, e.g. for a button under it, doesn't move that button away
// from the pointer (see "Search fields" in docs/design/client/admin/layout.md).
export function PickedLink({ href }: { href: string | null }) {
  return (
    <p className="admin-hint admin-picked-link">
      {href && (
        <a href={href} target="_blank" rel="noreferrer">
          {href}
        </a>
      )}
    </p>
  )
}

// A field with its label around it, and what's wrong with it under it.
export function Labeled({ label, error, children }: { label: string; error: string | null | undefined; children: ReactNode }) {
  return (
    <div className="admin-field">
      <label>
        {label}
        {children}
      </label>
      <FieldError message={error} />
    </div>
  )
}

// The value of a field in which what's typed can't be read, e.g. a date or a time that's only partly typed: it isn't empty,
// and it isn't a day, a time or a number, so the checks find it wrong, with its field's error (see "Forms" in
// docs/design/client/admin/layout.md).
export const UNREADABLE = 'unreadable'

// A native field, e.g. a date or a number, whose value is what's typed in it: what the browser reads of it, "" while
// nothing is typed, or UNREADABLE. Browsers give "" for what they can't read, and say whether there is some
// (`validity.badInput`), but not always when that changes: not at all as a date is typed, which only its keys tell, and
// not through React's onChange, which skips an input event whose value stays "". So the field is read on its input
// events, and on each key, before it does anything, e.g. sending the form, or leaving the field.
export function TypedInput({
  value,
  onChange,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onInput' | 'onKeyDown' | 'onKeyUp'> & {
  value: string
  onChange: (value: string) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const read = () => {
    const field = input.current!
    const typed = field.validity.badInput ? UNREADABLE : field.value
    if (typed !== value) onChange(typed)
  }
  // The form can give it a value that isn't what it shows, e.g. UNREADABLE once it's shown again, empty, or "" over what
  // can't be read, which React leaves: it then says what it shows.
  useEffect(() => {
    if ((value === UNREADABLE) !== input.current!.validity.badInput) read()
  })
  return (
    <input
      ref={input}
      {...props}
      value={value === UNREADABLE ? '' : value}
      onInput={read}
      onChange={read}
      onKeyDown={read}
      onKeyUp={read}
    />
  )
}

// A number of hours and minutes, e.g. a duration, as two numbers, rather than as a time of day, since it can be longer
// than a day. It's named `label`, with what's wrong with it under it. It's part of a group of fields that's left as a whole.
export function DurationField({
  label,
  value,
  onChange,
  error,
}: {
  label: string
  value: Duration
  onChange: (value: Duration) => void
  error: string | undefined
}) {
  const id = useId()
  const input = (part: keyof Duration, max?: number) => (
    <TypedInput
      type="number"
      inputMode="numeric"
      min={0}
      max={max}
      value={value[part]}
      aria-invalid={error ? true : undefined}
      onChange={(typed) => onChange({ ...value, [part]: typed })}
    />
  )
  return (
    <div className="admin-field">
      <span id={id}>{label}</span>
      <div className="admin-row admin-times admin-duration" role="group" aria-labelledby={id}>
        <label>
          heures
          {input('hours')}
        </label>
        <label>
          minutes
          {input('minutes', 59)}
        </label>
      </div>
      <FieldError message={error} />
    </div>
  )
}

// A time of day, in the 24-hour format, e.g. "21 h 30", whatever the browser (see docs/design/client/architecture.md):
// its hour and its minute, which are typed. Its value is "HH:MM", or "" while both are empty, or UNREADABLE while only one
// is. It's named `label`, above it, or else `aria-label`. `onBlur` is called once the focus leaves the field, rather than
// when it moves from its hour to its minute. `autoFocus` puts the focus on its hour once it's shown.
export function TimeInput({
  value,
  onChange,
  label,
  'aria-label': ariaLabel,
  invalid = false,
  autoFocus,
  onBlur,
}: {
  value: string
  onChange: (value: string) => void
  label?: string
  'aria-label'?: string
  invalid?: boolean
  autoFocus?: boolean
  onBlur?: () => void
}) {
  // The time React Aria is given. It shows it again whenever it changes, so while a part is empty, this stays the last
  // complete time, rather than none, which would empty the part that's still there.
  const [time, setTime] = useState(() => toTime(value))
  // The value the field had last: the one it said it had, or the form's.
  const [last, setLast] = useState(value)
  // The form changed it, e.g. filling the end in from the start. This is done while rendering: an effect would run after
  // the field had said what it shows, still the old time, which would undo the form's change.
  if (value !== last) {
    setLast(value)
    setTime(toTime(value))
  }
  const report = (shown: string) => {
    if (shown === last) return
    setLast(shown)
    onChange(shown)
  }
  return (
    <I18nProvider locale="fr-CA">
      <TimeField
        className="admin-time"
        hourCycle={24}
        validationBehavior="aria"
        value={time}
        onChange={setTime}
        isInvalid={invalid}
        aria-label={ariaLabel}
        autoFocus={autoFocus}
        onBlur={onBlur}
        onKeyDown={submitOnEnter}
      >
        {({ state }) => {
          const separator = separatorOf(state.segments)
          return (
            <>
              {label && <Label>{label}</Label>}
              <DateInput className="admin-time-input">
                {(segment) => <DateSegment segment={segment === separator ? { ...segment, text: ' h ' } : segment} />}
              </DateInput>
              <ShownTime segments={state.segments} onShown={report} />
            </>
          )
        }}
      </TimeField>
    </I18nProvider>
  )
}

// A day and a time, in Québec time, with what's wrong with either under them. Screen readers name them `label`, which is
// left out when they're alone in a group that has a name.
export function DayAndTime({
  label,
  day,
  time,
  onDay,
  onTime,
  dayError,
  timeError,
}: {
  label?: string
  day: string
  time: string
  onDay: (day: string) => void
  onTime: (time: string) => void
  dayError: string | undefined
  timeError: string | undefined
}) {
  return (
    <div className="admin-field">
      <div className="admin-row admin-times" role={label && 'group'} aria-label={label}>
        <TypedInput type="date" aria-label="date" value={day} aria-invalid={dayError ? true : undefined} onChange={onDay} />
        <TimeInput aria-label="heure" value={time} invalid={!!timeError} onChange={onTime} />
      </div>
      <FieldError message={dayError ?? timeError} />
    </div>
  )
}

const toTime = (value: string): Time | null => (isTime(value) ? parseTime(value) : null)

// What's between a time field's hour and its minute, which React Aria takes from Intl, whose French differs between
// browsers, e.g. ":" in Safari: the field writes it " h " itself, as times are written (see TimeInput). React Aria's
// hidden description of the field for screen readers (`state.formatValue`) still comes from Intl.
const separatorOf = (segments: DateFieldState['segments']) =>
  segments.find((segment, i) => segment.type === 'literal' && segments[i - 1]?.type === 'hour')

// Says what a time field shows, as "HH:MM", or "" while its hour and its minute are empty, or UNREADABLE while only one
// is, which React Aria doesn't: it keeps the last complete time.
function ShownTime({ segments, onShown }: { segments: DateFieldState['segments']; onShown: (shown: string) => void }) {
  const parts = segments.filter((segment) => segment.isEditable)
  const typed = parts.filter((segment) => !segment.isPlaceholder).length
  const shown = typed === 0 ? '' : typed < parts.length ? UNREADABLE : parts.map((segment) => String(segment.value).padStart(2, '0')).join(':')
  const say = useEffectEvent(onShown)
  useEffect(() => say(shown), [shown])
  return null
}

// Enter in a time field sends its form, as in a native field, by clicking the form's default button, so that it doesn't
// while that button is disabled, or greyed out (see Button).
function submitOnEnter(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'Enter') return
  const form = event.currentTarget.closest('form')
  const button = form && [...form.elements].find((element): element is HTMLButtonElement => element instanceof HTMLButtonElement && element.type === 'submit')
  if (!button) return
  event.preventDefault()
  button.click()
}

// The error of the server, if it refused what was sent, then the button that sends the form, and the one that cancels
// it, if it can be.
export function FormActions({
  error,
  busy,
  submitLabel,
  onCancel,
  form,
  unavailable,
}: {
  error: ReactNode
  busy: boolean
  submitLabel: string
  onCancel?: () => void
  // The id of the form it sends, when it isn't within it.
  form?: string
  // Why the form can't be sent, when a rule keeps it from being sent.
  unavailable?: string | null
}) {
  return (
    <>
      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
      <div className="admin-actions">
        <Button type="submit" form={form} busy={busy} unavailable={unavailable}>
          {submitLabel}
        </Button>
        {onCancel && (
          <Button onClick={onCancel} busy={busy}>
            annuler
          </Button>
        )}
      </div>
    </>
  )
}

// What an artist would do, or did, e.g. in an application or a set, under `legend`: performance types from the list, in
// any order, and anything else, in a few words ("Autre"), whose error is `error`, and `onLeave` is called once it's left.
export function PerformanceTypesField({
  legend,
  performanceTypes,
  otherPerformanceType,
  onChange,
  onOtherChange,
  error,
  onLeave,
}: {
  legend: string
  performanceTypes: PerformanceTypeId[]
  otherPerformanceType: string
  onChange: (performanceTypes: PerformanceTypeId[]) => void
  onOtherChange: (otherPerformanceType: string) => void
  error: string | undefined
  onLeave: () => void
}) {
  return (
    <fieldset className="admin-fields">
      <legend>{legend}</legend>
      <div className="admin-choices">
        {PERFORMANCE_TYPES.map((id) => (
          <label key={id}>
            <input
              type="checkbox"
              checked={performanceTypes.includes(id)}
              onChange={(event) => onChange(event.target.checked ? [...performanceTypes, id] : performanceTypes.filter((other) => other !== id))}
            />
            {performanceTypeName(id)}
          </label>
        ))}
      </div>
      <Labeled label="Autre" error={error}>
        <input
          placeholder="en quelques mots"
          value={otherPerformanceType}
          maxLength={OTHER_PERFORMANCE_TYPE_MAX_LENGTH}
          aria-invalid={error ? true : undefined}
          onChange={(event) => onOtherChange(event.target.value)}
          onBlur={onLeave}
        />
      </Labeled>
    </fieldset>
  )
}
