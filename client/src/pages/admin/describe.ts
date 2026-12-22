import type { FeatureId, Schema } from '../../api/client'
import { performanceTypeName } from '../../application-fields'
import type { Application, ApplicationStatus } from '../../application-fields'
import { countryName, countryOptions, genreName } from '../../artist-profile'
import type { Artist, ArtistLinks, GenreId } from '../../artist-profile'
import type { Collective } from '../../collective-profile'
import { QUEBEC_TIME_ZONE, daysBetween, formatLongQuebecDay, formatQuebecTime, formatTime, hoursAndMinutes, quebecDay, quebecDayAndTime } from '../../quebec-time'
import type { Session, SessionStatus, SessionType, SetWithSession, StudioSet } from '../../session-fields'
import type { ComboboxOption } from '../../combobox'
import { compareText } from './list'

// How the admin sections show what the API returns, search it and sort it.

// A session's status, the same in the plural, e.g. for the filters of the list of sessions, and a set's.
export const SESSION_STATUS_LABELS: Record<SessionStatus, string> = { planned: 'planifiée', done: 'jouée', cancelled: 'annulée' }
export const SESSION_STATUS_PLURALS: Record<SessionStatus, string> = { planned: 'planifiées', done: 'jouées', cancelled: 'annulées' }
export const SET_STATUS_LABELS: Record<SessionStatus, string> = { planned: 'planifié', done: 'joué', cancelled: 'annulé' }
export const SET_STATUS_PLURALS: Record<SessionStatus, string> = { planned: 'planifiés', done: 'joués', cancelled: 'annulés' }

// Whether a session is announced, as the list of sessions has it in its address (`announced`), and the same in the
// plural, for the list's filters.
export type Announced = 'true' | 'false'
export const ANNOUNCED_LABELS: Record<Announced, string> = { true: 'annoncée', false: 'non annoncée' }
export const ANNOUNCED_PLURALS: Record<Announced, string> = { true: 'annoncées', false: 'non annoncées' }

// A session's type.
export const SESSION_TYPE_LABELS: Record<SessionType, string> = {
  'guest-mixes': 'Guest mixes',
  'live-performance': 'Live performance',
  takeover: 'Takeover',
  'synth-meetup': 'Synth meetup',
  other: 'Autre',
}

export const STATUS_LABELS: Record<ApplicationStatus, string> = {
  new: 'nouvelle',
  accepted: 'retenue',
  planned: 'planifiée',
  done: 'jouée',
  rejected: 'refusée',
}
// The same, in the plural, e.g. for the filters of the applications list.
export const STATUS_PLURALS: Record<ApplicationStatus, string> = {
  new: 'nouvelles',
  accepted: 'retenues',
  planned: 'planifiées',
  done: 'jouées',
  rejected: 'refusées',
}

// What each feature flag is: its name, and what turning it on does (see docs/design/server/features.md).
export const FEATURE_LABELS: Record<FeatureId, { name: string; description: string }> = {
  'nouvelle-programmation': {
    name: 'Nouvelle programmation',
    description: 'La page « Programmation » montre sa nouvelle version : recherche, catégories, « cette semaine » et liste compacte.',
  },
  'nouvelles-archives': {
    name: 'Nouvelles archives',
    description:
      'La page « Archives » montre sa nouvelle version : les sets enregistrés, avec leurs liens vers YouTube et SoundCloud, recherche, mois, genres, ℗picks, liste et grille.',
  },
  'nouvel-accueil': {
    name: 'Nouvel accueil',
    description: "La page d'accueil montre sa nouvelle version : les noms de la rotation dans une bande noire, puis la vidéo et le chat côte à côte.",
  },
}

// What a field shows in the place of a secret that's saved, e.g. a credentials' secret or a calendar feed's link, since
// the secret itself is never sent back.
export const SAVED_SECRET = '•'.repeat(32)

// What a calendar feed's events are, as Configuration names its kinds (see docs/design/client/admin/configuration.md).
export const FEED_KIND_LABELS: Record<Schema<'CalendarFeedKind'>, string> = { unavailabilities: 'Indisponibilités', holds: 'Plages protégées' }

// What each thing on the studio's calendar is, in the calendar (see docs/design/client/admin/calendrier.md).
export const THING_KIND_LABELS: Record<'session' | 'unavailability', string> = { session: 'session', unavailability: 'indisponible' }

// What an app that's allowed a scope can do, as the page where team members allow it says it, in plain words (see
// docs/design/server/oauth.md): a sentence, then what's left out of it, listed under it. For `tools`, that's what the MCP
// server's tools leave out, in the same order (see "Tools" in docs/design/server/mcp.md).
export const SCOPE_DESCRIPTIONS: Record<string, { text: string; except: string[] }> = {
  tools: {
    text: 'Il pourra faire tout ce que vous faites dans les pages admin, sauf\u00a0:',
    except: [
      "gérer l'équipe et les applications connectées",
      "choisir les destinataires de l'envoi des candidatures par e-mail",
      'changer la connexion SoundCloud',
      'changer la connexion YouTube',
      'voir ou changer la connexion Discord du chat',
      'ajouter, modifier ou retirer les calendriers externes',
      'voir ou changer les features de la page Configuration',
      'voir, ajouter ou remplacer les photos et les flyers',
    ],
  },
}

export { countryName, genreName } from '../../artist-profile'

// What's shown in place of what an artist's profile leaves out, which only team members can do (see `checkProfile`),
// e.g. for artists who applied through the original Google Form.
export const MISSING = '-'

// Every country, by name, for picking one, after "Pays inconnu", which leaves the country out.
export const COUNTRY_OPTIONS = [{ key: '', label: 'Pays inconnu' }, ...countryOptions()]

// E.g. "DJ, Vinyl, autre : synthé modulaire", or "" when there's none.
export function describePerformanceTypes({ performanceTypes, otherPerformanceType }: Pick<Application, 'performanceTypes' | 'otherPerformanceType'>): string {
  return [...performanceTypes.map(performanceTypeName), ...(otherPerformanceType ? [`autre : ${otherPerformanceType}`] : [])].join(', ')
}

// The address of an artist's or a collective's photo. The photo can change while its address stays the same, so the
// address changes with them to get the browser to load it again. The server ignores it.
export function photoUrl(of: 'artists' | 'collectives', { id, updatedAt, createdAt }: { id: string; updatedAt: string | null; createdAt: string }): string {
  return `/api/admin/${of}/${id}/photo?v=${encodeURIComponent(updatedAt ?? createdAt)}`
}

// The address of a session's flyer, which changes whenever the session does, like `photoUrl`, since changing its flyer
// changes it.
export function flyerUrl({ id, updatedAt, createdAt }: { id: string; updatedAt: string | null; createdAt: string }): string {
  return `/api/admin/sessions/${id}/flyer?v=${encodeURIComponent(updatedAt ?? createdAt)}`
}

// The address of the size that pages show of a photo or a flyer whose address is `url`, as `photoUrl` or `flyerUrl` give
// it: it's never shown as it was sent, which can be much larger, but pages link to it (see "Photos" in
// docs/design/server/artists.md).
export function shownUrl(url: string): string {
  return `${url}&width=1280`
}

// The name of an artist's country, or "" when it's left out.
export function countryOf({ country }: { country: string }): string {
  return country && countryName(country)
}

// E.g. "Québec, Canada", or only the city or the country, when the other one is left out.
export function place(artist: { city: string; country: string }): string {
  return [artist.city, countryOf(artist)].filter(Boolean).join(', ') || MISSING
}

// Sorts places by city, then country, for the lists. What's left out comes first.
export function comparePlaces(a: { city: string; country: string }, b: { city: string; country: string }): number {
  return compareText(a.city, b.city) || compareText(countryOf(a), countryOf(b))
}

// E.g. "techno, ambient", most important first.
export function genreNames(genres: GenreId[]): string {
  return genres.map(genreName).join(', ') || MISSING
}

// Which of the two an entry of the list of artists and collectives is.
export type EntryKind = 'artist' | 'collective'

export const KIND_LABELS: Record<EntryKind, string> = { artist: 'artiste', collective: 'collectif' }

// The address of an entry's page.
export function entryPath(kind: EntryKind, id: string): string {
  return kind === 'collective' ? `/admin/artistes/collectifs/${id}` : `/admin/artistes/${id}`
}

// A collective's genres, which are its members' (see docs/design/client/admin/artistes.md): every member's first genre,
// in the order of the members, then every member's second genre, and so on, each one once. Members who aren't in
// `artists` have none.
export function membersGenres(members: { id: string }[], artists: Map<string, Artist>): GenreId[] {
  const lists = members.map((member) => artists.get(member.id)?.genres ?? [])
  const genres: GenreId[] = []
  for (let rank = 0; lists.some((list) => rank < list.length); rank++) {
    for (const genre of lists.map((list) => list[rank])) {
      if (genre && !genres.includes(genre)) genres.push(genre)
    }
  }
  return genres
}

// How many of its performers' genres a set takes.
const SET_GENRES = 3

// The genres a set takes from its `performers` (see "A set's form" in docs/design/client/admin/sessions.md): their first
// ones, in the order of a collective's genres (see `membersGenres`), up to `SET_GENRES`, among `artists`.
export function performersGenres(performers: { id: string }[], artists: Artist[]): GenreId[] {
  return membersGenres(performers, new Map(artists.map((artist) => [artist.id, artist]))).slice(0, SET_GENRES)
}

// The names of a collective's genres, from its `members`' (see `membersGenres`), or null when they're unknown, e.g.
// because its members couldn't be loaded.
export function collectiveGenreNames(collective: Collective, members: Artist[] | null): string | null {
  return members && genreNames(membersGenres(collective.members, new Map(members.map((artist) => [artist.id, artist]))))
}

// Who an application is for: an artist or a collective.
export type Owner = { kind: EntryKind; id: string }

// There's always one of them (see docs/design/server/applications.md).
export function applicationOwner({ artistId, collectiveId }: { artistId: string | null; collectiveId: string | null }): Owner {
  return collectiveId !== null ? { kind: 'collective', id: collectiveId } : { kind: 'artist', id: artistId! }
}

// What tells an artist or a collective apart from others with the same name, in the lists they're picked from: their
// email, or else where they're from, or else the names of the `others` they're with, i.e. an artist's collectives, or a
// collective's artists.
function detailOf(
  { email, city, country }: { email: string | null; city: string; country: string },
  others: { name: string }[],
): string | null {
  if (email) return email
  if (city || country) return place({ city, country })
  return others.map((other) => other.name).join(', ') || null
}

// An artist, or a collective, as an option of the lists they're picked from, keyed by their id, with what tells them apart
// from others with the same name.
export function artistOption(artist: Artist): ComboboxOption {
  return { key: artist.id, label: artist.name, detail: detailOf(artist, artist.collectives) }
}

export function collectiveOption(collective: Collective): ComboboxOption {
  return { key: collective.id, label: collective.name, detail: detailOf(collective, collective.members) }
}

// What an artist or a collective is searched by, in the lists: their `names`, how to reach them, where they're from, their
// genres and the profile names of their links, but not their bio or description, which would match too many searches.
// Their phone number is there with its digits only too, so that it's found however it's typed.
function searchFields(
  names: string[],
  { email, phone, city, country, links }: { email: string | null; phone: string; city: string; country: string; links: ArtistLinks },
  genres: GenreId[],
): string[] {
  return [...names, email, phone, phone.replace(/\D/g, ''), city, countryOf({ country }), ...genres.map(genreName), ...Object.values(links)].filter(
    (field): field is string => Boolean(field),
  )
}

// What a collective is searched by, with its artists' names and `genres`.
function collectiveSearchFields(collective: Collective, genres: GenreId[]): string[] {
  return searchFields([collective.name, ...collective.members.map((member) => member.name)], collective, genres)
}

// An artist or a collective, as the lists show, search and sort them. A collective's genres are null when they're
// unknown, i.e. when the artists couldn't be loaded.
export type Entry = { kind: EntryKind; id: string; name: string; city: string; country: string; genres: GenreId[] | null; searchFields: string[] }

export function artistEntry(artist: Artist): Entry {
  return { ...artist, kind: 'artist', searchFields: searchFields([artist.name], artist, artist.genres) }
}

// A collective, whose genres are those of its members among `artists`, or unknown when they couldn't be loaded (null).
export function collectiveEntry(collective: Collective, artists: Map<string, Artist> | null): Entry {
  const genres = artists && membersGenres(collective.members, artists)
  return { ...collective, kind: 'collective', genres, searchFields: collectiveSearchFields(collective, genres ?? []) }
}

// Instants, in Québec time, like everything the admin pages show (see docs/design/client/admin/layout.md).
export const dateFormat = new Intl.DateTimeFormat('fr-CA', { dateStyle: 'long', timeZone: QUEBEC_TIME_ZONE })
// A space that lines never break at, as French typography has it between a number and its unit, e.g. "21 h", and within
// a short day, e.g. "mer. 7 oct.", so that lines only break between times and days, and after "–" or "→", which stay
// with what comes before them (see "Dates, times and durations" in docs/design/client/architecture.md, and "Admin" in
// docs/design/client/admin/layout.md for short days).
const NBSP = '\u00a0'

// `format`'s `format`, with non-breaking spaces (see `NBSP`).
const unbroken = (format: Intl.DateTimeFormat) => (date: Date) => format.format(date).replaceAll(' ', NBSP)

// E.g. "21 h – 1 h", or "15 h → mar. 24" with "→", whose sign stays with `start` (see `NBSP`).
export const fromTo = (start: string, end: string, sign: '–' | '→' = '–') => `${start}${NBSP}${sign} ${end}`

// E.g. "5 octobre 2026 à 23 h 30", or "30 septembre 2026 à 8 h", `instant` (ISO 8601) in Québec, whose time has
// non-breaking spaces (see `NBSP`).
export function formatDateTime(instant: string): string {
  return `${dateFormat.format(new Date(instant))} à ${formatQuebecTime(instant)}`
}

// Days are "YYYY-MM-DD", which are read as midnight UTC, so they're formatted in UTC to be the same day wherever this
// runs.
export { formatDay, formatMonth } from '../../quebec-time'
const shortDayFormat = unbroken(new Intl.DateTimeFormat('fr-CA', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }))

// E.g. "7 oct. 2026".
export function formatShortDay(day: string): string {
  return shortDayFormat(new Date(day))
}

const monthNameFormat = new Intl.DateTimeFormat('fr-CA', { month: 'long', timeZone: 'UTC' })

// E.g. "novembre", for a month as "YYYY-MM", without its year.
export function formatMonthName(month: string): string {
  return monthNameFormat.format(new Date(`${month}-01`))
}

const weekdayAndNumberFormat = unbroken(new Intl.DateTimeFormat('fr-CA', { weekday: 'short', day: 'numeric', timeZone: 'UTC' }))

// E.g. "mar. 24", for a day as "YYYY-MM-DD", by its weekday and its number alone.
export function formatWeekdayAndNumber(day: string): string {
  return weekdayAndNumberFormat(new Date(day))
}

const dayInYearFormat = unbroken(new Intl.DateTimeFormat('fr-CA', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }))

// E.g. "mer. 7 oct.", like `formatQuebecDayInYear`, but for a day.
export function formatDayInYear(day: string): string {
  return dayInYearFormat(new Date(day))
}

// E.g. "1 conflit" or "2 conflits".
export const conflictCount = (count: number) => `${count} ${count === 1 ? 'conflit' : 'conflits'}`

// The address of an application's page.
export function applicationPath({ id }: { id: string }): string {
  return `/admin/candidatures/${id}`
}

// How many of an application's dates are listed, before saying how many more there are.
export const LISTED_DATES = 3

// An application's dates, as they're listed, e.g. "10 déc. 2026, 12 déc. 2026, 7 janv. 2027 (+2)".
export function listedDates(dates: string[]): string {
  const more = dates.length - LISTED_DATES
  return `${dates.slice(0, LISTED_DATES).map(formatShortDay).join(', ')}${more > 0 ? ` (+${more})` : ''}`
}

// When an application was received, as the admin pages say it, e.g. "reçue le 28 mars 2026".
export function receivedOn({ receivedAt }: { receivedAt: string }): string {
  return `reçue le ${dateFormat.format(new Date(receivedAt))}`
}

// Like `receivedOn`, in short, e.g. "reçue le 11 nov. 2026".
export function receivedOnShort({ receivedAt }: { receivedAt: string }): string {
  return `reçue le ${formatShortDay(quebecDay(receivedAt))}`
}

// `text` with its first letter in upper case, e.g. "Reçue le 28 mars 2026" for "reçue le 28 mars 2026".
export const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

// E.g. "Aurore, sa photo et ses candidatures".
export function enumerate(items: string[]): string {
  return items.length > 1 ? `${items.slice(0, -1).join(', ')} et ${items.at(-1)}` : (items[0] ?? '')
}

// What deleting an artist or a collective named `name` deletes with them: their photo if they have one, and their
// applications, by how many there are (`count`), unless it's known that there are none, e.g. "Aurore, sa photo et ses
// candidatures (2)".
export function deletedWith(name: string, hasPhoto: boolean, count: number | null): string {
  return enumerate([name, ...(hasPhoto ? ['sa photo'] : []), ...(count === 0 ? [] : [`ses candidatures${count ? ` (${count})` : ''}`])])
}

// "Ajouté par X le ...", or the like: who did something and when, if anyone did.
export function byWhom(verb: string, who: string | null, when: string | null): string | null {
  if (!who || !when) return null
  return `${verb} par ${who} le ${formatDateTime(when)}.`
}

// Who added an artist or a collective, or that they applied by themselves, e.g. "collectif, ajouté par …".
export function addedBy(kind: string, { createdBy, createdAt }: { createdBy: string | null; createdAt: string }): string {
  return `${kind}, ${byWhom('ajouté', createdBy, createdAt) ?? `inscrit par le formulaire «\u00a0appliquer\u00a0» le ${dateFormat.format(new Date(createdAt))}.`}`
}

// Sessions' days and times, which are in Québec time, whatever the browser's time zone (see quebec-time.ts),
// and their names (see docs/design/client/admin/sessions.md).
const quebecDayFormat = unbroken(new Intl.DateTimeFormat('fr-CA', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: QUEBEC_TIME_ZONE }))
const quebecDayInYearFormat = unbroken(new Intl.DateTimeFormat('fr-CA', { weekday: 'short', day: 'numeric', month: 'short', timeZone: QUEBEC_TIME_ZONE }))

// What's shown in place of the day of a session whose date isn't known yet.
const UNDATED = 'date à déterminer'

// E.g. "sam. 14 nov. 2026", the day of `instant` (ISO 8601) in Québec.
export function formatQuebecDay(instant: string): string {
  return quebecDayFormat(new Date(instant))
}

// Something read from RA, SoundCloud or YouTube, by its title and its day in Québec, e.g. "GUEST MIXES, sam. 14 nov.
// 2026", as the forms' pickers name it.
export function titleAndDay(title: string, instant: string): string {
  return `${title}, ${formatQuebecDay(instant)}`
}

// An event read from RA, by its title and the day it starts on, as the session form's picker names it.
export function raEventName({ title, start }: Pick<Schema<'RaEvent'>, 'title' | 'start'>): string {
  return titleAndDay(title, start)
}

// E.g. "1 h", "1 h 30" or "45 min".
export function formatDuration(minutes: number): string {
  return minutes < 60 ? `${minutes}${NBSP}min` : hoursAndMinutes(minutes)
}

// E.g. "45 min", "1 h 05 min" or "2 h 00 min": a duration that always ends in "min", so that it isn't read as a time of
// day next to one (see "Dates, times and durations" in docs/design/client/architecture.md).
export function formatMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  return `${hours > 0 ? `${hours}${NBSP}h${NBSP}${String(minutes % 60).padStart(2, '0')}` : minutes}${NBSP}min`
}

type SessionTimes = Pick<Session, 'start' | 'end' | 'durationMinutes'>

// E.g. "sam. 14 nov. 2026", or "date à déterminer".
export function sessionDay({ start }: Pick<Session, 'start'>): string {
  return start === null ? UNDATED : formatQuebecDay(start)
}

// E.g. "samedi 14 novembre 2026", or "date à déterminer".
export function sessionLongDay({ start }: Pick<Session, 'start'>): string {
  return start === null ? UNDATED : formatLongQuebecDay(start)
}

// When a session starts and ends, in Québec, as days and times, how many days after the day it starts on it ends on, and
// how long it lasts, in milliseconds.
function startAndEnd(start: string, end: string) {
  const from = quebecDayAndTime(new Date(start))
  const to = quebecDayAndTime(new Date(end))
  return { from, to, days: daysBetween(from.day, to.day), lasts: Date.parse(end) - Date.parse(start) }
}

// E.g. "dim. 15 nov.", the day of `instant` (ISO 8601, or in milliseconds since the epoch) in Québec, without its year.
export function formatQuebecDayInYear(instant: string | number): string {
  return quebecDayInYearFormat(new Date(instant))
}

// How long something that ends the next day, unless it ends at 00:00, can last for its times alone to say when it ends:
// longer, e.g. from 15 h to 11 h, "15 h – 11 h" would read as a stretch within its day.
const OVERNIGHT_MS = 12 * 60 * 60 * 1000

// Whether the times alone say when something ends, as `startAndEnd` gives them: the day it starts, or the next one at an
// earlier time, at 00:00 or at most 12 hours after it starts (see "Times" in docs/design/client/admin/sessions.md).
const timesSayEnd = ({ from, to, days, lasts }: ReturnType<typeof startAndEnd>) =>
  days === 0 || (days === 1 && to.time < from.time && (to.time === '00:00' || lasts <= OVERNIGHT_MS))

// Whether the times alone say when something that starts at `start` ends at `end` (ISO 8601).
export const endsByItsTime = (start: string, end: string) => timesSayEnd(startAndEnd(start, end))

// E.g. "21 h – 1 h", when the times alone say when it ends (see `endsByItsTime`), or else with the day it ends, without its
// year, e.g. "15 h – dim. 15 nov., 11 h", or "21 h – dim. 15 nov., 21 h": a session's times in short, or those of anything
// else on the studio's calendar (see docs/design/client/admin/calendrier.md).
export function shortTimes({ start, end }: { start: string; end: string }): string {
  const times = startAndEnd(start, end)
  const endDay = timesSayEnd(times) ? '' : `${formatQuebecDayInYear(end)}, `
  return fromTo(formatTime(times.from.time), `${endDay}${formatTime(times.to.time)}`)
}

// A session's times in short (see `shortTimes`), or how long a session without a date lasts, e.g. "4 h 00 min", since it's
// shown among other sessions' times.
export function sessionHours({ start, end, durationMinutes }: SessionTimes): string {
  return start === null || end === null ? formatMinutes(durationMinutes) : shortTimes({ start, end })
}

// E.g. "samedi 14 novembre 2026, de 21 h à 23 h", "samedi 14 novembre 2026, de 21 h à 1 h le lendemain", or "du vendredi
// 13 novembre 2026 à 18 h au dimanche 15 novembre 2026 à 2 h", or "date à déterminer".
export function sessionWhen({ start, end }: SessionTimes): string {
  if (start === null || end === null) return UNDATED
  const { from, to, days } = startAndEnd(start, end)
  if (days > 1) return `du ${formatLongQuebecDay(start)} à ${formatTime(from.time)} au ${formatLongQuebecDay(end)} à ${formatTime(to.time)}`
  return `${formatLongQuebecDay(start)}, de ${formatTime(from.time)} à ${formatTime(to.time)}${days === 1 ? ' le lendemain' : ''}`
}

// Sessions without a date are later than any other, then by when they were added.
export function compareStarts(a: Pick<Session, 'start' | 'createdAt'>, b: Pick<Session, 'start' | 'createdAt'>): number {
  const start = (session: Pick<Session, 'start'>) => (session.start === null ? Infinity : Date.parse(session.start))
  return start(a) - start(b) || Date.parse(a.createdAt) - Date.parse(b.createdAt)
}

// What a session is searched by: its title, its type, its takeover's collective, its sets' performers, and its day,
// written out, e.g. "samedi 14 novembre 2026", so that "novembre" or "samedi" finds it, or "date à déterminer".
export function sessionSearchFields(session: Session): string[] {
  return searchFieldsWith(session, session.sets)
}

// A team member as the admin pages name them: by their email, with "(vous)" for the logged-in team member, whose id is
// `you`.
export function teamMemberName({ id, email }: { id: string; email: string }, you: string | undefined): string {
  return id === you ? `${email} (vous)` : email
}

// What a set of `session` is searched by: its own performers, and its session's other fields (see `sessionSearchFields`).
export function setSearchFields(set: StudioSet, session: Session): string[] {
  return searchFieldsWith(session, [set])
}

// What a set on its own is searched by: its performers, its genres, its performance types, and its session's title, its
// takeover's collective, and its day, written out (see `sessionSearchFields`).
export function setOnItsOwnSearchFields(set: SetWithSession): string[] {
  return [
    ...set.performers.map((performer) => performer.name),
    ...set.genres.map(genreName),
    describePerformanceTypes(set),
    set.session.title,
    set.session.takeover?.name ?? '',
    sessionLongDay(set.session),
  ].filter(Boolean)
}

function searchFieldsWith(session: Session, sets: StudioSet[]): string[] {
  return [
    session.title,
    SESSION_TYPE_LABELS[session.type],
    session.takeover?.name ?? '',
    ...sets.flatMap((set) => set.performers.map((performer) => performer.name)),
    sessionLongDay(session),
  ].filter(Boolean)
}

// A session as it's named along with others: its title, which the server gives, then its day, e.g. "HAUTE RIVE TAKEOVER,
// sam. 14 nov. 2026", or "GUEST MIXES, date à déterminer". Where it's named alone, e.g. as its page's title, it's its
// title only.
export function sessionName(session: Pick<Session, 'title' | 'start'>): string {
  return `${session.title}, ${sessionDay(session)}`
}

// What a confirmation says of a session's event on RA, which un-announcing, cancelling or deleting the session leaves as
// it is (see "Events on RA" in docs/design/server/sessions.md), and that line for a session that has one, or nothing.
export const RA_EVENT_KEPT = "L'événement sur RA ne sera pas modifié."
export const raEventKept = (session: Pick<Session, 'raEvent'>) => (session.raEvent ? `${RA_EVENT_KEPT}\n` : '')

// How long a set lasts, e.g. "1 h 30", or "à déterminer" when that isn't known.
export function setDuration({ durationMinutes }: Pick<StudioSet, 'durationMinutes'>): string {
  return durationMinutes === null ? 'à déterminer' : formatDuration(durationMinutes)
}

// A session's sets' performers, as text, set by set, the sets separated by "·", e.g. "Aurore, Brume · Écume".
export function sessionPerformers(session: Pick<Session, 'sets'>): string {
  return session.sets
    .filter((set) => set.performers.length > 0)
    .map((set) => set.performers.map((performer) => performer.name).join(', '))
    .join(' · ')
}

// A set's performers, e.g. "Aurore, Brume et Écume", or "" once they're all deleted.
const performerNames = (set: Pick<StudioSet, 'performers'>) => enumerate(set.performers.map((performer) => performer.name))

// What a set is called: e.g. "Set de Aurore, Brume et Écume", or "Set" once its performers are all deleted.
export function setTitle(set: Pick<StudioSet, 'performers'>): string {
  const names = performerNames(set)
  return names ? `Set de ${names}` : 'Set'
}

// A set's page's title: its session's title, without its day, then its performers after a colon that a no-break space
// keeps on the first line, e.g. "HAUTE RIVE TAKEOVER : Aurore et Brume", or the session's title alone once they're all
// deleted.
export function setPageTitle(set: Pick<StudioSet, 'performers'>, session: Pick<Session, 'title'>): string {
  const names = performerNames(set)
  return names ? `${session.title}\u00a0: ${names}` : session.title
}

// A set as it's named on its session's page, e.g. "Set de Aurore", or outside it, with its session, e.g. "Set de Aurore,
// HAUTE RIVE TAKEOVER, sam. 14 nov. 2026".
export function setName(set: Pick<StudioSet, 'performers'>, session?: Pick<Session, 'title' | 'start'>): string {
  return [setTitle(set), ...(session ? [sessionName(session)] : [])].join(', ')
}

// The set that a track or a video is linked to (see "A set's form" in docs/design/client/admin/sessions.md), named as
// outside its session's page, or as on it when it's of the session whose id is `here`, with "(annulé)" when it's
// cancelled, e.g. "Set de Aurore, HAUTE RIVE TAKEOVER, sam. 14 nov. 2026 (annulé)".
export function linkedSetName(set: Schema<'LinkedSet'>, here: string | null): string {
  const name = setName(set, set.session.id === here ? undefined : set.session)
  return set.status === 'cancelled' ? `${name} (annulé)` : name
}

// A set as it's named within a sentence on its session's page, e.g. "le set de Aurore", or "le set" once its performers
// are all deleted, or with `article`, e.g. "du set de Aurore".
export function setInSentence(set: Pick<StudioSet, 'performers'>, article: 'le' | 'du' = 'le'): string {
  const names = performerNames(set)
  return `${article} set${names ? ` de ${names}` : ''}`
}
