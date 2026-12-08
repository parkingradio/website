import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { api, formData } from '../../api/client'
import { useApi } from '../../api/use-api'
import { checkProfile } from '../../artist-profile'
import type { Artist, Profile } from '../../artist-profile'
import type { Collective } from '../../collective-profile'
import { ArtistForm } from './artist-form'
import { changedFields, savedFields } from './checked-form'
import { OwnApplications } from './applications'
import { OwnSets } from './sessions'
import { KIND_LABELS, addedBy, artistEntry, byWhom, collectiveEntry, deletedWith, comparePlaces, entryPath, genreNames, place } from './describe'
import type { Entry } from './describe'
import { compareText, search, useSearchQuery, useSort } from './list'
import type { SortColumn } from './list'
import { SearchField, SortHeader } from './list-controls'
import { ArtistDetails, ArtistsFailure, BackToArtists, CollectivesFailure, LoadFailure } from './profile-details'
import { Button, ButtonLink } from './button'
import { useNotForResidents } from './logged-in'

// The artists section: every artist and collective, each artist's page, where they're changed or deleted, and adding one
// by hand, e.g. to bring in an artist who applied through the original Google Form. Collectives' pages are in
// collectives.tsx.

// The columns the list can be sorted by, where artists come before collectives.
const ENTRY_COLUMNS: Record<'name' | 'type' | 'city', SortColumn<Entry>> = {
  name: { compare: (a, b) => compareText(a.name, b.name) },
  type: { compare: (a, b) => Number(a.kind !== 'artist') - Number(b.kind !== 'artist') },
  city: { compare: comparePlaces },
}

// Every artist and collective, by name.
function entries(artists: Artist[], collectives: Collective[]): Entry[] {
  const byId = new Map(artists.map((artist) => [artist.id, artist]))
  return [...artists.map(artistEntry), ...collectives.map((collective) => collectiveEntry(collective, byId))].sort((a, b) => compareText(a.name, b.name))
}

// Every artist and collective.
export function ArtistsPage() {
  const { query, setQuery } = useSearchQuery()
  const cantAddArtist = useNotForResidents("ajouter d'artiste")
  const cantAddCollective = useNotForResidents('ajouter de collectif')
  return (
    <>
      <h1>Artistes</h1>
      <div className="admin-toolbar">
        <ButtonLink to="/admin/artistes/nouveau" label="ajouter un artiste" unavailable={cantAddArtist} />
        <ButtonLink to="/admin/artistes/collectifs/nouveau" label="ajouter un collectif" unavailable={cantAddCollective} />
        <SearchField query={query} onChange={setQuery} />
      </div>
      <ArtistsList query={query} />
    </>
  )
}

// Every artist and collective, by name unless they're sorted otherwise, or those `query` finds.
function ArtistsList({ query }: { query: string }) {
  const artists = useApi('/api/admin/artists')
  const collectives = useApi('/api/admin/collectives')
  const sorting = useSort(ENTRY_COLUMNS, 'name')

  if (artists.kind === 'error' || collectives.kind === 'error') {
    return (
      <>
        {artists.kind === 'error' && <ArtistsFailure message={artists.message} />}
        {collectives.kind === 'error' && <CollectivesFailure message={collectives.message} />}
      </>
    )
  }
  if (artists.kind === 'loading' || collectives.kind === 'loading') return null

  const all = entries(artists.value.artists, collectives.value.collectives)
  const listed = sorting.sorted(search(all, query, (entry) => entry.searchFields))
  if (listed.length === 0) {
    return (
      <p className="admin-placeholder">
        {all.length === 0 ? 'Aucun artiste ni collectif.' : 'Aucun artiste ni collectif ne correspond à la recherche.'}
      </p>
    )
  }
  return (
    <table className="admin-table">
      <thead>
        <tr>
          <SortHeader column="name" sorting={sorting}>
            Nom
          </SortHeader>
          <SortHeader column="type" sorting={sorting}>
            Type
          </SortHeader>
          <SortHeader column="city" sorting={sorting}>
            Ville
          </SortHeader>
          <th>Genres</th>
        </tr>
      </thead>
      <tbody>
        {listed.map((entry) => (
          <tr key={`${entry.kind}:${entry.id}`}>
            <td>
              <Link to={entryPath(entry.kind, entry.id)}>{entry.name}</Link>
            </td>
            <td>{KIND_LABELS[entry.kind]}</td>
            <td>{place(entry)}</td>
            <td>{entry.genres && genreNames(entry.genres)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

// An artist's page. It starts afresh for each artist, rather than showing the last one while the next one loads.
export function ArtistPage() {
  const { id } = useParams() as { id: string }
  return <ArtistById key={id} id={id} />
}

// What the artist's form sends of `artist`, as the server saves it.
const sentProfile = (artist: Artist) => checkProfile(artist, { lenient: true }).profile

function ArtistById({ id }: { id: string }) {
  const loaded = useApi('/api/admin/artists/{id}', { params: { path: { id } } })
  const applications = useApi('/api/admin/applications', { params: { query: { artist: id } } })
  const sessions = useApi('/api/admin/sessions', { params: { query: { artist: id } } })
  // The artist as the last change left them, which replaces the one loaded.
  const [changed, setChanged] = useState<Artist | null>(null)
  const [editing, setEditing] = useState(false)
  // What the form would have sent of the artist as they were when it opened, which it compares with (see `savedFields`).
  const [unchanged, setUnchanged] = useState<Partial<Profile>>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const navigate = useNavigate()
  const cantChange = useNotForResidents('modifier un artiste')
  const cantDelete = useNotForResidents('supprimer un artiste')

  if (loaded.kind === 'loading') return <BackToArtists />
  if (loaded.kind === 'error') return <LoadFailure>L'artiste n'a pas pu être chargé&nbsp;: {loaded.message}</LoadFailure>
  const artist = changed ?? loaded.value.artist

  if (editing) {
    return (
      <>
        <BackToArtists />
        <h1>{artist.name}</h1>
        <ArtistForm
          artist={artist}
          submitLabel="enregistrer"
          onCancel={() => setEditing(false)}
          onSubmit={async (body, photo) => {
            const params = { path: { id } }
            // What changed of the profile first, so that a photo is only saved with a profile that's accepted.
            const changes = changedFields(body, unchanged)
            if (changes) {
              const result = await api.PATCH('/api/admin/artists/{id}', { params, body: changes })
              if (!result.ok) return `L'artiste n'a pas pu être enregistré : ${result.error}`
              setChanged(result.artist)
              setUnchanged(savedFields(unchanged, changes, sentProfile(result.artist)))
            }
            if (photo) {
              const saved =
                photo === 'remove'
                  ? await api.DELETE('/api/admin/artists/{id}/photo', { params })
                  : await api.PUT('/api/admin/artists/{id}/photo', { params, body: { photo }, bodySerializer: formData })
              // The form stays open, and sending it again sends the photo again, and anything changed since.
              if (!saved.ok) return `${changes ? 'Le profil a été enregistré, mais pas la photo' : "La photo n'a pas pu être enregistrée"} : ${saved.error}`
              setChanged(saved.artist)
            }
            setEditing(false)
            return null
          }}
        />
      </>
    )
  }

  const count = applications.kind === 'loaded' ? applications.value.applications.length : null
  const theirPhoto = artist.hasPhoto ? ', sa photo' : ''
  // What deleting the artist takes them out of, once it's known that they have some.
  const takenOutOf = [
    ...(artist.collectives.length > 0 ? ['ses collectifs'] : []),
    // The sessions where they played a set.
    ...(sessions.kind === 'loaded' && sessions.value.sessions.length > 0 ? ['ses sets'] : []),
  ]
  const remove = async () => {
    if (!window.confirm(`Supprimer définitivement ${deletedWith(artist.name, artist.hasPhoto, count)} ?`)) return
    setBusy(true)
    setError(null)
    const result = await api.DELETE('/api/admin/artists/{id}', { params: { path: { id } } })
    if (result.ok) {
      navigate('/admin/artistes')
    } else {
      setBusy(false)
      setError(`L'artiste n'a pas pu être supprimé : ${result.error}`)
    }
  }

  return (
    <>
      <BackToArtists />
      <h1>{artist.name}</h1>
      <p className="admin-meta">{addedBy(KIND_LABELS.artist, artist)}</p>
      {artist.updatedBy && <p className="admin-meta">{byWhom('Modifié', artist.updatedBy, artist.updatedAt)}</p>}

      <div className="admin-toolbar">
        <Button
          unavailable={cantChange}
          onClick={() => {
            setUnchanged(sentProfile(artist))
            setEditing(true)
          }}
        >
          modifier
        </Button>
      </div>
      <ArtistDetails artist={artist} />

      <OwnApplications applications={applications} newPath={`/admin/candidatures/nouvelle?artist=${artist.id}`} />

      <OwnSets sessions={sessions} artistId={artist.id} />

      <h2>Supprimer</h2>
      <p>
        L'artiste{theirPhoto} et ses candidatures seront supprimés pour de bon.
        {takenOutOf.length > 0 && ` L'artiste sera aussi retiré de ${takenOutOf.join(' et de ')}, qui restent.`}
      </p>
      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
      <Button unavailable={cantDelete} onClick={remove} busy={busy}>
        supprimer l'artiste
      </Button>
    </>
  )
}

export function NewArtistPage() {
  const navigate = useNavigate()
  return (
    <>
      <BackToArtists />
      <h1>Nouvel artiste</h1>
      <ArtistForm
        submitLabel="ajouter l'artiste"
        onSubmit={async (artist, photo) => {
          const body = { artist, photo: photo instanceof File ? photo : undefined }
          const result = await api.POST('/api/admin/artists', { body, bodySerializer: formData })
          if (!result.ok) return `L'artiste n'a pas pu être ajouté : ${result.error}`
          navigate(`/admin/artistes/${result.artist.id}`)
          return null
        }}
      />
    </>
  )
}
