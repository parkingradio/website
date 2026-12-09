import { useEffect, useRef, useState } from 'react'
import type { FocusEvent, FormEvent, ReactNode } from 'react'
import { api, formData } from '../api/client'
import { DETAILS_MAX_LENGTH, OTHER_PERFORMANCE_TYPE_MAX_LENGTH, PERFORMANCE_TYPES, checkApplication, performanceTypeName } from '../application-fields'
import type { ApplicationFields, PerformanceTypeId } from '../application-fields'
import { checkApplicant } from '../applicant'
import type { ApplicantErrors, ApplicantKind } from '../applicant'
import { EMAIL_MAX_LENGTH, LINK_SITES, NAME_MAX_LENGTH, PHONE_MAX_LENGTH, parseLink, pickedPhotoError } from '../artist-profile'
import type { LinkSiteId } from '../artist-profile'
import { TIME_SLOTS } from '../time-slots'
import type { TimeSlotId } from '../time-slots'
import { MAX_MEMBERS, SLOT_HOURS, performanceTypesError, selectableDates } from './appliquer/choices'
import { DatePicker } from './appliquer/date-picker'
import { emptyMember } from './appliquer/members'
import type { Member, MemberErrors } from './appliquer/members'
import { MembersField } from './appliquer/members-field'
import { fieldId, shownErrors } from './appliquer/profile'
import type { Profile } from './appliquer/profile'
import { FieldError, IdentityFields, PlaceFields, PresentationFields } from './appliquer/profile-fields'
import { TURNSTILE_PENDING, useTurnstile } from '../use-turnstile'
import './appliquer.css'

// The "Appliquer" page: the form artists fill in to apply for a set, which sends their profile, or their collective's and
// each of its artists', and their application to `POST /api/applications`. It checks them as the server does (see
// `checkApplicant` and `checkApplication`), and sets a few limits of its own (see appliquer/choices.ts).

// What the ids of the fields of the profile of who applies start with, an artist's or a collective's, whose fields that
// both have keep their ids when switching between the two.
const PROFILE_ID_PREFIX = 'artiste-'

const KIND_OPTIONS: { kind: ApplicantKind; title: string; text: string }[] = [
  { kind: 'artist', title: 'Artiste', text: 'Vous jouez seul·e (ou en b2b) pendant une heure, dans une plage de notre programmation.' },
  { kind: 'collective', title: 'Collectif', text: "Vous prenez en main une plage entière avec votre line-up d'artistes." },
]

// The profile of who applies, an artist's or a collective's, whose `bio` is its description and whose genres aren't sent.
type Form = Profile & {
  kind: ApplicantKind | null
  // A collective's artists, each with their profile (an empty one to start with).
  members: Member[]
  performanceTypes: PerformanceTypeId[]
  // "Autre" is checked, with what the artist wrote next to it.
  otherChecked: boolean
  otherPerformanceType: string
  email: string
  phone: string
  dates: string[]
  timeSlots: TimeSlotId[]
  details: string
  // The terms of use and the privacy policy are accepted, which the form can't be sent without.
  acceptedTerms: boolean
}

const EMPTY: Form = {
  kind: null,
  name: '',
  members: [emptyMember(0)],
  country: null,
  city: '',
  genres: [],
  photo: null,
  bio: '',
  links: {},
  performanceTypes: [],
  otherChecked: false,
  otherPerformanceType: '',
  email: '',
  phone: '',
  dates: [],
  timeSlots: [],
  details: '',
  acceptedTerms: false,
}

type Field = keyof ApplicantErrors['errors'] | keyof ApplicationFields | 'photo' | 'acceptedTerms'

// Like the server's (see `POST /api/applications`).
const TERMS_NOT_ACCEPTED = "Vous devez accepter les conditions d'utilisation et la politique de confidentialité pour envoyer votre candidature."

// Who applies and the application, as they're sent, before they're checked.
function sent(form: Form) {
  const { kind, name, country, city, links, email, phone } = form
  const members = form.members.map(({ name, country, city, genres, bio, links }) => ({ name, country, city, genres, bio, links }))
  return {
    artist:
      kind === 'collective'
        ? { kind, name, country, city, description: form.bio, links, email, phone, members }
        : { kind, name, country, city, genres: form.genres, bio: form.bio, links, email, phone },
    application: {
      dates: form.dates,
      // Sent as the times they start and end.
      timeSlots: TIME_SLOTS.filter(({ id }) => form.timeSlots.includes(id)).map(({ start, end }) => ({ start, end })),
      performanceTypes: form.performanceTypes,
      otherPerformanceType: form.otherChecked ? form.otherPerformanceType : '',
      details: form.details,
    },
  }
}

// A link that's wrong says why next to it, so the links as a whole only say to fix them, rather than say it again.
function linksError(error: string, typed: Partial<Record<LinkSiteId, string>>): string {
  return LINK_SITES.some((site) => parseLink(site, typed[site.id] ?? '').error) ? 'Corrigez les liens en rouge.' : error
}

// Who applies and the application to send, as the server would save them, or what's missing or wrong, by field, and by
// field of each of a collective's artists: what the server would say, and what the form asks for on top of that, e.g. a
// "Pays" left with what's typed but not picked, of the applicant (null) or of an artist of the collective (their key),
// whose error `unpickedCountries` has. The server checks it all again. A collective's artists are checked even before
// the form is sent, for their tabs to say whether their profiles are complete.
function checked(form: Form, unpickedCountries: ReadonlyMap<number | null, string>) {
  const { artist, application } = sent(form)
  const applicant = checkApplicant(artist)
  const fields = checkApplication(application)
  const errors: Partial<Record<Field, string>> = { ...applicant.errors, ...fields.errors }
  // A collective's description is the form's `bio`.
  if (errors.description) {
    errors.bio = errors.description
    delete errors.description
  }
  if (errors.links) errors.links = linksError(errors.links, form.links)
  const unpickedCountry = unpickedCountries.get(null)
  if (unpickedCountry) errors.country = unpickedCountry
  const photo = pickedPhotoError(form.photo)
  if (photo) errors.photo = photo
  const performanceType = performanceTypesError(form.performanceTypes, form.otherChecked ? form.otherPerformanceType : null)
  if (performanceType) errors.performanceTypes ??= performanceType
  if (!form.acceptedTerms) errors.acceptedTerms = TERMS_NOT_ACCEPTED
  const memberErrors: MemberErrors[] =
    form.kind === 'collective'
      ? form.members.map((member, index) => {
          const memberErrors: MemberErrors = { ...applicant.memberErrors?.[index] }
          if (memberErrors.links) memberErrors.links = linksError(memberErrors.links, member.links)
          const unpickedCountry = unpickedCountries.get(member.key)
          if (unpickedCountry) memberErrors.country = unpickedCountry
          const photo = pickedPhotoError(member.photo)
          if (photo) memberErrors.photo = photo
          return memberErrors
        })
      : []
  const none = (fieldErrors: object) => Object.keys(fieldErrors).length === 0
  if (applicant.applicant && fields.application && none(errors) && memberErrors.every(none)) {
    return { errors, memberErrors, applicant: applicant.applicant, application: fields.application }
  }
  return { errors, memberErrors }
}

// The photos of a collective's artists, as they're sent: a part for each, in order, where an empty one is no photo.
function memberPhotos(form: Form): Blob[] | undefined {
  return form.kind === 'collective' ? form.members.map((member) => member.photo ?? new Blob()) : undefined
}

// `list` with `item` in it, or without it.
function toggled<T>(list: T[], item: T, included: boolean): T[] {
  return included ? [...list, item] : list.filter((other) => other !== item)
}

type Status = { state: 'editing' | 'sending' } | { state: 'failed'; error: string } | { state: 'sent'; email: string }

const SEND_FAILED = "La candidature n'a pas pu être envoyée. Réessayez dans un moment."

function Part({ number, title, note, children }: { number: string; title: string; note?: string; children: ReactNode }) {
  return (
    <section className="part">
      <div className="part-head">
        <span className="number">{number}</span>
        <h2>{title}</h2>
        {note && <p>{note}</p>}
      </div>
      <div className="fields">{children}</div>
    </section>
  )
}

export function Appliquer() {
  const [form, setForm] = useState<Form>(EMPTY)
  const [status, setStatus] = useState<Status>({ state: 'editing' })
  // Errors only show once the artist tries to send the form (a photo's right away, see `shownErrors`, a link's once it's
  // left, a contact field's once it's left with something in it, and those of a collective's artist once it was tried with
  // them), then update as fields are fixed.
  const [attempts, setAttempts] = useState(0)
  // The contact fields the artist has left with something in them, which say what's wrong with them from then on, but not
  // that they're missing until the form is sent. One left empty says nothing as it's typed in, until it's left again, so
  // that going through the form with the keyboard doesn't turn it red.
  const [left, setLeft] = useState<Set<'email' | 'phone'>>(new Set())
  const leave = (field: 'email' | 'phone') => (event: FocusEvent<HTMLInputElement>) => {
    if (event.target.value.trim()) setLeft((current) => new Set(current).add(field))
  }
  // The errors of the profiles whose "Pays" was left with what's typed but not picked, which say so right away: the
  // applicant's (null) or those of the collective's artists, by key. Changed from what it is when it changes, since a
  // field that goes away, e.g. with its artist, says so as it does.
  const [unpickedCountries, setUnpickedCountries] = useState<ReadonlyMap<number | null, string>>(new Map())
  const countryUnpicked = (key: number | null) => (error: string | null) =>
    setUnpickedCountries((current) => {
      const next = new Map(current)
      if (error === null) next.delete(key)
      else next.set(key, error)
      return next
    })
  // Computed once: the range shouldn't move under the artist's feet if the page stays open past midnight.
  const [{ first, last }] = useState(() => selectableDates(new Date()))
  const formRef = useRef<HTMLFormElement>(null)
  const turnstile = useTurnstile()
  // The collective's artist whose profile is shown.
  const [memberTab, setMemberTab] = useState(0)
  const collective = form.kind === 'collective'

  // Changing anything clears why the form couldn't be sent, which may be what was just changed.
  const edit = (change: (current: Form) => Form) => {
    setForm(change)
    setStatus((current) => (current.state === 'failed' ? { state: 'editing' } : current))
  }
  const update = <K extends keyof Form>(key: K, value: Form[K]) => edit((current) => ({ ...current, [key]: value }))
  const change = (changes: Partial<Form>) => edit((current) => ({ ...current, ...changes }))
  const result = checked(form, unpickedCountries)
  const errors = { ...shownErrors(result.errors, attempts > 0) }
  for (const field of left) if (form[field].trim() && result.errors[field]) errors[field] = result.errors[field]
  if (unpickedCountries.has(null)) errors.country = result.errors.country
  // How many errors are left to fix once the form was sent, where those of a collective's artist only count once it was
  // tried with them (see `Member`).
  const memberErrorCount = result.memberErrors.reduce(
    (total, fieldErrors, index) => total + (form.members[index].tried ? Object.keys(fieldErrors).length : 0),
    0,
  )
  const errorCount = attempts > 0 ? Object.keys(result.errors).length + memberErrorCount : 0

  // After a failed attempt, bring the artist to the first field to fix (only then, not on every change), but not to one in
  // the profile of an artist of the collective that isn't shown.
  useEffect(() => {
    if (attempts === 0) return
    const invalid = [...(formRef.current?.querySelectorAll<HTMLElement>('[aria-invalid="true"]') ?? [])].find((field) => !field.closest('[hidden]'))
    invalid?.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
    invalid?.focus({ preventScroll: true })
  }, [attempts])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setAttempts((count) => count + 1)
    // A collective's artists all show their errors from now on, including those added since the form was last sent.
    if (collective) setForm((current) => ({ ...current, members: current.members.map((member) => ({ ...member, tried: true })) }))
    // The first artist of the collective whose profile is wrong is shown, so that the form can bring the artist to it.
    const wrongMember = result.memberErrors.findIndex((member) => Object.keys(member).length > 0)
    if (wrongMember >= 0) setMemberTab(wrongMember)
    const { applicant, application } = result
    if (!applicant || !application) return
    // Without the configuration, there's no Turnstile, so no token is coming.
    if (!turnstile.configured) {
      setStatus({ state: 'failed', error: 'Le formulaire ne peut pas être envoyé pour le moment. Rechargez la page.' })
      return
    }
    const turnstileToken = turnstile.token
    if (!turnstileToken) {
      setStatus({ state: 'failed', error: TURNSTILE_PENDING })
      return
    }

    setStatus({ state: 'sending' })
    const sent = await api.POST('/api/applications', {
      body: { artist: applicant, application, photo: form.photo ?? undefined, memberPhoto: memberPhotos(form), turnstileToken, acceptedTerms: true },
      bodySerializer: formData,
    })
    if (sent.ok) {
      setStatus({ state: 'sent', email: applicant.email })
      return
    }
    // The server explains what's wrong in French, e.g. that an artist already has that email address. Otherwise, the
    // network failed, or the answer wasn't the server's, e.g. a photo too large for the proxy in front of it.
    const error = (sent.fromServer !== false && sent.error) || SEND_FAILED
    // The server may have checked the token.
    turnstile.renew()
    setStatus({ state: 'failed', error })
  }

  if (status.state === 'sent') {
    return (
      <div className="appliquer">
        <div className="appliquer-inner">
          <Sent email={status.email} />
        </div>
      </div>
    )
  }

  return (
    <div className="appliquer">
      <div className="appliquer-inner">
        <header className="appliquer-header">
          <h1>Appliquer</h1>
          <p>formulaire de candidature · parking.radio</p>
        </header>

        <form ref={formRef} onSubmit={submit} noValidate>
          <Part number="01" title={collective ? 'Le collectif' : "L'artiste"}>
            <fieldset className={errors.kind ? 'field wide invalid' : 'field wide'}>
              <legend>
                Vous postulez en tant que <span className="required">*</span>
              </legend>
              <div className="applicant-types">
                {KIND_OPTIONS.map(({ kind, title, text }) => (
                  <label key={kind} className="applicant-type">
                    <input
                      type="radio"
                      name="kind"
                      checked={form.kind === kind}
                      aria-invalid={errors.kind ? true : undefined}
                      onChange={() => update('kind', kind)}
                    />
                    <span>
                      <strong>{title}</strong>
                      <span className="slot">plage d'environ {SLOT_HOURS[kind]} h</span>
                      <span className="text">{text}</span>
                    </span>
                  </label>
                ))}
              </div>
              <FieldError message={errors.kind} />
            </fieldset>
            {collective ? (
              <>
                <div className="field wide">
                  <label htmlFor={fieldId(PROFILE_ID_PREFIX, 'nom')}>
                    Nom du collectif <span className="required">*</span>
                  </label>
                  <input
                    id={fieldId(PROFILE_ID_PREFIX, 'nom')}
                    type="text"
                    maxLength={NAME_MAX_LENGTH}
                    autoComplete="nickname"
                    aria-invalid={errors.name ? true : undefined}
                    value={form.name}
                    onChange={(event) => update('name', event.target.value)}
                  />
                  <FieldError message={errors.name} />
                </div>
                <PlaceFields
                  idPrefix={PROFILE_ID_PREFIX}
                  country={form.country}
                  city={form.city}
                  onChange={change}
                  errors={errors}
                  cityPlaceholder="où le collectif est basé"
                  onCountryUnpicked={countryUnpicked(null)}
                />
                <fieldset className={errors.members ? 'field wide invalid' : 'field wide'}>
                  <legend>
                    Artistes du collectif <span className="required">*</span>{' '}
                    <span className="hint">— jusqu'à {MAX_MEMBERS}, chacun·e avec sa fiche</span>
                  </legend>
                  <MembersField
                    members={form.members}
                    onChange={(members) => update('members', members)}
                    selected={memberTab}
                    onSelect={setMemberTab}
                    memberErrors={result.memberErrors}
                    unpickedCountries={unpickedCountries}
                    onCountryUnpicked={countryUnpicked}
                  />
                  <FieldError message={errors.members} />
                  <p className="flyer-note">
                    <strong>Takeovers&nbsp;:</strong> nous demandons aux collectifs de produire un flyer (carte blanche).
                  </p>
                </fieldset>
              </>
            ) : (
              <IdentityFields
                idPrefix={PROFILE_ID_PREFIX}
                profile={form}
                onChange={change}
                errors={errors}
                nameAutoComplete="nickname"
                onCountryUnpicked={countryUnpicked(null)}
              />
            )}
          </Part>

          <Part number="02" title="Présentation">
            <PresentationFields
              idPrefix={PROFILE_ID_PREFIX}
              profile={form}
              onChange={change}
              errors={errors}
              showErrors={attempts > 0}
              collective={collective}
            />
          </Part>

          <Part number="03" title="Prestation" note="Cochez tout ce qui s'applique.">
            <fieldset className={errors.performanceTypes ? 'field wide invalid' : 'field wide'}>
              <legend>
                Type de prestation <span className="required">*</span>
              </legend>
              <div className="chips">
                {PERFORMANCE_TYPES.map((id) => (
                  <label key={id} className="chip">
                    <input
                      type="checkbox"
                      checked={form.performanceTypes.includes(id)}
                      aria-invalid={errors.performanceTypes ? true : undefined}
                      onChange={(event) => update('performanceTypes', toggled(form.performanceTypes, id, event.target.checked))}
                    />
                    <span>{performanceTypeName(id)}</span>
                  </label>
                ))}
                <label className="chip">
                  <input type="checkbox" checked={form.otherChecked} onChange={(event) => update('otherChecked', event.target.checked)} />
                  <span>Autre</span>
                </label>
              </div>
              {form.otherChecked && (
                <input
                  className="other-performance-type"
                  type="text"
                  aria-label="Autre type de prestation"
                  aria-invalid={errors.otherPerformanceType ? true : undefined}
                  placeholder="en quelques mots"
                  maxLength={OTHER_PERFORMANCE_TYPE_MAX_LENGTH}
                  autoFocus
                  value={form.otherPerformanceType}
                  onChange={(event) => update('otherPerformanceType', event.target.value)}
                />
              )}
              <FieldError message={errors.performanceTypes ?? errors.otherPerformanceType} />
            </fieldset>
          </Part>

          <Part
            number="04"
            title="Contact"
            note={
              collective
                ? 'La personne-contact du collectif : nous communiquerons seulement avec elle. Elle recevra une confirmation à cette adresse.'
                : 'Pour vous joindre. Vous recevrez une confirmation à cette adresse.'
            }
          >
            <div className="field">
              <label htmlFor="email">
                Adresse e-mail <span className="required">*</span>
              </label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="vous@exemple.com"
                maxLength={EMAIL_MAX_LENGTH}
                aria-invalid={errors.email ? true : undefined}
                value={form.email}
                onChange={(event) => update('email', event.target.value)}
                onBlur={leave('email')}
              />
              <FieldError message={errors.email} announce="polite" />
            </div>
            <div className="field">
              <label htmlFor="phone">
                Numéro de téléphone <span className="required">*</span>
              </label>
              <input
                id="phone"
                type="tel"
                autoComplete="tel"
                placeholder="ex. 418 555-0123"
                maxLength={PHONE_MAX_LENGTH}
                aria-invalid={errors.phone ? true : undefined}
                value={form.phone}
                onChange={(event) => update('phone', event.target.value)}
                onBlur={leave('phone')}
              />
              <FieldError message={errors.phone} announce="polite" />
            </div>
          </Part>

          <Part
            number="05"
            title="Dates"
            note="Cliquez sur les jours où vous êtes disponible, jusqu'à 14 dates. Vos disponibilités nous aident à construire la programmation, mais nous ne pouvons pas garantir qu'elles seront respectées."
          >
            <div className="field wide">
              <span className="label">
                Dates souhaitées <span className="required">*</span>
              </span>
              <DatePicker value={form.dates} onChange={(dates) => update('dates', dates)} first={first} last={last} invalid={!!errors.dates} />
              <FieldError message={errors.dates} />
            </div>
            <fieldset className="field wide">
              <legend>Plages horaires préférées</legend>
              <div className="chips">
                {TIME_SLOTS.map((slot) => (
                  <label key={slot.id} className="chip">
                    <input
                      type="checkbox"
                      checked={form.timeSlots.includes(slot.id)}
                      onChange={(event) => update('timeSlots', toggled(form.timeSlots, slot.id, event.target.checked))}
                    />
                    <span>{slot.label}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          </Part>

          <Part number="06" title="Autre">
            <div className="field wide">
              <label htmlFor="details">Questions ou détails</label>
              <textarea
                id="details"
                maxLength={DETAILS_MAX_LENGTH}
                placeholder="Besoins techniques, contraintes d'horaire, questions…"
                aria-invalid={errors.details ? true : undefined}
                value={form.details}
                onChange={(event) => update('details', event.target.value)}
              />
              <FieldError message={errors.details} />
            </div>
          </Part>

          <div className="send">
            <div />
            <div className="send-inner">
              <div className="terms">
                <label>
                  <input
                    type="checkbox"
                    checked={form.acceptedTerms}
                    aria-invalid={errors.acceptedTerms ? true : undefined}
                    onChange={(event) => update('acceptedTerms', event.target.checked)}
                  />
                  {/* The links open in a new tab, so that the form, which isn't kept, isn't lost. */}
                  <span>
                    J'ai lu et j'accepte{collective && ', au nom du collectif,'} les{' '}
                    <a href="/conditions" target="_blank" rel="noreferrer">
                      conditions d'utilisation
                    </a>{' '}
                    et la{' '}
                    <a href="/confidentialite" target="_blank" rel="noreferrer">
                      politique de confidentialité
                    </a>{' '}
                    <span className="required">*</span>
                  </span>
                </label>
                <FieldError message={errors.acceptedTerms} />
              </div>
              {errorCount > 0 && (
                <p className="send-error" role="alert">
                  {errorCount === 1 ? 'Il manque un champ obligatoire ou un champ est à corriger.' : `${errorCount} champs sont à remplir ou à corriger.`}
                </p>
              )}
              {status.state === 'failed' && errorCount === 0 && (
                <p className="send-error" role="alert">
                  {status.error}
                </p>
              )}
              {turnstile.widget}
              <button className="submit" type="submit" disabled={status.state === 'sending'}>
                {status.state === 'sending' ? 'envoi…' : 'envoyer ma candidature'}
              </button>
              <p className="send-note">
                Les champs marqués d'un <span className="required">*</span> sont obligatoires.
              </p>
            </div>
          </div>
        </form>
        {/* GeoNames' terms ask for credit (https://www.geonames.org/export/). */}
        <p className="credits">
          Suggestions de villes&nbsp;:{' '}
          <a href="https://www.geonames.org" target="_blank" rel="noreferrer">
            GeoNames
          </a>
        </p>
      </div>
    </div>
  )
}

function Sent({ email }: { email: string }) {
  return (
    <section className="sent" tabIndex={-1} ref={(element) => element?.focus()}>
      <div className="sent-bar">
        <h2>Candidature envoyée</h2>
      </div>
      <div className="sent-body">
        <p className="big">Merci&nbsp;!</p>
        <p>
          Nous avons bien reçu votre candidature. Une confirmation vient d'être envoyée à <b>{email}</b>.
        </p>
        <p>
          En raison d'un volume élevé de candidatures, le traitement des demandes peut prendre jusqu'à un mois. Seuls les artistes et
          collectifs retenus seront contactés par courriel. Si vous n'avez reçu aucune réponse dans les trois mois suivant votre
          candidature, n'hésitez pas à postuler de nouveau. Nous ferons notre possible pour vous trouver une place dans notre
          programmation.
        </p>
      </div>
    </section>
  )
}
