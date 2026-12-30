import type { DiscordCredentialsStore } from './credentials.js'
import type { Discord } from './discord.js'

// The address of the page that shows the chat, for the site to embed (see "The chat on Home" in docs/design/server/chat.md),
// or null until there are Discord credentials, with the id of the channel's server.
export async function chatAddress(credentials: Pick<DiscordCredentialsStore, 'load'>, discord: Pick<Discord, 'pageOf'>): Promise<string | null> {
  const saved = await credentials.load()
  return saved?.serverId ? discord.pageOf(saved.serverId, saved.channelId) : null
}
