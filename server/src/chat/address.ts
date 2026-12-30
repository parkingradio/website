import type { DiscordCredentials } from './credentials.js'
import type { Discord } from './discord.js'

// The address of the page that shows the chat, for the site to embed (see "The chat on Home" in docs/design/server/chat.md),
// with the Discord credentials as they're saved: null until there are some, with the id of the channel's server.
export function chatAddress(saved: Pick<DiscordCredentials, 'serverId' | 'channelId'> | null, discord: Pick<Discord, 'pageOf'>): string | null {
  return saved?.serverId ? discord.pageOf(saved.serverId, saved.channelId) : null
}
