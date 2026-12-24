import { describe, expect, it } from 'vitest'
import Fastify from 'fastify'
import { z } from 'zod'
import { registerRoutes } from '../app.js'
import type { Dependencies } from '../app.js'
import { AREAS, loadRules, rules } from './documentation.js'
import { CONTACT_DETAILS, buildTools, collectToolRoutes, hiddenFields, usableBy } from './tools.js'

// The tools of the API's routes, against docs/design/server/mcp.md. Registering the routes only needs their
// dependencies to handle requests, which these tests don't send.

async function apiTools() {
  const app = Fastify()
  const routes = collectToolRoutes(app)
  await registerRoutes(app, {} as Dependencies)
  return { routes, tools: buildTools(routes, app) }
}

// What a JSON Schema names, as properties, anywhere in it.
function propertyNames(schema: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(schema)) schema.forEach((item) => propertyNames(item, found))
  else if (schema !== null && typeof schema === 'object') {
    for (const [key, value] of Object.entries(schema)) {
      if (key === 'properties') Object.keys(value as object).forEach((name) => found.add(name))
      propertyNames(value, found)
    }
  }
  return found
}

// The schemas of the team, whose emails tools give.
const TEAM = ['TeamMember', 'TeamMemberReference']

describe('the tools of the API', () => {
  it('are the endpoints the design lists', async () => {
    const { tools } = await apiTools()
    expect(tools.map(({ name }) => name).sort()).toEqual(
      [
        ...['list_ra_events', 'get_soundcloud_app', 'list_soundcloud_tracks', 'list_youtube_videos'],
        ...['get_on_air', 'get_rotation', 'update_rotation_sets', 'list_rotation_candidates', 'get_rotation_candidate'],
        'get_youtube_credentials',
        'get_youtube_live',
        ...['list_artists', 'get_artist', 'create_artist', 'update_artist', 'delete_artist_photo', 'delete_artist'],
        ...['list_collectives', 'get_collective', 'create_collective', 'update_collective', 'delete_collective_photo', 'delete_collective'],
        ...['list_applications', 'get_application', 'create_application', 'update_application', 'update_application_decision', 'update_application_notes'],
        ...['delete_application', 'get_application_recipients'],
        'list_team_members',
        ...['list_sessions', 'get_session', 'create_session', 'update_session', 'update_session_status', 'update_session_announced', 'update_session_notes'],
        ...['delete_session_flyer', 'delete_session'],
        ...['list_sets', 'get_set', 'create_set', 'update_set', 'update_set_status', 'update_set_staff_pick', 'update_set_unlisted', 'update_set_position'],
        ...['update_set_session', 'delete_set'],
        ...['list_events', 'list_public_sets', 'get_public_set', 'get_weekly_staff_picks', 'get_public_artist', 'get_public_collective'],
        ...['get_calendar', 'list_calendar_feeds', 'refresh_calendar_feeds'],
        ...['list_calendar_conflicts', 'update_calendar_conflict_approval', 'delete_calendar_conflict_approval'],
      ].sort(),
    )
  })

  it('are for the roles their endpoints are for, which can grant their scope: staff get every one but the configuration\'s that are for admins', async () => {
    const { tools } = await apiTools()
    const names = tools.map(({ name }) => name)
    const usable = (role: Parameters<typeof usableBy>[0]) => tools.filter((tool) => usableBy(role, tool)).map(({ name }) => name)
    expect(usable('admin')).toEqual(names)
    // But the SoundCloud app's, which the radio's rotation needs.
    const configuration = ['get_application_recipients', 'get_youtube_credentials', 'list_calendar_feeds']
    expect(usable('staff')).toEqual(names.filter((name) => !configuration.includes(name)))
    expect(names).toEqual(expect.arrayContaining([...configuration, 'get_soundcloud_app']))
    // Residents can't grant the tools' scope.
    expect(usable('resident')).toEqual([])
    expect([usableBy('admin'), usableBy('staff'), usableBy('resident')]).toEqual([true, true, false])
  })

  it('only read when their endpoint does, and are destructive otherwise', async () => {
    const { tools } = await apiTools()
    const reading = tools.filter(({ readOnly }) => readOnly).map(({ name }) => name)
    expect(reading.filter((name) => !/^(list|get)_/.test(name))).toEqual(['refresh_calendar_feeds'])
    expect(tools.filter(({ readOnly }) => !readOnly).every(({ name }) => !/^(list|get)_/.test(name))).toBe(true)
  })

  it('have their arguments written out, without referring to other schemas', async () => {
    const { tools } = await apiTools()
    for (const tool of tools) {
      expect(JSON.stringify(tool.inputSchema), tool.name).not.toContain('$ref')
      expect(tool.inputSchema).toMatchObject({ type: 'object', additionalProperties: false })
      expect(tool.description, tool.name).toMatch(/\.$/)
      // Every one of them is in an area.
      expect(tool.description, tool.name).toMatch(new RegExp(`^Once per conversation, before using it, read the rules with \`read_documentation\`, area \`(${AREAS.join('|')})\`\\. `))
    }
    const areas = Object.fromEntries(tools.map(({ name, description }) => [name, /area `([\w-]+)`/.exec(description)![1]]))
    expect(areas).toMatchObject({
      ...{ get_on_air: 'radio', get_soundcloud_app: 'radio', update_rotation_sets: 'radio', get_rotation_candidate: 'radio', get_youtube_credentials: 'video', get_youtube_live: 'video', list_soundcloud_tracks: 'radio', list_youtube_videos: 'video', get_application_recipients: 'applications', update_set: 'sessions', list_ra_events: 'ra-events' },
      ...{ list_sets: 'sessions', get_set: 'sessions', list_public_sets: 'events', get_public_set: 'events', get_weekly_staff_picks: 'events' },
      ...{ list_events: 'events', get_public_artist: 'artists', get_public_collective: 'collectives', list_calendar_feeds: 'calendar', refresh_calendar_feeds: 'calendar' },
      get_calendar: 'calendar',
      list_calendar_conflicts: 'calendar',
      update_calendar_conflict_approval: 'calendar',
      delete_calendar_conflict_approval: 'calendar',
    })
    const update = tools.find(({ name }) => name === 'update_artist')!
    expect(Object.keys(update.inputSchema.properties as object)).toEqual(
      expect.arrayContaining(['id', 'name', 'country', 'genres', 'email', 'phone']),
    )
    expect(update.inputSchema.properties).not.toHaveProperty('removePhoto')
    expect(update.description).toContain("Unless this says otherwise, what it isn't given stays as it is")
    expect(update.description).toContain('Given as null or "", the email or phone is removed.')
    expect(tools.find(({ name }) => name === 'create_artist')!.description).toContain("Tools can't send a photo.")
    const updateSession = tools.find(({ name }) => name === 'update_session')!
    expect(Object.keys(updateSession.inputSchema.properties as object)).toEqual(expect.arrayContaining(['id', 'name', 'description']))
    expect(updateSession.inputSchema.properties).not.toHaveProperty('removeFlyer')
    expect(tools.find(({ name }) => name === 'create_session')!.description).toContain("Tools can't send a flyer.")
    expect(updateSession.description).not.toMatch(/email/)
    // Removing a photo gives the artist, without their email and phone, but deleting the artist gives nothing of them.
    const description = (name: string) => tools.find((tool) => tool.name === name)!.description
    expect(description('delete_artist_photo')).toContain('Emails and phone numbers are never shown.')
    expect(description('delete_collective_photo')).toContain('Emails and phone numbers are never shown.')
    expect(description('delete_artist')).not.toContain('Emails and phone numbers')
    for (const name of ['delete_artist_photo', 'delete_collective_photo', 'delete_session_flyer']) {
      expect(tools.find((tool) => tool.name === name)!.inputSchema.required, name).toEqual(['id'])
    }
    // The tools that summarize what they give say which tool gives all of it.
    expect(description('list_sessions')).toContain('Gives a summary of each one: `get_session` gives all of it.')
    expect(description('get_calendar')).toContain(
      'Gives a summary of each session, without its sets: `get_session` gives all of a session, and `list_sessions`, whose `from` and `to` are instants, not days,',
    )
    expect(description('list_sets')).toContain('Gives a summary of each one: `get_set` gives all of it.')
    expect(description('list_public_sets')).toContain('Gives a summary of each one: `get_public_set` gives all of it.')
    expect(description('list_events')).toContain(
      "Gives a summary of each event, with its lineup rather than its sets: an event has its session's id, and `get_session` gives all of that session.",
    )
    expect(tools.find(({ name }) => name === 'get_calendar')!.inputSchema.required).toEqual(['from', 'to'])
    // Only what the team decides: sets and sessions make applications planned or done.
    const decide = tools.find(({ name }) => name === 'update_application_decision')!
    expect(decide.inputSchema.properties).toMatchObject({ decision: { enum: ['new', 'accepted', 'rejected'] } })
    // Applications are listed by some of their statuses, as a list, and by a range of days, which are days, `to` included.
    const listApplications = tools.find(({ name }) => name === 'list_applications')!
    expect(listApplications.inputSchema.properties).toMatchObject({
      status: { type: 'array', items: { enum: ['new', 'accepted', 'planned', 'done', 'rejected'] } },
      from: { type: 'string', format: 'date' },
      to: { type: 'string', format: 'date', description: expect.stringContaining('included') },
    })
    expect(listApplications.inputSchema.required).toEqual([])
    // Sets are listed by any of a few genres, and the team's by some of their statuses too, but the public's by whether
    // they're cancelled.
    const listSets = tools.find(({ name }) => name === 'list_sets')!
    const listPublicSets = tools.find(({ name }) => name === 'list_public_sets')!
    expect(listSets.inputSchema.properties).toMatchObject({ genre: { type: 'array' }, status: { type: 'array', items: { enum: ['planned', 'done', 'cancelled'] } } })
    expect(listSets.inputSchema.properties).not.toHaveProperty('cancelled')
    expect(listPublicSets.inputSchema.properties).toMatchObject({ genre: { type: 'array' }, cancelled: { type: 'boolean' } })
    expect(listPublicSets.inputSchema.properties).not.toHaveProperty('status')
  })

  it('take the query parameters that are true or false, or a whole number, as booleans and integers', async () => {
    const { tools } = await apiTools()
    const properties = (name: string) => tools.find((tool) => tool.name === name)!.inputSchema.properties as Record<string, { type?: string; description?: string }>
    const booleans = {
      list_calendar_conflicts: ['approved'],
      list_soundcloud_tracks: ['linked'],
      list_youtube_videos: ['linked'],
      list_sets: ['recorded', 'staffPick', 'unlisted'],
      list_public_sets: ['recorded', 'staffPick', 'cancelled'],
    }
    for (const [name, args] of Object.entries(booleans)) {
      for (const arg of args) {
        expect(properties(name)[arg], `${name}'s ${arg}`).toEqual({ type: 'boolean', description: expect.stringMatching(/^true for only .*, false for only /) })
      }
    }
    expect(properties('get_on_air').upcoming).toMatchObject({ type: 'integer', minimum: 0, maximum: 1000 })
    expect(properties('get_on_air').hours).toMatchObject({ type: 'integer', minimum: 1, maximum: 48 })
  })

  it('only name tools that exist in their descriptions', async () => {
    const { tools } = await apiTools()
    const names = new Set([...tools.map(({ name }) => name), 'read_documentation'])
    for (const { name, description } of tools) {
      for (const [, named] of description.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)) expect(names, `${name} names ${named}`).toContain(named)
    }
  })

  it("can't be led to another endpoint by an id that's another route's segment", async () => {
    const { tools } = await apiTools()
    for (const [name, args] of [['get_application', { id: 'recipients' }]] as const) {
      const { result, failed } = await tools.find((tool) => tool.name === name)!.call(args, { id: 'admin-id', email: 'admin@example.com', sessionVersion: 0 })
      expect(result.isError, name).toBe(true)
      expect(failed, name).toEqual({ status: 400, error: 'The `id` given leads to another endpoint' })
      expect(JSON.parse(result.content[0].text)).toEqual({ status: 400, error: 'The `id` given leads to another endpoint' })
    }
  })

  it('refuse to start with arguments that are not an object', () => {
    const route = { method: 'GET', url: '/api/admin/things/:id', schema: { operationId: 'get_thing', params: z.union([z.object({ id: z.string() }), z.object({ name: z.string() })]) }, tool: { title: 'Voir' } }
    expect(() => buildTools([route], Fastify())).toThrow("its tool's arguments have to be an object's properties")
  })

  it("take the fields of a POST's body that can be null as optional, and every field of a PATCH's", async () => {
    const { tools } = await apiTools()
    const required = (name: string) => (tools.find((tool) => tool.name === name)!.inputSchema.required as string[]).sort()
    // A set's applications are a list, which can't be null: `[]` for none.
    expect(required('create_set')).toEqual(['applications', 'genres', 'id', 'otherPerformanceType', 'performanceTypes', 'performers'])
    expect(required('create_session')).toEqual(['assignees', 'description', 'durationMinutes', 'name', 'type'])
    // Its sets take theirs as optional too.
    const sets = tools.find((tool) => tool.name === 'create_session')!.inputSchema.properties as { sets: { items: { required: string[] } } }
    expect(sets.sets.items.required.sort()).toEqual(required('create_set').filter((name) => name !== 'id'))
    for (const name of ['update_artist', 'update_collective', 'update_application', 'update_session', 'update_set']) expect(required(name), name).toEqual(['id'])
  })

  it('say what changing a set or a session takes only in the tools that change one', async () => {
    const { tools } = await apiTools()
    type Properties = Record<string, { description: string; items?: { properties: Properties } }>
    const argument = (name: string) => tools.find((tool) => tool.name === name)!.inputSchema.properties as Properties
    const [create, update] = [argument('create_session'), argument('update_session')]
    for (const applications of [argument('create_set').applications, create.sets.items!.properties.applications]) {
      expect(applications.description).toContain('Empty for none')
      expect(applications.description).not.toContain('replaces those the set has')
    }
    expect(argument('update_set').applications.description).toContain('replaces those the set has')
    for (const field of ['name', 'description']) {
      expect(create[field].description, field).toContain('which replaces the one its type gives it')
      expect(create[field].description, field).not.toMatch(/send back/i)
      expect(update[field].description, field).toMatch(/send back/i)
    }
  })

  it('change artists, collectives, applications, sessions and sets with PATCH', async () => {
    const { routes } = await apiTools()
    const updates = routes.filter((route) => /^update_[a-z]+$/.test(route.schema.operationId!))
    expect(updates.map(({ method, url }) => `${method} ${url}`).sort()).toEqual(
      ['artists', 'collectives', 'applications', 'sessions', 'sets'].map((items) => `PATCH /api/admin/${items}/:id`).sort(),
    )
  })

  // So that a new endpoint can't give artists' and collectives' emails and phone numbers without the tools leaving them
  // out.
  it('leave out of what they give every email and phone number that their endpoint could give', async () => {
    const { routes } = await apiTools()
    for (const route of routes) {
      for (const [status, response] of Object.entries((route.schema.response ?? {}) as Record<string, z.ZodType>)) {
        const json = z.toJSONSchema(response, { io: 'output', unrepresentable: 'any' }) as { $defs?: Record<string, unknown> }
        // The team's emails aren't contact details, which are artists' and collectives' (see "Results" in
        // docs/design/server/mcp.md): they're given like who changed what, e.g. a session's assignees.
        const names = propertyNames({ ...json, $defs: Object.fromEntries(Object.entries(json.$defs ?? {}).filter(([id]) => !TEAM.includes(id))) })
        const where = `${route.method} ${route.url} (${status})`
        for (const field of CONTACT_DETAILS.filter((field) => names.has(field))) expect(hiddenFields(route), `${where}: ${field}`).toContain(field)
      }
    }
    expect(hiddenFields({ url: '/api/admin/artists/:id' })).toEqual(['email', 'phone'])
    expect(hiddenFields({ url: '/api/admin/sessions' })).toEqual([])
  })

  it('say that the calendar has available time and the sessions outside protected time', async () => {
    const { tools } = await apiTools()
    expect(tools.find(({ name }) => name === 'list_calendar_feeds')!.description).toBe(
      "Once per conversation, before using it, read the rules with `read_documentation`, area `calendar`. Every calendar feed that the studio's unavailabilities and holds are read from, with its kind, in the order they were added.",
    )
    const calendar = tools.find(({ name }) => name === 'get_calendar')!.description
    expect(calendar).toContain('its available time')
    expect(calendar).toContain('the sessions outside protected time and those without an assignee of the next 365 days')
    expect(tools.find(({ name }) => name === 'refresh_calendar_feeds')!.description).toBe(
      'Once per conversation, before using it, read the rules with `read_documentation`, area `calendar`. Reads every calendar feed now, and gives every feed once each read is done or failed.',
    )
  })

  it("list the team, with their ids, which sessions' assignees are, and point to the team's rules", async () => {
    const { tools } = await apiTools()
    const list = tools.find(({ name }) => name === 'list_team_members')!
    expect(list).toMatchObject({ title: "Voir l'équipe", readOnly: true })
    expect(list.description).toMatch(/^Once per conversation, before using it, read the rules with `read_documentation`, area `team`\. Every team member, with their id,/)
    const { team, sessions } = await loadRules()
    expect(team).toMatch(/can only list the\s+team/)
    expect(sessions).toContain('## Assignees')
    expect(sessions).toMatch(/see\s+`GET \/api\/admin\/team-members` \(read_documentation, area `team`\)/)
  })

  it('list the conflicts over days, the year ahead by default, approved or not, and approve them with a reason', async () => {
    const { tools } = await apiTools()
    const list = tools.find(({ name }) => name === 'list_calendar_conflicts')!
    expect(list.inputSchema.required).toEqual([])
    expect(list.inputSchema.properties).toMatchObject({ from: { type: 'string' }, to: { type: 'string' }, approved: { type: 'boolean' } })
    const approve = tools.find(({ name }) => name === 'update_calendar_conflict_approval')!
    expect(approve).toMatchObject({ title: 'Approuver un conflit', readOnly: false })
    expect(approve.inputSchema.required).toEqual(['id', 'reason'])
    expect(tools.find(({ name }) => name === 'delete_calendar_conflict_approval')!.inputSchema.required).toEqual(['id'])
  })
})

describe('rules', () => {
  it("only keep the text of the links the model can't follow, and point those to other areas to read_documentation", () => {
    const document = 'See [Takeovers](#takeovers), [Profiles](artists.md#profiles), [Applications](applications.md) and [scopes](oauth.md#scopes).\n\n## `GET /x`\n'
    expect(rules(document)).toBe(
      'See Takeovers, Profiles (read_documentation, area `artists`), Applications (read_documentation, area `applications`) and scopes.',
    )
  })

  it("give the calendar's conflicts, protected time and available time, and tell apps to look at the calendar before placing a session", async () => {
    const { sessions, calendar } = await loadRules()
    expect(sessions).toContain('see Calendar (read_documentation, area `calendar`)')
    expect(sessions).toMatch(/or\s+not\s+be\s+within\s+protected\s+time,\s+while\s+there's\s+a\s+`holds`\s+feed/)
    expect(calendar).toContain('## Conflicts')
    expect(calendar).toContain('### Approving conflicts')
    expect(calendar).toContain('(`approved` false)')
    expect(calendar).toContain('## Protected time')
    expect(calendar).toContain('## Availability')
    expect(calendar).toContain('Sessions are meant to be within protected time (see Rules, in Sessions (read_documentation, area `sessions`)): the calendar gives')
    expect(calendar).toMatch(/apps\s+ask\s+for\s+the\s+calendar\s+of\s+the\s+days\s+it\s+would\s+take/)
    expect(calendar).not.toContain('## `')
  })

  it("give the rotation of sets: which sets, why they're skipped, what's on air, and reading their tracks", async () => {
    const { radio, sessions } = await loadRules()
    for (const heading of ['## The rotation of sets', '### Which sets', '### On air', '### Reading the tracks', '## The SoundCloud app']) expect(radio).toContain(heading)
    expect(radio).toContain('`not-announced`')
    expect(radio).toContain("What's public, in Events (read_documentation, area `events`)")
    expect(radio).not.toContain('## `')
    expect(sessions).toContain('A set can be in the radio\'s rotation (see The rotation of sets, in Radio (read_documentation, area `radio`))')
  })

  it('leave no link in what the areas give', async () => {
    for (const [area, text] of Object.entries(await loadRules())) expect(text, area).not.toMatch(/\]\(/)
  })
})
