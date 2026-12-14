import { createHash } from 'node:crypto'
import type { SoundCloudClient, TrackRead } from './soundcloud.js'
import { trackLinkSecret, withoutTrackSecret } from '../sessions/links.js'
import { PREVIEW_SUFFIX, RENAMED_STAND_IN_TRACK, STAND_IN_TRACKS } from './stand-in-tracks.js'

// What the server uses in place of SoundCloud with SOUNDCLOUD_STAND_IN, e.g. in development and in tests, so that nothing
// reaches SoundCloud (see "SoundCloud" in the README). It accepts any credentials, and shows a track at any link to one:
// the tracks of STAND_IN_TRACKS as they are on SoundCloud, and any other with an id and a length made up from its link,
// the same for its private link. Of a made-up one whose name ends with PREVIEW_SUFFIX, only a preview can be played. It
// gives no streams, so nothing can be played. It shows a user at any link to one, with a URN made up from its name, and
// every user's tracks are those of STAND_IN_TRACKS, and only those.
//
// The track of STAND_IN_TRACKS that was renamed, RENAMED_STAND_IN_TRACK, is read, and listed, at its new link only, as
// SoundCloud does, which shows nothing at the old one, and gives its new link when it's read by its id. Unlike
// SoundCloud, it's still resolved at its old link, so that a set can be given it, as a set given it before it was
// renamed: its link is then followed (see "Links" in docs/design/server/sessions.md).

// The lengths made up for tracks, in whole seconds, from 40 minutes up to 90.
const SHORTEST_S = 40 * 60
const LENGTH_SPAN_S = 50 * 60

const known = new Map(STAND_IN_TRACKS.map((track) => [track.link, track]))
const knownById = new Map(STAND_IN_TRACKS.map((track) => [track.id, track]))

// The track at `link`, as sets keep it: its id, its length, and whether only a preview can be played.
function trackAt(link: string): { id: string; durationMs: number; preview: boolean } {
  const track = withoutTrackSecret(link)
  const found = known.get(track)
  if (found) return { id: found.id, durationMs: found.durationMs, preview: false }
  const hash = hashOf(track)
  return { id: String(hash.readUIntBE(0, 6)), durationMs: (SHORTEST_S + (hash.readUInt32BE(6) % LENGTH_SPAN_S)) * 1000, preview: track.endsWith(PREVIEW_SUFFIX) }
}

const hashOf = (text: string) => createHash('sha256').update(text).digest()

export const soundCloudStandIn: SoundCloudClient = {
  async checkCredentials() {
    return true
  },

  async resolveTrack(link) {
    return withoutTrackSecret(link) === RENAMED_STAND_IN_TRACK.formerLink ? RENAMED_STAND_IN_TRACK.id : trackAt(link).id
  },

  async resolveUser(link) {
    const name = /^https:\/\/soundcloud\.com\/([^/?#]+)$/.exec(link)?.[1]
    return name ? { urn: `soundcloud:users:${hashOf(name).readUIntBE(0, 6)}`, url: `https://soundcloud.com/${name}` } : null
  },

  async readTrack(link, trackId): Promise<TrackRead> {
    const { id, durationMs, preview } = trackAt(link)
    // As SoundCloud, a link that leads to another track is as if the set's track were gone.
    if (id !== trackId) return { state: 'missing', durationMs: null, secretToken: null }
    // A private link's secret, which streams would take, as SoundCloud gives it.
    const secretToken = trackLinkSecret(link)
    return { state: preview ? 'preview' : 'playable', durationMs, secretToken }
  },

  async trackLink(trackId) {
    return knownById.get(trackId)?.link ?? null
  },

  async userTracks() {
    return STAND_IN_TRACKS.map(({ id, link, title, createdAt, durationMs }) => ({ id, permalinkUrl: link, title, createdAt: new Date(createdAt), durationMs }))
  },

  async hlsStream() {
    throw new Error('The stand-in for SoundCloud gives no streams')
  },
}
