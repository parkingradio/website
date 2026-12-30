import { describe, expect, it } from 'vitest'
import { STAND_IN_VIDEOS } from './stand-in-videos.js'
import { BROADCAST_DEFAULTS } from './youtube.js'
import { youTubeStandIn } from './youtube-stand-in.js'

// The stand-in for YouTube (see "YouTube" in the README), which tests and developers drive.

const NOW = new Date('2026-11-28T20:00:00Z')
const DAY_MS = 24 * 60 * 60 * 1000
const TOKEN = 'any-token'

describe('the stand-in for YouTube', () => {
  it('schedules lives a day apart, each with a video of its own', async () => {
    const standIn = youTubeStandIn(() => NOW)
    expect(await standIn.uploads(TOKEN, 'UU')).toEqual({ lives: [], scheduled: [], started: [] })

    const { id: first, title } = standIn.scheduleLive()
    const second = standIn.scheduleLive().id

    expect(first).toMatch(/^[A-Za-z0-9_-]{11}$/)
    expect(second).not.toBe(first)
    const { lives, scheduled } = await standIn.uploads(TOKEN, 'UU')
    expect(lives).toEqual([])
    expect(scheduled).toEqual([
      { id: second, title: expect.any(String), scheduledStart: new Date(NOW.getTime() + 2 * DAY_MS) },
      { id: first, title, scheduledStart: new Date(NOW.getTime() + DAY_MS) },
    ])
  })

  it('starts the live scheduled soonest, or else a new one, ending the one under way, and ends it', async () => {
    let now = NOW
    const standIn = youTubeStandIn(() => now)
    const scheduled = standIn.scheduleLive().id

    expect(standIn.startLive().id).toBe(scheduled)
    expect(await standIn.uploads(TOKEN, 'UU')).toMatchObject({ lives: [{ id: scheduled, startedAt: NOW }], scheduled: [] })

    now = new Date(NOW.getTime() + 1000)
    const next = standIn.startLive().id
    expect(next).not.toBe(scheduled)
    expect((await standIn.uploads(TOKEN, 'UU')).lives).toEqual([{ id: next, title: expect.any(String), startedAt: now, chatId: expect.any(String) }])

    expect(standIn.endLive()).toBe(true)
    expect(standIn.endLive()).toBe(false)
    expect(await standIn.uploads(TOKEN, 'UU')).toEqual({ lives: [], scheduled: [], started: [] })
  })

  it('starts a new live with a video it is given, rather than the one scheduled soonest, ending the one under way', async () => {
    const standIn = youTubeStandIn(() => NOW)
    const started = standIn.startLive().id
    const scheduled = standIn.scheduleLive().id

    expect(standIn.startLive('jfKfPfyJRdk')).toEqual({ id: 'jfKfPfyJRdk', title: expect.any(String) })
    const { lives, scheduled: still } = await standIn.uploads(TOKEN, 'UU')
    expect(lives).toEqual([{ id: 'jfKfPfyJRdk', title: expect.any(String), startedAt: NOW, chatId: expect.any(String) }])
    expect(still.map(({ id }) => id)).toEqual([scheduled])
    expect(started).not.toBe('jfKfPfyJRdk')
  })

  it('has the broadcasts created for sets as scheduled lives, which start when their id is given, even once it has forgotten them', async () => {
    const standIn = youTubeStandIn(() => NOW)
    const soonest = standIn.scheduleLive().id
    const start = new Date(NOW.getTime() + 2 * DAY_MS)
    const id = await standIn.createBroadcast(TOKEN, { title: 'AURORE', description: '', start, privacy: 'unlisted', ...BROADCAST_DEFAULTS })
    expect(id).toMatch(/^[A-Za-z0-9_-]{11}$/)
    expect((await standIn.uploads(TOKEN, 'UU', { pending: [id] }))).toMatchObject({ scheduled: [{ id, title: 'AURORE', scheduledStart: start }, { id: soonest }], started: [] })

    expect(standIn.startLive(id)).toEqual({ id, title: 'AURORE' })
    expect(await standIn.uploads(TOKEN, 'UU', { pending: [id] })).toMatchObject({ lives: [{ id }], scheduled: [{ id: soonest }], started: [id] })

    const restarted = youTubeStandIn(() => NOW)
    restarted.startLive(id)
    expect((await restarted.uploads(TOKEN, 'UU', { pending: [id] })).started).toEqual([id])
  })

  it("deletes a broadcast, which isn't scheduled anymore, but not once it has started, nor one it has forgotten", async () => {
    const standIn = youTubeStandIn(() => NOW)
    const create = () => standIn.createBroadcast(TOKEN, { title: 'AURORE', description: '', start: NOW, privacy: 'unlisted', ...BROADCAST_DEFAULTS })
    const [deleted, started] = [await create(), await create()]
    standIn.startLive(started)

    expect(await standIn.deleteBroadcast(TOKEN, deleted)).toBe('deleted')
    expect(await standIn.deleteBroadcast(TOKEN, deleted)).toBe('gone')
    expect(await standIn.deleteBroadcast(TOKEN, started)).toBe('started')

    expect(await standIn.uploads(TOKEN, 'UU')).toMatchObject({ lives: [{ id: started }], scheduled: [] })
  })

  it("lists its videos as the channel's, and the lives that have started, but not those that are only scheduled", async () => {
    let now = NOW
    const standIn = youTubeStandIn(() => now)
    const asListed = STAND_IN_VIDEOS.map(({ id, title, publishedAt, liveStartedAt }) => ({
      id,
      title,
      publishedAt: new Date(publishedAt),
      liveStartedAt: new Date(liveStartedAt),
    }))
    expect(await standIn.videos(TOKEN, 'UU')).toEqual(asListed)

    standIn.scheduleLive()
    const live = standIn.startLive()
    standIn.endLive()
    now = new Date(NOW.getTime() + DAY_MS)
    standIn.scheduleLive()

    expect(await standIn.videos(TOKEN, 'UU')).toEqual([{ ...live, publishedAt: NOW, liveStartedAt: NOW }, ...asListed])
  })

  it('lists a video only once, as its newest live, even one of its videos, or one that a live was started with again', async () => {
    let now = NOW
    const standIn = youTubeStandIn(() => now)
    const [first, ...others] = STAND_IN_VIDEOS

    standIn.startLive(first.id)
    now = new Date(NOW.getTime() - DAY_MS)
    standIn.startLive(first.id)
    now = NOW
    const live = standIn.startLive(first.id)

    const videos = await standIn.videos(TOKEN, 'UU')
    expect(videos.filter(({ id }) => id === first.id)).toEqual([{ ...live, publishedAt: NOW, liveStartedAt: NOW }])
    expect(videos).toHaveLength(others.length + 1)
  })

  it('only has the thumbnails of its videos, which are real, and not those of the lives it makes up', async () => {
    const standIn = youTubeStandIn(() => NOW)
    expect(await standIn.hasThumbnail(STAND_IN_VIDEOS[0].id)).toBe(true)
    expect(await standIn.hasThumbnail(standIn.startLive().id)).toBe(false)
    expect(await standIn.hasThumbnail('oNdEcOmMuN1')).toBe(false)
  })

  it("has a chat for each live, which viewers write in while it's under way, read page by page", async () => {
    const standIn = youTubeStandIn(() => NOW)
    expect(standIn.writeInChat({ author: 'Léa', text: 'Allo' })).toBe(false)

    standIn.startLive()
    const [{ chatId }] = (await standIn.uploads(TOKEN, 'UU')).lives
    expect(standIn.writeInChat({ author: 'Léa', text: 'Allo' })).toBe(true)
    const first = await standIn.readChat(TOKEN, chatId!)
    expect(first.messages).toEqual([{ id: expect.any(String), author: 'Léa', text: 'Allo', sentAt: NOW, byChannel: false }])

    standIn.writeInChat({ author: 'Marc', text: 'Salut' })
    const second = await standIn.readChat(TOKEN, chatId!, { pageToken: first.pageToken })
    expect(second.messages.map(({ text }) => text)).toEqual(['Salut'])
    expect((await standIn.readChat(TOKEN, chatId!, { pageToken: second.pageToken })).messages).toEqual([])

    await standIn.writeChat(TOKEN, chatId!, '[Discord] marc : Salut')
    expect((await standIn.readChat(TOKEN, chatId!, { pageToken: second.pageToken })).messages).toMatchObject([{ text: '[Discord] marc : Salut', byChannel: true }])
    expect(standIn.chat()?.map(({ text }) => text)).toEqual(['Allo', 'Salut', '[Discord] marc : Salut'])

    standIn.startLive()
    const [next] = (await standIn.uploads(TOKEN, 'UU')).lives
    expect((await standIn.readChat(TOKEN, next.chatId!)).messages).toEqual([])
  })
})
