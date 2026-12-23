import type { Loaded } from '../../api/use-api'
import type { Schema } from '../../api/client'
import type { ComboboxFilter, ComboboxOption } from '../../combobox'
import { formatLongQuebecDay } from '../../quebec-time'
import { isPrivateTrackLink, soundcloudTrackLink, withScheme, youtubeVideoId, youtubeVideoUrl } from '../../session-links'
import { linkedSetName, titleAndDay } from './describe'
import { search } from './list'

// A set's track on SoundCloud, or its video on YouTube, as its form picks it (see "A set's form" in
// docs/design/client/admin/sessions.md): one of Parking Radio's, read from SoundCloud or YouTube, or one given by its
// link, or none. The field keeps the link the server is sent, reduced as the server reduces it (see "Links" in
// docs/design/server/sessions.md), or nothing for none.

// A track or a video, as the field lists it: its link, as a set takes it, its title, when it's dated, and the set it's
// linked to, if any.
export type Recording = {
  url: string
  title: string
  dated: string
  set: Schema<'LinkedSet'> | null
}

// A track is dated by when it was uploaded, and a video by when its live started, or else when it was published (see
// "The channel's videos" in docs/design/server/video.md).
export const trackRecording = ({ url, title, createdAt, set }: Schema<'SoundCloudTrack'>): Recording => ({
  url,
  title,
  dated: createdAt,
  set,
})
export const videoRecording = ({ url, title, liveStartedAt, publishedAt, set }: Schema<'YouTubeVideo'>): Recording => ({
  url,
  title,
  dated: liveStartedAt ?? publishedAt,
  set,
})

// What differs between the two fields.
export type RecordingKind = {
  label: string
  // What screen readers name the button that the field is folded behind (see set-form.tsx).
  unfold: string
  none: string
  // The link that `link` is, reduced as the server reduces it, or null when it isn't one.
  linkOf: (link: string) => string | null
  // What the field says when the list can't be read, with why.
  notRead: (why: string) => string
  // What the field says once it's left with what's typed but not picked, `link` once it has its `https://`, or a link to
  // one that's `set`'s, named.
  unpicked: (link: string) => string
  taken: (set: string) => string
}

export const SOUNDCLOUD: RecordingKind = {
  label: 'SoundCloud',
  unfold: 'ajouter une piste SoundCloud',
  none: 'Aucune piste SoundCloud',
  linkOf: soundcloudTrackLink,
  // Without saying that a link can be given instead: the server reads the set's new track from SoundCloud, which it
  // can't read either then, e.g. until the SoundCloud app's credentials are entered.
  notRead: (why) => `Les pistes n'ont pas pu être lues sur SoundCloud\u00a0: ${why}.`,
  unpicked: (link) =>
    isPrivateTrackLink(link)
      ? 'Ce lien est privé\u00a0: seules les pistes publiques sont acceptées.'
      : 'Choisissez une piste dans la liste, ou collez son lien sur soundcloud.com.',
  taken: (set) => `Cette piste est celle d'un autre set (${set}).`,
}

export const YOUTUBE: RecordingKind = {
  label: 'YouTube',
  unfold: 'ajouter une vidéo YouTube',
  none: 'Aucune vidéo YouTube',
  // Only links: a video's id alone, which the server takes, would be taken for a search.
  linkOf: (link) => {
    const id = youtubeVideoId(link)
    return id && youtubeVideoUrl(id)
  },
  // The server doesn't check a set's video against YouTube, so a link still does.
  notRead: (why) => `Les vidéos n'ont pas pu être lues sur YouTube\u00a0: ${why}. Collez le lien de la vidéo.`,
  unpicked: () => 'Choisissez une vidéo dans la liste, ou collez son lien.',
  taken: (set) => `Cette vidéo est celle d'un autre set (${set}).`,
}

// The options of the field, each keyed by the link the form keeps of it: "none" (''), then those read, the most recent
// first, as the server gives them. A link that isn't among them, e.g. another account's track's, or a renamed track's old
// one, isn't listed: the field only shows it, as its link, once it's picked. Those linked to another set than the one whose
// id is `setId` can't be picked, and are marked with its name, as named on the page of the session whose id is `here`,
// if it's one.
export function recordingChoices(kind: RecordingKind, loaded: Loaded<Recording[]>, setId: string | null, here: string | null) {
  const read = loaded.kind === 'loaded' ? loaded.value : []
  const listed = read.map(({ url, title, dated, set }): ComboboxOption => {
    const elsewhere = set !== null && set.id !== setId
    return { key: url, label: titleAndDay(title, dated), detail: elsewhere ? linkedSetName(set, here) : null, unavailable: elsewhere }
  })
  const byLink = new Map(listed.map((option) => [option.key, option]))
  const options = [{ key: '', label: kind.none }, ...listed]

  // As the lists are searched, by title and day, written out.
  const searched = new Map(read.map(({ url, title, dated }) => [url, [title, formatLongQuebecDay(dated)]]))
  const filter: ComboboxFilter = (options, query) => search(options, query, (option) => searched.get(option.key) ?? [option.label])
  const asLink = (typed: string) => withScheme(typed.trim())
  // A link, with or without its `https://`, stands for the one it leads to, or for itself.
  const typedOption = (query: string): ComboboxOption | null => {
    const link = kind.linkOf(asLink(query))
    return link ? (byLink.get(link) ?? { key: link, label: link }) : null
  }
  // An option that can't be picked is another set's, which its detail names.
  const unpickedError = (typed: string, unavailable: ComboboxOption | undefined) => (unavailable ? kind.taken(unavailable.detail!) : kind.unpicked(asLink(typed)))
  return { options, filter, typedOption, unpickedError }
}
