import { sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { Queryable } from '../db/connection.js'

// For the tests: the rules of sessions and sets that must always hold, checked against the whole database, whatever
// enforces them (see "Rules" and "Applications" in docs/design/server/sessions.md). The rules that the database's own constraints enforce
// within a row or a reference, e.g. a set's duration, are left to them.

// Each rule, and what breaks it: none of the query's rows, when it holds. Each query gives what breaks its rule as one
// text column, `what`, so that they're all run at once.
const INVARIANTS: Record<string, SQL> = {
  // Without session_period, which the constraint that enforces it uses, so that this checks what a session's period is too.
  "Sessions don't overlap, unless one of them is cancelled or has no start": sql`
    select a.id || ' ' || b.id from sessions a join sessions b on a.id < b.id
    where a.status <> 'cancelled' and b.status <> 'cancelled'
      and a.start_at < b.start_at + b.duration_minutes * interval '1 minute'
      and b.start_at < a.start_at + a.duration_minutes * interval '1 minute'`,
  'A SoundCloud track belongs to at most one set': sql`
    select soundcloud_track_id from sets where soundcloud_track_id is not null group by 1 having count(*) > 1`,
  'A YouTube video belongs to at most one set, as its video or its broadcast': sql`
    select id from (select youtube_video_id as id from sets union all select youtube_broadcast_id from sets) as videos
    where id is not null group by 1 having count(*) > 1`,
  'A cancelled session only has cancelled sets': sql`
    select sets.id::text from sets join sessions on sessions.id = sets.session_id
    where sessions.status = 'cancelled' and sets.status <> 'cancelled'`,
  'A done session has no planned set': sql`
    select sets.id::text from sets join sessions on sessions.id = sets.session_id
    where sessions.status = 'done' and sets.status = 'planned'`,
  // But for a set that's cancelled while its broadcast is being created, or changed by an older image.
  'A cancelled set has no broadcast, and no set has a video and a broadcast': sql`
    select id::text from sets where youtube_broadcast_id is not null and (status = 'cancelled' or youtube_video_id is not null)`,
  "Each of a set's applications is one of its performers'": sql`
    select set_applications.set_id::text from set_applications join applications on applications.id = set_applications.application_id
    where not exists (select from set_performers where set_id = set_applications.set_id and artist_id = applications.artist_id)`,
  'A set has at most one application per performer': sql`
    select set_applications.set_id::text from set_applications join applications on applications.id = set_applications.application_id
    group by set_applications.set_id, applications.artist_id having count(*) > 1`,
  "A session's application is that of the collective whose takeover it is": sql`
    select sessions.id::text from sessions join applications on applications.id = sessions.application_id
    where applications.collective_id is distinct from sessions.takeover_id`,
  "A rejected application has no set or session that's planned or done": sql`
    select applications.id::text from applications
    where decision = 'rejected' and (
      exists (select from set_applications join sets on sets.id = set_id where application_id = applications.id and status <> 'cancelled')
      or exists (select from sessions where application_id = applications.id and status <> 'cancelled'))`,
  // The positions the server keeps them in, which the database's constraints only keep from being repeated.
  "A session's sets are in an order: their positions are 0 to n - 1": sql`
    select session_id::text from sets group by session_id having min(position) <> 0 or max(position) <> count(*) - 1 or count(distinct position) <> count(*)`,
  'A session starts from the year 2000 to the year 2999, in UTC': sql`
    select id::text from sessions where start_at < '2000-01-01T00:00:00Z' or start_at >= '3000-01-01T00:00:00Z'`,
  'A session ends by the start of the year 3000, in UTC': sql`
    select id::text from sessions where start_at + duration_minutes * interval '1 minute' > '3000-01-01T00:00:00Z'`,
}

// Throws an error that lists every rule that doesn't hold, with what breaks it.
export async function checkSessionsInvariants(db: Queryable) {
  const queries = Object.entries(INVARIANTS).map(([rule, violations]) => sql`select ${rule}::text as rule, what from (${violations}) as broken(what)`)
  const { rows } = await db.execute<{ rule: string; what: string }>(sql.join(queries, sql` union all `))
  if (rows.length > 0) throw new Error(`Broken rules:\n${rows.map(({ rule, what }) => `${rule}: ${what}`).join('\n')}`)
}
