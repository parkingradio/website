import { expect, it } from 'vitest'
import Fastify from 'fastify'
import { useZodSchemas } from '../api/schemas.js'
import { standInChatPage } from './stand-in-chat-page.js'

async function pageWith(messages: { author: string; text: string }[]) {
  const app = Fastify()
  useZodSchemas(app)
  standInChatPage(app, '/page', '#chat simulé', () => messages)
  const response = await app.inject({ method: 'GET', url: '/page' })
  expect(response.statusCode).toBe(200)
  expect(response.headers['content-type']).toBe('text/html; charset=utf-8')
  return response.body
}

it('shows the messages as text, the newest first, since they are laid out from the bottom up', async () => {
  const page = await pageWith([
    { author: 'Léa', text: 'Allo' },
    { author: '<img src=x>', text: '</li><script>alert("&amp;")</script>' },
  ])
  expect(page).toContain('<title>#chat simulé</title>')
  expect(page).toContain('<ul><li><b>&lt;img src=x&gt;</b> &lt;/li&gt;&lt;script&gt;alert("&amp;amp;")&lt;/script&gt;</li><li><b>Léa</b> Allo</li></ul>')
})

it('only shows the latest 100', async () => {
  const page = await pageWith(Array.from({ length: 150 }, (_, i) => ({ author: 'marc', text: `message ${i + 1}.` })))
  expect(page.match(/<li>/g)).toHaveLength(100)
  expect(page).toContain('message 150.')
  expect(page).toContain('message 51.')
  expect(page).not.toContain('message 50.')
})
