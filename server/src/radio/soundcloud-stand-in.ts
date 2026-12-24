import { createHash } from 'node:crypto'
import type { SoundCloudClient, TrackRead } from './soundcloud.js'
import { PREVIEW_SUFFIX, STAND_IN_TRACKS } from './stand-in-tracks.js'

// What the server uses in place of SoundCloud with SOUNDCLOUD_STAND_IN, e.g. in development and in tests, so that
// nothing reaches SoundCloud (see "SoundCloud" in the README). It accepts any credentials, and shows a track at any
// link to one: the tracks of STAND_IN_TRACKS as they are on SoundCloud, and any other with an id made up from its link,
// and a length made up from its id. Of a made-up one whose name ends with PREVIEW_SUFFIX, only a preview can be played,
// which its id says, since tracks are read by their id, without their link. It gives no streams, so nothing can be
// played. It shows a user at any link to one, with a URN made up from its name, and every user's tracks are those of
// STAND_IN_TRACKS, and only those.

// The lengths made up for tracks, in whole seconds, from 40 minutes up to 90.
const SHORTEST_S = 40 * 60
const LENGTH_SPAN_S = 50 * 60

// What a made-up id ends with when only a preview of the track can be played. The others end with 1.
const PREVIEW_ID_SUFFIX = '0000'

const hashOf = (text: string) => createHash('sha256').update(text).digest()

// The id of the track at `link`, as sets keep it.
const idAt = (link: string) =>
  STAND_IN_TRACKS.find((track) => track.link === link)?.id ??
  `${hashOf(link).readUIntBE(0, 6)}${link.endsWith(PREVIEW_SUFFIX) ? PREVIEW_ID_SUFFIX : '1'}`

function trackWithId(id: string): TrackRead {
  const known = STAND_IN_TRACKS.find((track) => track.id === id)
  if (known) return { state: 'playable', durationMs: known.durationMs }
  const durationMs = (SHORTEST_S + (hashOf(id).readUInt32BE(0) % LENGTH_SPAN_S)) * 1000
  return { state: id.endsWith(PREVIEW_ID_SUFFIX) ? 'preview' : 'playable', durationMs }
}

export const soundCloudStandIn: SoundCloudClient = {
  async checkCredentials() {
    return true
  },

  async resolveTrack(link) {
    return idAt(link)
  },

  async resolveUser(link) {
    const name = /^https:\/\/soundcloud\.com\/([^/?#]+)$/.exec(link)?.[1]
    return name ? { urn: `soundcloud:users:${hashOf(name).readUIntBE(0, 6)}`, url: `https://soundcloud.com/${name}` } : null
  },

  async readTrack(trackId) {
    return trackWithId(trackId)
  },

  async readTracks(trackIds) {
    return new Map(trackIds.map((id) => [id, trackWithId(id)]))
  },

  async userTracks() {
    return STAND_IN_TRACKS.map(({ id, link, title, createdAt, durationMs }) => ({ id, permalinkUrl: link, title, createdAt: new Date(createdAt), durationMs }))
  },

  async hlsStream() {
    throw new Error('The stand-in for SoundCloud gives no streams')
  },
}
