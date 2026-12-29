import { Fragment, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { api } from '../../api/client'
import type { Schema } from '../../api/client'
import { useApi } from '../../api/use-api'
import { checkLine, checkText } from '../../checks'
import type { Checked } from '../../checks'
import type { Session, SetWithSession, StudioSet } from '../../session-fields'
import { Button } from './button'
import { useCheckedForm } from './checked-form'
import { MISSING, entryPath, namesFormat } from './describe'
import { ErrorMessage } from './error-message'
import { FormActions, Labeled } from './fields'
import { useRole } from './logged-in'
import { failure } from './session-errors'
import { useFocusBack } from './use-form-opened-by'
import { Warning } from './warning'

// "YouTube", among a set's details, on its page: its video, or, while it has none, the live created for it on YouTube, or
// what creates one (see "Creating its live on YouTube" in docs/design/client/admin/sets.md).

const TITLE_MAX_LENGTH = 100
const DESCRIPTION_MAX_LENGTH = 5000

type BroadcastDraft = Schema<'BroadcastDraft'>

// Why a live can't be created for `set`, which has none, if it can't (see "Broadcasts" in docs/design/server/video.md).
function whyNotCreated(set: SetWithSession): string | null {
  if (set.status !== 'planned') return 'Seul un set planifié peut avoir un direct.'
  if (set.session.start === null) return "La session n'a pas de date."
  return null
}

export function SetYouTube({
  set,
  open,
  onOpen,
  onClose,
  onSaved,
  onReloaded,
  onRemove,
  removeError,
  busy,
  notTheirs,
}: {
  set: SetWithSession
  // Whether the panel that creates its live is open.
  open: boolean
  onOpen: () => void
  onClose: () => void
  // Takes the set's session as the server answers once the live is created, or the set as it's loaded again after that failed.
  onSaved: (session: Session) => void
  onReloaded: (set: SetWithSession) => void
  // Takes the live off the set, and why that failed.
  onRemove: () => void
  removeError: ReactNode
  // Whether the set is being changed, and why the team member can't change it, if they can't.
  busy: boolean
  notTheirs: string | null
}) {
  const { button, close } = useFocusBack(open, onClose)
  const shown = set.youtubeVideo ?? set.youtubeBroadcast
  // The link gets the focus once the live is created, and « créer le direct » once it's taken off, since what had it is
  // gone. In a layout effect, like `useFocusBack`.
  const link = useRef<HTMLAnchorElement>(null)
  const before = useRef(shown?.id)
  useLayoutEffect(() => {
    if (before.current === shown?.id) return
    before.current = shown?.id
    ;(link.current ?? button.current)?.focus()
  }, [shown?.id, button])

  if (shown) {
    return (
      <>
        <a ref={link} href={shown.url} target="_blank" rel="noreferrer">
          {shown.url}
        </a>
        {set.youtubeBroadcast && (
          <>
            {' '}
            <Button unavailable={notTheirs} busy={busy} onClick={onRemove}>
              retirer
            </Button>
            <BroadcastState status={set.status} />
            <ErrorMessage error={removeError} />
          </>
        )}
      </>
    )
  }
  return (
    <>
      {MISSING}{' '}
      {open ? (
        <BroadcastPanel set={set} onCancel={close} onSaved={onSaved} onReloaded={onReloaded} />
      ) : (
        <Button ref={button} unavailable={notTheirs ?? whyNotCreated(set)} onClick={onOpen}>
          créer le direct
        </Button>
      )}
    </>
  )
}

// What to do with a live that the site hasn't seen start, for a set with `status`: once it's played, the site may only
// have been unable to read YouTube meanwhile.
function BroadcastState({ status }: { status: StudioSet['status'] }) {
  if (status === 'planned') {
    return (
      <p>
        Pas encore commencé. Dans OBS, choisissez-le sous «&nbsp;Select Existing Broadcast&nbsp;». Il deviendra la vidéo du set une fois commencé.
      </p>
    )
  }
  return (
    <Warning>
      {status === 'done'
        ? "Le site n'a pas vu ce direct commencer. Vérifiez dans YouTube Studio s'il a eu lieu."
        : "Ce direct n'a pas commencé. S'il ne servira pas, supprimez-le dans YouTube Studio, puis retirez-le du set."}
    </Warning>
  )
}

type PanelProps = {
  set: SetWithSession
  onCancel: () => void
  onSaved: (session: Session) => void
  onReloaded: (set: SetWithSession) => void
}

// The panel that creates the live of `set`, once the text that the server suggests is loaded.
function BroadcastPanel(props: PanelProps) {
  const { set, onCancel } = props
  const draft = useApi('/api/admin/sets/{id}/youtube-broadcast/draft', { params: { path: { id: set.id } } })
  if (draft.kind === 'loading') return null
  if (draft.kind === 'error') {
    return (
      <>
        <ErrorMessage error={`Le direct n'a pas pu être préparé\u00a0: ${draft.message}`} />
        <Button onClick={onCancel}>annuler</Button>
      </>
    )
  }
  return <BroadcastForm {...props} draft={draft.value} />
}

// `checked`, a text, also checked for what YouTube refuses, as the server does.
function forYouTube(checked: Checked<string>): Checked<string> {
  return checked.value && /[<>]/.test(checked.value) ? { error: "YouTube n'accepte ni «\u00a0<\u00a0» ni «\u00a0>\u00a0»." } : checked
}

function BroadcastForm({ set, draft, onCancel, onSaved, onReloaded }: PanelProps & { draft: BroadcastDraft }) {
  const [title, setTitle] = useState(draft.title)
  const [description, setDescription] = useState(draft.description)
  const checkedTitle = forYouTube(checkLine(title, 'Le titre', TITLE_MAX_LENGTH, 'Indiquez un titre.'))
  const checkedDescription = forYouTube(checkText(description, 'La description', DESCRIPTION_MAX_LENGTH, null))
  const errors = {
    ...(checkedTitle.error && { title: checkedTitle.error }),
    ...(checkedDescription.error && { description: checkedDescription.error }),
  }
  const empty = { title: !title.trim(), description: !description.trim() }
  const params = { path: { id: set.id } }

  const { form, submit, busy, error, shown, leave } = useCheckedForm<'title' | 'description'>(errors, empty, async () => {
    // There are values, since there are no errors by then.
    const body = { title: checkedTitle.value!, description: checkedDescription.value! }
    const result = await api.POST('/api/admin/sets/{id}/youtube-broadcast', { params, body })
    if (result.ok) {
      onSaved(result.session)
      return null
    }
    // The live can have been created all the same, by this request, or by an earlier one whose answer was lost: saying
    // to delete it from YouTube would then be wrong. The page then shows it in place of this panel, and of what it says.
    const reloaded = await api.GET('/api/admin/sets/{id}', { params })
    if (reloaded.ok) onReloaded(reloaded.set)
    // With a 5xx, or no answer.
    const maybeCreated = !('status' in result) || result.status >= 500
    return (
      <>
        {failure("Le direct n'a pas pu être créé", result)}
        {maybeCreated && (
          <>
            <br />
            Il a peut-être été créé quand même&nbsp;: attendez une minute, puis rechargez la page. S'il n'y est toujours pas, mais qu'il est dans
            YouTube Studio, supprimez-le là-bas avant de réessayer.
          </>
        )}
      </>
    )
  })

  return (
    <form ref={form} className="admin-form admin-form-wide" aria-label="Créer le direct sur YouTube" onSubmit={submit} noValidate>
      <p>Le direct sera visible sur YouTube dès sa création. Sa pochette se choisit ensuite dans YouTube Studio.</p>
      {draft.withoutLinks.length > 0 && <WithoutLinks profiles={draft.withoutLinks} />}
      <Labeled label="Titre" error={shown('title')}>
        {/* It gets the focus as it shows, since « créer le direct », which had it, is gone. */}
        <input
          value={title}
          autoFocus
          aria-invalid={shown('title') ? true : undefined}
          onChange={(event) => setTitle(event.target.value)}
          onBlur={leave('title')}
        />
      </Labeled>
      <Labeled label="Description" error={shown('description')}>
        <textarea
          value={description}
          rows={14}
          aria-invalid={shown('description') ? true : undefined}
          onChange={(event) => setDescription(event.target.value)}
          onBlur={leave('description')}
        />
      </Labeled>
      <FormActions error={error} busy={busy} submitLabel="créer le direct" onCancel={onCancel} />
    </form>
  )
}

// That some of the performers, or the takeover's collective, have no links to put in the description, each linking to
// their page, in a new tab, so that the panel isn't left.
function WithoutLinks({ profiles }: { profiles: BroadcastDraft['withoutLinks'] }) {
  const profile = profiles.length === 1 ? 'son profil' : 'leur profil'
  // Residents can't change profiles (see "Roles" in docs/design/server/team.md).
  const add = useRole() === 'resident' ? `Demandez à l'équipe de les ajouter à ${profile}` : `Ajoutez-les à ${profile}`
  // By their places, since two of them can have the same name.
  const parts = namesFormat.formatToParts(profiles.map((_, i) => String(i)))
  return (
    <Warning>
      Aucun lien sur le site pour{' '}
      {parts.map(({ type, value }, i) => {
        if (type === 'literal') return <Fragment key={i}>{value}</Fragment>
        const { kind, id, name } = profiles[Number(value)]
        return (
          <a key={i} href={entryPath(kind, id)} target="_blank" rel="noreferrer">
            {name}
          </a>
        )
      })}
      . {add}, puis rouvrez ce formulaire.
    </Warning>
  )
}
