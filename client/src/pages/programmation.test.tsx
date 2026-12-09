import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Schema } from '../api/client'
import { ConfigContext } from '../config-context'
import type { ConfigState } from '../config-context'
import { configWith, mockFetch, requestsTo } from '../test-utils'
import { Programmation, ProgrammationList } from './programmation'
import { eventsListing } from './programmation/listing'

// A public event, with no sets, lineup, flyer or event on RA unless it's given them.
function publicEvent(fields: Partial<Schema<'Event'>> & Pick<Schema<'Event'>, 'id' | 'title' | 'start' | 'end'>): Schema<'Event'> {
  return { type: 'other', takeover: null, cancelled: false, description: '', flyer: null, raEvent: null, sets: [], lineup: [], ...fields }
}

// A lineup, as the server gives it.
const lineupOf = (names: string[]) => names.map((name) => ({ id: name.toLowerCase(), name }))

// A set of a public event, played by these artists, unless it's cancelled.
function publicSet(names: string[], cancelled = false): Schema<'EventSet'> {
  return {
    id: names.join('-'),
    performers: names.map((name) => ({ id: name.toLowerCase(), name })),
    durationMinutes: 60,
    performanceTypes: [],
    otherPerformanceType: '',
    genres: [],
    cancelled,
    soundcloudTrack: null,
    youtubeVideo: null,
    cover: null,
  }
}

// The public events as the server gives them: the upcoming ones the soonest first, and the past ones the most recent
// first.
const events: Schema<'Events'> = {
  ok: true,
  upcoming: [
    publicEvent({
      id: 'mixes',
      title: 'GUEST MIXES',
      type: 'guest-mixes',
      start: '2026-10-03T21:00:00-04:00',
      end: '2026-10-03T23:30:00-04:00',
      flyer: { 320: '/api/events/flyers/mixes/w320.v2.webp', 1280: '/api/events/flyers/mixes/w1280.v2.webp' },
      raEvent: 'https://ra.co/events/2201001',
      // Brume plays twice, and Dune's set is cancelled.
      sets: [publicSet(['Aurore', 'Brume']), publicSet(['Dune'], true), publicSet(['Brume', 'Cyan'])],
      lineup: lineupOf(['Aurore', 'Brume', 'Cyan']),
    }),
    publicEvent({ id: 'meetup', title: 'SYNTH MEETUPS', type: 'synth-meetup', start: '2026-10-07T18:00:00-04:00', end: '2026-10-07T21:00:00-04:00' }),
    publicEvent({
      id: 'cancelled',
      title: 'HAUTE RIVE TAKEOVER',
      type: 'takeover',
      takeover: { id: 'haute-rive', name: 'Haute Rive' },
      start: '2026-10-10T20:00:00-04:00',
      end: '2026-10-10T22:00:00-04:00',
      cancelled: true,
      raEvent: 'https://ra.co/events/2201002',
      sets: [publicSet(['Écume'], true)],
    }),
    publicEvent({
      id: 'cancelled-meetup',
      title: 'SYNTH MEETUPS',
      type: 'synth-meetup',
      start: '2026-10-14T18:00:00-04:00',
      end: '2026-10-14T21:00:00-04:00',
      cancelled: true,
    }),
    publicEvent({ id: 'workshop', title: 'ATELIER DE PARKING.RADIO', start: '2026-11-07T14:00:00-05:00', end: '2026-11-07T16:00:00-05:00' }),
  ],
  past: [
    publicEvent({
      id: 'played',
      title: 'LIVE PERFORMANCE',
      type: 'live-performance',
      start: '2026-09-05T20:00:00-04:00',
      end: '2026-09-05T21:00:00-04:00',
      sets: [publicSet(['Ondine'])],
      lineup: lineupOf(['Ondine']),
    }),
  ],
}

const eventTitles = () => screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)

// The configuration, as it is while it's loading, and once it couldn't be fetched, which the page doesn't wait for.
const LOADING: ConfigState = { kind: 'loading' }
const FAILED: ConfigState = { kind: 'failed' }

function renderPage(config: ConfigState = configWith({})) {
  return render(
    <ConfigContext value={config}>
      <Programmation />
    </ConfigContext>,
  )
}

describe('Programmation', () => {
  it.each([
    ['while the configuration is still loading', LOADING],
    ['once the configuration could not be fetched', FAILED],
  ])('loads the public events %s', async (_, config) => {
    mockFetch({ '/api/events': events })
    renderPage(config)

    expect(await screen.findByRole('heading', { name: 'GUEST MIXES' })).toBeInTheDocument()
    expect(requestsTo('GET', '/api/events')).toHaveLength(1)
  })

  it('links to the calendar feed, whether the events are loading, loaded or not', async () => {
    const webcal = `webcal://${location.host}/calendar.ics`
    const subscribe = () => screen.queryByRole('link', { name: "s'abonner au calendrier" })

    mockFetch({ '/api/events': events })
    const loaded = renderPage()
    expect(screen.getByText('Chargement…')).toBeInTheDocument()
    expect(subscribe()).toHaveAttribute('href', webcal)
    expect(await screen.findByRole('heading', { name: 'GUEST MIXES' })).toBeInTheDocument()
    expect(subscribe()).toHaveAttribute('href', webcal)
    loaded.unmount()

    mockFetch({ '/api/events': { ok: false, error: 'Events are unavailable right now' } })
    renderPage()
    expect(await screen.findByText(/La programmation n'a pas pu être chargée/)).toBeInTheDocument()
    expect(subscribe()).toHaveAttribute('href', webcal)
  })

  it('points to Resident Advisor when the events cannot be loaded', async () => {
    mockFetch({ '/api/events': { ok: false, error: 'Events are unavailable right now' } })
    renderPage()

    expect(await screen.findByRole('link', { name: /Resident Advisor/ })).toHaveAttribute(
      'href',
      'https://ra.co/promoters/183980',
    )
  })
})

describe('ProgrammationList', () => {
  const rowOf = (id: string) => screen.getAllByRole('listitem')[events.upcoming.findIndex((event) => event.id === id)]

  it('lists upcoming events in the order the server gives, the soonest first, grouped by month, cancelled ones included', () => {
    render(<ProgrammationList {...eventsListing(events)} />)
    expect(eventTitles()).toEqual(['GUEST MIXES', 'SYNTH MEETUPS', '[CANCELLED] HAUTE RIVE TAKEOVER', '[CANCELLED] SYNTH MEETUPS', 'ATELIER DE parking.radio'])
    const months = screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)
    expect(months).toEqual(['octobre 2026', 'novembre 2026'])
  })

  it('shows past events, the most recent first, when switching to "passés"', () => {
    render(<ProgrammationList {...eventsListing(events)} />)
    fireEvent.click(screen.getByRole('button', { name: 'passés' }))
    expect(eventTitles()).toEqual(['LIVE PERFORMANCE'])
    expect(screen.getByRole('listitem')).toHaveTextContent('Ondine')
  })

  it('shows the times of each event, without a venue or a city, which are always the studio', () => {
    render(<ProgrammationList {...eventsListing(events)} />)
    expect(rowOf('mixes').querySelector('.event-meta')).toHaveTextContent(/^21 h – 23 h 30$/)
  })

  it('shows the lineup the server gives', () => {
    render(<ProgrammationList {...eventsListing(events)} />)
    expect(rowOf('mixes').querySelector('.event-lineup')).toHaveTextContent(/^Aurore \/ Brume \/ Cyan$/)
  })

  it("shows OPEN JAM as the lineup of a synth meetup without one, unless it's cancelled, and no lineup otherwise", () => {
    render(<ProgrammationList {...eventsListing(events)} />)
    expect(rowOf('meetup').querySelector('.event-lineup')).toHaveTextContent(/^OPEN JAM$/)
    for (const id of ['cancelled', 'cancelled-meetup', 'workshop']) expect(rowOf(id).querySelector('.event-lineup')).toBeNull()
  })

  it('shows the flyer from the server, at its smallest size, loaded once it comes into view, or a placeholder', () => {
    render(<ProgrammationList {...eventsListing(events)} />)
    const flyer = rowOf('mixes').querySelector('.event-flyer img')!
    expect(flyer).toHaveAttribute('src', '/api/events/flyers/mixes/w320.v2.webp')
    expect(flyer).toHaveAttribute('loading', 'lazy')
    expect(rowOf('meetup').querySelector('.event-flyer')).toHaveClass('placeholder')
  })

  it('links the flyer, the title and « voir sur RA » to the event on RA when it has one', () => {
    render(<ProgrammationList {...eventsListing(events)} />)
    const links = within(rowOf('mixes')).getAllByRole('link', { hidden: true })
    expect(links).toHaveLength(3)
    for (const link of links) expect(link).toHaveAttribute('href', 'https://ra.co/events/2201001')
    expect(within(rowOf('mixes')).getByRole('link', { name: 'GUEST MIXES sur RA' })).toHaveTextContent('voir sur RA →')
    expect(within(rowOf('cancelled')).getByRole('link', { name: '[CANCELLED] HAUTE RIVE TAKEOVER sur RA' })).toBeInTheDocument()
  })

  it('links nothing for an event without an event on RA', () => {
    render(<ProgrammationList {...eventsListing({ ...events, upcoming: [{ ...events.upcoming[0], raEvent: null }] })} />)
    const row = screen.getByRole('listitem')
    expect(within(row).queryAllByRole('link', { hidden: true })).toHaveLength(0)
    expect(within(row).getByRole('heading')).toHaveTextContent('GUEST MIXES')
    expect(row.querySelector('.event-flyer img')).toHaveAttribute('src', '/api/events/flyers/mixes/w320.v2.webp')
    expect(row).not.toHaveTextContent('voir sur RA')
  })

  it("links to the promoter's Resident Advisor page", () => {
    render(<ProgrammationList {...eventsListing(events)} />)
    expect(screen.getByRole('link', { name: /parking.radio sur Resident Advisor/ })).toHaveAttribute('href', 'https://ra.co/promoters/183980')
  })

  it('always writes parking.radio in lowercase', () => {
    const event = { ...events.upcoming[0], title: 'GUEST MIXES - PARKING.RADIO', lineup: lineupOf(['Parking.radio crew']) }
    render(<ProgrammationList {...eventsListing({ ...events, upcoming: [event] })} />)
    const row = screen.getByRole('listitem')
    expect(within(row).getByRole('heading')).toHaveTextContent('GUEST MIXES - parking.radio')
    expect(row).toHaveTextContent('parking.radio crew')
    expect(row.textContent).not.toMatch(/Parking\.Radio|PARKING\.RADIO|Parking\.radio/)
  })

  it("shows days and times in Québec time, whatever the browser's time zone", async () => {
    // Loaded again in Tokyo's time zone, since formatters keep the one they're created in, where 22:00 on October 31 in
    // Québec is already 11:00 on November 1.
    vi.stubEnv('TZ', 'Asia/Tokyo')
    vi.resetModules()
    try {
      const { ProgrammationList: TokyoList } = await import('./programmation')
      const halloween = publicEvent({ id: 'halloween', title: 'Halloween', start: '2026-10-31T22:00:00-04:00', end: '2026-11-01T02:00:00-05:00' })
      render(<TokyoList {...eventsListing({ ...events, upcoming: [halloween] })} />)

      expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toEqual(['octobre 2026'])
      const row = screen.getByRole('heading', { name: 'Halloween' }).closest('li')!
      expect(row.querySelector('.event-date')).toHaveTextContent('sam31oct')
      expect(row).toHaveTextContent('22 h – 2 h')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('says so when nothing is coming up', () => {
    render(<ProgrammationList {...eventsListing({ ...events, upcoming: [] })} />)
    expect(screen.getByText(/Rien de prévu/)).toBeInTheDocument()
  })
})
