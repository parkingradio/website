import { expect, it } from 'vitest'
import Fastify from 'fastify'
import { useZodSchemas } from '../api/schemas.js'
import { discordStandIn, discordStandInRoutes } from './stand-in.js'

it("serves the page Home embeds, with everyone's messages, as text", async () => {
  const standIn = discordStandIn()
  const app = Fastify()
  useZodSchemas(app)
  await app.register(discordStandInRoutes, { standIn })
  await standIn.post('token', '222', { key: '1', text: '**[YouTube] Léa** : Allo' })
  standIn.write({ author: '<img src=x>', text: '</li><script>alert("&amp;")</script>', bot: false })
  standIn.write({ author: 'WidgetBot', text: 'Salut', bot: true })

  const response = await app.inject({ method: 'GET', url: standIn.pageOf('111', '222') })
  expect(response.statusCode).toBe(200)
  expect(response.headers['content-type']).toBe('text/html; charset=utf-8')
  // The newest first, since they're laid out from the bottom up.
  expect(response.body).toContain(
    '<ul><li><b>WidgetBot</b> Salut</li>' +
      '<li><b>&lt;img src=x&gt;</b> &lt;/li&gt;&lt;script&gt;alert("&amp;amp;")&lt;/script&gt;</li>' +
      '<li><b>stand-in</b> **[YouTube] Léa** : Allo</li></ul>',
  )
})
