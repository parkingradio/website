import { z } from 'zod'
import { fromBeforeTo, startRange } from '../api/formats.js'
import { trueOrFalse } from '../api/schemas.js'
import { SessionReference, SetBody, sessionReference } from './routes.js'
import type { SessionsStore, StoredSet } from './store.js'

// Parking Radio's recordings, its tracks on SoundCloud and its videos on YouTube, as their lists give them, each with the
// set it's linked to, if any, for picking a set's (see "Parking Radio's tracks" in docs/design/server/radio.md, and "The
// channel's videos" in video.md). Which set is linked to one is read from the database at every request, never kept with
// what's read from SoundCloud or YouTube.

// The set a recording is linked to, with enough to name it as the admin pages do: its performers, and its session's title
// and start.
const LinkedSet = SetBody.pick({ id: true, status: true, performers: true }).extend({ session: SessionReference }).meta({ id: 'LinkedSet' })
type LinkedSet = z.infer<typeof LinkedSet>

export const RecordingSet = LinkedSet.nullable().meta({
  description: "The set it's linked to, by its id, cancelled ones included, with its status, its performers, and its session's id, title and start, or null when none is",
})

// The query parameters of a list of recordings, `things`, e.g. "tracks", by when they're `dated`, e.g. "were uploaded".
export function recordingsQuery(things: string, dated: string) {
  return z
    .object({
      linked: trueOrFalse('linked').meta({ description: `"true" for only the ${things} linked to a set, "false" for only those that aren't: both when it's left out` }),
      ...startRange(things, { dated }),
    })
    .refine(...fromBeforeTo)
}
type RecordingsQuery = z.output<ReturnType<typeof recordingsQuery>>

// The sets that have a recording, by its id, as `recordingOf` gives it, e.g. a set's track's id.
export async function linkedSets(store: Pick<SessionsStore, 'listSets'>, recordingOf: (set: StoredSet) => string | null): Promise<Map<string, LinkedSet>> {
  const linked = new Map<string, LinkedSet>()
  for (const { set, session } of await store.listSets({ recorded: true })) {
    const id = recordingOf(set)
    if (id === null) continue
    const { status, performers } = set
    linked.set(id, { id: set.id, status, performers, session: sessionReference(session) })
  }
  return linked
}

// The recordings `items` that `query` keeps, each with the set it's linked to among `sets`, if any, the most recent first,
// by when `dateOf` says they're dated, an instant as Date.parse reads it.
export function recordingsList<Item extends { id: string }>(
  items: readonly Item[],
  dateOf: (item: Item) => string,
  sets: Map<string, LinkedSet>,
  { linked, from, to }: RecordingsQuery,
): (Item & { set: LinkedSet | null })[] {
  const at = (item: Item) => Date.parse(dateOf(item))
  return items
    .map((item) => ({ ...item, set: sets.get(item.id) ?? null }))
    .filter((item) => linked === undefined || (item.set !== null) === linked)
    .filter((item) => (!from || at(item) >= from.getTime()) && (!to || at(item) < to.getTime()))
    .sort((a, b) => at(b) - at(a) || a.id.localeCompare(b.id))
}
