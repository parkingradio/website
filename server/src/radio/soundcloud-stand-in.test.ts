import { describe, expect, it } from 'vitest'
import { soundCloudStandIn } from './soundcloud-stand-in.js'
import { PREVIEW_SUFFIX, RENAMED_STAND_IN_TRACK, STAND_IN_TRACKS } from './stand-in-tracks.js'

describe('the stand-in for SoundCloud', () => {
  it('accepts any credentials, and gives no streams', async () => {
    expect(await soundCloudStandIn.checkCredentials()).toBe(true)
    await expect(soundCloudStandIn.hlsStream('1', null)).rejects.toThrow()
  })

  it('shows a user at any link to one, with the same URN each time, but none at a link to a track', async () => {
    const user = await soundCloudStandIn.resolveUser('https://soundcloud.com/parkingdotradio')
    expect(user).toEqual({ urn: expect.stringMatching(/^soundcloud:users:\d+$/), url: 'https://soundcloud.com/parkingdotradio' })
    expect(await soundCloudStandIn.resolveUser('https://soundcloud.com/parkingdotradio')).toEqual(user)
    expect((await soundCloudStandIn.resolveUser('https://soundcloud.com/someone-else'))!.urn).not.toBe(user!.urn)
    expect(await soundCloudStandIn.resolveUser('https://soundcloud.com/parkingdotradio/3tons')).toBeNull()
  })

  it('shows the tracks it knows as they are on SoundCloud', async () => {
    for (const { link, id, durationMs } of STAND_IN_TRACKS) {
      expect(await soundCloudStandIn.resolveTrack(link)).toBe(id)
      expect(await soundCloudStandIn.readTrack(link, id)).toEqual({ state: 'playable', durationMs, secretToken: null })
    }
  })

  it('makes up the same id and length for a link each time, and for its private link, from 40 to 90 minutes', async () => {
    const link = 'https://soundcloud.com/parkingdotradio/made-up'
    const id = await soundCloudStandIn.resolveTrack(link)
    expect(id).toMatch(/^\d+$/)
    expect(await soundCloudStandIn.resolveTrack(`${link}/s-AbC123`)).toBe(id)
    expect(await soundCloudStandIn.resolveTrack('https://soundcloud.com/parkingdotradio/made-up-too')).not.toBe(id)
    const read = await soundCloudStandIn.readTrack(link, id!)
    expect(await soundCloudStandIn.readTrack(`${link}/s-AbC123`, id!)).toEqual({ ...read, secretToken: 's-AbC123' })
    expect(read.state).toBe('playable')
    expect(read.secretToken).toBeNull()
    expect(read.durationMs! % 1000).toBe(0)
    expect(read.durationMs).toBeGreaterThanOrEqual(40 * 60 * 1000)
    expect(read.durationMs).toBeLessThan(90 * 60 * 1000)
  })

  it('only lets a preview be played of a track whose name ends with its suffix', async () => {
    const link = `https://soundcloud.com/parkingdotradio/extrait${PREVIEW_SUFFIX}`
    const id = (await soundCloudStandIn.resolveTrack(link))!
    expect((await soundCloudStandIn.readTrack(link, id)).state).toBe('preview')
  })

  it("shows no track at a link that leads to another one than the set's", async () => {
    const [{ link }] = STAND_IN_TRACKS
    expect(await soundCloudStandIn.readTrack(link, '1')).toEqual({ state: 'missing', durationMs: null, secretToken: null })
  })

  it('shows a renamed track at its new link only, and gives it when it is read by its id, but resolves its former link', async () => {
    const { formerLink, ...renamed } = RENAMED_STAND_IN_TRACK
    expect(await soundCloudStandIn.resolveTrack(formerLink)).toBe(renamed.id)
    expect(await soundCloudStandIn.readTrack(formerLink, renamed.id)).toEqual({ state: 'missing', durationMs: null, secretToken: null })
    expect(await soundCloudStandIn.trackLink(renamed.id, null)).toBe(renamed.link)
    expect((await soundCloudStandIn.userTracks('soundcloud:users:1')).find(({ id }) => id === renamed.id)?.permalinkUrl).toBe(renamed.link)
  })

  it('gives the link of a track it knows, read by its id, and none for others', async () => {
    const [{ id, link }] = STAND_IN_TRACKS
    expect(await soundCloudStandIn.trackLink(id, null)).toBe(link)
    expect(await soundCloudStandIn.trackLink('1', null)).toBeNull()
  })

  it("lists the tracks it knows as any user's, and none it makes up", async () => {
    const tracks = await soundCloudStandIn.userTracks('soundcloud:users:1')
    expect(tracks).toEqual(STAND_IN_TRACKS.map(({ id, link, title, createdAt, durationMs }) => ({ id, permalinkUrl: link, title, createdAt: new Date(createdAt), durationMs })))
    expect(tracks.every(({ createdAt }) => !Number.isNaN(createdAt.getTime()))).toBe(true)
  })
})
