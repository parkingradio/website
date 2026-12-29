import { act, fireEvent, screen, within } from '@testing-library/react'
import type { Application } from '../../application-fields'
import type { Artist } from '../../artist-profile'
import type { Collective } from '../../collective-profile'
import type { Session, StudioSet } from '../../session-fields'
import { loggedInAs, spaced } from '../../test-utils'
import { SOUNDCLOUD, YOUTUBE } from './recording-choices'

// What the tests of sessions and of sets share: the artists, collectives, applications, sessions and sets the admin pages
// are given, and what reads the set's form.

// A team member, who has accepted their invite unless they're `status` otherwise.
export function admin(id: string, email: string, status: 'active' | 'invited' = 'active') {
  return { id, email, status, inviteExpiresAt: null, invitedBy: null, createdAt: '2026-10-01T16:00:00.000Z', you: id === 'admin-id' }
}
export const ADMINS = [admin('admin-id', 'admin@example.com'), admin('admin-2', 'louis@example.com'), admin('admin-3', 'nouveau@example.com', 'invited')]

// Logged in, with the team members the session form picks the assignee from.
export const LOGGED_IN = { '/api/admin/me': loggedInAs('admin'), '/api/admin/team-members': { ok: true, total: ADMINS.length, teamMembers: ADMINS } }

export function artist(id: string, name: string, genres: Artist['genres']): Artist {
  return {
    id,
    hasPhoto: false,
    createdAt: '2026-10-01T16:00:00.000Z',
    createdBy: 'admin@example.com',
    name,
    country: 'CA',
    city: 'Montréal',
    genres,
    bio: '',
    links: {},
    email: `${name.toLowerCase()}@example.com`,
    phone: '',
    updatedBy: null,
    updatedAt: null,
    collectives: [],
  }
}

export const AURORE = artist('artist-1', 'Aurore', ['techno', 'acid'])
export const BRUME = artist('artist-2', 'Brume', ['ambient'])
export const CYAN = artist('artist-3', 'Cyan', ['house', 'techno'])
export const ONDES: Collective = {
  id: 'collective-1',
  hasPhoto: false,
  createdAt: '2026-10-01T16:00:00.000Z',
  createdBy: 'admin@example.com',
  name: 'Ondes',
  members: [{ id: 'artist-1', name: 'Aurore' }],
  country: 'CA',
  city: 'Québec',
  description: '',
  links: {},
  email: 'ondes@example.com',
  phone: '',
  updatedBy: null,
  updatedAt: null,
}

export function application(id: string, owner: { artistId: string } | { collectiveId: string }, receivedAt: string, status: Application['status'], dates: string[]): Application {
  return {
    id,
    artistId: null,
    collectiveId: null,
    ...owner,
    receivedAt,
    createdAt: receivedAt,
    createdBy: 'admin@example.com',
    dates,
    timeSlots: [],
    performanceTypes: ['dj'],
    otherPerformanceType: '',
    details: '',
    updatedBy: null,
    updatedAt: null,
    status,
    // What's consistent with its status.
    decision: status === 'planned' || status === 'done' ? 'accepted' : status,
    decisionUpdatedBy: null,
    decisionUpdatedAt: null,
    notes: '',
    notesUpdatedBy: null,
    notesUpdatedAt: null,
    sets: [],
    sessions: [],
  }
}

// Every application, as the server lists them, the most recently received first: Cyan's, which set-2 comes from, Ondes',
// which its takeover comes from, then Brume's, and Aurore's.
export const APPLICATIONS_LIST = [
  application('application-2', { artistId: 'artist-3' }, '2026-09-02T16:00:00.000Z', 'planned', ['2026-11-14']),
  application('application-1', { collectiveId: 'collective-1' }, '2026-09-01T16:00:00.000Z', 'accepted', ['2026-11-14', '2026-11-21']),
  application('application-4', { artistId: 'artist-2' }, '2026-08-20T16:00:00.000Z', 'accepted', ['2026-12-05']),
  application('application-3', { artistId: 'artist-1' }, '2026-08-15T16:00:00.000Z', 'new', ['2026-11-14', '2026-11-21', '2026-11-28', '2026-12-05']),
]
// What the forms of sessions and sets pick from, which they load with the artists or the collectives.
export const APPLICATIONS = { '/api/admin/applications': { ok: true, total: APPLICATIONS_LIST.length, applications: APPLICATIONS_LIST } }
// A set as a track or a video says it's linked to it, with its session's id, title and start.
function linkedSet(id: string, performers: { id: string; name: string }[], session: { id: string; title: string; start: string | null }, status: Session['status'] = 'planned') {
  return { id, status, performers, session }
}
const ONDES_SESSION = { id: 'session-1', title: 'ONDES TAKEOVER', start: '2026-11-15T02:00:00.000Z' }
const SOIREE_SESSION = { id: 'session-3', title: 'SOIRÉE', start: '2026-10-03T00:00:00.000Z' }

function track(name: string, title: string, createdAt: string, set: ReturnType<typeof linkedSet> | null = null) {
  return { id: `track-${name}`, url: `https://soundcloud.com/parkingdotradio/${name}`, title, createdAt, durationMs: 3_600_000, set }
}

// Parking Radio's tracks, the most recent first, as the server lists them: one that isn't linked to a set, set-1's,
// renamed since it was given to it, then another set's of its session, a set's of another session, and a cancelled set's.
const TRACKS = [
  track('cyan-live', 'CYAN | parking.radio | 2026.11.14', '2026-11-16T15:00:00.000Z'),
  track('ondes-takeover', 'AURORE & BRUME | ONDES TAKEOVER', '2026-11-16T14:00:00.000Z', linkedSet('set-1', [{ id: 'artist-1', name: 'Aurore' }, { id: 'artist-2', name: 'Brume' }], ONDES_SESSION)),
  track('cyan-ondes', 'CYAN | ONDES TAKEOVER', '2026-11-16T13:00:00.000Z', linkedSet('set-2', [{ id: 'artist-3', name: 'Cyan' }], ONDES_SESSION, 'done')),
  track('brume', 'BRUME | parking.radio | 2026.10.02', '2026-10-04T16:00:00.000Z', linkedSet('set-6', [{ id: 'artist-2', name: 'Brume' }], SOIREE_SESSION, 'done')),
  track('annule', 'ANNULÉ | parking.radio', '2026-09-02T16:00:00.000Z', linkedSet('set-9', [{ id: 'artist-3', name: 'Cyan' }], SOIREE_SESSION, 'cancelled')),
].map((track, index) => (index === 1 ? { ...track, id: '123' } : track))

function video(id: string, title: string, publishedAt: string, liveStartedAt: string | null, set: ReturnType<typeof linkedSet> | null = null) {
  return { id, url: `https://www.youtube.com/watch?v=${id}`, title, publishedAt, liveStartedAt, set }
}

// The YouTube channel's videos, the most recent first: a live, dated by when it started, the day before it was
// published, set-1's, a video that wasn't a live, and a set's of another session.
const VIDEOS = [
  video('AAAAAAAAAAA', 'CYAN | parking.radio | 2026.11.14', '2026-11-15T15:00:00.000Z', '2026-11-15T03:00:00.000Z'),
  video('dQw4w9WgXcQ', 'AURORE & BRUME | ONDES TAKEOVER', '2026-11-15T14:00:00.000Z', '2026-11-15T02:00:00.000Z', linkedSet('set-1', [{ id: 'artist-1', name: 'Aurore' }, { id: 'artist-2', name: 'Brume' }], ONDES_SESSION)),
  video('BBBBBBBBBBB', 'ENTREVUE AVEC BRUME', '2026-11-01T16:00:00.000Z', null),
  video('CCCCCCCCCCC', 'BRUME | parking.radio | 2026.10.02', '2026-10-03T16:00:00.000Z', '2026-10-03T00:00:00.000Z', linkedSet('set-6', [{ id: 'artist-2', name: 'Brume' }], SOIREE_SESSION, 'done')),
]
// What sets' forms pick their track and their video from.
const RECORDINGS = {
  '/api/admin/radio/soundcloud-tracks': { ok: true, total: TRACKS.length, tracks: TRACKS },
  '/api/admin/video/youtube-videos': { ok: true, total: VIDEOS.length, videos: VIDEOS },
}
export const ARTISTS = { '/api/admin/artists': { ok: true, artists: [AURORE, BRUME, CYAN] }, ...APPLICATIONS, ...RECORDINGS }

// What each option the open combobox shows says, e.g. an event's title and day, then its number.
export const options = () =>
  screen
    .queryAllByRole('option')
    // Not those of the sets' statuses.
    .filter((option) => !option.closest('select'))
    .map((option) => spaced(option.textContent))

// The set's form's "SoundCloud" or "YouTube", what it shows, with spaces for the dates' non-breaking ones, and the options
// of the open one that can't be picked.
export const recordingField = (name: 'SoundCloud' | 'YouTube') => screen.getByRole<HTMLInputElement>('combobox', { name })
export const recordingShown = (name: 'SoundCloud' | 'YouTube') => spaced(recordingField(name).value)
export const unavailableOptions = () =>
  screen
    .getAllByRole('option')
    .filter((option) => option.getAttribute('aria-disabled') === 'true')
    .map((option) => spaced(option.textContent))

// The options of `select`, a status's dropdown, that can't be picked.
export const greyedOutOptions = (select: HTMLElement) =>
  within(select)
    .getAllByRole<HTMLOptionElement>('option')
    .filter(({ disabled }) => disabled)
    .map(({ textContent }) => textContent)

// Unfolds the set's form's "SoundCloud" or "YouTube", of `container`, if it's folded behind its button.
export function unfold(name: 'SoundCloud' | 'YouTube', container: ReturnType<typeof within> = screen) {
  const folded = container.queryByRole('button', { name: (name === 'SoundCloud' ? SOUNDCLOUD : YOUTUBE).unfold })
  if (folded) fireEvent.click(folded)
}

// Pastes `link` in the field named `name`, of `container`, unfolded first, and leaves it, which picks it.
export function pasteLink(name: 'SoundCloud' | 'YouTube', link: string, container: ReturnType<typeof within> = screen) {
  unfold(name, container)
  const field = container.getByRole('combobox', { name })
  act(() => field.focus())
  fireEvent.change(field, { target: { value: link } })
  fireEvent.blur(field)
}

export const TRACKED = {
  createdAt: '2026-10-01T16:00:00.000Z',
  createdBy: 'admin@example.com',
  updatedBy: null,
  updatedAt: null,
  status: 'planned' as const,
  statusUpdatedBy: null,
  statusUpdatedAt: null,
}

export function studioSet(id: string, fields: Partial<StudioSet>): StudioSet {
  return {
    id,
    performers: [],
    durationMinutes: null,
    performanceTypes: [],
    otherPerformanceType: '',
    genres: [],
    soundcloudTrack: null,
    youtubeVideo: null,
    youtubeVideoOffsetMs: 0,
    youtubeBroadcast: null,
    cover: null,
    applications: [],
    tracklist: [],
    ...TRACKED,
    staffPick: false,
    staffPickUpdatedBy: null,
    staffPickUpdatedAt: null,
    unlisted: false,
    unlistedUpdatedBy: null,
    unlistedUpdatedAt: null,
    ...fields,
  }
}

// A live planned on YouTube, as the set it was created for has it.
export const BROADCAST = { id: 'broadcast01', url: 'https://www.youtube.com/watch?v=broadcast01' }

// `session`, and its sets, with `status`.
export const withStatus = (session: Session, status: Session['status']): Session => ({ ...session, status, sets: session.sets.map((set) => ({ ...set, status })) })

// Saturday, November 14th, 2026, from 21:00 to 1:00 in Québec: two sets, then one that's cancelled, whose performer was
// deleted.
export const SESSION: Session = {
  id: 'session-1',
  start: '2026-11-15T02:00:00.000Z',
  end: '2026-11-15T06:00:00.000Z',
  durationMinutes: 240,
  type: 'takeover',
  takeover: { id: 'collective-1', name: 'Ondes' },
  application: { id: 'application-1', receivedAt: '2026-09-01T16:00:00.000Z' },
  name: '',
  title: 'ONDES TAKEOVER',
  raEvent: { id: '6683745', url: 'https://ra.co/events/6683745' },
  description: '',
  effectiveDescription: 'LIVE STREAMING FROM QUÉBEC CITY. SPACE OPEN TO PUBLIC',
  hasFlyer: false,
  assignees: [],
  sets: [
    studioSet('set-1', {
      performers: [
        { id: 'artist-1', name: 'Aurore' },
        { id: 'artist-2', name: 'Brume' },
      ],
      durationMinutes: 60,
      performanceTypes: ['dj'],
      genres: ['techno'],
      soundcloudTrack: { id: '123', url: 'https://soundcloud.com/parkingdotradio/ondes' },
      youtubeVideo: { id: 'dQw4w9WgXcQ', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
    }),
    studioSet('set-2', {
      performers: [{ id: 'artist-3', name: 'Cyan' }],
      durationMinutes: 90,
      performanceTypes: ['live-performance'],
      otherPerformanceType: 'Synthé',
      genres: ['ambient'],
      applications: [{ id: 'application-2', receivedAt: '2026-09-02T16:00:00.000Z', artistId: 'artist-3' }],
      status: 'done',
    }),
    studioSet('set-3', { durationMinutes: 60, status: 'cancelled' }),
  ],
  ...TRACKED,
  announced: false,
  announcedUpdatedBy: null,
  announcedUpdatedAt: null,
  notes: '',
  notesUpdatedBy: null,
  notesUpdatedAt: null,
}
export const [SET, CYAN_SET] = SESSION.sets

// A session whose date isn't known yet, with two sets.
export const UNDATED: Session = {
  ...SESSION,
  id: 'session-2',
  start: null,
  end: null,
  durationMinutes: 180,
  type: 'guest-mixes',
  takeover: null,
  application: null,
  name: '',
  title: 'GUEST MIXES',
  raEvent: null,
  sets: [
    studioSet('set-4', { performers: [{ id: 'artist-2', name: 'Brume' }], durationMinutes: 60 }),
    studioSet('set-5', { performers: [{ id: 'artist-3', name: 'Cyan' }], durationMinutes: 60 }),
  ],
  createdAt: '2026-10-05T16:00:00.000Z',
}

// The genres of the set whose form is open, as it shows them while they're folded, and those pinned, in order, once
// they're unfolded.
const genres = () => within(screen.getByRole('group', { name: 'Genres' }))
export const foldedGenres = () => genres().getByRole('button', { name: 'modifier les genres' }).parentElement!.textContent!.replace(/ modifier$/, '')
export const pinnedGenres = () => genres().queryAllByRole('button', { name: /^retirer / }).map((button) => button.getAttribute('aria-label')!.replace(/^retirer /, ''))

// SESSION's page, with its takeover's collective, and Parking Radio's tracks and videos, which its sets' forms load.
export const PAGE = { ...LOGGED_IN, ...RECORDINGS, '/api/admin/sessions/session-1': { ok: true, session: SESSION }, '/api/admin/collectives/collective-1': { ok: true, collective: ONDES } }

// SESSION's page, with everything a set's form loads, there or on a set's page.
export const SET_PAGE = { ...PAGE, ...ARTISTS }

// The hours and minutes of the set's duration in its form.
export const duration = () => within(screen.getByRole('group', { name: 'Durée' }))
export const durationValues = () => [duration().getByLabelText('heures'), duration().getByLabelText('minutes')].map((input) => (input as HTMLInputElement).value)

// A performer's "Candidature", which screen readers name after them.
export const applicationPicker = (name: string) => screen.getByRole('combobox', { name: `Candidature de ${name}` })
// What it shows, with spaces for the date's non-breaking ones.
export const applicationValue = (name: string) => spaced((applicationPicker(name) as HTMLInputElement).value)

// The performance types checked in the open set's « Prestation », then its « Autre », if any.
export function performance() {
  const group = within(screen.getByRole('group', { name: 'Prestation' }))
  const checked = group.getAllByRole<HTMLInputElement>('checkbox').filter((checkbox) => checkbox.checked)
  const other = (group.getByLabelText('Autre') as HTMLInputElement).value
  return [...checked.map((checkbox) => checkbox.closest('label')!.textContent), ...(other ? [other] : [])]
}

// Picks the artist named `name` in the open set's form.
export function pick(name: string) {
  fireEvent.click(screen.getByRole('combobox', { name: 'Ajouter un artiste' }))
  fireEvent.mouseDown(screen.getByRole('option', { name: new RegExp(`^${name}`) }))
}
