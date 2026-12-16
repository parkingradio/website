import { useId, useMemo } from 'react'
import type { ReactNode } from 'react'
import type { Loaded } from '../../api/use-api'
import { Combobox } from '../../combobox'
import { recordingChoices } from './recording-choices'
import type { Recording, RecordingKind } from './recording-choices'
import { FieldError, PickedLink } from './fields'
import type { GroupProps, UnpickedProps } from './profile-fields'

// The set's track or video (see `recordingChoices`), with what's `beside` it, if anything, whose error, `besideError`,
// goes under them both, like the link to the one picked. Until the list is read, or when it can't be, only none and links can be picked. `opened`, it
// takes the focus as it shows, with its list open.
export function RecordingField({
  kind,
  value,
  recordings: loaded,
  setId,
  here,
  onChange,
  error,
  onLeave,
  onUnpicked,
  opened,
  beside,
  besideError,
}: GroupProps<string> &
  UnpickedProps & {
    kind: RecordingKind
    value: string
    recordings: Loaded<Recording[]>
    setId: string | null
    // The session whose page this is, if it's one, whose sets are named without it.
    here: string | null
    opened?: boolean
    beside?: ReactNode
    besideError?: string
  }) {
  const id = useId()
  const { options, filter, typedOption, unpickedError } = useMemo(
    () => recordingChoices(kind, loaded, setId, here),
    [kind, loaded, setId, here],
  )
  return (
    <div className="admin-field">
      <div className="admin-recording-row">
        <div className="admin-field">
          <label htmlFor={id}>{kind.label}</label>
          <Combobox
            id={id}
            opened={opened}
            options={options}
            selected={value}
            // A link that isn't listed, shown as itself.
            selectedLabel={value}
            onSelect={onChange}
            filter={filter}
            typedOption={typedOption}
            placeholder={loaded.kind === 'loading' ? kind.loading : kind.placeholder}
            onBlur={onLeave}
            unpickedError={unpickedError}
            onUnpicked={onUnpicked}
            invalid={!!error}
          />
          <FieldError message={error} />
        </div>
        {beside}
      </div>
      <FieldError message={besideError} />
      <PickedLink href={value || null} />
      {loaded.kind === 'error' && <p className="admin-hint">{kind.notRead(loaded.message.replace(/\.$/, ''))}</p>}
    </div>
  )
}
