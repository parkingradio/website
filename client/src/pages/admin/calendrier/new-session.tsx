import { useEffect, useId, useRef, useState } from 'react'
import { api, formData } from '../../../api/client'
import { useApi } from '../../../api/use-api'
import { useCheckedForm } from '../checked-form'
import { FormActions } from '../fields'
import { useLoggedInUser } from '../logged-in'
import { CollectivesFailure, TeamFailure } from '../profile-details'
import { checkSession, emptySessionFields, newSessionForm, sessionTimes } from '../../../session-fields'
import type { Session, SessionFormValues } from '../../../session-fields'
import { failure } from '../session-errors'
import { AssigneesField, NameField, TakeoverField, TimesField, TypeField } from '../session-form'

// A short form for a new session, under the chosen day's things, which adds it without sets, then says so with `onAdded`
// (see "A new session" in docs/design/client/admin/calendrier.md). Its « Quand » is the session form's, without "date à
// déterminer", both dates being the chosen day, `day`, as it opens, and its only assignee is the team member at first. It's
// checked as the session form checks it, with the collectives and the team loaded each time it opens. It puts the focus
// on its heading when it opens, and whenever `focusRequests` changes, rather than on its start, so that screen readers
// say what opened, and a phone doesn't bring up its keyboard, or its date picker, over the form, e.g. when a time slot is
// what gets picked.

type NewSessionFormProps = {
  day: string
  // Changes each time the form is to take the focus again, e.g. when its "+" is used while it's open.
  focusRequests: number
  onCancel: () => void
  onAdded: (session: Session) => void
}

export function NewSessionForm({ day, focusRequests, onCancel, onAdded }: NewSessionFormProps) {
  const headingId = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [focusRequests])
  const collectives = useApi('/api/admin/collectives')
  const team = useApi('/api/admin/team-members')
  const you = useLoggedInUser()
  const [form, setForm] = useState<SessionFormValues>({ ...newSessionForm(you), day, lastDay: day, endDay: day })
  const update = (changes: Partial<SessionFormValues>) => setForm((form) => ({ ...form, ...changes }))
  // Only "Autre" has a name, since the form only shows it for "Autre".
  const sent = { ...form, name: form.type === 'other' ? form.name : '' }
  const times = sessionTimes(sent)
  const checked = checkSession(sent, times)
  const { form: formRef, submit, busy, error, shown, leave, unpicked } = useCheckedForm(checked.errors ?? {}, emptySessionFields(sent), async () => {
    // There are fields, since there are no errors by then.
    const result = await api.POST('/api/admin/sessions', { body: { session: checked.fields! }, bodySerializer: formData })
    if (!result.ok) return failure("La session n'a pas pu être ajoutée", result)
    onAdded(result.session)
    return null
  })

  return (
    <form ref={formRef} className="admin-form admin-form-wide" aria-labelledby={headingId} onSubmit={submit} noValidate>
      <h3 id={headingId} ref={heading} className="calendar-heading" tabIndex={-1}>
        Nouvelle session
      </h3>
      {collectives.kind === 'error' && <CollectivesFailure message={collectives.message} />}
      {team.kind === 'error' && <TeamFailure message={team.message} />}
      <TimesField
        form={form}
        times={times}
        onChange={update}
        errors={{ day: shown('day'), start: shown('start'), endDay: shown('endDay'), end: shown('end') }}
        onLeave={leave('day', 'start', 'endDay', 'end')}
      />
      <AssigneesField
        assignees={form.assignees}
        team={team.kind === 'loaded' ? team.value.teamMembers : null}
        onChange={(assignees) => update({ assignees })}
        error={shown('assignees')}
        onLeave={leave('assignees')}
        onUnpicked={unpicked('assignees')}
      />
      <TypeField type={form.type} onChange={(type) => update({ type })} error={shown('type')} onLeave={leave('type')} />
      {form.type === 'takeover' && (
        <TakeoverField
          takeover={form.takeover}
          collectives={collectives.kind === 'loaded' ? collectives.value.collectives : null}
          onChange={(takeover) => update({ takeover })}
          error={shown('takeover')}
          onLeave={leave('takeover')}
          onUnpicked={unpicked('takeover')}
        />
      )}
      {form.type === 'other' && <NameField name={form.name} type={form.type} takeover={form.takeover} onChange={(name) => update({ name })} error={shown('name')} onLeave={leave('name')} />}
      <FormActions error={error} busy={busy} submitLabel="créer" onCancel={onCancel} />
    </form>
  )
}
