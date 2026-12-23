import { useEffect, useMemo, useRef, useState } from 'react'
import { loadedValue, useApi } from '../api/use-api'
import type { GenreId } from '../artist-profile'
import { genreName } from '../artist-profile'
import { useFeature } from '../config-context'
import { FilterButtons, SearchField, ViewButtons } from '../list-filters'
import { ListHeader } from '../list-page'
import { byMonth, plural, searchedWords } from '../public-lists'
import { formatMonth } from '../quebec-time'
import { useMediaQuery } from '../use-media-query'
import { SetCard, SetLine } from './archives/set-parts'
import type { GenreFilter } from './archives/set-parts'
import { RECORDED_SETS, SOUNDCLOUD_ACCOUNT_URL, filtered, genresOf, monthsOf, shownGenres } from './archives/sets'
import type { PublicSet } from './archives/sets'
import { ArchivesLegacy } from './archives-legacy'
import './archives.css'

// Archives (see docs/design/client/archives.md), while the `nouvelles-archives` flag is on, and otherwise the legacy page
// (archives-legacy.tsx). Until the page knows which one to show, it only says that it's loading, without the layout of
// either.
export function Archives() {
  const nouvelles = useFeature('nouvelles-archives')
  if (nouvelles === undefined) {
    return (
      <div className="list-page-loading">
        <p className="status">Chargement…</p>
      </div>
    )
  }
  return nouvelles ? <RecordedSets /> : <ArchivesLegacy />
}

function RecordedSets() {
  const sets = useApi('/api/sets', { params: { query: RECORDED_SETS } })
  const picks = useApi('/api/weekly-staff-picks')
  if (sets.kind === 'error') return <Status failed />
  // Both, so that ℗picks doesn't push the sets down once it's loaded.
  if (sets.kind === 'loading' || picks.kind === 'loading') return <Status failed={false} />
  return <ArchivesPage sets={sets.value.sets} picks={loadedValue(picks)?.sets ?? []} />
}

// The page while the sets are loading, or once they couldn't be, with a link to the account on SoundCloud instead.
function Status({ failed }: { failed: boolean }) {
  return (
    <div className="archives list-page">
      <ListHeader title="Archives" />
      {failed ? (
        <p className="status">
          Les archives n'ont pas pu être chargées.{' '}
          <a href={SOUNDCLOUD_ACCOUNT_URL} target="_blank" rel="noreferrer">
            {/* A non-breaking space keeps the arrow from wrapping onto a line of its own. */}
            Écouter nos sets sur SoundCloud&nbsp;↗
          </a>
        </p>
      ) : (
        <p className="status">Chargement…</p>
      )}
    </div>
  )
}

type View = 'list' | 'grid'

// The views, by their names, in order.
const VIEWS: Record<View, string> = { list: 'liste', grid: 'grille' }

// The narrow screens on which the genres are all in a single row, which scrolls sideways, as list-filters.css lays them
// out.
const PHONE = '(max-width: 560px)'

// The page once it's loaded: the recorded sets, and `picks`, the week's staff picks, none when they couldn't be loaded.
export function ArchivesPage({ sets, picks }: { sets: PublicSet[]; picks: PublicSet[] }) {
  const [search, setSearch] = useState('')
  const [month, setMonth] = useState<string | null>(null)
  const [selected, setSelected] = useState<ReadonlySet<GenreId>>(new Set())
  const [view, setView] = useState<View>('list')
  const [allGenres, setAllGenres] = useState(false)
  const phone = useMediaQuery(PHONE)

  const searchField = useRef<HTMLInputElement>(null)
  const focusSearch = () => searchField.current?.focus()
  // The genre whose button in the filters gets the focus once the page has rendered, once it's selected or unselected,
  // from the filters or from a set, since filtering hides ℗picks and changes the list under the visitor, or once
  // « + N genres » shows it, or else the search field, when that button isn't shown, e.g. once a genre among those shown
  // after the first ones is unselected.
  const filters = useRef<HTMLDivElement>(null)
  const focusedGenre = useRef<GenreId | null>(null)
  useEffect(() => {
    if (focusedGenre.current === null) return
    const button = filters.current?.querySelector<HTMLElement>(`[role="group"] [data-key="${focusedGenre.current}"]`)
    focusedGenre.current = null
    if (button) button.focus()
    else focusSearch()
  })

  const words = searchedWords(search)
  const filtering = words.length > 0 || month !== null || selected.size > 0
  const shown = filtered(sets, words, month, selected)
  // What the page shows of all the sets, whatever the filters.
  const { months, genres } = useMemo(() => ({ months: monthsOf(sets), genres: genresOf(sets) }), [sets])
  const { shown: shownChips, others } = shownGenres(genres, selected, allGenres || phone)

  const toggle = (genre: GenreId) => {
    setSelected((current) => {
      const next = new Set(current)
      if (!next.delete(genre)) next.add(genre)
      return next
    })
    focusedGenre.current = genre
  }
  const genreFilter: GenreFilter = { selected, toggle }

  const searched = words.length > 0 ? search.trim() : null
  const nothing = `${searched ? `Aucun set pour « ${searched} »` : 'Aucun set de ces genres'}${month ? ` en ${formatMonth(month)}` : ''}.`

  return (
    <div className="archives list-page">
      <ListHeader title="Archives">
        <a href={SOUNDCLOUD_ACCOUNT_URL} target="_blank" rel="noreferrer">
          parking.radio sur SoundCloud&nbsp;↗
        </a>
        <span className="counts" aria-live="polite">
          {filtering ? `${shown.length} sur ${plural(sets.length, 'set')}` : plural(sets.length, 'set')}
        </span>
      </ListHeader>

      <div className="filters" ref={filters}>
        <SearchField
          value={search}
          onChange={setSearch}
          placeholder="artiste / genre"
          label="Rechercher un artiste, un événement ou un genre"
          inputRef={searchField}
        />
        <select className={month ? 'list-select chosen' : 'list-select'} aria-label="mois" value={month ?? ''} onChange={(event) => setMonth(event.target.value || null)}>
          <option value="">tous les mois</option>
          {months.map(({ month, count }) => (
            <option key={month} value={month}>
              {formatMonth(month)} · {count}
            </option>
          ))}
        </select>
        <ViewButtons views={VIEWS} view={view} onView={setView} />
        <FilterButtons
          label="genres"
          className="genres"
          buttons={shownChips.map(({ genre, count }) => ({ key: genre, name: genreName(genre), count }))}
          selected={selected}
          onToggle={toggle}
          more={
            others > 0 && (
              <button
                type="button"
                className="more"
                onClick={() => {
                  // The first of the genres that weren't shown, as the button goes away.
                  focusedGenre.current = genres.find((genre) => !shownChips.includes(genre))!.genre
                  setAllGenres(true)
                }}
              >
                + {plural(others, 'genre')}
              </button>
            )
          }
          onClear={() => {
            setSelected(new Set())
            focusSearch()
          }}
        />
      </div>

      {!filtering && picks.length > 0 && (
        <section className="picks" aria-labelledby="picks">
          <h2 id="picks">
            <span className="p">℗</span>picks
          </h2>
          <ol>
            {picks.map((set) => (
              <SetCard key={set.id} set={set} genres={genreFilter} pick />
            ))}
          </ol>
        </section>
      )}

      {sets.length === 0 ? (
        <p className="status">Aucun set pour le moment.</p>
      ) : shown.length === 0 ? (
        <p className="status">{nothing}</p>
      ) : (
        byMonth(shown, (set) => set.session.start).map(({ month, lines }) => (
          <section key={month} className="month">
            <h2>{month}</h2>
            <ol className={view}>
              {lines.map(({ item: set, firstOfDay }) =>
                view === 'list' ? <SetLine key={set.id} set={set} firstOfDay={firstOfDay} genres={genreFilter} /> : <SetCard key={set.id} set={set} genres={genreFilter} />,
              )}
            </ol>
          </section>
        ))
      )}
    </div>
  )
}
