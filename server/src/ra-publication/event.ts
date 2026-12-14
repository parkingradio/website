import { inQuebecTime } from '../api/formats.js'
import { RA_PROMOTER_ID, RA_VENUE_ID } from '../ra-events/ra.js'
import { SYNTH_MEETUP_LINEUP, lineup } from '../sessions/lineup.js'
import type { SessionBody } from '../sessions/routes.js'

// A session's event on Resident Advisor, as RA's `EventInput`, which the bookmarklet sends to RA as it is (see "The
// event" in docs/design/server/ra-publication.md).

// One performer per line, from the session's lineup, the one its public event gives. RA needs a lineup, so a session
// without one has one of its own, unlike public events, which have none (see `lineup` in client/src/pages/programmation/
// listing.ts and `description` in events/calendar.ts).
function raLineup(session: SessionBody): string {
  const names = lineup(session.sets).map((artist) => artist.name)
  if (names.length > 0) return names.join('\n')
  return session.type === 'synth-meetup' ? SYNTH_MEETUP_LINEUP : session.title
}

// Parking Radio's links, which every one of its events on RA has.
const RA_PROMOTIONAL_LINKS = [
  { title: 'parking.radio', url: 'https://parking.radio' },
  { title: 'instagram', url: 'https://www.instagram.com/parking.radio' },
]

// Parking Radio's media links, as they're known: its YouTube channel, by its handle, e.g. "@parkingdotradio", and its
// SoundCloud account's link, each left out while it isn't known. Always a list, even an empty one: the bookmarklet's
// `fieldChanges` reports a required field that's missing as one RA changed (« le champ playerLinks est requis »).
export function raPlayerLinks({ youtubeHandle, soundcloudUrl }: { youtubeHandle?: string | null; soundcloudUrl?: string }) {
  const links = [youtubeHandle && `https://www.youtube.com/${youtubeHandle}`, soundcloudUrl]
  return links.filter((link): link is string => !!link).map((sourceId) => ({ sourceId }))
}

// `instant` in Québec time, without its offset, to the millisecond, as RA takes it, e.g. "2026-11-20T21:00:00.000".
const raTime = (instant: string) => `${inQuebecTime(instant).slice(0, 'YYYY-MM-DDTHH:MM:SS'.length)}.000`

// The event of `session`, which starts at `start` and ends at `end`, with Parking Radio's media links, `playerLinks`.
export function raEventInput(session: SessionBody, start: string, end: string, playerLinks: { sourceId: string }[]) {
  return {
    title: session.title,
    startTime: raTime(start),
    endTime: raTime(end),
    lineup: raLineup(session),
    venueId: RA_VENUE_ID,
    promoterIds: [RA_PROMOTER_ID],
    content: session.effectiveDescription,
    promotionalLinks: RA_PROMOTIONAL_LINKS,
    playerLinks,
    submissionSource: 'SUBMITEVENTPAGE' as const,
  }
}
