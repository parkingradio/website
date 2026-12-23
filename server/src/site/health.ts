import type { FastifyInstance } from 'fastify'
import { sql } from 'drizzle-orm'
import { withoutValues } from '../api/errors.js'
import type { Queryable } from '../db/connection.js'

// Polled by the uptime check (see `GET /healthz` in docs/design/server/README.md).
export async function healthRoutes(app: FastifyInstance, { db }: { db: Queryable }) {
  app.get('/healthz', { logLevel: 'warn' }, async (request, reply) => {
    reply.header('cache-control', 'no-store')
    try {
      await db.execute(sql`select 1`)
      return { ok: true }
    } catch (error) {
      request.log.error({ err: withoutValues(error) }, 'Failed to check that the database answers, for /healthz')
      return reply.status(500).send({ ok: false })
    }
  })
}
