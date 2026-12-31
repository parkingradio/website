import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DiscordBusy, DiscordRefused, DiscordUnavailable, MessageRefused, discord } from './discord.js'

const TOKEN = 'MTA5ODc2NTQzMjEwOTg3NjU0Mw.Gabc12.the-secret_part'
const CHANNEL_ID = '1234567890123456789'
const BOT_ID = '1098765432109876543'

const VIEW_CHANNEL = 1n << 10n
const READ_MESSAGE_HISTORY = 1n << 16n
const MANAGE_WEBHOOKS = 1n << 29n
const SEND_MESSAGES = 1n << 11n
const ALL_NEEDED = VIEW_CHANNEL | SEND_MESSAGES | READ_MESSAGE_HISTORY | MANAGE_WEBHOOKS

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()

const APPLICATION = { id: BOT_ID, name: 'parking.radio', flags: 1 << 19, flags_new: String(1 << 19), bot: { id: BOT_ID, username: 'parking.radio' } }
const CHANNEL = { id: CHANNEL_ID, type: 0, name: 'chat', guild_id: '111' }
const GUILD = { id: '111', name: 'Parking Radio' }
const permissions = (bits: bigint) => () => Response.json({ permissions: String(bits) })

// Answers each of the check's requests, by its path, with what's given, or else as a bot that can follow the channel.
function discordAnswers({
  application = () => Response.json(APPLICATION),
  channel = () => Response.json(CHANNEL),
  memberPermissions = permissions(ALL_NEEDED),
  guild = () => Response.json(GUILD),
}: { application?: () => Response; channel?: () => Response; memberPermissions?: () => Response; guild?: () => Response } = {}) {
  fetchMock.mockImplementation(async (url) => {
    const path = new URL(url).pathname
    if (path === '/api/v10/applications/@me') return application()
    if (path === `/api/v10/channels/${CHANNEL_ID}`) return channel()
    if (path === `/api/v10/channels/${CHANNEL_ID}/permissions/member/${BOT_ID}`) return memberPermissions()
    if (path === '/api/v10/guilds/111') return guild()
    throw new Error(`Unexpected request to ${url}`)
  })
}

// An error as Discord answers them.
const failure = (status: number, code: number, message: string) => () => Response.json({ message, code }, { status })

const check = () => discord.check(TOKEN, CHANNEL_ID)

describe('discord', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock)
    fetchMock.mockReset()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("gives the names of the bot, the channel and its server, with the server's id, when the bot can follow the channel", async () => {
    discordAnswers()

    expect(await check()).toEqual({ botName: 'parking.radio', channelName: 'chat', serverId: '111', serverName: 'Parking Radio' })
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'https://discord.com/api/v10/applications/@me',
      `https://discord.com/api/v10/channels/${CHANNEL_ID}`,
      `https://discord.com/api/v10/channels/${CHANNEL_ID}/permissions/member/${BOT_ID}`,
      'https://discord.com/api/v10/guilds/111',
    ])
  })

  it('sends the token in a header as a bot, never in a URL, with the user agent Discord requires', async () => {
    discordAnswers()

    await check()

    for (const [url, init] of fetchMock.mock.calls) {
      expect(url).not.toContain(TOKEN)
      expect(new Headers(init.headers).get('authorization')).toBe(`Bot ${TOKEN}`)
      expect(new Headers(init.headers).get('user-agent')).toMatch(/^DiscordBot \(https:\/\/parking\.radio, 1\)$/)
    }
  })

  it('says that Discord refused the token when it answers 401', async () => {
    discordAnswers({ application: failure(401, 0, '401: Unauthorized') })

    const failed = check()

    await expect(failed).rejects.toBeInstanceOf(DiscordRefused)
    await expect(failed).rejects.toThrow('Discord refused this token: 401: Unauthorized')
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it.each([
    ['flags', { flags: 1 << 19, flags_new: undefined }],
    ['flags_new', { flags: undefined, flags_new: String(1 << 19) }],
    ['flags, for a bot on 100 servers or more', { flags: 1 << 18, flags_new: undefined }],
    ['flags_new, along with other flags', { flags: undefined, flags_new: String((1n << 40n) | (1n << 18n)) }],
  ])('takes the Message Content intent from %s', async (_, flags) => {
    discordAnswers({ application: () => Response.json({ ...APPLICATION, ...flags }) })

    expect(await check()).toEqual({ botName: 'parking.radio', channelName: 'chat', serverId: '111', serverName: 'Parking Radio' })
  })

  it.each([
    ['its flags say so', { flags: 1 << 15, flags_new: String(1 << 15) }],
    ['it has no flags', { flags: undefined, flags_new: undefined }],
  ])("says that the bot doesn't have the Message Content intent when %s", async (_, flags) => {
    discordAnswers({ application: () => Response.json({ ...APPLICATION, ...flags }) })

    await expect(check()).rejects.toThrow(new DiscordRefused('The bot doesn\'t have the Message Content intent: turn it on in its "Bot" page on Discord\'s developer portal'))
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('fails as an unexpected answer when the application has no bot', async () => {
    discordAnswers({ application: () => Response.json({ ...APPLICATION, bot: undefined }) })

    const failed = check()

    await expect(failed).rejects.not.toBeInstanceOf(DiscordRefused)
    await expect(failed).rejects.toThrow(/^Unexpected answer from Discord to \/applications\/@me: /)
  })

  it.each([
    ['there is no such channel', failure(404, 10003, 'Unknown Channel')],
    ["the bot can't see it, or isn't on its server", failure(403, 50001, 'Missing Access')],
  ])('says that Discord finds no channel the bot can see when %s', async (_, answer) => {
    discordAnswers({ channel: answer })

    const failed = check()

    await expect(failed).rejects.toBeInstanceOf(DiscordRefused)
    await expect(failed).rejects.toThrow(/^Discord finds no channel with this id that the bot can see: /)
  })

  it("says that the bot can't see the channel when Discord refuses to give its permissions", async () => {
    discordAnswers({ memberPermissions: failure(403, 50001, 'Missing Access') })

    await expect(check()).rejects.toThrow(/^Discord finds no channel with this id that the bot can see: /)
  })

  it.each([
    ['a voice channel', 2],
    ['an announcement channel', 5],
    ['a thread', 11],
    ['a forum', 15],
  ])("says that the channel isn't a text channel when it's %s", async (_, type) => {
    discordAnswers({ channel: () => Response.json({ ...CHANNEL, type }) })

    await expect(check()).rejects.toThrow(new DiscordRefused("This channel isn't a text channel"))
  })

  it("says that the channel isn't a text channel when it's on no server", async () => {
    discordAnswers({ channel: () => Response.json({ ...CHANNEL, guild_id: undefined }) })

    await expect(check()).rejects.toThrow(new DiscordRefused("This channel isn't a text channel"))
  })

  it("has WidgetBot's page show a channel", () => {
    expect(discord.pageOf('111', CHANNEL_ID)).toBe(`https://e.widgetbot.io/channels/111/${CHANNEL_ID}`)
  })

  it.each([
    ['only one', VIEW_CHANNEL | MANAGE_WEBHOOKS | SEND_MESSAGES, 'Read Message History'],
    ['the one to post', VIEW_CHANNEL | READ_MESSAGE_HISTORY | MANAGE_WEBHOOKS, 'Send Messages'],
    ['several', VIEW_CHANNEL | SEND_MESSAGES, 'Read Message History, Manage Webhooks'],
    ['all', 1n << 15n, 'View Channel, Send Messages, Read Message History, Manage Webhooks'],
  ])('names the permissions the bot is missing in the channel, when it misses %s', async (_, bits, missing) => {
    discordAnswers({ memberPermissions: permissions(bits) })

    await expect(check()).rejects.toThrow(new DiscordRefused(`The bot doesn't have these permissions in the channel: ${missing}`))
  })

  it('takes Administrator for every permission', async () => {
    discordAnswers({ memberPermissions: permissions(1n << 3n) })

    expect(await check()).toEqual({ botName: 'parking.radio', channelName: 'chat', serverId: '111', serverName: 'Parking Radio' })
  })

  it('fails right away, rather than waiting, when Discord refuses requests for now', async () => {
    discordAnswers({ channel: () => Response.json({ message: 'You are being rate limited.', retry_after: 64.57, global: false }, { status: 429, headers: { 'Retry-After': '65' } }) })

    const failed = check()

    await expect(failed).rejects.not.toBeInstanceOf(DiscordRefused)
    await expect(failed).rejects.toThrow('Discord refuses requests for now: You are being rate limited.')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['answers with another error', failure(500, 0, '500: Internal Server Error'), 'Discord responded to /channels/{channel.id} with 500: 500: Internal Server Error'],
    ["answers with an error that isn't JSON", () => new Response('Bad gateway', { status: 502 }), 'Discord responded to /channels/{channel.id} with 502: 502'],
    ["answers with something that isn't JSON", () => new Response('<html>', { status: 200 }), /^Unexpected answer from Discord to \/channels\/\{channel\.id\}: /],
  ])("fails, without saying that Discord refused the credentials, or the request's ids, when Discord %s", async (_, answer, message) => {
    discordAnswers({ channel: answer })

    const failed = check()

    await expect(failed).rejects.not.toBeInstanceOf(DiscordRefused)
    await expect(failed).rejects.toThrow(message)
    await expect(failed).rejects.not.toThrow(CHANNEL_ID)
  })

  it("doesn't take a 404 that isn't about the channel for a channel the bot can't see, e.g. a path Discord doesn't know", async () => {
    discordAnswers({ memberPermissions: failure(404, 0, '404: Not Found') })

    const failed = check()

    await expect(failed).rejects.not.toBeInstanceOf(DiscordRefused)
    await expect(failed).rejects.toThrow('Discord responded to /channels/{channel.id}/permissions/member/{user.id} with 404: 404: Not Found')
  })

  it.each([
    ["doesn't know it", failure(404, 10004, 'Unknown Guild'), 'Discord responded to /guilds/{guild.id} with 404: Unknown Guild'],
    ['gives no name', () => Response.json({ ...GUILD, name: undefined }), /^Unexpected answer from Discord to \/guilds\/\{guild\.id\}: /],
  ])("fails, without saying that Discord refused the credentials, or the server's id, when Discord %s", async (_, answer, message) => {
    discordAnswers({ guild: answer })

    const failed = check()

    await expect(failed).rejects.not.toBeInstanceOf(DiscordRefused)
    await expect(failed).rejects.toThrow(message)
    await expect(failed).rejects.not.toThrow('111')
  })

  it.each([
    ["Discord can't be reached", true, () => { throw new TypeError('fetch failed') }],
    ['its answer is cut short', true, () => new Response(new ReadableStream({ pull: (body) => body.error(new DOMException('Too long', 'TimeoutError')) }))],
    ['it has a problem of its own', true, failure(503, 130000, 'API resource is currently overloaded')],
    ['it refuses requests for now', true, () => new Response('Too many requests', { status: 429 })],
    ['it refuses the request', false, failure(403, 20001, 'Bots cannot use this endpoint')],
    ['it refuses the request without a code', false, () => new Response('Forbidden', { status: 403 })],
    ["its answer isn't JSON", false, () => new Response('<html>')],
    ["its answer isn't as expected", false, () => Response.json({})],
  ])('when %s, says whether it is temporary: %s', async (_, temporary, answer) => {
    discordAnswers({ application: answer })
    expect((await check().catch((error: unknown) => error)) instanceof DiscordUnavailable).toBe(temporary)
  })

  it("fails when Discord doesn't answer in time", async () => {
    fetchMock.mockRejectedValue(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))

    await expect(check()).rejects.toThrow('Discord cannot be reached: The operation was aborted due to timeout')
  })

  it("says why Discord can't be reached, which fetch gives as its error's cause, without keeping that error", async () => {
    const cause = Object.assign(new Error(`getaddrinfo ENOTFOUND discord.com (${TOKEN})`), { code: 'ENOTFOUND' })
    fetchMock.mockRejectedValue(new TypeError('fetch failed', { cause }))

    const failed = check()

    await expect(failed).rejects.toThrow(new Error('Discord cannot be reached: getaddrinfo ENOTFOUND discord.com ([token])'))
    await expect(failed).rejects.not.toHaveProperty('cause')
  })

  it("gives the code of fetch's cause when its message is blank, e.g. when none of Discord's addresses can be reached", async () => {
    const cause = Object.assign(new AggregateError([new Error('connect ECONNREFUSED 162.159.0.1:443')], ''), { code: 'ECONNREFUSED' })
    fetchMock.mockRejectedValue(new TypeError('fetch failed', { cause }))

    await expect(check()).rejects.toThrow(new Error('Discord cannot be reached: ECONNREFUSED'))
  })

  it("keeps the token out of its errors, even when Discord's message has it", async () => {
    discordAnswers({ application: failure(401, 0, `Bad token ${TOKEN}`) })

    const failed = check()

    await expect(failed).rejects.toThrow('Discord refused this token: Bad token [token]')
  })

  it.each([
    ['with a line break, which fetch would refuse with an error that quotes the header', 'the-secret\nline'],
    ['with a letter past U+00FF', 'the-secret-Ł'],
    ['with a space', 'Bot the-secret'],
    ['that is blank', ''],
  ])('refuses a token %s before sending any request, without quoting it', async (_, token) => {
    discordAnswers()

    const failed = discord.check(token, CHANNEL_ID)

    await expect(failed).rejects.toThrow(new DiscordRefused("Not a Discord bot's token, which only has letters, digits, '.', '_' and '-'"))
    await expect(failed).rejects.not.toThrow('the-secret')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  describe('read', () => {
    const at = (time: string, sequence = 0) => String((BigInt(Date.parse(time) - 1_420_070_400_000) << 22n) + BigInt(sequence))
    const SINCE = Date.parse('2027-01-05T20:00:00Z')
    const message = (id: string, content: string, fields: object = {}) => ({ id, type: 0, content, author: { id: '42', username: 'marc', global_name: 'Marc T.' }, mentions: [], ...fields })
    const read = (page: unknown[], { cursor, token = TOKEN }: { cursor?: string; token?: string } = {}) => {
      fetchMock.mockImplementation(async (url) => Response.json(url.endsWith('/applications/@me') ? APPLICATION : page))
      return discord.read(token, CHANNEL_ID, { cursor, since: SINCE })
    }
    const texts = async (...messages: object[]) => (await read(messages)).messages.map(({ text }) => text)
    const queries = () => fetchMock.mock.calls.map(([url]) => new globalThis.URL(url)).filter(({ pathname }) => pathname.endsWith('/messages')).map(({ searchParams }) => Object.fromEntries(searchParams))

    it('gives the messages from the oldest to the newest, by username, with when they were sent, and where to go on', async () => {
      const [first, second] = [at('2027-01-05T20:00:01.500Z'), at('2027-01-05T20:00:02Z', 5)]
      expect(await read([message(second, 'Deux'), message(first, 'Un')])).toEqual({
        messages: [
          { author: 'marc', text: 'Un', sentAt: new Date('2027-01-05T20:00:01.500Z'), bot: null },
          { author: 'marc', text: 'Deux', sentAt: new Date('2027-01-05T20:00:02Z'), bot: null },
        ],
        cursor: second,
      })
      expect(new globalThis.URL(fetchMock.mock.lastCall![0]).pathname).toBe(`/api/v10/channels/${CHANNEL_ID}/messages`)
      expect(fetchMock.mock.lastCall![1].method).toBeUndefined()
    })

    it('asks for what comes after the time given, and after the cursor once that is later, which never goes back', async () => {
      const last = String(BigInt(at('2027-01-05T20:00:00.001Z')) - 1n)
      expect((await read([])).cursor).toBe(last)
      const later = at('2027-01-05T20:01:00Z')
      expect((await read([], { cursor: later })).cursor).toBe(later)
      expect((await read([], { cursor: at('2027-01-05T19:00:00Z') })).cursor).toBe(last)
      expect(queries()).toEqual([last, later, last].map((after) => ({ after, limit: '100' })))
    })

    it('leaves out what was already read, or sent before the time given, even if Discord gives it', async () => {
      const cursor = at('2027-01-05T20:01:00Z')
      const page = [message(at('2027-01-05T20:02:00Z'), 'Nouveau'), message(cursor, 'Lu'), message(at('2027-01-05T19:00:00Z'), 'Vieux')]
      expect((await read(page, { cursor })).messages.map(({ text }) => text)).toEqual(['Nouveau'])
      expect(await read(page.slice(1), { cursor })).toEqual({ messages: [], cursor })
    })

    it('tells the server’s own bot from the others, webhooks included, and from members', async () => {
      const page = [
        message(at('2027-01-05T20:01:00Z'), 'own', { author: { id: BOT_ID, username: 'parking.radio', bot: true } }),
        message(at('2027-01-05T20:02:00Z'), 'bot', { author: { id: '7', username: 'parking.relay', bot: true } }),
        message(at('2027-01-05T20:03:00Z'), 'webhook', { author: { id: '8', username: 'Visiteur' }, webhook_id: '8' }),
        message(at('2027-01-05T20:04:00Z'), 'member'),
      ]
      expect((await read(page)).messages.map(({ bot }) => bot)).toEqual(['own', 'other', 'other', null])
    })

    it('asks for the id of the bot once, until the token changes', async () => {
      const asked = () => fetchMock.mock.calls.filter(([url]) => url.endsWith('/applications/@me')).length
      await read([], { token: 'first-token' })
      await read([], { token: 'first-token' })
      expect(asked()).toBe(1)
      await read([], { token: 'second-token' })
      expect(asked()).toBe(2)
    })

    it('gives messages and replies, but neither what Discord writes itself, nor what it can’t read, and goes on after them', async () => {
      const id = (minute: number) => at(`2027-01-05T20:0${minute}:00Z`)
      const page = [message(id(1), 'Allo'), message(id(2), 'Réponse', { type: 19 }), message(id(3), '', { type: 7 }), message(id(4), '/commande', { type: 20 }), { id: id(5) }]
      expect(await read(page)).toMatchObject({ messages: [{ text: 'Allo' }, { text: 'Réponse' }], cursor: id(5) })
    })

    it('writes mentions and custom emojis as names', async () => {
      const mentions = [{ id: '42', username: 'marc', global_name: 'Marc T.' }, { id: '43', username: 'lea.b' }]
      const content = '<@42> <@!43> <@44> <@&5> <#6> <:parking:7> <a:danse:8> <3 https://parking.radio @everyone'
      expect(await texts(message(at('2027-01-05T20:01:00Z'), content, { mentions }))).toEqual(['@marc @lea.b @inconnu @rôle #salon :parking: :danse: <3 https://parking.radio @everyone'])
    })

    it.each([
      ['the token', failure(401, 0, '401: Unauthorized'), DiscordRefused],
      ['the channel', failure(403, 50001, 'Missing Access'), DiscordRefused],
      ['requests for now', () => Response.json({ message: 'You are being rate limited.', retry_after: 1.25 }, { status: 429 }), DiscordBusy],
    ])('fails like posting does when Discord refuses %s', async (_, answer, type) => {
      fetchMock.mockImplementation(async () => answer())
      await expect(discord.read(TOKEN, CHANNEL_ID, { since: SINCE })).rejects.toBeInstanceOf(type)
    })
  })

  describe('post', () => {
    const post = (key = 'youtube-id', signal?: AbortSignal) => discord.post(TOKEN, CHANNEL_ID, { key, text: '**[YouTube] Léa** : Allo @everyone' }, signal)
    const answers = (answer: () => Response) => fetchMock.mockImplementation(async () => answer())
    const bodies = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body as string) as Record<string, unknown>)

    it('posts in the channel, as the bot, without pinging anyone, or previewing links', async () => {
      answers(() => Response.json({ id: '1' }))
      await post()

      const [url, init] = fetchMock.mock.calls[0]
      expect(url).toBe(`https://discord.com/api/v10/channels/${CHANNEL_ID}/messages`)
      expect(init.method).toBe('POST')
      expect(new Headers(init.headers).get('authorization')).toBe(`Bot ${TOKEN}`)
      expect(new Headers(init.headers).get('content-type')).toBe('application/json')
      expect(bodies()).toEqual([{ content: '**[YouTube] Léa** : Allo @everyone', allowed_mentions: { parse: [] }, flags: 4, nonce: expect.any(String), enforce_nonce: true }])
    })

    it('gives Discord the same nonce for the same message, and others for others, even when their ids start alike', async () => {
      answers(() => Response.json({ id: '1' }))
      const start = 'LCC.EhwKGkNOVGo'.repeat(5)
      for (const key of [`${start}1`, `${start}1`, `${start}2`]) await post(key)

      const [first, again, other] = bodies().map(({ nonce }) => nonce as string)
      expect(again).toBe(first)
      expect(other).not.toBe(first)
      expect(first.length).toBeLessThanOrEqual(25)
    })

    it.each([
      ['the token', failure(401, 0, '401: Unauthorized'), 'Discord refused this token'],
      ['writing in the channel', failure(403, 50013, 'Missing Permissions'), 'give it Send Messages'],
      ["the channel, which the bot can't see", failure(403, 50001, 'Missing Access'), 'Discord finds no channel with this id'],
      ["the channel, which doesn't exist", failure(404, 10003, 'Unknown Channel'), 'Discord finds no channel with this id'],
    ])('says that the bot needs a change when Discord refuses %s', async (_, answer, message) => {
      answers(answer)
      const failed = post()
      await expect(failed).rejects.toBeInstanceOf(DiscordRefused)
      await expect(failed).rejects.toThrow(message)
    })

    it.each([
      [400, 50035],
      [400, 200000],
      [403, 240000],
    ])('says that Discord refused the message, without quoting it: %i, code %i', async (status, code) => {
      answers(failure(status, code, 'No: Allo @everyone'))
      const failed = post()
      await expect(failed).rejects.toBeInstanceOf(MessageRefused)
      await expect(failed).rejects.toThrow(`Discord refused the message, with code ${code}`)
    })

    it.each([
      [Response.json({ message: 'You are being rate limited.', retry_after: 1.25, global: false }, { status: 429 }), 1250],
      [new Response('Too many requests', { status: 429 }), 5000],
    ])('says how long to wait when Discord refuses requests for now', async (answer, retryMs) => {
      answers(() => answer)
      const failed = post()
      await expect(failed).rejects.toBeInstanceOf(DiscordBusy)
      await expect(failed).rejects.toMatchObject({ retryMs })
    })

    it.each([
      ['an error of its own', failure(500, 0, '500: Internal Server Error')],
      ['an error of its own, with a code', failure(503, 130000, 'API resource is currently overloaded')],
      ["a refusal without a code, e.g. from what's in front of Discord", () => new Response('Forbidden', { status: 403 })],
      ['a refusal with no code of its own', failure(404, 0, '404: Not Found')],
    ])("doesn't take %s for a refusal of the message, or of the bot", async (_, answer) => {
      answers(answer)
      const error = await post().catch((error: unknown) => error)
      expect(error).toBeInstanceOf(Error)
      expect(error).not.toBeInstanceOf(MessageRefused)
      expect(error).not.toBeInstanceOf(DiscordRefused)
    })

    it.each(['its signal', "Discord not answering in time, even with a signal"])('is cut short by %s', async (by) => {
      const [stopping, timeout] = [new AbortController(), new AbortController()]
      vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(timeout.signal)
      fetchMock.mockImplementation((_, init) => new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason as Error))))
      const failed = post('youtube-id', stopping.signal)
      ;(by === 'its signal' ? stopping : timeout).abort()
      await expect(failed).rejects.toThrow('Discord cannot be reached')
    })
  })
})
