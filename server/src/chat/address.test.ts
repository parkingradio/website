import { expect, it } from 'vitest'
import { chatAddress } from './address.js'
import type { DiscordCredentials } from './credentials.js'

const CREDENTIALS: DiscordCredentials = { botToken: 'the-token', channelId: '222', botName: 'bot', channelName: 'chat', serverId: '111', serverName: 'Parking Radio', updatedBy: 'admin@example.com', updatedAt: new Date() }

it.each([
  ['the page of the channel entered', CREDENTIALS, 'https://chat.example.test/111/222'],
  ['null until there are credentials', null, null],
  ["null for credentials entered before the server's id was kept", { ...CREDENTIALS, serverId: null }, null],
])("gives %s", (_, saved, address) => {
  const pageOf = (serverId: string, channelId: string) => `https://chat.example.test/${serverId}/${channelId}`
  expect(chatAddress(saved, { pageOf })).toBe(address)
})
