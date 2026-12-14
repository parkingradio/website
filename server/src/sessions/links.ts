// What the links of sessions and sets are reduced to: the id of a session's event on RA, and the link to a set's track
// on SoundCloud and the id of its video on YouTube (see "Links" in docs/design/server/sessions.md). Each function
// returns null for what it doesn't take. The client has copies of `raEventId`, `youtubeVideoId` and
// `soundcloudTrackLink`, with its pattern, in client/src/session-links.ts, which must be changed together with them.

// The address `sent` is, if it's an http(s) one.
function address(sent: string): URL | null {
  const url = URL.parse(sent)
  return url && (url.protocol === 'https:' || url.protocol === 'http:') ? url : null
}

// The host of `url`, without the `www.` or `m.` it can have.
function siteOf(url: URL): string {
  return url.hostname.replace(/^(?:www|m)\./, '')
}

const RA_EVENT_ID = /^\d{1,20}$/

// An event on RA, by its id, e.g. "6683745", or a link to its page, on ra.co or one of its subdomains, e.g.
// "https://ra.co/events/6683745" or "https://fr.ra.co/events/6683745".
export function raEventId(sent: string): string | null {
  if (RA_EVENT_ID.test(sent)) return sent
  const url = address(sent)
  const onRa = url && (url.hostname === 'ra.co' || url.hostname.endsWith('.ra.co'))
  const id = onRa ? /^\/events\/([^/]+)\/?$/.exec(url.pathname)?.[1] : undefined
  return id && RA_EVENT_ID.test(id) ? id : null
}

export function raEventUrl(id: string): string {
  return `https://ra.co/events/${id}`
}

// What a video's id on YouTube is made of, which the videos read from YouTube are checked against too (see
// video/youtube.ts).
export const YOUTUBE_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/

// A video on YouTube, by its id, or a link to it, e.g. "https://www.youtube.com/watch?v=<id>", "https://youtu.be/<id>"
// or "https://www.youtube.com/live/<id>".
export function youtubeVideoId(sent: string): string | null {
  if (YOUTUBE_VIDEO_ID.test(sent)) return sent
  const url = address(sent)
  if (!url) return null
  let id: string | null | undefined
  if (siteOf(url) === 'youtu.be') id = /^\/([^/]+)\/?$/.exec(url.pathname)?.[1]
  else if (siteOf(url) === 'youtube.com') {
    id = /^\/watch\/?$/.test(url.pathname) ? url.searchParams.get('v') : /^\/(?:live|shorts|embed)\/([^/]+)\/?$/.exec(url.pathname)?.[1]
  }
  return id && YOUTUBE_VIDEO_ID.test(id) ? id : null
}

export function youtubeVideoUrl(id: string): string {
  return `https://www.youtube.com/watch?v=${id}`
}

// A set's cover: its video's thumbnail on YouTube, at its 1280 × 720 size, or null without a video (see "Covers" in
// docs/design/server/sessions.md).
export function setCover(youtubeVideoId: string | null): string | null {
  return youtubeVideoId === null ? null : `https://i.ytimg.com/vi/${youtubeVideoId}/maxresdefault.jpg`
}

// A link to a track on soundcloud.com, e.g. "https://soundcloud.com/parkingdotradio/3tons", or a private track's private
// link, which ends with its secret, e.g. "https://soundcloud.com/parkingdotradio/3tons/s-AbC123". Parameters, e.g.
// "?si=...", are allowed. Whether it's a track is up to SoundCloud: this only checks that it can be one.
const SOUNDCLOUD_TRACK_LINK = /^https?:\/\/(?:www\.|m\.)?soundcloud\.com(\/[^/?#\s]+\/[^/?#\s]+(?:\/s-[^/?#\s]+)?)\/?(?:[?#]\S*)?$/

// The link to a track on SoundCloud, reduced to "https://soundcloud.com/<account>/<track>", with "/s-<secret>" for a
// private link.
export function soundcloudTrackLink(sent: string): string | null {
  const path = SOUNDCLOUD_TRACK_LINK.exec(sent)?.[1]
  return path ? `https://soundcloud.com${path}` : null
}

// The secret of `link`, a track's link as `soundcloudTrackLink` reduces it, e.g. "s-AbC123", or null for a public link.
export function trackLinkSecret(link: string): string | null {
  return /^https:\/\/soundcloud\.com\/[^/]+\/[^/]+\/(s-[^/]+)$/.exec(link)?.[1] ?? null
}

// `link`, a track's link as `soundcloudTrackLink` reduces it, without its secret, if it's a private link: its third
// segment, never the track's name, which can start with "s-" too.
export function withoutTrackSecret(link: string): string {
  return link.replace(/^(https:\/\/soundcloud\.com\/[^/]+\/[^/]+)\/s-[^/]+$/, '$1')
}

// The link a set whose track's link is `link` takes when SoundCloud gives the track's link as `permalink`, e.g. once the
// track is renamed (see "Links" in docs/design/server/sessions.md): `permalink`, reduced, with the secret of `link`, if
// it's a private link, rather than any of its own. Null when `permalink` isn't a track's link.
export function followedTrackLink(link: string, permalink: string): string | null {
  const reduced = soundcloudTrackLink(permalink)
  if (!reduced) return null
  const secret = trackLinkSecret(link)
  return secret ? `${withoutTrackSecret(reduced)}/${secret}` : withoutTrackSecret(reduced)
}

// Whether `link`, a track's link as `soundcloudTrackLink` reduces it, is a private link, which ends with its secret, as
// its third segment: the public mustn't be given it (see "What's public" in docs/design/server/events.md).
export function isPrivateTrackLink(link: string): boolean {
  return trackLinkSecret(link) !== null
}
