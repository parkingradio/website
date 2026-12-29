import { Fragment, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { loadedValue, mapLoaded, useApi } from '../../api/use-api'
import type { Loaded } from '../../api/use-api'
import type { Application } from '../../application-fields'
import type { Artist } from '../../artist-profile'
import type { Collective } from '../../collective-profile'
import { Combobox } from '../../combobox'
import type { ComboboxFilter } from '../../combobox'
import { matching } from '../../combobox-matching'
import { checkSet, followedPerformance, minutesOf, performersApplications, pickedApplications, setApplicationLink } from '../../session-fields'
import type { Reference, SessionStatus, SetApplicationLink, SetFields, SetFormValues } from '../../session-fields'
import { ApplicationField } from './application-field'
import { leaving, useCheckedForm } from './checked-form'
import { artistOption, performersGenres } from './describe'
import { DurationField, FieldError, FormActions, Labeled, PerformanceTypesField } from './fields'
import { OrderedList } from './ordered-list'
import { ApplicationsFailure, ArtistsFailure, TakeoverFailure } from './profile-details'
import { GenresField } from './profile-fields'
import { SOUNDCLOUD, YOUTUBE, trackRecording, videoRecording } from './recording-choices'
import type { Recording, RecordingKind } from './recording-choices'
import { RecordingField } from './recording-field'
import type { GroupProps, UnpickedProps } from './profile-fields'
import { useTooltip } from './use-tooltip'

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
  // The set's id, which a new set doesn't have yet, and the session whose page the form is on, if it's one, whose sets
  // it names without their session (see "Names" in docs/design/client/admin/sessions.md).
  setId: string | null
  here?: string | null
  // The set's status, which a new one has as planned.
  status?: SessionStatus
  // Whether the set has a live created on YouTube that isn't its video yet, which limits the videos it can be given (see
  // "Rules" in docs/design/server/sessions.md).
  hasBroadcast?: boolean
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
  here = null,
  status = 'planned',
  hasBroadcast = false,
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
  // Its applications become `picked`, with `performers`, along with `changes`, which can change its "Prestation".
  const updateApplications = (picked: SetApplicationLink[], performers: Reference[], changes: Partial<SetFormValues> = {}) =>
    update({ ...changes, applications: picked, ...followedPerformance(form.applications, picked, performers, applications) })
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
    tracklist: !form.tracklist.trim(),
  }
  // Each performer's "Candidature" is a field of its own, e.g. for what's typed in it but not picked.
  const { form: formRef, submit, busy, error, shown, leave, unpicked } = useCheckedForm<keyof SetFormValues | ApplicationFieldName>(errors, empty, () =>
    onSubmit(checked.fields!, form),
  )

  // A field the set doesn't have as the form opens is folded behind a button, until it's clicked, which opens it.
  const [unfolded, setUnfolded] = useState<RecordingName[]>([])
  const folded = (field: RecordingName) => !initial[field] && !unfolded.includes(field)
  const recording = (field: RecordingName) => ({
    value: form[field],
    setId,
    here,
    onChange: (link: string) => update({ [field]: link }),
    error: shown(field),
    onLeave: leave(field),
    onUnpicked: unpicked(field),
    opened: unfolded.includes(field),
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
          updateApplications(pickedApplications(form.applications, form.performers, performers, applications, status === 'planned'), performers, { performers, genres })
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
                updateApplications([...form.applications.filter(({ artistId }) => artistId !== performer.id), ...(application ? [application] : [])], form.performers)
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
        legend="Prestation"
        performanceTypes={form.performanceTypes}
        otherPerformanceType={form.otherPerformanceType}
        onChange={(performanceTypes) => update({ performanceTypes })}
        onOtherChange={(otherPerformanceType) => update({ otherPerformanceType })}
        error={shown('otherPerformanceType')}
        onLeave={leave('otherPerformanceType')}
      />

      <GenresField genres={form.genres} onChange={(genres) => update({ genres })} error={shown('genres')} onLeave={leave('genres')} foldable />

      {!folded('soundcloudTrack') && <RecordingField kind={SOUNDCLOUD} recordings={tracks} {...recording('soundcloudTrack')} />}

      {(folded('soundcloudTrack') || folded('youtubeVideo')) && (
        <p className="admin-folded">
          {RECORDINGS.filter(([field]) => folded(field)).map(([field, kind], i) => (
            <Fragment key={field}>
              {i > 0 && ' '}
              <button type="button" aria-label={kind.unfold} onClick={() => setUnfolded((unfolded) => [...unfolded, field])}>
                + {kind.label}
              </button>
            </Fragment>
          ))}
        </p>
      )}

      {!folded('youtubeVideo') && (
        <RecordingField
          kind={YOUTUBE}
          recordings={videos}
          {...recording('youtubeVideo')}
          // Removing the video empties its offset, since a set without a video has none.
          onChange={(youtubeVideo) => update(youtubeVideo ? { youtubeVideo } : { youtubeVideo, videoOffset: '' })}
          beside={
            <VideoOffsetField
              value={form.videoOffset}
              onChange={(videoOffset) => update({ videoOffset })}
              unavailable={!form.youtubeVideo}
              invalid={!!shown('videoOffset')}
              onLeave={leave('videoOffset')}
            />
          }
          besideError={shown('videoOffset')}
        />
      )}

      {hasBroadcast && (
        <p className="admin-hint">
          Un direct est prévu sur YouTube&nbsp;: pour choisir {status === 'planned' ? 'une vidéo' : 'une autre vidéo que la sienne'}, supprimez-le d'abord.
        </p>
      )}

      <TracklistField tracklist={form.tracklist} onChange={(tracklist) => update({ tracklist })} error={shown('tracklist')} onLeave={leave('tracklist')} />

      <FormActions error={error} busy={busy} submitLabel={submitLabel} onCancel={onCancel} />
    </form>
  )
}

// The field of a performer's "Candidature", by their id.
type ApplicationFieldName = `application-${string}`

// The set's track and video, which can be folded behind their buttons.
type RecordingName = 'soundcloudTrack' | 'youtubeVideo'
const RECORDINGS: [RecordingName, RecordingKind][] = [
  ['soundcloudTrack', SOUNDCLOUD],
  ['youtubeVideo', YOUTUBE],
]

// Where the set's track starts in its video, in seconds, small, beside its video, with a tooltip that says what it is, or
// greyed out while there's no video, `unavailable`, saying so (see "Controls that can't be used" in
// docs/design/client/admin/layout.md). What's wrong with it is said under its row (see `RecordingField`).
function VideoOffsetField({
  value,
  onChange,
  unavailable,
  invalid,
  onLeave,
}: Omit<GroupProps<string>, 'error'> & { value: string; unavailable: boolean; invalid: boolean }) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const tooltip = useTooltip(unavailable ? VIDEO_FIRST : VIDEO_OFFSET_TIP, input)
  return (
    <div className="admin-field admin-video-offset">
      <label htmlFor={id}>décalage (s)</label>
      <span {...tooltip.anchor}>
        <input
          ref={input}
          id={id}
          aria-label="Décalage de la vidéo, en secondes"
          aria-describedby={tooltip.describedBy}
          aria-disabled={unavailable || undefined}
          readOnly={unavailable}
          value={value}
          aria-invalid={invalid || undefined}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onLeave}
          inputMode="decimal"
          placeholder="0"
        />
        {tooltip.element}
      </span>
    </div>
  )
}

const VIDEO_OFFSET_TIP = ['Où la piste commence dans la vidéo, en secondes.', 'Négatif quand la vidéo commence après la piste.']
const VIDEO_FIRST = ["Choisissez d'abord une vidéo."]

// The set's tracks, one per line. It has no maximum length, which would cut what's pasted without saying so.
function TracklistField({ tracklist, onChange, error, onLeave }: GroupProps<string> & { tracklist: string }) {
  const hintId = useId()
  return (
    <>
      <Labeled label="Tracklist" error={error}>
        <textarea
          value={tracklist}
          rows={8}
          aria-invalid={error ? true : undefined}
          aria-describedby={hintId}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onLeave}
        />
      </Labeled>
      <p id={hintId} className="admin-hint">
        Une piste par ligne.
      </p>
    </>
  )
}

// What a set's form starts with, or what it starts with given the artists and the applications, which it then waits
// for, or null to show nothing.
export type InitialSet = SetFormValues | ((loaded: { artists: Artist[] | null; applications: Application[] | null }) => SetFormValues | null)

// A set's form, under the heading `title`, with every artist and application to pick from, and Parking Radio's tracks
// and videos, loaded each time it opens, so that they're current, and its session's `takeover` collective, if it's a
// takeover, which it doesn't wait for (see "Forms" in docs/design/client/admin/layout.md), unless it starts from the
// artists and the applications. When they can't be loaded, it says so. With `reveal`, it's brought into view once it
// shows, its heading focused.
export function SetFormWithChoices({
  title,
  initial,
  takeover,
  reveal = false,
  ...props
}: Omit<SetFormProps, 'artists' | 'applications' | 'initial' | 'tracks' | 'videos'> & {
  title: string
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
