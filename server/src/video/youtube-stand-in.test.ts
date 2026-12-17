import { describe, expect, it } from 'vitest'
import { STAND_IN_VIDEOS } from './stand-in-videos.js'
import { UPLOADS_READ } from './youtube.js'
import { youTubeStandIn } from './youtube-stand-in.js'

// The stand-in for YouTube (see "YouTube" in the README), which tests and developers drive.

const NOW = new Date('2026-11-28T20:00:00Z')
const DAY_MS = 24 * 60 * 60 * 1000
const KEY = 'any-key'

describe('the stand-in for YouTube', () => {
  it("finds any channel, with Parking Radio's handle, without lives", async () => {
    const standIn = youTubeStandIn(() => NOW)

    expect(await standIn.channel(KEY, 'UCvMw4qUIPPwkcZmBRRS0vNA')).toEqual({ uploadsPlaylistId: 'UUvMw4qUIPPwkcZmBRRS0vNA', handle: '@parkingdotradio' })
    expect(await standIn.uploads(KEY, 'UUvMw4qUIPPwkcZmBRRS0vNA')).toEqual({ lives: [], scheduled: [] })
  })

  it('schedules lives a day apart, each with a video of its own at the top of the uploads', async () => {
    const standIn = youTubeStandIn(() => NOW)

    const { id: first, title } = standIn.scheduleLive()
    const second = standIn.scheduleLive().id

    expect(first).toMatch(/^[A-Za-z0-9_-]{11}$/)
    expect(second).not.toBe(first)
    const { lives, scheduled } = await standIn.uploads(KEY, 'UU')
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
    expect(await standIn.uploads(KEY, 'UU')).toMatchObject({ lives: [{ id: scheduled, startedAt: NOW }], scheduled: [] })

    now = new Date(NOW.getTime() + 1000)
    const next = standIn.startLive().id
    expect(next).not.toBe(scheduled)
    expect((await standIn.uploads(KEY, 'UU')).lives).toEqual([{ id: next, title: expect.any(String), startedAt: now }])

    expect(standIn.endLive()).toBe(true)
    expect(standIn.endLive()).toBe(false)
    expect(await standIn.uploads(KEY, 'UU')).toEqual({ lives: [], scheduled: [] })
  })

  it('starts a new live with a video it is given, rather than the one scheduled soonest, ending the one under way', async () => {
    const standIn = youTubeStandIn(() => NOW)
    const started = standIn.startLive().id
    const scheduled = standIn.scheduleLive().id

    expect(standIn.startLive('jfKfPfyJRdk')).toEqual({ id: 'jfKfPfyJRdk', title: expect.any(String) })
    const { lives, scheduled: still } = await standIn.uploads(KEY, 'UU')
    expect(lives).toEqual([{ id: 'jfKfPfyJRdk', title: expect.any(String), startedAt: NOW }])
    expect(still.map(({ id }) => id)).toEqual([scheduled])
    expect(started).not.toBe('jfKfPfyJRdk')
  })

  it('puts a scheduled live at the top of the uploads once it starts, as YouTube does', async () => {
    const standIn = youTubeStandIn(() => NOW)
    const first = standIn.scheduleLive().id
    // Enough after it that it's no longer among the newest uploads.
    for (let i = 0; i < UPLOADS_READ; i++) standIn.scheduleLive()
    expect((await standIn.uploads(KEY, 'UU')).scheduled.map(({ id }) => id)).not.toContain(first)

    expect(standIn.startLive().id).toBe(first)

    expect((await standIn.uploads(KEY, 'UU')).lives).toMatchObject([{ id: first }])
  })

  it('only gives the newest uploads, as YouTube is read', async () => {
    const standIn = youTubeStandIn(() => NOW)
    const first = standIn.startLive().id
    for (let i = 0; i < UPLOADS_READ; i++) standIn.scheduleLive()

    const { lives, scheduled } = await standIn.uploads(KEY, 'UU')
    expect(lives).toEqual([])
    expect(scheduled).toHaveLength(UPLOADS_READ)
    expect(scheduled.map(({ id }) => id)).not.toContain(first)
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
    expect(await standIn.videos(KEY, 'UU')).toEqual(asListed)

    standIn.scheduleLive()
    const live = standIn.startLive()
    standIn.endLive()
    now = new Date(NOW.getTime() + DAY_MS)
    standIn.scheduleLive()

    expect(await standIn.videos(KEY, 'UU')).toEqual([{ ...live, publishedAt: NOW, liveStartedAt: NOW }, ...asListed])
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

    const videos = await standIn.videos(KEY, 'UU')
    expect(videos.filter(({ id }) => id === first.id)).toEqual([{ ...live, publishedAt: NOW, liveStartedAt: NOW }])
    expect(videos).toHaveLength(others.length + 1)
  })

  it('only has the thumbnails of its videos, which are real, and not those of the lives it makes up', async () => {
    const standIn = youTubeStandIn(() => NOW)
    expect(await standIn.hasThumbnail(STAND_IN_VIDEOS[0].id)).toBe(true)
    expect(await standIn.hasThumbnail(standIn.startLive().id)).toBe(false)
    expect(await standIn.hasThumbnail('oNdEcOmMuN1')).toBe(false)
  })
})
