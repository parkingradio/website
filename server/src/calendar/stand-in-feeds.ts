// The links of the calendar feeds that the stand-in for calendars gives itself, without reading them (see
// calendar-stand-in.ts): links on STAND_IN_HOST, whose `event` parameters are their events, e.g. those of the feed the
// seed adds (see e2e/seed.ts). On its own, without imports, so that both can import it, without what the stand-in
// imports.

// A host that can't be reached, since `.invalid` is reserved for that (RFC 2606).
export const STAND_IN_HOST = 'calendar.stand-in.invalid'

// An event of a stand-in feed: from `start` to `end`, excluded, both in Québec time, either days, "YYYY-MM-DD", for an
// event that takes whole days, or dates and times, "YYYY-MM-DDTHH:MM", and its title, which can be empty.
export type StandInEvent = { start: string; end: string; title: string }

// The link of a stand-in feed, `name`, which only tells it apart from others, whose events are `events`: each one is an
// `event` parameter, its start, its end and its title, in that order, separated by "/", which the title can have too.
export function standInLink(name: string, events: StandInEvent[]): string {
  const query = new URLSearchParams(events.map(({ start, end, title }) => ['event', `${start}/${end}/${title}`]))
  return `https://${STAND_IN_HOST}/${encodeURIComponent(name)}.ics?${query}`
}

// The events of a stand-in feed's link, as `standInLink` makes them, or null for a link that isn't on STAND_IN_HOST.
export function standInEvents(link: string): StandInEvent[] | null {
  const url = new URL(link)
  if (url.hostname !== STAND_IN_HOST) return null
  return url.searchParams.getAll('event').map((event) => {
    const [start = '', end = '', ...title] = event.split('/')
    return { start, end, title: title.join('/') }
  })
}
