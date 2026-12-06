import { useState } from 'react'
import type { Body } from '../../api/client'
import {
  BIO_MAX_LENGTH,
  CITY_MAX_LENGTH,
  EMAIL_MAX_LENGTH,
  NAME_MAX_LENGTH,
  PHONE_MAX_LENGTH,
  checkProfile,
  pickedPhotoError,
} from '../../artist-profile'
import type { Artist, Profile } from '../../artist-profile'
import { photoUrl, shownUrl } from './describe'
import { useCheckedForm } from './checked-form'
import { FormActions, Labeled } from './fields'
import { useNotForResidents } from './logged-in'
import { CountryField, GenresField, LinksField, PhotoField } from './profile-fields'
import type { ImageChange } from './profile-fields'

// A form for an artist's profile and photo, to add an artist or change one. Each field is checked as the server checks it
// for team members (see `checkProfile`), and says what's wrong as the admin forms do (see `useCheckedForm`). The
// server's error is shown if it refuses the artist anyway, e.g. for an email address another artist has. Collectives
// have their own form (see collective-form.tsx).

const EMPTY: Profile = {
  name: '',
  country: 'CA',
  city: '',
  genres: [],
  bio: '',
  links: {},
  email: '',
  phone: '',
}

type Field = keyof Profile | 'photo'

type ArtistFormProps = {
  // The artist to change, or nothing for a new one.
  artist?: Artist
  submitLabel: string
  // Sends the profile, as `POST /api/admin/artists` takes it, and what changes of the photo, which is never 'remove' for
  // a new artist, and returns the error, if it failed.
  onSubmit: (artist: Body<'post', '/api/admin/artists'>['artist'], photo: ImageChange) => Promise<string | null>
  onCancel?: () => void
}

export function ArtistForm({ artist: initial, submitLabel, onSubmit, onCancel }: ArtistFormProps) {
  const [profile, setProfile] = useState<Profile>(initial ?? EMPTY)
  const [photo, setPhoto] = useState<File | null>(null)
  // Whether to remove the artist's photo, which only happens once the form is sent.
  const [removePhoto, setRemovePhoto] = useState(false)
  const cantRemovePhoto = useNotForResidents('retirer une photo')

  // Team members can leave out more than artists can, e.g. for artists who applied through the original Google Form.
  const checked = checkProfile(profile, { lenient: true })
  const errors: Partial<Record<Field, string>> = { ...checked.errors }
  // The artist keeps their photo, if they have one, unless another one is chosen or it's removed.
  const photoProblem = pickedPhotoError(photo)
  if (photoProblem) errors.photo = photoProblem
  const empty = {
    name: !profile.name.trim(),
    city: !profile.city.trim(),
    bio: !profile.bio.trim(),
    email: !profile.email?.trim(),
    phone: !profile.phone.trim(),
  }
  const { form, submit, busy, error, submitted, shown, leave, unpicked } = useCheckedForm(errors, empty, () => {
    // What's saved of the profile, which there is, since there are no errors by then.
    return onSubmit(checked.profile!, photo ?? (removePhoto ? 'remove' : null))
  })
  const update = (changes: Partial<Profile>) => setProfile((profile) => ({ ...profile, ...changes }))

  // The props of the input of a field of the profile that's a single value.
  const input = (field: 'name' | 'city' | 'bio' | 'email' | 'phone') => ({
    value: profile[field] ?? '',
    'aria-invalid': shown(field) ? true : undefined,
    onChange: (event: { target: { value: string } }) => update({ [field]: event.target.value }),
    onBlur: leave(field),
  })

  return (
    <form ref={form} className="admin-form admin-form-wide" onSubmit={submit} noValidate>
      <Labeled label="Nom d'artiste" error={shown('name')}>
        <input {...input('name')} maxLength={NAME_MAX_LENGTH} required />
      </Labeled>

      <CountryField
        country={profile.country}
        onChange={(country) => update({ country: country as Profile['country'] })}
        error={shown('country')}
        onLeave={leave('country')}
        onUnpicked={unpicked('country')}
      />

      <Labeled label="Ville" error={shown('city')}>
        <input {...input('city')} maxLength={CITY_MAX_LENGTH} />
      </Labeled>

      <GenresField genres={profile.genres} onChange={(genres) => update({ genres })} error={shown('genres')} onLeave={leave('genres')} />

      <Labeled label="Bio" error={shown('bio')}>
        <textarea {...input('bio')} rows={8} maxLength={BIO_MAX_LENGTH} />
      </Labeled>

      <LinksField
        links={profile.links}
        onChange={(links) => update({ links })}
        showAll={submitted}
        onLeave={leave('links')}
      />

      <Labeled label="Adresse e-mail" error={shown('email')}>
        <input type="email" {...input('email')} maxLength={EMAIL_MAX_LENGTH} />
      </Labeled>

      <Labeled label="Téléphone" error={shown('phone')}>
        <input type="tel" {...input('phone')} maxLength={PHONE_MAX_LENGTH} />
      </Labeled>

      <PhotoField
        current={initial?.hasPhoto ? shownUrl(photoUrl('artists', initial)) : null}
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
