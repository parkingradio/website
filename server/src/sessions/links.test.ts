import { describe, expect, it } from 'vitest'
import { followedTrackLink, isPrivateTrackLink, raEventId, soundcloudTrackLink, trackLinkSecret, withoutTrackSecret, youtubeVideoId } from './links.js'

// What the links of sessions and sets are reduced to (see "Links" in docs/design/server/sessions.md).

describe('raEventId', () => {
  it.each([
    ['6683745', '6683745'],
    ['https://ra.co/events/6683745', '6683745'],
    ['https://www.ra.co/events/6683745/', '6683745'],
    ['http://ra.co/events/6683745?utm=x#top', '6683745'],
    ['https://fr.ra.co/events/6683745', '6683745'],
  ])('reduces %s to its id', (sent, id) => {
    expect(raEventId(sent)).toBe(id)
  })

  it.each([
    ['an id that is not only digits', '6683745a'],
    ['an id that is too long', '1'.repeat(21)],
    ['a link to another page of RA', 'https://ra.co/promoters/183980'],
    ['a link to an event with another id', 'https://ra.co/events/abc'],
    ['a link to another site', 'https://example.com/events/6683745'],
    ['a link to a site whose name ends like RA\'s', 'https://notra.co/events/6683745'],
    ['a link to a subdomain of another site', 'https://ra.co.example.com/events/6683745'],
    ['a link that is not http', 'ftp://ra.co/events/6683745'],
    ['a link to a page under the event', 'https://ra.co/events/6683745/tickets'],
  ])('refuses %s', (_, sent) => {
    expect(raEventId(sent)).toBeNull()
  })
})

describe('youtubeVideoId', () => {
  const id = 'dQw4w9WgXcQ'
  it.each([
    id,
    'a-b_c-d_e-f',
    `https://www.youtube.com/watch?v=${id}`,
    `https://youtube.com/watch?feature=share&v=${id}&t=42`,
    `https://m.youtube.com/watch?v=${id}`,
    `https://youtu.be/${id}?si=abc`,
    `https://www.youtube.com/live/${id}?si=abc`,
    `https://www.youtube.com/shorts/${id}/`,
    `https://www.youtube.com/embed/${id}`,
    `http://youtube.com/watch/?v=${id}`,
  ])('reduces %s to its id', (sent) => {
    expect(youtubeVideoId(sent)).toBe(sent.includes('a-b_c') ? 'a-b_c-d_e-f' : id)
  })

  it.each([
    ['an id that is too short', 'dQw4w9WgXc'],
    ['an id with other characters', 'dQw4w9WgX.Q'],
    ['a link without a video', 'https://www.youtube.com/watch'],
    ['a link to a channel', 'https://www.youtube.com/@parkingradio'],
    ['a link to a playlist', 'https://www.youtube.com/playlist?list=PL123'],
    ['a link to another site', `https://example.com/watch?v=${id}`],
    ['a link with a path under the video', `https://youtu.be/${id}/more`],
  ])('refuses %s', (_, sent) => {
    expect(youtubeVideoId(sent)).toBeNull()
  })
})

describe('soundcloudTrackLink', () => {
  it.each([
    ['https://soundcloud.com/parkingdotradio/3tons', 'https://soundcloud.com/parkingdotradio/3tons'],
    ['https://www.soundcloud.com/parkingdotradio/3tons/', 'https://soundcloud.com/parkingdotradio/3tons'],
    ['http://m.soundcloud.com/parkingdotradio/3tons?si=abc&utm_source=x', 'https://soundcloud.com/parkingdotradio/3tons'],
    ['https://soundcloud.com/parkingdotradio/3tons/s-AbC123?si=abc', 'https://soundcloud.com/parkingdotradio/3tons/s-AbC123'],
  ])('reduces %s', (sent, link) => {
    expect(soundcloudTrackLink(sent)).toBe(link)
  })

  it.each([
    ['a link to an account', 'https://soundcloud.com/parkingdotradio'],
    ['a link to a playlist', 'https://soundcloud.com/parkingdotradio/sets/rotation'],
    ['a short link, as the app shares them', 'https://on.soundcloud.com/AbCdE'],
    ['a link to another site', 'https://example.com/parkingdotradio/3tons'],
    ['something that is not a link', 'parkingdotradio/3tons'],
  ])('refuses %s', (_, sent) => {
    expect(soundcloudTrackLink(sent)).toBeNull()
  })
})

describe('isPrivateTrackLink', () => {
  it('tells a private link by the secret it ends with', () => {
    expect(isPrivateTrackLink('https://soundcloud.com/parkingdotradio/3tons/s-AbC123')).toBe(true)
  })

  it.each([
    ['a public link', 'https://soundcloud.com/parkingdotradio/3tons'],
    ['a track whose name starts with s-', 'https://soundcloud.com/parkingdotradio/s-mix'],
    ['an account whose name starts with s-', 'https://soundcloud.com/s-acct/track'],
  ])("doesn't take %s for one", (_, link) => {
    expect(isPrivateTrackLink(link)).toBe(false)
  })
})

describe('trackLinkSecret', () => {
  it.each([
    ['https://soundcloud.com/parkingdotradio/3tons/s-AbC123', 's-AbC123'],
    ['https://soundcloud.com/parkingdotradio/3tons', null],
    ['https://soundcloud.com/parkingdotradio/s-mix', null],
  ])('gives the secret of %s', (link, secret) => {
    expect(trackLinkSecret(link)).toBe(secret)
  })
})

describe('withoutTrackSecret', () => {
  it.each([
    ['https://soundcloud.com/a/3tons/s-AbC123', 'https://soundcloud.com/a/3tons'],
    ['https://soundcloud.com/a/3tons', 'https://soundcloud.com/a/3tons'],
    ['https://soundcloud.com/a/s-kape', 'https://soundcloud.com/a/s-kape'],
    ['https://soundcloud.com/a/s-kape/s-AbC123', 'https://soundcloud.com/a/s-kape'],
  ])('reduces %s to %s', (link, reduced) => {
    expect(withoutTrackSecret(link)).toBe(reduced)
  })
})

describe('followedTrackLink', () => {
  it.each([
    ['a public link', 'https://soundcloud.com/parkingdotradio/jrom', 'https://soundcloud.com/parkingdotradio/relikist?utm_medium=api', 'https://soundcloud.com/parkingdotradio/relikist'],
    ['a public link, the same', 'https://soundcloud.com/parkingdotradio/jrom', 'http://soundcloud.com/parkingdotradio/jrom/', 'https://soundcloud.com/parkingdotradio/jrom'],
    [
      "a private link, which keeps its secret rather than SoundCloud's",
      'https://soundcloud.com/parkingdotradio/jrom/s-AbC123',
      'https://soundcloud.com/parkingdotradio/relikist/s-XyZ789',
      'https://soundcloud.com/parkingdotradio/relikist/s-AbC123',
    ],
    ['a private link, of a track SoundCloud gives without one', 'https://soundcloud.com/a/jrom/s-AbC123', 'https://soundcloud.com/b/relikist', 'https://soundcloud.com/b/relikist/s-AbC123'],
    ['a public link, of a track SoundCloud gives with a secret', 'https://soundcloud.com/a/jrom', 'https://soundcloud.com/a/relikist/s-XyZ789', 'https://soundcloud.com/a/relikist'],
    ['a public link to a track whose name starts with s-', 'https://soundcloud.com/a/s-kape', 'https://soundcloud.com/a/s-kape', 'https://soundcloud.com/a/s-kape'],
    ['a public link, to a track renamed to a name that starts with s-', 'https://soundcloud.com/a/jrom', 'https://soundcloud.com/a/s-kape', 'https://soundcloud.com/a/s-kape'],
    ['a private link to a track whose name starts with s-', 'https://soundcloud.com/a/s-kape/s-AbC123', 'https://soundcloud.com/a/s-kape', 'https://soundcloud.com/a/s-kape/s-AbC123'],
    [
      'a private link to a track whose name starts with s-, which SoundCloud gives with a secret',
      'https://soundcloud.com/a/s-kape/s-AbC123',
      'https://soundcloud.com/a/s-kape/s-XyZ789',
      'https://soundcloud.com/a/s-kape/s-AbC123',
    ],
  ])('gives the link a set takes, for %s', (_, link, permalink, followed) => {
    expect(followedTrackLink(link, permalink)).toBe(followed)
  })

  it("gives null for a link that isn't a track's", () => {
    expect(followedTrackLink('https://soundcloud.com/a/jrom', 'https://soundcloud.com/a')).toBeNull()
  })
})
