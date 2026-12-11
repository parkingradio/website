import { useId } from 'react'
import { loadedValue } from '../../api/use-api'
import type { Loaded } from '../../api/use-api'
import type { Application } from '../../application-fields'
import { Combobox } from '../../combobox'
import type { ComboboxOption } from '../../combobox'
import type { ApplicationLink } from '../../session-fields'
import { STATUS_LABELS, capitalized, listedDates, receivedOn, receivedOnShort } from './describe'
import { FieldError } from './fields'
import type { UnpickedProps } from './profile-fields'

// The application a session comes from, or one of those a set comes from, its performer's, in their forms (see
// "Applications" in docs/design/client/admin/sessions.md).

const NO_APPLICATION = 'aucune candidature'

type ApplicationFieldProps<Link extends ApplicationLink> = {
  // The applications that can be picked, in order: those of the takeover's collective, or of the set's performer.
  candidates: Application[]
  // Every application, as they load: until then the field can't be used for a moment.
  applications: Loaded<Application[]>
  // The session's application, or the performer's in the set, when the form opened, which is offered while the
  // applications load, or when they couldn't be loaded.
  own: Link | null
  // The application picked, or null for none.
  selected: Link | null
  // What's picked of an application among `candidates`.
  linkOf: (application: Application) => Link
  // Whether the set or the session is cancelled: only then can a rejected application be picked, which is greyed out
  // otherwise (see "Applications" in docs/design/server/sessions.md).
  cancelled: boolean
  // In a set's form, the performer whose application it is: the field is then a compact one, on their line, without a
  // label to see, which screen readers name after them, e.g. "Candidature de Aurore", and whose applications are named
  // in short, e.g. "reçue le 11 nov. 2026".
  owner?: string
  // What the field says while there's nothing to pick, e.g. before the takeover has a collective, once the applications
  // are loaded. A performer's field isn't shown then.
  empty?: string
  onChange: (application: Link | null) => void
  error: string | undefined
  onLeave: () => void
} & UnpickedProps

// The application picked among `candidates`, or none, or among the set's or the session's own and none while the
// applications load, or when they couldn't be loaded.
export function ApplicationField<Link extends ApplicationLink>({
  candidates,
  applications: loaded,
  own,
  selected,
  linkOf,
  cancelled,
  owner,
  empty,
  onChange,
  error,
  onLeave,
  onUnpicked,
}: ApplicationFieldProps<Link>) {
  const id = useId()
  const applications = loadedValue(loaded)
  const compact = owner !== undefined
  const inCase = (text: string) => (compact ? text : capitalized(text))
  const nameOf = (link: ApplicationLink) => inCase((compact ? receivedOnShort : receivedOn)(link))
  const optionOf = (application: Application): ComboboxOption => ({
    key: application.id,
    label: nameOf(application),
    detail: `${STATUS_LABELS[application.status]} · ${listedDates(application.dates)}`,
    unavailable: application.decision === 'rejected' && !cancelled,
  })
  // Without the applications, only its own can be picked, named by when it was received.
  const choices: Link[] = applications ? candidates.map(linkOf) : own ? [own] : []
  const options = applications ? candidates.map(optionOf) : choices.map((link) => ({ key: link.id, label: nameOf(link) }))
  // Without anything to pick, the field shows what it says instead, unless the applications aren't there, since there
  // might be some.
  if (options.length > 0 || applications === null) options.unshift({ key: '', label: inCase(NO_APPLICATION) })
  return (
    <div className={compact ? 'admin-set-application' : 'admin-field'}>
      <label htmlFor={id} className={compact ? 'visually-hidden' : undefined}>
        Candidature{compact && ` de ${owner}`}
      </label>
      <Combobox
        id={id}
        options={options}
        selected={selected?.id ?? ''}
        onSelect={(key) => onChange(choices.find((link) => link.id === key) ?? null)}
        placeholder={empty}
        onBlur={onLeave}
        unpickedError="Choisissez une candidature dans la liste."
        onUnpicked={onUnpicked}
        invalid={!!error}
        disabled={loaded.kind === 'loading'}
      />
      <FieldError message={error} />
    </div>
  )
}
