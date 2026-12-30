import { escapeText } from 'entities'
import type { FastifyInstance } from 'fastify'

// How many messages the page below shows, since a stand-in's chat can grow all day (see chat/made-up-messages.ts).
const SHOWN = 100

type Messages = readonly { author: string; text: string }[]

// Serves, at `path`, the page of a stand-in that shows its chat, titled `title`, which the site embeds in place of the real
// service's, with the latest of its messages, which `messages` gives, the oldest first.
export function standInChatPage(app: FastifyInstance, path: string, title: string, messages: () => Messages) {
  // Not logged, since it's asked for again and again.
  app.get(path, { schema: {}, logLevel: 'warn' }, async (_request, reply) => reply.type('text/html; charset=utf-8').send(html(title, messages())))
}

// Without a script, it's loaded again every 3 seconds, and shows its bottom, where the newest message is, since the messages
// are laid out from there up.
const html = (title: string, messages: Messages) => `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta http-equiv="refresh" content="3">
<title>${escapeText(title)}</title>
<style>
  body { display: flex; flex-direction: column; box-sizing: border-box; height: 100vh; margin: 0; padding: 12px; background: #36393e; color: #dcddde; font: 14px/1.4 sans-serif; }
  h1 { margin: 0 0 8px; font-size: 14px; }
  ul { display: flex; flex: 1; flex-direction: column-reverse; min-height: 0; margin: 0; padding: 0; overflow: auto; list-style: none; overflow-wrap: anywhere; }
</style>
</head>
<body>
<h1>${escapeText(title)}</h1>
<ul>${messages.slice(-SHOWN).map(({ author, text }) => `<li><b>${escapeText(author)}</b> ${escapeText(text)}</li>`).reverse().join('')}</ul>
</body>
</html>
`
