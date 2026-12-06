import { useId, useState } from 'react'
import type { Body } from '../../api/client'
import { loadedValue } from '../../api/use-api'
import type { Loaded } from '../../api/use-api'
import { BIO_MAX_LENGTH, CITY_MAX_LENGTH, EMAIL_MAX_LENGTH, NAME_MAX_LENGTH, PHONE_MAX_LENGTH, pickedPhotoError } from '../../artist-profile'
import type { Artist } from '../../artist-profile'
import { checkLine } from '../../checks'
import { checkCollectiveProfile } from '../../collective-profile'
import type { Collective, CollectiveProfile } from '../../collective-profile'
import { Combobox } from '../../combobox'
import { normalize } from '../../normalize'
import { Button } from './button'
import { artistOption, photoUrl, shownUrl } from './describe'
import { leaving, useCheckedForm } from './checked-form'
import { FieldError, FormActions, Labeled } from './fields'
import { useNotForResidents } from './logged-in'
import { OrderedList } from './ordered-list'
import { CountryField, LinksField, PhotoField } from './profile-fields'
import type { GroupProps, ImageChange, UnpickedProps } from './profile-fields'

// A form for a collective's profile, members and photo, to add a collective or change one. Like the artist form (see
// artist-form.tsx), each field is checked as the server checks it for team members (see `checkCollectiveProfile`), and
// says what's wrong as the admin forms do (see `useCheckedForm`), and the server's error is shown if it refuses the
// collective anyway.

// A member: an artist who exists, with their id, or a new one, whom the server creates with this name.
type Member = { id: string; name: string } | { name: string }
type FormProfile = Omit<CollectiveProfile, 'members'> & { members: Member[] }

const EMPTY: FormProfile = { name: '', members: [], country: 'CA', city: '', description: '', links: {}, email: '', phone: '' }

type Field = keyof CollectiveProfile | 'photo'

// The member with this name, however it's written (see normalize), if there's one.
function memberNamed(members: Member[], name: string): Member | undefined {
  return members.find((member) => normalize(member.name) === normalize(name))
}

// `members`, where those added by name that the collective now has, as it was `saved`, are its artists, by their id,
// and the others are as they are, e.g. those changed while it was saved.
function withSavedIds(members: Member[], saved: Member[]): Member[] {
  const ids = new Set(members.flatMap((member) => ('id' in member ? [member.id] : [])))
  const created = saved.filter((member) => 'id' in member && !ids.has(member.id))
  return members.map((member) => ('id' in member ? member : (memberNamed(created, member.name) ?? member)))
}

export type CollectiveFormProps = {
  // The collective to change, or nothing for a new one.
  collective?: Collective
  // Every artist, of whom members are picked, as they load, which the form doesn't wait for (see "Forms" in
  // docs/design/client/admin/layout.md): when they can't be loaded, only new ones can be added.
  artists: Loaded<Artist[]>
  submitLabel: string
  // Sends the profile, as `POST /api/admin/collectives` takes it, and what changes of the photo, which is never 'remove'
  // for a new collective, and returns the error, if it failed.
  onSubmit: (collective: Body<'post', '/api/admin/collectives'>['collective'], photo: ImageChange) => Promise<string | null>
  onCancel?: () => void
}

export function CollectiveForm({ collective: initial, artists, submitLabel, onSubmit, onCancel }: CollectiveFormProps) {
  const [profile, setProfile] = useState<FormProfile>(initial ?? EMPTY)
  const [photo, setPhoto] = useState<File | null>(null)
  // Whether to remove the collective's photo, which only happens once the form is sent.
  const [removePhoto, setRemovePhoto] = useState(false)
  const cantRemovePhoto = useNotForResidents('retirer une photo')
  // The name of a new artist being typed, before it's added.
  const [memberEntry, setMemberEntry] = useState('')
  // Once the collective is saved, e.g. when its photo then can't be, the artists it added by name exist: they're sent by
  // their id from then on, if it's sent again, rather than created twice.
  const [savedMembers, setSavedMembers] = useState(initial?.members)
  if (initial && initial.members !== savedMembers) {
    setSavedMembers(initial.members)
    setProfile((profile) => ({ ...profile, members: withSavedIds(profile.members, initial.members) }))
  }

  // A collective that has no artists, once they were deleted, can be saved without any, which leaves it as it is.
  const checked = checkCollectiveProfile(profile, { allowNone: initial?.members.length === 0 })
  const errors: Partial<Record<Field, string>> = { ...checked.errors }
  // Only the names added are sent. One that's left typed would be lost, so it has to be added (or cleared) first, unless
  // it's a member's already, which can't be added again.
  const unpinned = memberEntry.trim()
  if (unpinned) {
    errors.members = memberNamed(profile.members, unpinned)
      ? `« ${unpinned} » est déjà parmi les artistes du collectif : effacez ce nom.`
      : `« ${unpinned} » n'est pas ajouté : appuyer sur + pour l'ajouter.`
  }
  const photoProblem = pickedPhotoError(photo)
  if (photoProblem) errors.photo = photoProblem
  const empty = {
    name: !profile.name.trim(),
    // Something is in them while a name is typed, which is then what's wrong with them.
    members: profile.members.length === 0 && !unpinned,
    city: !profile.city.trim(),
    description: !profile.description.trim(),
    email: !profile.email?.trim(),
    phone: !profile.phone.trim(),
  }
  const { form, submit, busy, error, submitted, shown, leave, unpicked } = useCheckedForm(errors, empty, () =>
    // There's a profile, since there are no errors by then.
    onSubmit(checked.profile!, photo ?? (removePhoto ? 'remove' : null)),
  )
  const update = (changes: Partial<FormProfile>) => setProfile((profile) => ({ ...profile, ...changes }))

  // The props of the input of a field of the profile that's a single value.
  const input = (field: 'name' | 'city' | 'description' | 'email' | 'phone') => ({
    value: profile[field] ?? '',
    'aria-invalid': shown(field) ? true : undefined,
    onChange: (event: { target: { value: string } }) => update({ [field]: event.target.value }),
    onBlur: leave(field),
  })

  return (
    <form ref={form} className="admin-form admin-form-wide" onSubmit={submit} noValidate>
      <Labeled label="Nom du collectif" error={shown('name')}>
        <input {...input('name')} maxLength={NAME_MAX_LENGTH} required />
      </Labeled>

      <MembersField
        members={profile.members}
        artists={artists}
        onChange={(members) => update({ members })}
        entry={memberEntry}
        onEntryChange={setMemberEntry}
        error={shown('members')}
        onLeave={leave('members')}
        onUnpicked={unpicked('members')}
      />

      <CountryField
        country={profile.country}
        onChange={(country) => update({ country: country as FormProfile['country'] })}
        error={shown('country')}
        onLeave={leave('country')}
        onUnpicked={unpicked('country')}
      />

      <Labeled label="Ville" error={shown('city')}>
        <input {...input('city')} maxLength={CITY_MAX_LENGTH} />
      </Labeled>

      <Labeled label="Description" error={shown('description')}>
        <textarea {...input('description')} rows={8} maxLength={BIO_MAX_LENGTH} />
      </Labeled>

      <LinksField links={profile.links} onChange={(links) => update({ links })} showAll={submitted} onLeave={leave('links')} />

      <Labeled label="Adresse e-mail du contact" error={shown('email')}>
        <input type="email" {...input('email')} maxLength={EMAIL_MAX_LENGTH} />
      </Labeled>

      <Labeled label="Téléphone du contact" error={shown('phone')}>
        <input type="tel" {...input('phone')} maxLength={PHONE_MAX_LENGTH} />
      </Labeled>

      <PhotoField
        current={initial?.hasPhoto ? shownUrl(photoUrl('collectives', initial)) : null}
        removed={removePhoto}
        onRemove={() => setRemovePhoto(true)}
        photo={photo}
        onChange={(photo) => {
          setPhoto(photo)
          leave('photo')()
        }}
        error={shown('photo')}
        cantRemove={cantRemovePhoto}
      />

      <FormActions error={error} busy={busy} submitLabel={submitLabel} onCancel={onCancel} />
    </form>
  )
}

// The collective's artists, in order, each of whom can be moved up or down or removed, then the two ways of adding one:
// picking one of the other known artists, or typing the name of a new one (`entry`), then adding it with + or Enter, both
// once the artists are loaded. Only the names added are sent, so a name left typed is an error, which the form says, unless what's
// typed in the picker isn't picked, which is then the error. A name that's a member's already can't be added again.
function MembersField({
  members,
  artists: loadedArtists,
  onChange,
  entry,
  onEntryChange,
  error,
  onLeave,
  onUnpicked,
}: GroupProps<Member[]> &
  UnpickedProps & { members: Member[]; artists: Loaded<Artist[]>; entry: string; onEntryChange: (entry: string) => void }) {
  const artists = loadedValue(loadedArtists)
  const pickerId = useId()
  const entryId = useId()
  // Whether `error` is the picker's, for what's typed in it but not picked, rather than the name typed's.
  const [unpicked, setUnpicked] = useState(false)

  const memberIds = new Set(members.flatMap((member) => ('id' in member ? [member.id] : [])))
  const options = (artists ?? []).filter((artist) => !memberIds.has(artist.id)).map(artistOption)
  // A name left typed is what's wrong with the members, if anything is, or else that there are none.
  const pending = entry.trim() !== ''
  // A member with the name typed, or else an artist, who could be picked rather than having another one created.
  const member = pending ? memberNamed(members, entry) : undefined
  const namesake =
    pending && !member ? artists?.find((artist) => normalize(artist.name) === normalize(entry)) : undefined

  const pick = (id: string) => {
    const artist = artists?.find((artist) => artist.id === id)
    if (artist) onChange([...members, { id, name: artist.name }])
  }
  // Until the artists are loaded, since whether the name is one of theirs can't be told yet.
  const cantAdd = loadedArtists.kind === 'loading'
  const add = () => {
    if (cantAdd) return
    // The input's maxLength keeps the name short enough; a name with the NUL character, which the server refuses, is
    // dropped. One that's a member's already stays typed, and the field says why.
    const { value } = checkLine(entry, "Le nom d'un artiste du collectif", NAME_MAX_LENGTH, null)
    if (value && memberNamed(members, value)) return
    if (value) onChange([...members, { name: value }])
    onEntryChange('')
  }

  return (
    <fieldset className="admin-fields" onBlur={leaving(onLeave)}>
      <legend>Artistes du collectif</legend>
      <p className="admin-hint">Les genres du collectif sont ceux de ses artistes.</p>
      <OrderedList
        items={members}
        keyOf={keyOf}
        label={(member) => ('id' in member ? member.name : `${member.name} (nouveau)`)}
        name={(member) => member.name}
        onChange={onChange}
        nextFocus={artists ? pickerId : entryId}
      />
      <div className="admin-field">
        <label htmlFor={pickerId}>Ajouter un artiste connu</label>
        <Combobox
          id={pickerId}
          options={options}
          selected={null}
          onSelect={pick}
          placeholder={loadedArtists.kind === 'error' ? "les artistes n'ont pas pu être chargés" : 'choisir un artiste…'}
          disabled={!artists}
          unpickedError="Choisissez un artiste dans la liste."
          onUnpicked={(error) => {
            setUnpicked(error !== null)
            onUnpicked(error)
          }}
          invalid={!!error && !pending && !unpicked}
        />
      </div>
      <div className="admin-field">
        <label htmlFor={entryId}>Ajouter un nouvel artiste</label>
        <div className="admin-row">
          <input
            id={entryId}
            aria-invalid={error && pending && !unpicked ? true : undefined}
            value={entry}
            maxLength={NAME_MAX_LENGTH}
            onChange={(event) => onEntryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                // Adds the name rather than sending the form.
                event.preventDefault()
                add()
              }
            }}
          />
          <Button aria-label="ajouter ce nouvel artiste au collectif" busy={cantAdd} onClick={add}>
            +
          </Button>
        </div>
        {/* Until the field is left, after which the error says so. */}
        {member && (!error || unpicked) && <p className="admin-hint">«&nbsp;{member.name}&nbsp;» est déjà parmi les artistes du collectif.</p>}
        {namesake && (
          <p className="admin-hint">
            Un artiste s'appelle déjà «&nbsp;{namesake.name}&nbsp;»&nbsp;: le choisir parmi les artistes connus évite de créer un doublon.
          </p>
        )}
        <p className="admin-hint">Il est créé avec ce nom seulement, à l'enregistrement du collectif.</p>
      </div>
      <FieldError message={error} />
    </fieldset>
  )
}

// What tells members apart, e.g. as React's keys.
function keyOf(member: Member): string {
  return 'id' in member ? `id:${member.id}` : `name:${normalize(member.name)}`
}
