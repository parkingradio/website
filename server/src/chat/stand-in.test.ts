import { expect, it } from 'vitest'
import Fastify from 'fastify'
import { useZodSchemas } from '../api/schemas.js'
import { discordStandIn, discordStandInRoutes } from './stand-in.js'

it("serves the page the site embeds, with everyone's messages", async () => {
  const standIn = discordStandIn()
  const app = Fastify()
  useZodSchemas(app)
  await app.register(discordStandInRoutes, { standIn })
  await standIn.post('token', '222', { key: '1', text: '**[YouTube] Léa** : Allo' })
  standIn.write({ author: 'marc', text: 'Bonsoir', bot: false })
  standIn.write({ author: 'WidgetBot', text: 'Salut', bot: true })

  const response = await app.inject({ method: 'GET', url: standIn.pageOf('111', '222') })
  expect(response.statusCode).toBe(200)
  expect(response.body).toContain('<ul><li><b>WidgetBot</b> Salut</li><li><b>marc</b> Bonsoir</li><li><b>stand-in</b> **[YouTube] Léa** : Allo</li></ul>')
})
