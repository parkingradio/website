import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Schema } from '../api/client'
import { ConfigContext } from '../config-context'
import type { ConfigState } from '../config-context'
import { configWith, mockFetch, requestsTo } from '../test-utils'
import { SynthMeetups } from './synth-meetups'

// A public event, which is a synth meetup unless it's given another type, without an event on RA unless it's given one.
function publicEvent(id: string, start: string, fields: Partial<Schema<'Event'>> = {}): Schema<'Event'> {
  const end = new Date(new Date(start).getTime() + 3 * 60 * 60 * 1000).toISOString()
  return { id, title: 'SYNTH MEETUPS', type: 'synth-meetup', takeover: null, start, end, cancelled: false, description: '', flyer: null, raEvent: null, sets: [], lineup: [], ...fields }
}

// The public events as the server gives them: the upcoming ones the soonest first.
const publicEvents: Schema<'Events'> = {
  ok: true,
  upcoming: [
    publicEvent('soon', '2026-10-07T18:00:00-04:00', { raEvent: 'https://ra.co/events/2201001' }),
    publicEvent('mixes', '2026-10-09T21:00:00-04:00', { title: 'GUEST MIXES', type: 'guest-mixes', raEvent: 'https://ra.co/events/2201002' }),
    publicEvent('later', '2026-10-21T18:00:00-04:00'),
    publicEvent('cancelled', '2026-11-25T18:00:00-05:00', { cancelled: true, raEvent: 'https://ra.co/events/2201003' }),
  ],
  past: [publicEvent('past', '2026-09-23T18:00:00-04:00')],
}

function renderPage(config: ConfigState = configWith({})) {
  return render(
    <ConfigContext value={config}>
      <SynthMeetups />
    </ConfigContext>,
  )
}

// The upcoming dates, as their items read.
const dates = () => within(screen.getByRole('heading', { name: 'dates à venir' }).nextElementSibling as HTMLElement).getAllByRole('listitem')

describe('SynthMeetups', () => {
  beforeEach(() => {
    mockFetch({ '/api/events': publicEvents })
  })

  it('renders without crashing', () => {
    const { container } = renderPage()
    expect(container).not.toBeEmptyDOMElement()
  })

  it('renders the banner and one thumbnail button per poster', () => {
    renderPage()
    expect(screen.getByAltText('Synth Meetups')).toBeInTheDocument()
    expect(screen.getAllByRole('button')).toHaveLength(10)
  })

  it('expands a poster into a lightbox on click, and closes it on a second click', () => {
    renderPage()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /23 septembre 2026/ }))
    const lightbox = screen.getByRole('dialog', { name: 'Affiche du synth meetup du 23 septembre 2026' })
    const image = within(lightbox).getByRole('img', { name: 'Affiche du synth meetup du 23 septembre 2026' })
    expect(image).toBeVisible()

    fireEvent.click(image)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(lightbox).toBeEmptyDOMElement()
  })

  it('closes the lightbox when the browser closes it, e.g. on Escape', () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /23 septembre 2026/ }))
    const lightbox = screen.getByRole('dialog')

    act(() => (lightbox as HTMLDialogElement).close())
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(lightbox).toBeEmptyDOMElement()
  })

  it('lists the upcoming synth meetups in the order the server gives, linking those with an event on RA to it', async () => {
    renderPage()

    await screen.findAllByRole('link', { name: /^mercredi/ })
    expect(dates().map((item) => [item.textContent, item.querySelector('a')?.getAttribute('href') ?? null])).toEqual([
      ['mercredi 7 octobre 2026', 'https://ra.co/events/2201001'],
      ['mercredi 21 octobre 2026', null],
      ['[CANCELLED] mercredi 25 novembre 2026', 'https://ra.co/events/2201003'],
    ])
    expect(requestsTo('GET', '/api/events')).toHaveLength(1)
  })

  it("gives the days of the synth meetups in Québec time, whatever the browser's time zone", async () => {
    // Loaded again in Tokyo's time zone, since formatters keep the one they're created in, where 18:00 on Wednesday,
    // October 7 in Québec is already Thursday.
    vi.stubEnv('TZ', 'Asia/Tokyo')
    vi.resetModules()
    try {
      const { SynthMeetups: TokyoMeetups } = await import('./synth-meetups')
      const { ConfigContext: TokyoContext } = await import('../config-context')
      render(
        <TokyoContext value={configWith({})}>
          <TokyoMeetups />
        </TokyoContext>,
      )

      await screen.findAllByRole('link', { name: /^mercredi/ })
      expect(dates().map((item) => item.textContent)).toEqual([
        'mercredi 7 octobre 2026',
        'mercredi 21 octobre 2026',
        '[CANCELLED] mercredi 25 novembre 2026',
      ])
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('says so when no synth meetup is coming up', async () => {
    mockFetch({ '/api/events': { ...publicEvents, upcoming: [publicEvents.upcoming[1]] } })
    renderPage()

    expect(await screen.findByText(/aucune date annoncée/)).toBeInTheDocument()
  })

  it('points to Resident Advisor when the dates cannot be loaded', async () => {
    mockFetch({ '/api/events': { ok: false, error: 'Something went wrong' } })
    renderPage()

    expect(await screen.findByRole('link', { name: /Resident Advisor\s↗$/ })).toHaveAttribute('href', 'https://ra.co/promoters/183980')
  })

  it.each([
    ['while the configuration is still loading', { kind: 'loading' } as const],
    ['once the configuration could not be fetched', { kind: 'failed' } as const],
  ])('lists the synth meetups %s', async (_, config) => {
    renderPage(config)

    expect(screen.getByText('chargement…')).toBeInTheDocument()
    expect(await screen.findAllByRole('link', { name: /^mercredi/ })).toHaveLength(2)
    expect(requestsTo('GET', '/api/events')).toHaveLength(1)
  })
})
