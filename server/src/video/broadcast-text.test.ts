import { describe, expect, it } from 'vitest'
import { broadcastDescription, broadcastTitle } from './broadcast-text.js'

// The text that the server suggests for a set's broadcast (see "The title and the description" in
// docs/design/server/video.md).

const DJ = { name: 'DJ Exemple', links: { instagram: 'dj.exemple', soundcloud: 'dj-exemple' } }
const COLLECTIVE = { name: 'Collectif Fictif', links: { web: 'https://collectif-fictif.example', instagram: 'collectif.fictif' } }
const START = new Date('2026-12-23T20:00:00-05:00')

describe('broadcastTitle', () => {
  it("has the performers, and the session's title for a takeover", () => {
    expect(broadcastTitle([DJ], null, START)).toBe('DJ EXEMPLE | parking.radio | 2026.12.23')
    expect(broadcastTitle([DJ, { name: 'Éloïse' }], 'COLLECTIF FICTIF TAKEOVER', START)).toBe(
      'DJ EXEMPLE & ÉLOÏSE | COLLECTIF FICTIF TAKEOVER @ parking.radio | 2026.12.23',
    )
  })

  it("has the day the session starts in Québec, when it's already the next one in UTC", () => {
    expect(broadcastTitle([DJ], null, new Date('2026-12-24T02:00:00Z'))).toBe('DJ EXEMPLE | parking.radio | 2026.12.23')
  })

  it('goes without performers once they are all deleted', () => {
    expect(broadcastTitle([], null, START)).toBe('parking.radio | 2026.12.23')
  })
})

describe('broadcastDescription', () => {
  it("has everyone's links, in the order of LINK_SITES, then Parking Radio's", () => {
    expect(broadcastDescription([DJ, COLLECTIVE])).toBe(`DJ EXEMPLE
• https://soundcloud.com/dj-exemple
• https://instagram.com/dj.exemple

COLLECTIF FICTIF
• https://instagram.com/collectif.fictif
• https://collectif-fictif.example

PARKING
• https://soundcloud.com/parkingdotradio
• https://instagram.com/parking.radio
• https://www.parking.radio

contact@parking.radio`)
  })

  it('only has the name of whoever has no links', () => {
    expect(broadcastDescription([{ name: 'DJ Exemple', links: {} }])).toMatch(/^DJ EXEMPLE\n\nPARKING\n/)
  })
})
