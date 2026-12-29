import { quebecDay } from '../api/formats.js'
import type { Reference } from '../api/schemas.js'
import { LINK_SITES } from '../artists/profile.js'
import type { Profile } from '../artists/profile.js'

// The title and the description that the server suggests for a set's broadcast on YouTube (see "The title and the
// description" in docs/design/server/video.md).

// A performer of the set, or the collective whose takeover it's part of, with the links of their profile.
export type Credited = Pick<Profile, 'name' | 'links'>

// Parking Radio's own section, which ends every description.
const PARKING_RADIO = `PARKING
• https://soundcloud.com/parkingdotradio
• https://instagram.com/parking.radio
• https://www.parking.radio

contact@parking.radio`

// The title of the broadcast of a set of `performers`, in a session that starts at `start`, called `takeover` when it's a
// takeover, and null otherwise.
export function broadcastTitle(performers: Pick<Reference, 'name'>[], takeover: string | null, start: Date): string {
  const names = performers.map(({ name }) => name.toUpperCase()).join(' & ')
  const where = takeover === null ? 'parking.radio' : `${takeover} @ parking.radio`
  // Without a name once they're all deleted.
  return [names, where, quebecDay(start).replaceAll('-', '.')].filter(Boolean).join(' | ')
}

// The description, with a section for each of `credited`, in order, which only has their name without links.
export function broadcastDescription(credited: Credited[]): string {
  const sections = credited.map(({ name, links }) => [name.toUpperCase(), ...linksOf(links).map((link) => `• ${link}`)].join('\n'))
  return [...sections, PARKING_RADIO].join('\n\n')
}

// The addresses of a profile's links, in the order of LINK_SITES.
function linksOf(links: Profile['links']): string[] {
  return LINK_SITES.flatMap(({ id, url }) => (links[id] ? [url(links[id])] : []))
}
