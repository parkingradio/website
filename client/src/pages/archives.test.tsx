import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ConfigContext } from '../config-context'
import type { ConfigState } from '../config-context'
import { configWith, mockFetch, recordedSet, requestsTo, spaced, stubMatchMedia } from '../test-utils'
import { Archives, ArchivesPage } from './archives'
import type { PublicSet } from './archives/sets'

// Archives, and which of its versions it shows (see docs/design/client/archives.md). The legacy one is tested in
// archives-legacy.test.tsx, and what the page does with the sets, in archives/sets.test.ts.

const HAUTE_RIVE = { id: 'haute-rive', title: 'HAUTE RIVE TAKEOVER', start: '2026-11-14T20:00:00-05:00', takeover: { id: 'haute-rive', name: 'Haute Rive' } }

// The recorded sets as the server gives them, the most recent first.
const SETS: PublicSet[] = [
  recordedSet('aurore', ['Aurore', 'Brume'], HAUTE_RIVE.start, { genres: ['techno', 'acid'], session: HAUTE_RIVE, staffPick: true }),
  recordedSet('cyan', ['Cyan'], HAUTE_RIVE.start, { genres: ['techno'], session: HAUTE_RIVE }),
  // Without a video, and so without a cover, and whose track's link is private.
  recordedSet('ecume', ['Écume'], '2026-11-02T20:00:00-05:00', { genres: ['ambient'], youtubeVideo: null, cover: null, soundcloudTrack: { id: 'ecume-track', url: null } }),
  // Without performers anymore, and without a track.
  recordedSet('orphan', [], '2026-10-03T20:00:00-04:00', { soundcloudTrack: null, staffPick: true }),
]

const SETS_URL = '/api/sets?recorded=true&cancelled=false'
const LOADING: ConfigState = { kind: 'loading' }
const ON = configWith({ 'nouvelles-archives': true })

function renderPage(config: ConfigState) {
  return render(
    <ConfigContext value={config}>
      <Archives />
    </ConfigContext>,
  )
}

const renderList = (sets: PublicSet[] = SETS) => render(<ArchivesPage sets={sets} />)

// The lines of the list, the cards of the grid and of ℗picks, and those of the set whose artist is `artist`.
const lines = () => [...document.querySelectorAll<HTMLElement>('.month .set')]
const cards = () => [...document.querySelectorAll<HTMLElement>('.month .card')]
const picks = () => [...document.querySelectorAll<HTMLElement>('.picks .card')]
const artists = (of: HTMLElement[]) => of.map((line) => line.querySelector('.artist')!.textContent)
const lineOf = (artist: string) => lines().find((line) => line.querySelector('.artist')!.textContent === artist)!
const counts = () => document.querySelector('.counts')!.textContent
const search = () => screen.getByRole('textbox', { name: 'Rechercher un artiste, un événement ou un genre' })
const genreFilters = () => within(screen.getByRole('group', { name: 'genres' }))
const genreButtons = () => genreFilters().getAllByRole('button').map((button) => button.textContent)
const genre = (name: RegExp) => genreFilters().getByRole('button', { name })
const months = () => screen.getByRole('combobox', { name: 'mois' })

describe('Archives', () => {
  it('only says that it is loading until it knows whether the flag is on, and then asks for the recorded sets', async () => {
    mockFetch({ [SETS_URL]: { ok: true, sets: SETS } })
    const page = renderPage(LOADING)
    expect(screen.getByText('Chargement…')).toBeInTheDocument()
    expect(screen.queryByRole('heading')).toBeNull()
    expect(screen.queryByTitle('Parking Radio Archives')).toBeNull()
    expect(vi.mocked(fetch)).not.toHaveBeenCalled()

    page.rerender(
      <ConfigContext value={ON}>
        <Archives />
      </ConfigContext>,
    )
    expect(await screen.findByRole('textbox', { name: 'Rechercher un artiste, un événement ou un genre' })).toBeInTheDocument()
    expect(requestsTo('GET', SETS_URL)).toHaveLength(1)
  })

  it.each([
    ['is off', configWith({})],
    ["can't be known", { kind: 'failed' } as const],
  ])("shows SoundCloud's player when the flag %s, without asking for the sets", (_, config) => {
    mockFetch()
    renderPage(config)
    expect(screen.getByTitle('Parking Radio Archives')).toBeInTheDocument()
    expect(vi.mocked(fetch)).not.toHaveBeenCalled()
  })

  it('shows the new page once the flag is on, saying that it is loading until then, or that the sets could not be', async () => {
    mockFetch({ [SETS_URL]: { ok: true, sets: SETS } })
    const loaded = renderPage(ON)
    expect(screen.getByRole('heading', { level: 1, name: 'Archives' })).toBeInTheDocument()
    expect(screen.getByText('Chargement…')).toBeInTheDocument()
    expect(await screen.findByText('4 sets')).toBeInTheDocument()
    loaded.unmount()

    mockFetch({ [SETS_URL]: { ok: false, error: 'Sets are unavailable right now' } })
    renderPage(ON)
    expect(await screen.findByText(/Les archives n'ont pas pu être chargées/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Archives' })).toBeInTheDocument()
    const link = screen.getByRole('link', { name: /SoundCloud\s↗/ })
    expect(link).toHaveAttribute('href', 'https://soundcloud.com/parkingdotradio')
    expect(link).toHaveAttribute('target', '_blank')
  })
})

describe('the header', () => {
  it('links to the account on SoundCloud, and counts the sets, or those shown while filtering', () => {
    renderList()
    const link = screen.getByRole('link', { name: /^parking\.radio sur SoundCloud\s↗$/ })
    expect(link).toHaveAttribute('href', 'https://soundcloud.com/parkingdotradio')
    expect(link).toHaveAttribute('target', '_blank')
    expect(counts()).toBe('4 sets')
    fireEvent.change(search(), { target: { value: 'ecume' } })
    expect(counts()).toBe('1 sur 4 sets')
  })

  it('counts a single set in the singular', () => {
    renderList(SETS.slice(0, 1))
    expect(counts()).toBe('1 set')
  })
})

describe('the list', () => {
  it("groups the sets by month, in the server's order, with the date on the first line of each day", () => {
    renderList()
    expect([...document.querySelectorAll('.month h2')].map((heading) => heading.textContent)).toEqual(['novembre 2026', 'octobre 2026'])
    expect(lines().map((line) => spaced(line.querySelector('.date')!.textContent))).toEqual(['sam 14', '', 'lun 2', 'sam 3'])
  })

  it("names the artist as the player does, and shows the event only for a takeover, and the genres' names", () => {
    renderList()
    expect(artists(lines())).toEqual(['Aurore / Brume', 'Cyan', 'Écume', 'GUEST MIXES'])
    expect(within(lineOf('Aurore / Brume')).getByText('HAUTE RIVE TAKEOVER')).toHaveClass('tag')
    expect(lineOf('Écume').querySelector('.tag')).toBeNull()
    expect(within(lineOf('Aurore / Brume')).getAllByRole('button').map((button) => button.textContent)).toEqual(['techno', 'acid'])
  })

  it('links the cover to the video, named after the set, and only « soundcloud ↗ » to the track, in a new tab', () => {
    renderList()
    const [cover, soundcloud] = within(lineOf('Aurore / Brume')).getAllByRole('link')
    expect(cover).toHaveAccessibleName('youtube : Aurore / Brume, samedi 14 novembre 2026')
    expect(cover).toHaveAttribute('href', 'https://www.youtube.com/watch?v=aurore-video')
    expect(cover).toHaveAttribute('target', '_blank')
    expect(cover.querySelector('img')).toHaveAttribute('src', 'https://i.ytimg.com/vi/aurore-video/maxresdefault.jpg')
    expect(cover.querySelector('img')).toHaveAttribute('loading', 'lazy')
    expect(soundcloud).toHaveTextContent('soundcloud ↗')
    expect(soundcloud).toHaveAccessibleName('soundcloud : Aurore / Brume, samedi 14 novembre 2026')
    expect(soundcloud).toHaveAttribute('href', 'https://soundcloud.com/parkingdotradio/aurore')
    expect(soundcloud).toHaveAttribute('target', '_blank')
  })

  it("shows a placeholder, which isn't a link, for a set without a video, and no link to a private track or to none", () => {
    renderList()
    expect(within(lineOf('Écume')).queryAllByRole('link')).toHaveLength(0)
    expect(lineOf('Écume').querySelector('.cover .cover-placeholder')).toBeInTheDocument()
    expect(within(lineOf('GUEST MIXES')).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['https://www.youtube.com/watch?v=orphan-video'])
  })

  it('shows the placeholder, which screen readers skip, for a set without a video, and as the link for one without a cover', () => {
    renderList([SETS[2], { ...SETS[1], cover: null }])
    expect(lineOf('Écume').querySelector('.cover')).toHaveAttribute('aria-hidden', 'true')
    const cover = within(lineOf('Cyan')).getAllByRole('link')[0]
    expect(cover).toHaveAccessibleName('youtube : Cyan, samedi 14 novembre 2026')
    expect(cover.querySelector('img')).toBeNull()
    expect(cover.querySelector('.cover-placeholder')).toBeInTheDocument()
  })

  it('says when there are no sets', () => {
    renderList([])
    expect(screen.getByText('Aucun set pour le moment.')).toBeInTheDocument()
    expect(document.querySelector('.picks')).toBeNull()
  })
})

describe('the grid', () => {
  it('shows each set as a card, with its day, its event and genres, but without « soundcloud ↗ »', () => {
    renderList()
    fireEvent.click(screen.getByRole('button', { name: 'grille' }))
    expect(screen.getByRole('button', { name: 'grille' })).toHaveAttribute('aria-pressed', 'true')
    expect(lines()).toHaveLength(0)
    expect(artists(cards())).toEqual(['Aurore / Brume', 'Cyan', 'Écume', 'GUEST MIXES'])
    const [aurore] = cards()
    expect(spaced(aurore.querySelector('.date')!.textContent)).toBe('sam 14')
    expect(within(aurore).getByText('HAUTE RIVE TAKEOVER')).toBeInTheDocument()
    expect(within(aurore).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['https://www.youtube.com/watch?v=aurore-video'])
    fireEvent.click(screen.getByRole('button', { name: 'liste' }))
    expect(lines()).toHaveLength(4)
  })
})

describe('℗picks', () => {
  it('shows the staff picks, the most recent first, with their whole date, but without « soundcloud ↗ », while the page is not filtering', () => {
    renderList()
    expect(screen.getByRole('region', { name: '℗picks' })).toBeInTheDocument()
    expect(artists(picks())).toEqual(['Aurore / Brume', 'GUEST MIXES'])
    expect(picks()[0].querySelector('.date')).toHaveTextContent('14 novembre 2026')
    expect(within(picks()[0]).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['https://www.youtube.com/watch?v=aurore-video'])
  })

  it.each([
    ['a word is searched', () => fireEvent.change(search(), { target: { value: 'aurore' } })],
    ['a month is chosen', () => fireEvent.change(months(), { target: { value: '2026-11' } })],
    ['a genre is selected', () => fireEvent.click(genre(/^techno/))],
  ])('hides them while %s', (_, filter) => {
    renderList()
    filter()
    expect(document.querySelector('.picks')).toBeNull()
  })

  it('stays while only spaces or punctuation are searched, and goes away without staff picks', () => {
    const page = renderList()
    fireEvent.change(search(), { target: { value: ' - ' } })
    expect(picks()).toHaveLength(2)
    expect(counts()).toBe('4 sets')
    page.unmount()
    renderList(SETS.map((set) => ({ ...set, staffPick: false })))
    expect(document.querySelector('.picks')).toBeNull()
  })

  it("select a genre from a card's genres, which hides them, with the focus on that genre in the filters", () => {
    renderList()
    fireEvent.click(within(picks()[0]).getByRole('button', { name: 'acid' }))
    expect(document.querySelector('.picks')).toBeNull()
    expect(genre(/^acid/)).toHaveAttribute('aria-pressed', 'true')
    expect(genre(/^acid/)).toHaveFocus()
    expect(artists(lines())).toEqual(['Aurore / Brume'])
  })
})

describe('the filters', () => {
  it('searches the artists, events, genres and months, whatever their case and accents, until the search is cleared', () => {
    renderList()
    fireEvent.change(search(), { target: { value: 'HAUTE rive' } })
    expect(artists(lines())).toEqual(['Aurore / Brume', 'Cyan'])
    fireEvent.change(search(), { target: { value: 'ambi' } })
    expect(artists(lines())).toEqual(['Écume'])
    fireEvent.change(search(), { target: { value: 'octobre' } })
    expect(artists(lines())).toEqual(['GUEST MIXES'])
    fireEvent.click(screen.getByRole('button', { name: 'effacer la recherche' }))
    expect(search()).toHaveValue('')
    expect(search()).toHaveFocus()
    expect(lines()).toHaveLength(4)
  })

  it('lists the months that have sets, the most recent first, with how many each has, and shows only the one chosen', () => {
    renderList()
    expect(within(months()).getAllByRole('option').map((option) => option.textContent)).toEqual(['tous les mois', 'novembre 2026 · 3', 'octobre 2026 · 1'])
    fireEvent.change(months(), { target: { value: '2026-10' } })
    expect(artists(lines())).toEqual(['GUEST MIXES'])
    expect(counts()).toBe('1 sur 4 sets')
    fireEvent.change(months(), { target: { value: '' } })
    expect(lines()).toHaveLength(4)
  })

  it('counts the sets of each genre, whatever the filters, and shows those with any of the genres selected, until « tout effacer »', () => {
    renderList()
    expect(genreButtons()).toEqual(['techno 2', 'acid 1', 'ambient 1'])
    fireEvent.click(genre(/^acid/))
    fireEvent.click(genre(/^ambient/))
    expect(genre(/^acid/)).toHaveAttribute('aria-pressed', 'true')
    expect(artists(lines())).toEqual(['Aurore / Brume', 'Écume'])
    fireEvent.change(search(), { target: { value: 'ecume' } })
    expect(artists(lines())).toEqual(['Écume'])
    expect(genreButtons()).toEqual(['techno 2', 'acid 1', 'ambient 1'])
    fireEvent.click(screen.getByRole('button', { name: 'tout effacer' }))
    expect(genre(/^acid/)).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByRole('button', { name: 'tout effacer' })).toBeNull()
    expect(search()).toHaveFocus()
  })

  it('says when the filters keep none of the sets, with what is searched, or else of the genres, and the month', () => {
    renderList()
    fireEvent.change(search(), { target: { value: ' dub ' } })
    expect(screen.getByText('Aucun set pour « dub ».')).toBeInTheDocument()
    fireEvent.change(months(), { target: { value: '2026-11' } })
    expect(screen.getByText('Aucun set pour « dub » en novembre 2026.')).toBeInTheDocument()
    fireEvent.change(search(), { target: { value: '' } })
    fireEvent.click(genre(/^ambient/))
    fireEvent.change(months(), { target: { value: '2026-10' } })
    expect(screen.getByText('Aucun set de ces genres en octobre 2026.')).toBeInTheDocument()
    fireEvent.change(months(), { target: { value: '' } })
    fireEvent.click(genre(/^ambient/))
    fireEvent.click(genre(/^acid/))
    fireEvent.change(search(), { target: { value: 'ecume' } })
    expect(screen.getByText('Aucun set pour « ecume ».')).toBeInTheDocument()
  })
})

describe('the genres of a set', () => {
  it('select their genre in the filters, or unselect it, and move the focus to its button there', () => {
    renderList()
    const acid = within(lineOf('Aurore / Brume')).getByRole('button', { name: 'acid' })
    fireEvent.click(acid)
    expect(genre(/^acid/)).toHaveAttribute('aria-pressed', 'true')
    expect(genre(/^acid/)).toHaveFocus()
    expect(artists(lines())).toEqual(['Aurore / Brume'])
    const selected = within(lineOf('Aurore / Brume')).getByRole('button', { name: 'acid' })
    expect(selected).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(selected)
    expect(genre(/^acid/)).toHaveAttribute('aria-pressed', 'false')
    expect(genre(/^acid/)).toHaveFocus()
    expect(lines()).toHaveLength(4)
  })
})

describe('the genres in the filters', () => {
  // 14 genres, from the most common to the least: 14 sets have the first, 13 the second, and so on.
  const GENRES = ['techno', 'house', 'ambient', 'jazz', 'rap', 'pop', 'punk', 'trap', 'acid', 'italo', 'disco', 'noise', 'bass', 'jungle'] as const
  const many = GENRES.map((_, index) => recordedSet(`set-${index}`, [`Artiste ${index}`], '2026-11-02T20:00:00-05:00', { genres: [...GENRES.slice(0, index + 1)] }))

  it('shows the 12 most common, those selected, and « + N genres », which shows the others, with the focus on the first', () => {
    renderList(many)
    expect(genreButtons()).toHaveLength(13)
    expect(genreButtons().at(-1)).toBe('+ 2 genres')
    // A set's genre that the filters don't show, which they then do.
    fireEvent.click(within(lineOf('Artiste 13')).getByRole('button', { name: 'jungle' }))
    expect(genre(/^jungle/)).toHaveFocus()
    expect(genreButtons().slice(-2)).toEqual(['jungle 1', '+ 1 genre'])
    // Once unselected, it goes away again, and the focus goes to the search field.
    fireEvent.click(genre(/^jungle/))
    expect(genreButtons().at(-1)).toBe('+ 2 genres')
    expect(search()).toHaveFocus()
    fireEvent.click(genre(/^\+ 2 genres/))
    expect(genreButtons()).toHaveLength(14)
    expect(genre(/^bass/)).toHaveFocus()
  })

  it('shows them all on phones, in a single row', () => {
    stubMatchMedia((query) => query === '(max-width: 560px)')
    renderList(many)
    expect(genreButtons()).toHaveLength(14)
  })
})
