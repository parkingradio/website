import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Body, Schema } from '../../api/client'
import { useApi } from '../../api/use-api'
import { checkLine, checkText } from '../../checks'
import type { Checked, FieldErrors } from '../../checks'
import { quebecDateTime, quebecDayAndTime, quebecInstant } from '../../quebec-time'
import { SKIPPED, checkStartDayAndTime } from '../../session-fields'
import type { SetWithSession, StartFields, StudioSet } from '../../session-fields'
import { Button } from './button'
import { leaving, useCheckedForm } from './checked-form'
import { MISSING, enumerate } from './describe'
import { ErrorMessage } from './error-message'
import { DayAndTime, FormActions, Labeled } from './fields'
import { useRole } from './logged-in'
import { failure } from './session-errors'
import { useFocusBack } from './use-form-opened-by'
import { Warning } from './warning'

// "YouTube", among a set's details, on its page: its video, or, while it has none, the live created for it on YouTube, or
// what creates one (see "Creating its live on YouTube" in docs/design/client/admin/sets.md).

const TITLE_MAX_LENGTH = 100
const DESCRIPTION_MAX_LENGTH = 5000

type BroadcastDraft = Schema<'BroadcastDraft'>
export type BroadcastFields = Body<'post', '/api/admin/sets/{id}/youtube-broadcast'>
// Why a live couldn't be created, as the server answers it, or without a `status` when it didn't, and with the live that it
// says it created, but couldn't save on the set, if any.
export type CreationFailure = Parameters<typeof failure>[1] & { status?: number; youtubeBroadcast?: { id: string; url: string } }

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
  onCreate,
  onDelete,
  error,
  busy,
  notTheirs,
}: {
  set: SetWithSession
  // Whether the panel that creates its live is open.
  open: boolean
  onOpen: () => void
  onClose: () => void
  onCreate: PanelProps['onCreate']
  // Deletes the live with this id, on YouTube too.
  onDelete: (id: string) => void
  // Why its live couldn't be created, once the panel is closed, or deleted.
  error: ReactNode
  // Whether the set is being changed, and why the team member can't change it, if they can't.
  busy: boolean
  notTheirs: string | null
}) {
  const { button, close } = useFocusBack(open, onClose)
  const { youtubeVideo: video, youtubeBroadcast: live } = set
  // The live's link gets the focus once it's created, its video's once it has become the set's video, though its id stays
  // the same, and « créer le direct » once it's deleted, since what had the focus is gone. In a layout effect, like
  // `useFocusBack`.
  const link = useRef<HTMLAnchorElement>(null)
  const shown = `${video?.id} ${live?.id}`
  const before = useRef(shown)
  useLayoutEffect(() => {
    if (before.current === shown) return
    before.current = shown
    ;(link.current ?? button.current)?.focus()
  }, [shown, button])

  if (video || live) {
    return (
      <>
        {video && (
          <a ref={live ? undefined : link} href={video.url} target="_blank" rel="noreferrer">
            {video.url}
          </a>
        )}
        {live && (
          <>
            {/* Beside a video, which only an older version of the server can have given the set, nothing's said of the live. */}
            {video && <br />}
            <a ref={link} href={live.url} target="_blank" rel="noreferrer">
              {live.url}
            </a>{' '}
            <Button unavailable={notTheirs} busy={busy} onClick={() => onDelete(live.id)}>
              supprimer le direct
            </Button>
            {!video && <BroadcastState status={set.status} />}
          </>
        )}
        <ErrorMessage error={error} />
      </>
    )
  }
  return (
    <>
      {MISSING}{' '}
      {open ? (
        <BroadcastPanel set={set} onCancel={close} onCreate={onCreate} />
      ) : (
        <Button ref={button} unavailable={notTheirs ?? whyNotCreated(set)} onClick={onOpen}>
          créer le direct
        </Button>
      )}
    </>
  )
}

// What to do with a live that the site hasn't seen start, for a set with `status`: once it's played, the site may only
// have been unable to read YouTube meanwhile. One that's cancelled was while its live was
// being created, since it can't be once it has one.
function BroadcastState({ status }: { status: StudioSet['status'] }) {
  if (status === 'planned') {
    return (
      <p>
        Pas encore commencé. Dans OBS, choisissez-le sous «&nbsp;Select Existing Broadcast&nbsp;». Il commencera dès que le stream sera lancé, et deviendra alors la vidéo du set.
      </p>
    )
  }
  return (
    <Warning>
      {status === 'done'
        ? "Le site n'a pas vu ce direct commencer. Vérifiez dans YouTube Studio s'il a eu lieu\u00a0: si oui, choisissez sa vidéo avec «\u00a0modifier\u00a0», sinon, supprimez-le."
        : 'Le set est annulé, mais son direct est encore prévu sur YouTube\u00a0: supprimez-le.'}
    </Warning>
  )
}

type PanelProps = {
  set: SetWithSession
  onCancel: () => void
  // Creates the live, and returns why it couldn't be, if it couldn't.
  onCreate: (fields: BroadcastFields) => Promise<ReactNode | null>
}

// The panel that creates the live of `set`, once what the server suggests is loaded.
function BroadcastPanel({ set, onCancel, onCreate }: PanelProps) {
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
  return <BroadcastForm draft={draft.value} onCancel={onCancel} onCreate={onCreate} />
}

// `checked`, a text, also checked for what YouTube refuses, as the server does.
function forYouTube(checked: Checked<string>): Checked<string> {
  return checked.value && /[<>]/.test(checked.value) ? { error: "YouTube n'accepte ni «\u00a0<\u00a0» ni «\u00a0>\u00a0»." } : checked
}

// What the server is sent of the start that's typed, or what's wrong with it. Left as the form opened with it, it's the one
// that the server suggested, `suggested`, even when the clocks show that time twice.
function checkStart({ day, time }: { day: string; time: string }, suggested: string): { value: string; errors?: undefined } | { value?: undefined; errors: FieldErrors<StartFields> } {
  const opened = quebecDayAndTime(new Date(suggested))
  if (day === opened.day && time === opened.time) return { value: suggested }
  const errors = checkStartDayAndTime({ day, start: time })
  if (Object.keys(errors).length > 0) return { errors }
  const start = quebecInstant(day, time)
  return start ? { value: quebecDateTime(start) } : { errors: { start: SKIPPED } }
}

function BroadcastForm({ draft, onCancel, onCreate }: Omit<PanelProps, 'set'> & { draft: BroadcastDraft }) {
  const [title, setTitle] = useState(draft.title)
  const [start, setStart] = useState(() => quebecDayAndTime(new Date(draft.start)))
  const [description, setDescription] = useState(draft.description)
  const [settings, setSettings] = useState<BroadcastSettings>({ latency: draft.latency, dvr: draft.dvr })
  const checkedTitle = forYouTube(checkLine(title, 'Le titre', TITLE_MAX_LENGTH, 'Indiquez un titre.'))
  const checkedStart = checkStart(start, draft.start)
  const checkedDescription = forYouTube(checkText(description, 'La description', DESCRIPTION_MAX_LENGTH, null))
  const errors = {
    ...(checkedTitle.error && { title: checkedTitle.error }),
    ...checkedStart.errors,
    ...(checkedDescription.error && { description: checkedDescription.error }),
  }
  const empty = { title: !title.trim(), day: !start.day, start: !start.time, description: !description.trim() }
  const startHintId = useId()

  const { form, submit, busy, error, shown, leave } = useCheckedForm<'title' | 'day' | 'start' | 'description'>(errors, empty, () =>
    // There are values, since there are no errors by then.
    onCreate({ title: checkedTitle.value!, description: checkedDescription.value!, start: checkedStart.value!, ...settings }),
  )

  return (
    <form ref={form} className="admin-form admin-form-wide" aria-label="Créer le direct sur YouTube" onSubmit={submit} noValidate>
      <p>Le direct sera visible sur YouTube dès sa création. Sa pochette se choisit ensuite dans YouTube Studio.</p>
      {draft.withoutLinks.length > 0 && <WithoutLinks names={draft.withoutLinks} />}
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
      <fieldset className="admin-fields" aria-describedby={startHintId} onBlur={leaving(leave('day', 'start'))}>
        <legend>Début prévu</legend>
        <DayAndTime
          day={start.day}
          time={start.time}
          onDay={(day) => setStart((start) => ({ ...start, day }))}
          onTime={(time) => setStart((start) => ({ ...start, time }))}
          dayError={shown('day')}
          timeError={shown('start')}
        />
        <p id={startHintId} className="admin-hint">
          C'est l'heure annoncée sur YouTube. Le direct commencera dès que le stream sera lancé.
        </p>
      </fieldset>
      <Labeled label="Description" error={shown('description')}>
        <textarea
          value={description}
          rows={14}
          aria-invalid={shown('description') ? true : undefined}
          onChange={(event) => setDescription(event.target.value)}
          onBlur={leave('description')}
        />
      </Labeled>
      <SettingsField settings={settings} onChange={setSettings} />
      <FormActions error={error} busy={busy} submitLabel="créer le direct" onCancel={onCancel} />
    </form>
  )
}

// What's chosen of a live's settings, and what they're called, as YouTube calls them.
type BroadcastSettings = Pick<BroadcastFields, 'latency' | 'dvr'>
const LATENCY_LABELS: Record<BroadcastSettings['latency'], string> = { normal: 'normale', low: 'faible', ultraLow: 'ultra-faible' }
const LATENCIES = Object.keys(LATENCY_LABELS) as BroadcastSettings['latency'][]

// The live's settings, folded like a set's genres (see `GenresField` in profile-fields.tsx), since they're rarely changed.
// Unfolding them gives the focus to the latency that's picked.
function SettingsField({ settings, onChange }: { settings: BroadcastSettings; onChange: (settings: BroadcastSettings) => void }) {
  const [folded, setFolded] = useState(true)
  const latencyId = useId()
  const hintId = useId()
  return (
    <fieldset className="admin-fields">
      <legend>Réglages</legend>
      {folded ? (
        <p className="admin-folded">
          Latence {LATENCY_LABELS[settings.latency]}, DVR {settings.dvr ? 'activé' : 'désactivé'}{' '}
          <button type="button" aria-label="modifier les réglages" onClick={() => setFolded(false)}>
            modifier
          </button>
        </p>
      ) : (
        <>
          <div className="admin-field">
            <span id={latencyId}>Latence</span>
            <div className="admin-choices" role="radiogroup" aria-labelledby={latencyId} aria-describedby={hintId}>
              {LATENCIES.map((latency) => (
                <label key={latency}>
                  <input
                    type="radio"
                    name={latencyId}
                    checked={latency === settings.latency}
                    autoFocus={latency === settings.latency}
                    onChange={() => onChange({ ...settings, latency })}
                  />
                  {LATENCY_LABELS[latency]}
                </label>
              ))}
            </div>
          </div>
          <p id={hintId} className="admin-hint">
            Une latence plus faible réduit le délai, mais le direct risque plus de s'interrompre chez ceux qui le regardent.
          </p>
          <div className="admin-choices">
            <label>
              <input type="checkbox" checked={settings.dvr} onChange={(event) => onChange({ ...settings, dvr: event.target.checked })} />
              Retour en arrière pendant le direct (DVR)
            </label>
          </div>
        </>
      )}
    </fieldset>
  )
}

// Why the live couldn't be created, and what to do when there can be one on YouTube all the same.
export function NotCreated({ result }: { result: CreationFailure }) {
  const { status, youtubeBroadcast } = result
  if (youtubeBroadcast) {
    return (
      <>
        Le direct a été créé sur YouTube, mais n'a pas pu être enregistré dans le set&nbsp;:{' '}
        <a href={youtubeBroadcast.url} target="_blank" rel="noreferrer">
          {youtubeBroadcast.url}
        </a>
        <br />
        S'il n'est pas dans le set une fois la page rechargée, supprimez-le dans YouTube Studio.
      </>
    )
  }
  return (
    <>
      {failure("Le direct n'a pas pu être créé", result)}
      {/* With a 5xx, or no answer. */}
      {(status === undefined || status >= 500) && (
        <>
          <br />
          Il a peut-être été créé quand même&nbsp;: attendez une minute, puis rechargez la page. S'il n'y est toujours pas, mais qu'il est dans
          YouTube Studio, supprimez-le là-bas avant de réessayer.
        </>
      )}
    </>
  )
}

// That some of the performers, or the takeover's collective, `names`, have no links to put in the description.
function WithoutLinks({ names }: { names: string[] }) {
  const profile = names.length === 1 ? 'son profil' : 'leur profil'
  // Residents can't change profiles (see "Roles" in docs/design/server/team.md).
  const add = useRole() === 'resident' ? `Demandez à l'équipe de les ajouter à ${profile}` : `Ajoutez-les à ${profile}`
  return (
    <Warning>
      Aucun lien sur le site pour {enumerate(names)}. {add}, puis rouvrez ce formulaire.
    </Warning>
  )
}
