import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Schema } from '../api/client'
import { ConfigContext } from '../config-context'
import type { ConfigState } from '../config-context'
import { configWith, mockFetch, requestsTo, spaced, stubMatchMedia, tabShown } from '../test-utils'
import { Programmation, ProgrammationPage } from './programmation'
import { EVERY_EVENT } from './programmation/events'

// Programmation, and which of its versions it shows (see docs/design/client/programmation.md). The legacy one is tested in
// programmation-legacy.test.tsx.

// A public event, of type `other`, with no lineup, flyer or event on RA unless it's given them.
function publicEvent(fields: Partial<Schema<'Event'>> & Pick<Schema<'Event'>, 'id' | 'title' | 'start' | 'end'>): Schema<'Event'> {
  return { type: 'other', takeover: null, cancelled: false, description: '', flyer: null, raEvent: null, sets: [], lineup: [], ...fields }
}

const namedLineup = (names: string[]) => names.map((name) => ({ id: name.toLowerCase(), name }))

// The public events as the server gives them, on Thursday, October 1, 2026 (see TODAY).
const events: Schema<'Events'> = {
  ok: true,
  upcoming: [
    publicEvent({
      id: 'meetup',
      title: 'SYNTH MEETUPS',
      type: 'synth-meetup',
      start: '2026-10-03T18:00:00-04:00',
      end: '2026-10-03T21:00:00-04:00',
      raEvent: 'https://ra.co/events/2201003',
    }),
    publicEvent({
      id: 'mixes',
      title: 'GUEST MIXES',
      type: 'guest-mixes',
      start: '2026-10-03T21:00:00-04:00',
      end: '2026-10-03T23:30:00-04:00',
      flyer: { 320: '/api/events/flyers/mixes/w320.v2.webp', 1280: '/api/events/flyers/mixes/w1280.v2.webp' },
      raEvent: 'https://ra.co/events/2201001',
      lineup: namedLineup(['Aurore', 'Brume', 'Cyan']),
    }),
    publicEvent({
      id: 'cancelled',
      title: 'HAUTE RIVE TAKEOVER',
      type: 'takeover',
      takeover: { id: 'haute-rive', name: 'Haute Rive' },
      start: '2026-10-10T20:00:00-04:00',
      end: '2026-10-10T22:00:00-04:00',
      cancelled: true,
      raEvent: 'https://ra.co/events/2201002',
      // Its set is cancelled with it, so its lineup is empty.
      sets: [
        {
          id: 'ecume',
          performers: namedLineup(['Écume']),
          durationMinutes: 60,
          performanceTypes: [],
          otherPerformanceType: '',
          genres: [],
          cancelled: true,
          soundcloudTrack: null,
          youtubeVideo: null,
          youtubeVideoOffsetMs: 0,
          cover: null,
          staffPick: false,
        },
      ],
    }),
    publicEvent({ id: 'workshop', title: 'ATELIER DE DJing', start: '2026-11-07T14:00:00-05:00', end: '2026-11-07T16:00:00-05:00' }),
  ],
  past: [
    publicEvent({
      id: 'played',
      title: 'LIVE PERFORMANCE',
      type: 'live-performance',
      start: '2026-09-05T20:00:00-04:00',
      end: '2026-09-05T21:00:00-04:00',
      lineup: namedLineup(['Ondine']),
    }),
  ],
}

// Noon on Thursday, October 1, 2026, in Québec.
const TODAY = new Date('2026-10-01T12:00:00-04:00')

const LOADING: ConfigState = { kind: 'loading' }
// What the new page asks for: every event, from the start of 2000 in Québec.
const EVERY_EVENT_URL = `/api/events?${new URLSearchParams(EVERY_EVENT)}`
const ON = configWith({ 'nouvelle-programmation': true })

function renderPage(config: ConfigState) {
  return render(
    <ConfigContext value={config}>
      <Programmation />
    </ConfigContext>,
  )
}

const renderList = (data: Schema<'Events'> = events) => render(<ProgrammationPage upcoming={data.upcoming} past={data.past} />)

// The lines of the list, and the line of the event whose title is `title`.
const lines = () => [...document.querySelectorAll<HTMLElement>('.month li.event')]
const lineOf = (title: string) => lines().find((line) => line.querySelector('.tag.title')?.textContent === title)!
const lineTitles = () => lines().map((line) => line.querySelector('.tag.title')!.textContent)
const counts = () => document.querySelector('.counts')!.textContent
const category = (name: RegExp) => within(screen.getByRole('group', { name: 'catégories' })).getByRole('button', { name })
const search = () => screen.getByRole('textbox', { name: 'Rechercher un artiste ou un événement' })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(TODAY)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('Programmation', () => {
  it('only says that it is loading until it knows whether the flag is on, and then asks for every event', async () => {
    mockFetch({ [EVERY_EVENT_URL]: events })
    const page = renderPage(LOADING)

    // Without a title or a link, which differ between its two versions, and without asking for events, which differ too.
    expect(screen.getByText('Chargement…')).toBeInTheDocument()
    expect(screen.queryByRole('heading')).toBeNull()
    expect(screen.queryByRole('link')).toBeNull()
    expect(vi.mocked(fetch)).not.toHaveBeenCalled()

    page.rerender(
      <ConfigContext value={ON}>
        <Programmation />
      </ConfigContext>,
    )
    expect(await screen.findByRole('textbox', { name: 'Rechercher un artiste ou un événement' })).toBeInTheDocument()
    expect(requestsTo('GET', EVERY_EVENT_URL)).toHaveLength(1)
    expect(requestsTo('GET', '/api/events')).toHaveLength(0)
  })

  it.each([
    ['is off', configWith({})],
    ["can't be known", { kind: 'failed' } as const],
  ])('shows the legacy page when the flag %s, which asks for the events without a time range', async (_, config) => {
    mockFetch({ '/api/events': events })
    renderPage(config)

    // Its titles are headings, which the new page's aren't.
    expect(await screen.findByRole('heading', { level: 3, name: 'GUEST MIXES' })).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(requestsTo('GET', '/api/events')).toHaveLength(1)
  })

  it('shows the new page once the flag is on, saying that it is loading until then, or that the events could not be', async () => {
    mockFetch({ [EVERY_EVENT_URL]: events })
    const loaded = renderPage(ON)
    expect(screen.getByText('Chargement…')).toBeInTheDocument()
    expect(await screen.findByRole('textbox', { name: 'Rechercher un artiste ou un événement' })).toBeInTheDocument()
    expect(lineTitles()).toEqual(['SYNTH MEETUPS', 'GUEST MIXES', 'HAUTE RIVE TAKEOVER', 'ATELIER DE DJing'])
    loaded.unmount()

    mockFetch({ [EVERY_EVENT_URL]: { ok: false, error: 'Events are unavailable right now' } })
    renderPage(ON)
    expect(await screen.findByText(/La programmation n'a pas pu être chargée/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Programmation' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Resident Advisor\s↗$/ })).toHaveAttribute('href', 'https://ra.co/promoters/183980')
  })

  it('follows the day once the tab is shown again, without asking for the events again', async () => {
    mockFetch({ [EVERY_EVENT_URL]: events })
    renderPage(ON)
    await screen.findByRole('heading', { name: 'cette semaine' })
    // Until the page's effects have run, one of which listens for the tab.
    await act(async () => {})
    const today = () => document.querySelector('.week [aria-current="date"] time')
    expect(today()).toHaveAttribute('datetime', '2026-10-01')
    vi.setSystemTime(new Date('2026-10-02T09:00:00-04:00'))
    tabShown('visible')
    expect(today()).toHaveAttribute('datetime', '2026-10-02')
    expect(requestsTo('GET', EVERY_EVENT_URL)).toHaveLength(1)
  })
})

describe('the list', () => {
  it('groups the upcoming events by month, in the order the server gives, with the date on the first line of each day', () => {
    renderList()
    expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toEqual(['cette semaine', 'octobre 2026', 'novembre 2026'])
    expect(lineTitles()).toEqual(['SYNTH MEETUPS', 'GUEST MIXES', 'HAUTE RIVE TAKEOVER', 'ATELIER DE DJing'])
    expect(lines().map((line) => line.querySelector('.date')!.textContent)).toEqual(['sam 3', '', 'sam 10', 'sam 7'])
  })

  it('shows the lineup, OPEN JAM for a synth meetup without one, « à confirmer » for another event, and for a cancelled one, the performers of its sets', () => {
    renderList()
    expect(lineOf('GUEST MIXES').querySelector('.lineup')).toHaveTextContent(/^Aurore \/ Brume \/ Cyan$/)
    expect(lineOf('SYNTH MEETUPS').querySelector('.lineup')).toHaveTextContent(/^OPEN JAM$/)
    expect(lineOf('ATELIER DE DJing').querySelector('.lineup')).toHaveTextContent(/^à confirmer$/)
    expect(lineOf('HAUTE RIVE TAKEOVER').querySelector('.lineup')).toHaveTextContent(/^Écume$/)
  })

  it('shows the times, without a venue or a city', () => {
    renderList()
    expect(lineOf('GUEST MIXES').querySelector('.times')).toHaveTextContent(/^21 h – 23 h 30$/)
  })

  it('crosses out a cancelled event, which stays listed, with an « annulé » tag', () => {
    renderList()
    expect(lineOf('HAUTE RIVE TAKEOVER')).toHaveClass('cancelled')
    expect(within(lineOf('HAUTE RIVE TAKEOVER')).getByText('annulé')).toHaveClass('tag')
    expect(lineOf('GUEST MIXES')).not.toHaveClass('cancelled')
    expect(lineOf('GUEST MIXES')).not.toHaveTextContent('annulé')
  })

  it('shows the flyer from the server, at its smallest size, loaded once it comes into view, or a placeholder', () => {
    renderList()
    const flyer = lineOf('GUEST MIXES').querySelector('.flyer img')!
    expect(flyer).toHaveAttribute('src', '/api/events/flyers/mixes/w320.v2.webp')
    expect(flyer).toHaveAttribute('loading', 'lazy')
    expect(lineOf('SYNTH MEETUPS').querySelector('.flyer .cover-placeholder')).toBeInTheDocument()
  })

  describe('in place of the flyer of an event that has only one set that is not cancelled', () => {
    const COVER = 'https://i.ytimg.com/vi/atelier0001/maxresdefault.jpg'
    // The workshop, which has no flyer, with a set that's been filmed: the cancelled takeover's set, un-cancelled, with a
    // cover.
    const workshop = { ...events.upcoming[3], sets: [{ ...events.upcoming[2].sets[0], id: 'filmed', cancelled: false, cover: COVER }] }
    const renderWorkshop = () => renderList({ ...events, upcoming: [workshop] })
    const imageOf = (title: string) => lineOf(title).querySelector('.flyer img')

    it('shows its cover, loaded once it comes into view', () => {
      renderWorkshop()
      const cover = imageOf('ATELIER DE DJing')
      expect(cover).toHaveAttribute('src', COVER)
      expect(cover).toHaveAttribute('loading', 'lazy')
    })
  })

  it('links only « voir sur RA » to the event on RA, named after the event, and nothing for an event without one', () => {
    renderList()
    const link = within(lineOf('GUEST MIXES')).getByRole('link', { hidden: true })
    expect(link).toHaveAttribute('href', 'https://ra.co/events/2201001')
    expect(link).toHaveAccessibleName('voir sur RA : GUEST MIXES, samedi 3 octobre 2026')
    expect(within(lineOf('SYNTH MEETUPS')).getByRole('link')).toHaveAccessibleName('voir sur RA : SYNTH MEETUPS, samedi 3 octobre 2026')
    expect(within(lineOf('HAUTE RIVE TAKEOVER')).getByRole('link')).toHaveAttribute('href', 'https://ra.co/events/2201002')
    expect(within(lineOf('ATELIER DE DJing')).queryAllByRole('link', { hidden: true })).toHaveLength(0)
  })

  it('shows the names as they are written, parking.radio included', () => {
    renderList({ ...events, upcoming: [{ ...events.upcoming[1], title: 'GUEST MIXES - PARKING.RADIO', lineup: namedLineup(['Parking.radio crew']) }] })
    expect(lineOf('GUEST MIXES - PARKING.RADIO').querySelector('.lineup')).toHaveTextContent('Parking.radio crew')
  })

  it('shows the past events, the most recent first, in « passés »', () => {
    renderList()
    fireEvent.click(screen.getByRole('button', { name: 'passés' }))
    expect(lineTitles()).toEqual(['LIVE PERFORMANCE'])
    expect(lineOf('LIVE PERFORMANCE')).toHaveTextContent('Ondine')
  })

  it('says so when a tab has no events, whatever the filters', () => {
    const page = renderList({ ...events, past: [] })
    fireEvent.click(category(/^takeovers/))
    fireEvent.click(screen.getByRole('button', { name: 'passés' }))
    expect(screen.getByText('Aucun événement passé.')).toBeInTheDocument()
    page.unmount()

    renderList({ ...events, upcoming: [] })
    fireEvent.change(search(), { target: { value: 'zzz' } })
    expect(screen.getByText('Rien de prévu pour le moment. Revenez bientôt.')).toBeInTheDocument()
  })
})

describe('the header', () => {
  it('links to the promoter page on RA, and counts the events of each tab, or those shown while filtering', () => {
    renderList()
    expect(screen.getByRole('link', { name: /parking.radio sur Resident Advisor/ })).toHaveAttribute('href', 'https://ra.co/promoters/183980')
    expect(screen.queryByRole('link', { name: "s'abonner au calendrier" })).toBeNull()
    expect(counts()).toBe('4 à venir · 1 passé')
    fireEvent.change(search(), { target: { value: 'brume' } })
    expect(counts()).toBe('1 sur 4 événements')
    fireEvent.click(screen.getByRole('button', { name: 'passés' }))
    expect(counts()).toBe('0 sur 1 événement')
  })

  it('counts every past event, in the plural, and lists them all', () => {
    const past = Array.from({ length: 25 }, (_, index) => ({ ...events.past[0], id: `past-${index}`, title: `LIVE ${index}` }))
    renderList({ ...events, past })
    expect(counts()).toBe('4 à venir · 25 passés')
    fireEvent.click(screen.getByRole('button', { name: 'passés' }))
    expect(lines()).toHaveLength(25)
  })
})

describe('searching', () => {
  it("finds the events with each word in their title or their lineup's names, whatever their case and accents", () => {
    renderList({ ...events, upcoming: [...events.upcoming, publicEvent({ id: 'eme', title: 'LIVE', start: '2026-11-20T20:00:00-05:00', end: '2026-11-20T21:00:00-05:00', lineup: namedLineup(['Émeraude']) })] })
    fireEvent.change(search(), { target: { value: 'EMERAUDE' } })
    expect(lineTitles()).toEqual(['LIVE'])
    fireEvent.change(search(), { target: { value: 'guest cyan' } })
    expect(lineTitles()).toEqual(['GUEST MIXES'])
    fireEvent.change(search(), { target: { value: 'meetups' } })
    expect(lineTitles()).toEqual(['SYNTH MEETUPS'])
  })

  it('takes a search of only spaces as nothing searched', () => {
    renderList()
    fireEvent.change(search(), { target: { value: '   ' } })
    expect(lineTitles()).toHaveLength(4)
    expect(counts()).toBe('4 à venir · 1 passé')
    expect(screen.getByRole('heading', { name: 'cette semaine' })).toBeInTheDocument()
  })

  it('takes a search of only punctuation as nothing searched, while a category is selected', () => {
    renderList()
    fireEvent.click(category(/^takeovers/))
    fireEvent.click(screen.getByRole('button', { name: 'passés' }))
    fireEvent.change(search(), { target: { value: ' - ' } })
    expect(screen.getByText('Aucun événement passé dans ces catégories.')).toBeInTheDocument()
  })

  it('says so when nothing is found, and clears the search with its button', () => {
    renderList()
    fireEvent.change(search(), { target: { value: ' zzz ' } })
    expect(screen.getByText('Aucun événement à venir pour « zzz ».')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'passés' }))
    expect(screen.getByText('Aucun événement passé pour « zzz ».')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'effacer la recherche' }))
    expect(search()).toHaveValue('')
    expect(search()).toHaveFocus()
    expect(lineTitles()).toEqual(['LIVE PERFORMANCE'])
    expect(screen.queryByRole('button', { name: 'effacer la recherche' })).toBeNull()
  })
})

describe('the categories', () => {
  const categories = () => within(screen.getByRole('group', { name: 'catégories' })).getAllByRole('button').map((button) => button.textContent)

  it("has those of the tab's events, in order, with how many there are, whatever is searched", () => {
    renderList()
    expect(categories()).toEqual(['guest mixes 1', 'synth meetups 1', 'takeovers 1', 'autres 1'])
    fireEvent.change(search(), { target: { value: 'brume' } })
    expect(categories()).toEqual(['guest mixes 1', 'synth meetups 1', 'takeovers 1', 'autres 1'])
    fireEvent.click(screen.getByRole('button', { name: 'passés' }))
    expect(categories()).toEqual(['live 1'])
  })

  it('shows the events of the categories selected, until « tout effacer », keeping them when changing tabs', () => {
    renderList()
    fireEvent.click(category(/^takeovers/))
    fireEvent.click(category(/^autres/))
    expect(category(/^takeovers/)).toHaveAttribute('aria-pressed', 'true')
    expect(lineTitles()).toEqual(['HAUTE RIVE TAKEOVER', 'ATELIER DE DJing'])
    expect(counts()).toBe('2 sur 4 événements')

    // Unselected by clicking it again.
    fireEvent.click(category(/^autres/))
    expect(lineTitles()).toEqual(['HAUTE RIVE TAKEOVER'])

    // In « passés », which has no takeovers, it stays, so that it can be unselected.
    fireEvent.click(screen.getByRole('button', { name: 'passés' }))
    expect(categories()).toEqual(['live 1', 'takeovers 0'])
    expect(screen.getByText('Aucun événement passé dans ces catégories.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'tout effacer' }))
    expect(lineTitles()).toEqual(['LIVE PERFORMANCE'])
    expect(categories()).toEqual(['live 1'])
    expect(screen.queryByRole('button', { name: 'tout effacer' })).toBeNull()
    // The focus goes to the search field, rather than being lost with the button.
    expect(search()).toHaveFocus()
  })

  it('moves the focus to the search field when a category without events goes away once unselected', () => {
    renderList()
    fireEvent.click(category(/^takeovers/))
    fireEvent.click(screen.getByRole('button', { name: 'passés' }))
    category(/^takeovers/).focus()
    fireEvent.click(category(/^takeovers/))
    expect(categories()).toEqual(['live 1'])
    expect(search()).toHaveFocus()
  })
})

describe('cette semaine', () => {
  const days = () =>
    [...document.querySelectorAll('.week > ol > li')].map((day) => [
      day.querySelector('.week-day')!.textContent,
      [...day.querySelectorAll('ul li')].map((event) => spaced(event.textContent)),
      day.querySelector('.nothing')?.textContent,
    ])

  // The column of the day of the month `number`, and the classes of its events.
  const columnOf = (number: number) => [...document.querySelectorAll('.week > ol > li')].find((day) => day.querySelector('.day')!.textContent === String(number))!
  const classesOf = (number: number) => [...columnOf(number).querySelectorAll('ul li')].map((event) => event.className)

  it('shows the current week, from Sunday to Saturday, with the events that start each day, or a dash', () => {
    renderList()
    expect(days()).toEqual([
      ['27 dim', [], '—'],
      ['28 lun', [], '—'],
      ['29 mar', [], '—'],
      ['30 mer', [], '—'],
      ['1 auj.', [], '—'],
      ['2 demain', [], '—'],
      ['3 sam', ['18 h – 21 hSYNTH MEETUPSOPEN JAM', '21 h – 23 h 30GUEST MIXESAurore / Brume / Cyan'], undefined],
    ])
    expect(columnOf(1)).toHaveAttribute('aria-current', 'date')
    expect(document.querySelectorAll('.week [aria-current]')).toHaveLength(1)
  })

  it('greys out the days before today, and the past events, those over earlier today included, but not one still going on', () => {
    // On Thursday, October 1, at noon: a cancelled one on Monday, one from yesterday evening that's still going on, and
    // two today.
    const past = [
      publicEvent({ id: 'morning', title: 'MATIN', start: '2026-10-01T08:00:00-04:00', end: '2026-10-01T10:00:00-04:00' }),
      publicEvent({ id: 'monday', title: 'LUNDI', start: '2026-09-28T20:00:00-04:00', end: '2026-09-28T22:00:00-04:00', cancelled: true }),
    ]
    const upcoming = [
      publicEvent({ id: 'going-on', title: 'MARATHON', start: '2026-09-30T20:00:00-04:00', end: '2026-10-01T14:00:00-04:00' }),
      publicEvent({ id: 'evening', title: 'SOIR', start: '2026-10-01T20:00:00-04:00', end: '2026-10-01T22:00:00-04:00' }),
    ]
    renderList({ ok: true, upcoming, past })
    expect([27, 28, 29, 30, 1, 2, 3].map((day) => columnOf(day).className)).toEqual(['empty before-today', 'before-today', 'empty before-today', 'before-today', '', 'empty', 'empty'])
    expect(classesOf(28)).toEqual(['past cancelled'])
    expect(columnOf(28).querySelector('ul li')).toHaveTextContent(/annulé$/)
    expect(classesOf(30)).toEqual([''])
    expect([...columnOf(1).querySelectorAll('.title')].map((title) => title.textContent)).toEqual(['MATIN', 'SOIR'])
    expect(classesOf(1)).toEqual(['past', ''])
    // The past ones are only in the week, not in the list.
    expect(lineTitles()).toEqual(['MARATHON', 'SOIR'])
  })

  it('crosses out a cancelled event, with an « annulé » tag, and the performers of its sets', () => {
    vi.setSystemTime(new Date('2026-10-08T12:00:00-04:00'))
    renderList()
    const cancelled = document.querySelector('.week ul li')!
    expect(cancelled).toHaveClass('cancelled')
    expect(cancelled).toHaveTextContent(/^20 h – 22 hHAUTE RIVE TAKEOVERÉcumeannulé$/)
  })

  it('links the box of an event that has one to its event on RA, named after the event, as in the list', () => {
    renderList({ ...events, upcoming: events.upcoming.map((event) => (event.id === 'mixes' ? { ...event, raEvent: null } : event)) })
    const [meetup, mixes] = document.querySelectorAll<HTMLElement>('.week ul li')
    const link = within(meetup).getByRole('link')
    expect(link).toHaveAccessibleName('voir sur RA : SYNTH MEETUPS, samedi 3 octobre 2026')
    expect(link).toHaveAttribute('href', 'https://ra.co/events/2201003')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noreferrer')
    expect(within(mixes).queryAllByRole('link')).toHaveLength(0)
  })

  it('leaves an event that started before the week, and is still going on, to the week before and the list', () => {
    // On Sunday, October 4, at 1 h.
    vi.setSystemTime(new Date('2026-10-04T01:00:00-04:00'))
    renderList({ ...events, upcoming: [{ ...events.upcoming[1], end: '2026-10-04T02:00:00-04:00' }, ...events.upcoming.slice(2)] })
    expect(days()[0]).toEqual(['4 auj.', [], '—'])
    expect(document.querySelector('.week')).not.toHaveTextContent('GUEST MIXES')
    expect(lineTitles()[0]).toBe('GUEST MIXES')
  })

  it('shows even when none of the upcoming events is this week, but not without any, while filtering, or in « passés »', () => {
    renderList({ ...events, upcoming: events.upcoming.slice(3) })
    expect(days().map(([, , nothing]) => nothing)).toEqual(Array(7).fill('—'))
    fireEvent.change(search(), { target: { value: 'atelier' } })
    expect(screen.queryByRole('heading', { name: 'cette semaine' })).toBeNull()
    fireEvent.change(search(), { target: { value: '' } })
    fireEvent.click(category(/^autres/))
    expect(screen.queryByRole('heading', { name: 'cette semaine' })).toBeNull()
    fireEvent.click(category(/^autres/))
    fireEvent.click(screen.getByRole('button', { name: 'passés' }))
    expect(screen.queryByRole('heading', { name: 'cette semaine' })).toBeNull()
  })

  it("shows the week it is in Québec, whatever the browser's time zone", async () => {
    // 23 h 30 on Saturday, October 3, in Québec, which is already Sunday in Tokyo. Loaded again in Tokyo's time zone,
    // since formatters keep the one they're created in.
    vi.stubEnv('TZ', 'Asia/Tokyo')
    vi.resetModules()
    try {
      vi.setSystemTime(new Date('2026-10-03T23:30:00-04:00'))
      const { ProgrammationPage: TokyoPage } = await import('./programmation')
      render(<TokyoPage upcoming={events.upcoming} past={events.past} />)
      expect(days().map(([day]) => day)).toEqual(['27 dim', '28 lun', '29 mar', '30 mer', '1 jeu', '2 ven', '3 auj.'])
      expect(lines()[0].querySelector('.date')).toHaveTextContent('sam 3')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  describe('its arrows', () => {
    const previous = () => screen.getByLabelText('semaine précédente')
    const next = () => screen.getByLabelText('semaine suivante')
    const title = () => document.querySelector('.week h2')!
    const dayNames = () => days().map(([day]) => day)

    it('show a week at a time, from that of the earliest event to that of the latest, keeping the focus at either end', () => {
      renderList()
      next().focus()
      const titles = ['semaine du 4 octobre', 'semaine du 11 octobre', 'semaine du 18 octobre', 'semaine du 25 octobre', 'semaine du 1er novembre']
      for (const name of titles) {
        expect(next()).not.toHaveAttribute('aria-disabled')
        fireEvent.click(next())
        expect(title()).toHaveTextContent(name)
      }
      expect(dayNames()).toEqual(['1 dim', '2 lun', '3 mar', '4 mer', '5 jeu', '6 ven', '7 sam'])
      expect(columnOf(7)).toHaveTextContent('ATELIER DE DJing')
      expect(document.querySelector('.week [aria-current]')).toBeNull()
      expect(next()).toHaveAttribute('aria-disabled', 'true')
      fireEvent.click(next())
      expect(title()).toHaveTextContent('semaine du 1er novembre')
      expect(next()).toHaveFocus()

      // Back to the current week, then to that of the earliest event, on September 5.
      for (let i = 0; i < 5; i++) fireEvent.click(previous())
      expect(title()).toHaveTextContent('cette semaine')
      for (let i = 0; i < 4; i++) fireEvent.click(previous())
      expect(title()).toHaveTextContent('semaine du 30 août')
      expect(classesOf(5)).toEqual(['past'])
      expect(previous()).toHaveAttribute('aria-disabled', 'true')
      // Screen readers announce the week.
      expect(title()).toHaveAttribute('aria-live', 'polite')
    })

    it('leave the week as it is when changing tabs, and while filtering', () => {
      renderList()
      fireEvent.click(next())
      fireEvent.click(screen.getByRole('button', { name: 'passés' }))
      fireEvent.click(screen.getByRole('button', { name: 'à venir' }))
      expect(title()).toHaveTextContent('semaine du 4 octobre')
      fireEvent.change(search(), { target: { value: 'atelier' } })
      expect(document.querySelector('.week')).toBeNull()
      fireEvent.change(search(), { target: { value: '' } })
      expect(title()).toHaveTextContent('semaine du 4 octobre')
    })

    it('lead to the week today is in once the tab is shown again past midnight, from the one shown, which stays', () => {
      vi.setSystemTime(new Date('2026-10-03T23:59:00-04:00'))
      // Nothing after that Saturday, so that only today is in the next week once it's past midnight.
      renderList({ ...events, upcoming: events.upcoming.slice(0, 2) })
      expect(title()).toHaveTextContent('cette semaine')
      expect(dayNames()[6]).toBe('3 auj.')
      expect(next()).toHaveAttribute('aria-disabled', 'true')

      vi.setSystemTime(new Date('2026-10-04T00:01:00-04:00'))
      tabShown('visible')
      expect(title()).toHaveTextContent('semaine du 27 septembre')
      fireEvent.click(next())
      expect(title()).toHaveTextContent('cette semaine')
      expect(dayNames().slice(0, 2)).toEqual(['4 auj.', '5 demain'])
    })

    it('show tomorrow as « demain » in the next week, on a Saturday', () => {
      vi.setSystemTime(new Date('2026-10-03T12:00:00-04:00'))
      renderList()
      fireEvent.click(next())
      expect(dayNames().slice(0, 2)).toEqual(['4 demain', '5 lun'])
    })
  })

  it('is hidden when nothing is coming up', () => {
    renderList({ ...events, upcoming: [] })
    expect(screen.queryByRole('heading', { name: 'cette semaine' })).toBeNull()
  })
})

describe('calendrier', () => {
  const openCalendar = () => fireEvent.click(screen.getByRole('button', { name: 'calendrier' }))
  // Found without going through every day's accessible name, which is slow.
  const monthShown = () => document.querySelector<HTMLElement>('table.calendar-month')!
  const previous = () => screen.getByLabelText('mois précédent')
  const next = () => screen.getByLabelText('mois suivant')
  // The cell of a day, by its date, e.g. "samedi 3 octobre 2026", and what each of its events says.
  const cellOf = (date: string) => within(monthShown()).getByText(date, { selector: '.visually-hidden' }).closest('td')!
  const eventsOf = (date: string) => [...cellOf(date).querySelectorAll('li')].map((event) => spaced(event.textContent))
  const status = () => document.querySelector('.calendar .status')?.textContent

  it("shows today's month, with the events that start each day, upcoming and past, without « cette semaine »", () => {
    renderList()
    openCalendar()
    expect(monthShown()).toHaveAccessibleName('octobre 2026')
    expect(screen.getByRole('heading', { name: 'octobre 2026' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'cette semaine' })).toBeNull()
    expect(within(monthShown()).getAllByRole('columnheader').map((day) => day.textContent)).toEqual(['dim', 'lun', 'mar', 'mer', 'jeu', 'ven', 'sam'])
    // Its weeks, from Sunday, September 27, to Saturday, October 31.
    expect(monthShown().querySelectorAll('tbody tr')).toHaveLength(5)
    expect(cellOf('dimanche 27 septembre 2026')).toHaveClass('other-month')
    // Screen readers read a day by its date, then its events.
    expect(cellOf('samedi 3 octobre 2026')).toHaveAccessibleName(/^samedi 3 octobre 2026 18\sh SYNTH MEETUPS OPEN JAM/)
    expect(eventsOf('samedi 3 octobre 2026')).toEqual(['18 h SYNTH MEETUPS OPEN JAM', '21 h GUEST MIXES Aurore / Brume / Cyan'])
    expect(eventsOf('jeudi 1 octobre 2026')).toEqual([])
    expect(status()).toBeUndefined()
  })

  it('links the box of an event that has one to its event on RA, named after the event, as in the list', () => {
    renderList()
    openCalendar()
    const [meetup, mixes] = within(cellOf('samedi 3 octobre 2026')).getAllByRole('link')
    expect(meetup).toHaveAccessibleName('voir sur RA : SYNTH MEETUPS, samedi 3 octobre 2026')
    expect(meetup).toHaveAttribute('href', 'https://ra.co/events/2201003')
    expect(meetup).toHaveAttribute('target', '_blank')
    expect(meetup).toHaveAttribute('rel', 'noreferrer')
    expect(mixes).toHaveAccessibleName('voir sur RA : GUEST MIXES, samedi 3 octobre 2026')
    expect(mixes).toHaveAttribute('href', 'https://ra.co/events/2201001')
    // Without one on RA, it isn't a link.
    fireEvent.click(next())
    expect(eventsOf('samedi 7 novembre 2026')).toEqual(['14 h ATELIER DE DJing à confirmer'])
    expect(within(cellOf('samedi 7 novembre 2026')).queryAllByRole('link')).toHaveLength(0)
  })

  it('crosses out a cancelled event, with the performers of its sets, and greys out past events and days before today', () => {
    renderList()
    openCalendar()
    const cancelled = cellOf('samedi 10 octobre 2026').querySelector('li')!
    expect(cancelled).toHaveClass('cancelled')
    expect(spaced(cancelled.textContent)).toBe('20 h HAUTE RIVE TAKEOVER Écume annulé')
    expect(cellOf('jeudi 1 octobre 2026')).toHaveAttribute('aria-current', 'date')
    expect(cellOf('jeudi 1 octobre 2026')).not.toHaveClass('before-today')

    fireEvent.click(previous())
    expect(cellOf('samedi 5 septembre 2026')).toHaveClass('before-today')
    expect(cellOf('samedi 5 septembre 2026').querySelector('li')).toHaveClass('past')
    expect(eventsOf('samedi 5 septembre 2026')).toEqual(['20 h LIVE PERFORMANCE Ondine'])
  })

  it('moves a month at a time, from the month of the earliest event to that of the latest, keeping the focus at either end', () => {
    // An event in February, two months without events after the last one of the server's example.
    renderList({ ...events, upcoming: [...events.upcoming, publicEvent({ id: 'later', title: 'PLUS TARD', start: '2027-02-06T20:00:00-05:00', end: '2027-02-06T22:00:00-05:00' })] })
    openCalendar()
    previous().focus()
    fireEvent.click(previous())
    expect(monthShown()).toHaveAccessibleName('septembre 2026')
    expect(previous()).toHaveAttribute('aria-disabled', 'true')
    // Not disabled, which would lose the focus.
    expect(previous()).not.toBeDisabled()
    fireEvent.click(previous())
    expect(monthShown()).toHaveAccessibleName('septembre 2026')
    expect(previous()).toHaveFocus()

    const months = ['octobre 2026', 'novembre 2026', 'décembre 2026', 'janvier 2027', 'février 2027']
    for (const month of months) {
      expect(next()).not.toHaveAttribute('aria-disabled')
      fireEvent.click(next())
      expect(monthShown()).toHaveAccessibleName(month)
    }
    expect(next()).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(next())
    expect(monthShown()).toHaveAccessibleName('février 2027')
    // The months without events are shown, and say so.
    fireEvent.click(previous())
    expect(status()).toBe('Aucun événement en janvier 2027.')
    // Screen readers announce the month.
    expect(screen.getByRole('heading', { name: 'janvier 2027' })).toHaveAttribute('aria-live', 'polite')
  })

  it('keeps the month shown when changing tabs', () => {
    renderList()
    openCalendar()
    fireEvent.click(next())
    fireEvent.click(screen.getByRole('button', { name: 'à venir' }))
    openCalendar()
    expect(monthShown()).toHaveAccessibleName('novembre 2026')
  })

  it("has both arrows greyed out without events, on today's month", () => {
    renderList({ ok: true, upcoming: [], past: [] })
    openCalendar()
    expect(monthShown()).toHaveAccessibleName('octobre 2026')
    expect([previous(), next()].map((button) => button.getAttribute('aria-disabled'))).toEqual(['true', 'true'])
    expect(status()).toBe('Aucun événement en octobre 2026.')
  })

  it("can show today's month once the tab is shown again past midnight into it, even without events in it", () => {
    vi.setSystemTime(new Date('2026-10-31T23:59:00-04:00'))
    renderList({ ...events, upcoming: events.upcoming.slice(0, 3) })
    openCalendar()
    expect(next()).toHaveAttribute('aria-disabled', 'true')
    vi.setSystemTime(new Date('2026-11-01T00:01:00-04:00'))
    tabShown('visible')
    expect(monthShown()).toHaveAccessibleName('octobre 2026')
    fireEvent.click(next())
    expect(monthShown()).toHaveAccessibleName('novembre 2026')
  })

  it('counts every event, upcoming and past, and keeps the filters when changing tabs', () => {
    const categories = () => within(screen.getByRole('group', { name: 'catégories' })).getAllByRole('button').map((button) => button.textContent)
    renderList()
    fireEvent.change(search(), { target: { value: 'ondine' } })
    openCalendar()
    expect(screen.getByRole('group', { name: 'vue' })).toBeInTheDocument()
    expect(counts()).toBe('1 sur 5 événements')
    expect(categories()).toEqual(['guest mixes 1', 'live 1', 'synth meetups 1', 'takeovers 1', 'autres 1'])
    expect(status()).toBe('Aucun événement en octobre 2026 pour « ondine ».')
    fireEvent.click(previous())
    expect(eventsOf('samedi 5 septembre 2026')).toEqual(['20 h LIVE PERFORMANCE Ondine'])

    fireEvent.change(search(), { target: { value: '' } })
    fireEvent.click(category(/^live/))
    fireEvent.click(next())
    expect(status()).toBe('Aucun événement en octobre 2026 dans ces catégories.')
    fireEvent.click(screen.getByRole('button', { name: 'passés' }))
    expect(lineTitles()).toEqual(['LIVE PERFORMANCE'])
  })

  // On Monday, September 28, in October's first week, and nothing in October.
  const aroundOctober: Schema<'Events'> = {
    ok: true,
    upcoming: [publicEvent({ id: 'november', title: 'NOVEMBRE', start: '2026-11-07T20:00:00-05:00', end: '2026-11-07T22:00:00-05:00' })],
    past: [publicEvent({ id: 'september', title: 'SEPTEMBRE', start: '2026-09-28T20:00:00-04:00', end: '2026-09-28T22:00:00-04:00' })],
  }

  it("says so when none of the month's own days has an event, even when the days around it have some", () => {
    renderList(aroundOctober)
    openCalendar()
    expect(eventsOf('lundi 28 septembre 2026')).toEqual(['20 h SEPTEMBRE à confirmer'])
    expect(status()).toBe('Aucun événement en octobre 2026.')
  })

  it('links to the calendar feed', () => {
    renderList()
    openCalendar()
    expect(screen.getByRole('link', { name: "s'abonner au calendrier" })).toHaveAttribute('href', `webcal://${window.location.host}/calendar.ics`)
  })

  describe.each(['Asia/Tokyo', 'UTC', 'America/Los_Angeles'])("in the browser's time zone %s", (timeZone) => {
    it('opens on the month it is in Québec', async () => {
      // 23 h 30 on November 30 in Québec, which is already December 1 in UTC and in Tokyo, but not in Los Angeles. Loaded
      // again in that time zone, since formatters keep the one they're created in.
      vi.stubEnv('TZ', timeZone)
      vi.resetModules()
      try {
        vi.setSystemTime(new Date('2026-11-30T23:30:00-05:00'))
        const { ProgrammationPage: Page } = await import('./programmation')
        render(<Page upcoming={events.upcoming} past={events.past} />)
        openCalendar()
        expect(monthShown()).toHaveAccessibleName('novembre 2026')
        expect(cellOf('lundi 30 novembre 2026')).toHaveAttribute('aria-current', 'date')
        expect(eventsOf('samedi 7 novembre 2026')).toEqual(['14 h ATELIER DE DJing à confirmer'])
      } finally {
        vi.unstubAllEnvs()
      }
    })
  })

  describe('on phones', () => {
    let screenWidth: ReturnType<typeof stubMatchMedia>
    beforeEach(() => {
      screenWidth = stubMatchMedia((query) => query === '(max-width: 800px)')
    })

    // A day's button, by its day, without going through every day's accessible name.
    const day = (date: string) => document.querySelector<HTMLElement>(`button[data-day="${date}"]`)!
    const marks = (date: string) => [...day(date).querySelectorAll('.mark')].map((mark) => mark.className)
    const listed = () => [...document.querySelectorAll<HTMLElement>('.calendar-events li.event')].map((line) => line.querySelector('.tag.title')!.textContent)

    it("shows a square for each event of a day, and the month's events under it", () => {
      renderList()
      openCalendar()
      expect(day('2026-10-03')).toHaveAccessibleName('samedi 3 octobre 2026, 2 événements')
      expect(day('2026-10-10')).toHaveAccessibleName('samedi 10 octobre 2026, 1 événement')
      expect(day('2026-10-01')).toHaveAccessibleName('jeudi 1 octobre 2026, aucun événement')
      expect(day('2026-10-01')).toHaveAttribute('aria-current', 'date')
      expect(marks('2026-10-03')).toEqual(['mark', 'mark'])
      expect(marks('2026-10-10')).toEqual(['mark cancelled'])
      // Lines like the list's, with the date on the first of each day.
      expect(listed()).toEqual(['SYNTH MEETUPS', 'GUEST MIXES', 'HAUTE RIVE TAKEOVER'])
      expect(document.querySelector('.calendar-events li.event .date')).toHaveTextContent('sam 3')
      expect(status()).toBeUndefined()

      fireEvent.click(previous())
      expect(marks('2026-09-05')).toEqual(['mark past'])
    })

    it('lists only the events of the day tapped, until it is tapped again, or the month changes', () => {
      renderList()
      openCalendar()
      fireEvent.click(day('2026-10-10'))
      expect(day('2026-10-10')).toHaveAttribute('aria-pressed', 'true')
      expect(listed()).toEqual(['HAUTE RIVE TAKEOVER'])
      fireEvent.click(day('2026-10-10'))
      expect(day('2026-10-10')).toHaveAttribute('aria-pressed', 'false')
      expect(listed()).toEqual(['SYNTH MEETUPS', 'GUEST MIXES', 'HAUTE RIVE TAKEOVER'])

      // A day without events, then one of the month before, in the month's first week.
      fireEvent.click(day('2026-10-01'))
      expect(listed()).toEqual([])
      expect(status()).toBe('Rien ce jour-là.')
      fireEvent.click(day('2026-09-27'))
      expect(day('2026-09-27')).toHaveAttribute('aria-pressed', 'true')
      expect(status()).toBe('Rien ce jour-là.')

      // It stays selected when changing tabs.
      fireEvent.click(day('2026-10-03'))
      fireEvent.click(screen.getByRole('button', { name: 'passés' }))
      openCalendar()
      expect(listed()).toEqual(['SYNTH MEETUPS', 'GUEST MIXES'])

      fireEvent.click(next())
      fireEvent.click(previous())
      expect(monthShown().querySelectorAll('[aria-pressed="true"]')).toHaveLength(0)
      expect(listed()).toEqual(['SYNTH MEETUPS', 'GUEST MIXES', 'HAUTE RIVE TAKEOVER'])
    })

    it("leaves the events of the months before and after out of the list, until their day is tapped", () => {
      renderList(aroundOctober)
      openCalendar()
      expect(marks('2026-09-28')).toEqual(['mark past'])
      expect(listed()).toEqual([])
      expect(status()).toBe('Aucun événement en octobre 2026.')
      fireEvent.click(day('2026-09-28'))
      expect(listed()).toEqual(['SEPTEMBRE'])
    })

    it('is one stop for the keyboard, whose arrows move between days, within the grid', () => {
      renderList()
      openCalendar()
      const stops = () => [...monthShown().querySelectorAll<HTMLElement>('button')].filter((button) => button.tabIndex === 0)
      // Today, until a day is selected.
      expect(stops()).toEqual([day('2026-10-01')])
      day('2026-10-01').focus()
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' })
      expect(day('2026-10-02')).toHaveFocus()
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
      expect(day('2026-10-09')).toHaveFocus()
      expect(stops()).toEqual([day('2026-10-09')])
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' })
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' })
      // It stops at the grid's edges.
      expect(day('2026-10-02')).toHaveFocus()

      fireEvent.click(day('2026-10-10'))
      fireEvent.blur(document.activeElement!)
      expect(stops()).toEqual([day('2026-10-10')])
    })

    it('shows the events in the days again once the screen is wider, with a day selected', () => {
      renderList()
      openCalendar()
      fireEvent.click(day('2026-10-01'))
      expect(status()).toBe('Rien ce jour-là.')
      screenWidth.change(() => false)
      expect(eventsOf('samedi 3 octobre 2026')).toEqual(['18 h SYNTH MEETUPS OPEN JAM', '21 h GUEST MIXES Aurore / Brume / Cyan'])
      expect(document.querySelector('.calendar-events')).toBeNull()
      expect(status()).toBeUndefined()
    })

    it('stays on its month, with its day selected, once the tab is shown again past midnight into the next month', () => {
      vi.setSystemTime(new Date('2026-10-31T23:59:00-04:00'))
      renderList()
      openCalendar()
      fireEvent.click(day('2026-10-31'))
      expect(status()).toBe('Rien ce jour-là.')
      vi.setSystemTime(new Date('2026-11-01T00:01:00-04:00'))
      tabShown('visible')
      expect(monthShown()).toHaveAccessibleName('octobre 2026')
      expect(day('2026-10-31')).toHaveAttribute('aria-pressed', 'true')
      expect(status()).toBe('Rien ce jour-là.')
    })
  })
})
