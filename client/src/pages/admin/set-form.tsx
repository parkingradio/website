import { useId, useLayoutEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { api } from '../../api/client'
import { loadedValue, mapLoaded, useApi } from '../../api/use-api'
import type { Loaded } from '../../api/use-api'
import type { Application } from '../../application-fields'
import type { Artist } from '../../artist-profile'
import type { Collective } from '../../collective-profile'
import { Combobox } from '../../combobox'
import type { ComboboxFilter } from '../../combobox'
import { matching } from '../../combobox-matching'
import { checkSet, minutesOf, performersApplications, pickedApplications, setApplicationLink, setFormValues } from '../../session-fields'
import type { Reference, Session, SessionStatus, SetFields, SetFormValues, StudioSet } from '../../session-fields'
import { ApplicationField } from './application-field'
import { changedFields, leaving, useCheckedForm } from './checked-form'
import { artistOption, performersGenres, setTitle } from './describe'
import { DurationField, FieldError, FormActions, Labeled, PerformanceTypesField } from './fields'
import { OrderedList } from './ordered-list'
import { ApplicationsFailure, ArtistsFailure, TakeoverFailure } from './profile-details'
import { GenresField } from './profile-fields'
import { SOUNDCLOUD, YOUTUBE, trackRecording, videoRecording } from './recording-choices'
import type { Recording } from './recording-choices'
import { RecordingField } from './recording-field'
import { failure } from './session-errors'
import type { GroupProps, UnpickedProps } from './profile-fields'

// A form for a set of a session, to add a set or change one. Like the artist form (see artist-form.tsx), each field is
// checked as the server checks it (see `checkSet`), and says what's wrong as the admin forms do (see
// `useCheckedForm`), and the server's error is shown if it refuses the set anyway.

// The collective of a takeover, whose artists its sets' forms offer first.
export type TakeoverCollective = Pick<Collective, 'name' | 'members'>

// The lists its fields pick from are given as they load, since the form doesn't wait for them (see "Forms" in
// docs/design/client/admin/layout.md): "Artistes" waits for all of them.
type SetFormProps = {
  // What the form starts with: a set's, to change it, or what a new one starts with.
  initial: SetFormValues
  // The artists the performers are picked from, and whose genres the set takes: when they can't be loaded, the set's
  // performers stay as they are, and its genres as they are when the performers change.
  artists: Loaded<Artist[]>
  // The applications the set's are picked from: when they can't be loaded, the set's stay as they are, but for those of
  // the performers who are taken out.
  applications: Loaded<Application[]>
  // The collective of the set's session, for a takeover, or null when it isn't one: when it can't be loaded, the artists
  // are offered as in other sets.
  takeover: Loaded<TakeoverCollective> | null
  // Parking Radio's tracks on SoundCloud and the YouTube channel's videos, which its track and its video are picked
  // from, or given by their links.
  tracks: Loaded<Recording[]>
  videos: Loaded<Recording[]>
  // The set's id, which a set listed in a new session's form doesn't have yet, and the session whose page the form is on,
  // if it's one, whose sets it names without their session (see "Names" in docs/design/client/admin/sessions.md).
  setId: string | null
  here: string | null
  // The set's status, which a new one has as planned.
  status?: SessionStatus
  submitLabel: string
  // Sends the set's fields, which `form` has, and returns the error, if it failed.
  onSubmit: (fields: SetFields, form: SetFormValues) => Promise<ReactNode | null>
  onCancel: () => void
}

export function SetForm({
  initial,
  artists: loadedArtists,
  applications: loadedApplications,
  takeover: loadedTakeover,
  tracks,
  videos,
  setId,
  here,
  status = 'planned',
  submitLabel,
  onSubmit,
  onCancel,
}: SetFormProps) {
  const artists = loadedValue(loadedArtists)
  const applications = loadedValue(loadedApplications)
  const takeover = loadedTakeover && loadedValue(loadedTakeover)
  const loading = loadedArtists.kind === 'loading' || loadedApplications.kind === 'loading' || loadedTakeover?.kind === 'loading'
  const [form, setForm] = useState(initial)
  const update = (changes: Partial<SetFormValues>) => setForm((form) => ({ ...form, ...changes }))
  const checked = checkSet(form)
  const errors = checked.errors ?? {}
  // There are fields, since there are no errors by then.
  const empty = {
    performers: form.performers.length === 0,
    duration: minutesOf(form.duration) === null,
    otherPerformanceType: !form.otherPerformanceType.trim(),
    soundcloudTrack: !form.soundcloudTrack.trim(),
    youtubeVideo: !form.youtubeVideo.trim(),
    videoOffset: !form.videoOffset.trim(),
  }
  // Each performer's "Candidature" is a field of its own, e.g. for what's typed in it but not picked.
  const { form: formRef, submit, busy, error, shown, leave, unpicked } = useCheckedForm<keyof SetFormValues | ApplicationFieldName>(errors, empty, () =>
    onSubmit(checked.fields!, form),
  )

  const recording = (field: 'soundcloudTrack' | 'youtubeVideo') => ({
    value: form[field],
    own: initial[field],
    setId,
    here,
    onChange: (link: string) => update({ [field]: link }),
    error: shown(field),
    onLeave: leave(field),
    onUnpicked: unpicked(field),
  })

  return (
    <form ref={formRef} className="admin-form admin-form-wide" onSubmit={submit} noValidate>
      <PerformersField
        performers={form.performers}
        artists={artists}
        takeover={takeover}
        loading={loading}
        onChange={(performers) => {
          // Its genres become its performers' as they change in any way, unless their genres aren't known, and each
          // performer who's added is given their application, while those taken out take theirs with them.
          const genres = artists ? performersGenres(performers, artists) : form.genres
          update({ performers, genres, applications: pickedApplications(form.applications, form.performers, performers, applications, status === 'planned') })
        }}
        applicationOf={(performer) => {
          const candidates = performersApplications(applications, [performer])
          // Nothing once it's known that they have none (see "Applications" in docs/design/client/admin/sessions.md).
          if (applications && candidates.length === 0) return null
          const field: ApplicationFieldName = `application-${performer.id}`
          return (
            <ApplicationField
              candidates={candidates}
              applications={loadedApplications}
              own={performersApplications(initial.applications, [performer])[0] ?? null}
              selected={performersApplications(form.applications, [performer])[0] ?? null}
              linkOf={setApplicationLink}
              cancelled={status === 'cancelled'}
              owner={performer.name}
              onChange={(application) =>
                update({ applications: [...form.applications.filter(({ artistId }) => artistId !== performer.id), ...(application ? [application] : [])] })
              }
              error={shown(field)}
              onLeave={leave(field)}
              onUnpicked={unpicked(field)}
            />
          )
        }}
        error={shown('performers')}
        onLeave={leave('performers')}
        onUnpicked={unpicked('performers')}
      />

      <div onBlur={leaving(leave('duration'))}>
        <DurationField label="Durée" value={form.duration} onChange={(duration) => update({ duration })} error={shown('duration')} />
      </div>

      <PerformanceTypesField
        performanceTypes={form.performanceTypes}
        otherPerformanceType={form.otherPerformanceType}
        onChange={(performanceTypes) => update({ performanceTypes })}
        onOtherChange={(otherPerformanceType) => update({ otherPerformanceType })}
        error={shown('otherPerformanceType')}
        onLeave={leave('otherPerformanceType')}
      />

      <GenresField genres={form.genres} onChange={(genres) => update({ genres })} error={shown('genres')} onLeave={leave('genres')} foldable />

      <RecordingField kind={SOUNDCLOUD} recordings={tracks} {...recording('soundcloudTrack')} />

      <RecordingField kind={YOUTUBE} recordings={videos} {...recording('youtubeVideo')} />

      <Labeled label="Décalage de la vidéo" error={shown('videoOffset')}>
        <input
          value={form.videoOffset}
          aria-invalid={shown('videoOffset') ? true : undefined}
          onChange={(event) => update({ videoOffset: event.target.value })}
          onBlur={leave('videoOffset')}
          inputMode="decimal"
          placeholder="0"
        />
      </Labeled>
      <p className="admin-hint">Où la piste commence dans la vidéo, en secondes&nbsp;: négatif quand la vidéo commence après la piste.</p>

      <FormActions error={error} busy={busy} submitLabel={submitLabel} onCancel={onCancel} />
    </form>
  )
}

// The field of a performer's "Candidature", by their id.
type ApplicationFieldName = `application-${string}`

// What a set's form starts with, or what it starts with given the artists and the applications, which it then waits
// for, or null to show nothing.
export type InitialSet = SetFormValues | ((loaded: { artists: Artist[] | null; applications: Application[] | null }) => SetFormValues | null)

// A set's form, under the heading `title`, and what `children` say of the set, with every artist and application to
// pick from, and Parking Radio's tracks and videos, loaded each time it opens, so that they're current, and its
// session's `takeover` collective, if it's a takeover, which it doesn't wait for (see "Forms" in
// docs/design/client/admin/layout.md), unless it starts from the artists and the applications. When they can't be
// loaded, it says so. With `reveal`, it's brought into view once it shows, its heading focused.
export function SetFormWithChoices({
  title,
  children,
  initial,
  takeover,
  reveal = false,
  ...props
}: Omit<SetFormProps, 'artists' | 'applications' | 'initial' | 'tracks' | 'videos'> & {
  title: string
  children?: ReactNode
  initial: InitialSet
  reveal?: boolean
}) {
  const artists = mapLoaded(useApi('/api/admin/artists'), (value) => value.artists)
  const applications = mapLoaded(useApi('/api/admin/applications'), (value) => value.applications)
  // Kept between renders, since their fields search them.
  const loadedTracks = useApi('/api/admin/radio/soundcloud-tracks')
  const tracks = useMemo(() => mapLoaded(loadedTracks, (value) => value.tracks.map(trackRecording)), [loadedTracks])
  const loadedVideos = useApi('/api/admin/video/youtube-videos')
  const videos = useMemo(() => mapLoaded(loadedVideos, (value) => value.videos.map(videoRecording)), [loadedVideos])
  const headingId = useId()
  const values =
    typeof initial !== 'function'
      ? initial
      : artists.kind === 'loading' || applications.kind === 'loading'
        ? null
        : initial({ artists: loadedValue(artists), applications: loadedValue(applications) })
  const shown = reveal && values !== null
  // Before the form is painted, so that it's never seen elsewhere.
  useLayoutEffect(() => {
    if (!shown) return
    const heading = document.getElementById(headingId)
    heading?.focus({ preventScroll: true })
    heading?.scrollIntoView?.({ block: 'start' })
  }, [shown, headingId])
  if (values === null) return null

  return (
    <section aria-labelledby={headingId}>
      <h3 id={headingId} tabIndex={reveal ? -1 : undefined}>
        {title}
      </h3>
      {children}
      {artists.kind === 'error' && <ArtistsFailure message={artists.message} />}
      {applications.kind === 'error' && <ApplicationsFailure message={applications.message} />}
      {takeover?.kind === 'error' && <TakeoverFailure message={takeover.message} />}
      <SetForm {...props} initial={values} artists={artists} applications={applications} takeover={takeover} tracks={tracks} videos={videos} />
    </section>
  )
}

// The set's artists, in order, each with what `applicationOf` shows of their application on their line, each of whom
// can be moved up or down or removed, then the field that picks another one among the other known artists: for a
// takeover, its collective's first, in its order, marked with its name, which stay first among those that what's typed
// finds. None of it can be used while what it needs is `loading`.
function PerformersField({
  performers,
  artists,
  takeover,
  loading,
  applicationOf,
  onChange,
  error,
  onLeave,
  onUnpicked,
}: GroupProps<Reference[]> &
  UnpickedProps & {
    performers: Reference[]
    artists: Artist[] | null
    takeover: TakeoverCollective | null
    loading: boolean
    applicationOf: (performer: Reference) => ReactNode
  }) {
  const pickerId = useId()
  const byId = new Map((artists ?? []).map((artist) => [artist.id, artist]))
  // Those of its artists who are among the known artists, e.g. not those deleted since the collective was loaded.
  const members = (takeover?.members ?? []).flatMap((member) => byId.get(member.id) ?? [])
  const memberIds = new Set(members.map((member) => member.id))
  const performerIds = new Set(performers.map((performer) => performer.id))
  const options = [...members, ...(artists ?? []).filter((artist) => !memberIds.has(artist.id))]
    .filter((artist) => !performerIds.has(artist.id))
    .map((artist) => {
      const option = artistOption(artist)
      // What marks the collective's artists.
      return takeover && memberIds.has(artist.id) ? { ...option, detail: takeover.name } : option
    })
  const filter: ComboboxFilter = (options, query) => {
    const found = matching(options, query)
    return [...found.filter((option) => memberIds.has(option.key)), ...found.filter((option) => !memberIds.has(option.key))]
  }
  const pick = (id: string) => {
    const artist = artists?.find((artist) => artist.id === id)
    if (artist) onChange([...performers, { id, name: artist.name }])
  }
  return (
    <fieldset className="admin-fields set-performers" onBlur={leaving(onLeave)}>
      <legend>Artistes</legend>
      <OrderedList
        items={performers}
        keyOf={(performer) => performer.id}
        label={(performer) => performer.name}
        text={(performer) => (
          <>
            {performer.name}
            {applicationOf(performer)}
          </>
        )}
        onChange={onChange}
        nextFocus={pickerId}
        busy={loading}
      />
      <div className="admin-field">
        <label htmlFor={pickerId}>Ajouter un artiste</label>
        <Combobox
          id={pickerId}
          options={options}
          selected={null}
          onSelect={pick}
          filter={filter}
          placeholder={artists || loading ? 'choisir un artiste…' : "les artistes n'ont pas pu être chargés"}
          disabled={!artists || loading}
          unpickedError="Choisissez un artiste dans la liste."
          onUnpicked={onUnpicked}
          invalid={!!error}
        />
      </div>
      <FieldError message={error} />
    </fieldset>
  )
}

// What `children` render with a takeover's collective, whose artists its sets' forms offer first, loaded each time it
// shows.
export function WithTakeover({ id, children }: { id: string; children: (takeover: Loaded<TakeoverCollective>) => ReactNode }) {
  const loaded = useApi('/api/admin/collectives/{id}', { params: { path: { id } } })
  return children(mapLoaded(loaded, (value) => value.collective))
}

// The form of `set`, whose session is the takeover of the collective whose id is `takeoverId`, if it's one, under the
// heading of its name, with what `children` say of the set, which saves what was changed in it (see `changedFields`). Once
// it's saved, the session as the server then has it, with the set, goes to `onSaved`, or null when nothing was changed,
// which only closes the form. It's on the page of the session whose id is `here`, if it's one (see `SetForm`).
export function SetEditForm({
  set,
  takeoverId,
  here,
  children,
  onCancel,
  onSaved,
}: {
  set: StudioSet
  takeoverId: string | null
  here: string | null
  children?: ReactNode
  onCancel: () => void
  onSaved: (session: Session | null) => void
}) {
  // The set as it was when its form opened, when this mounted, which the form starts from, and compares with.
  const [opened] = useState(() => setFormValues(set))
  const form = (takeover: Loaded<TakeoverCollective> | null) => (
    <SetFormWithChoices
      title={setTitle(set)}
      initial={opened}
      takeover={takeover}
      setId={set.id}
      here={here}
      status={set.status}
      submitLabel="enregistrer"
      onCancel={onCancel}
      onSubmit={async (fields) => {
        const changes = changedFields(fields, checkSet(opened).fields)
        if (!changes) {
          onSaved(null)
          return null
        }
        const result = await api.PATCH('/api/admin/sets/{id}', { params: { path: { id: set.id } }, body: changes })
        if (!result.ok) return failure("Le set n'a pas pu être enregistré", result, here)
        onSaved(result.session)
        return null
      }}
    >
      {children}
    </SetFormWithChoices>
  )
  return takeoverId ? <WithTakeover id={takeoverId}>{form}</WithTakeover> : form(null)
}
