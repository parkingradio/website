import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Fastify from 'fastify'
import { registerRoutes } from '../app.js'
import type { Dependencies } from '../app.js'
import { sessionCookies } from './test-sessions.js'
import { ROLES } from './roles.js'
import type { Access, Role } from './roles.js'

// Which roles each team endpoint is for: the routes' `config.access` against the index of the endpoints in
// docs/design/server/README.md, which is where it's written down, and what each role gets from each route. Registering
// the routes only needs their dependencies to handle requests, which these tests don't let them: requests that get past
// the session and the role are answered right then.

const INDEX = path.join(import.meta.dirname, '../../../docs/design/server/README.md')

type Endpoint = { method: string; url: string; access: Access }

// What each role gets from the endpoints of each access, as docs/design/server/README.md has it: null when it isn't
// refused.
const EXPECTED: Record<Access, Record<Role, string | null>> = {
  team: { admin: null, staff: null, resident: null },
  // Which sessions residents can change is up to each endpoint (see sessions/residents.db.test.ts).
  assignee: { admin: null, staff: null, resident: null },
  staff: { admin: null, staff: null, resident: 'Only staff and admins can do this' },
  admin: { admin: null, staff: 'Only admins can do this', resident: 'Only admins can do this' },
}

const key = ({ method, url }: Pick<Endpoint, 'method' | 'url'>) => `${method} ${url}`

// The team endpoints of the index, as `METHOD path` with their access.
async function indexed(): Promise<Map<string, Access>> {
  const rows = (await readFile(INDEX, 'utf8')).matchAll(/^\| \[`(\w+) (\/api\/admin\/[^`]+)`\]\([^)]*\) \| (\w+) \|/gm)
  return new Map([...rows].map(([, method, url, access]) => [key({ method, url }), access as Access]))
}

async function teamRoutes() {
  const app = Fastify()
  // After every route's own onRequest hooks, which check the session and the role (see requireAuth), and before its
  // request is validated.
  app.addHook('preValidation', async (_request, reply) => reply.code(204).send())
  const endpoints: Endpoint[] = []
  app.addHook('onRoute', (route) => {
    const access = route.config?.access
    for (const method of [route.method].flat()) if (access && method !== 'HEAD') endpoints.push({ method, url: route.url, access })
  })
  // Each team member's role is their id.
  const team = { findMember: async (id: string) => ({ email: `${id}@example.com`, sessionVersion: 0, role: id as Role }) }
  await registerRoutes(app, { team } as unknown as Dependencies)
  return { app, endpoints }
}

describe('the team endpoints', () => {
  beforeEach(() => {
    process.env.JWT_SECRET = 'test-secret'
  })

  afterEach(() => {
    delete process.env.JWT_SECRET
  })

  it("are for the roles the index says, and refuse the others' team members, whatever they send", async () => {
    const { app, endpoints } = await teamRoutes()
    expect(new Map(endpoints.map((endpoint) => [key(endpoint), endpoint.access]))).toEqual(await indexed())

    for (const endpoint of endpoints) {
      for (const role of ROLES) {
        const response = await app.inject({
          method: endpoint.method as 'GET',
          url: endpoint.url.replace(/:\w+/g, 'some-id'),
          cookies: await sessionCookies({ id: role, email: `${role}@example.com`, sessionVersion: 0 }),
        })
        const what = `${key(endpoint)} as ${role}`
        const error = EXPECTED[endpoint.access][role]
        if (error === null) expect(response.statusCode, what).toBe(204)
        else expect({ status: response.statusCode, body: response.json() }, what).toEqual({ status: 403, body: { ok: false, error } })
      }
    }
  })
})
