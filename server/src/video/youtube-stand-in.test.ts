import { describe, expect, it } from 'vitest'
import { STAND_IN_VIDEOS } from './stand-in-videos.js'
import { UPLOADS_READ } from './youtube.js'
import { youTubeStandIn } from './youtube-stand-in.js'

// The stand-in for YouTube (see "YouTube" in the README), which tests and developers drive.

const NOW = new Date('2026-11-28T20:00:00Z')
const DAY_MS = 24 * 60 * 60 * 1000
const KEY = 'any-key'

describe('the stand-in for YouTube', () => {
  it('finds any channel, whose uploads are its videos, newest first, without lives', async () => {
    const standIn = youTubeStandIn(() => NOW)

    expect(await standIn.channel(KEY, 'UCvMw4qUIPPwkcZmBRRS0vNA')).toEqual({ uploadsPlaylistId: 'UUvMw4qUIPPwkcZmBRRS0vNA' })
    expect(await standIn.uploads(KEY, 'UUvMw4qUIPPwkcZmBRRS0vNA')).toEqual({ newest: STAND_IN_VIDEOS[0], lives: [], scheduled: [] })
  })

  it('schedules lives a day apart, each with a video of its own at the top of the uploads', async () => {
    const standIn = youTubeStandIn(() => NOW)

    const { id: first, title } = standIn.scheduleLive()
    const second = standIn.scheduleLive().id

    expect(first).toMatch(/^[A-Za-z0-9_-]{11}$/)
    expect(second).not.toBe(first)
    const { newest, lives, scheduled } = await standIn.uploads(KEY, 'UU')
    expect(newest).toBe(second)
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
    expect(await standIn.uploads(KEY, 'UU')).toMatchObject({ newest: scheduled, lives: [{ id: scheduled, startedAt: NOW }], scheduled: [] })

    now = new Date(NOW.getTime() + 1000)
    const next = standIn.startLive().id
    expect(next).not.toBe(scheduled)
    expect((await standIn.uploads(KEY, 'UU')).lives).toEqual([{ id: next, title: expect.any(String), startedAt: now }])

    expect(standIn.endLive()).toBe(true)
    expect(standIn.endLive()).toBe(false)
    expect(await standIn.uploads(KEY, 'UU')).toEqual({ newest: next, lives: [], scheduled: [] })
  })

  it('puts a scheduled live at the top of the uploads once it starts, as YouTube does', async () => {
    const standIn = youTubeStandIn(() => NOW)
    const first = standIn.scheduleLive().id
    const second = standIn.scheduleLive().id

    expect(standIn.startLive().id).toBe(first)

    expect(await standIn.uploads(KEY, 'UU')).toMatchObject({ newest: first, lives: [{ id: first }], scheduled: [{ id: second }] })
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
})
