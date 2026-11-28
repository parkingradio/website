import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { NOT_AN_API_KEY, YouTubeKeyRefused, youtube } from './youtube.js'

const KEY = 'AIza-the-key'
const CHANNEL_ID = 'UCvMw4qUIPPwkcZmBRRS0vNA'
const UPLOADS = 'UUvMw4qUIPPwkcZmBRRS0vNA'

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()

// Answers every request with `answer`.
function youtubeAnswers(answer: () => Response) {
  fetchMock.mockImplementation(async () => answer())
}

// An error as Google's APIs answer them.
function failure(status: number, reason: string, message: string) {
  return () => Response.json({ error: { code: status, message, errors: [{ message, domain: 'global', reason }] } }, { status })
}

const lastUrl = () => new URL(fetchMock.mock.calls.at(-1)![0])

describe('youtube', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock)
    fetchMock.mockReset()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  describe('channel', () => {
    it("reads the channel's uploads, sending the key in a header rather than in the URL", async () => {
      youtubeAnswers(() => Response.json({ items: [{ id: CHANNEL_ID, contentDetails: { relatedPlaylists: { uploads: UPLOADS, likes: '' } } }] }))

      expect(await youtube.channel(KEY, CHANNEL_ID)).toEqual({ uploadsPlaylistId: UPLOADS })

      const [url, init] = fetchMock.mock.calls[0]
      expect(url).toBe(`https://www.googleapis.com/youtube/v3/channels?part=contentDetails&id=${CHANNEL_ID}`)
      expect(new Headers(init.headers).get('x-goog-api-key')).toBe(KEY)
      expect(url).not.toContain(KEY)
    })

    it('encodes the channel id in the query', async () => {
      youtubeAnswers(() => Response.json({}))

      await youtube.channel(KEY, 'UC&part=snippet')

      expect(lastUrl().searchParams.getAll('id')).toEqual(['UC&part=snippet'])
      expect(lastUrl().searchParams.getAll('part')).toEqual(['contentDetails'])
    })

    it('is null when YouTube finds no such channel', async () => {
      youtubeAnswers(() => Response.json({ kind: 'youtube#channelListResponse', pageInfo: { totalResults: 0 } }))

      expect(await youtube.channel(KEY, CHANNEL_ID)).toBeNull()
    })

    it('fails when YouTube answers with more than one channel', async () => {
      const channel = { contentDetails: { relatedPlaylists: { uploads: UPLOADS } } }
      youtubeAnswers(() => Response.json({ items: [channel, channel] }))

      await expect(youtube.channel(KEY, CHANNEL_ID)).rejects.toThrow(/^Unexpected answer from YouTube to \/channels: /)
    })

    it.each([
      [400, 'badRequest', 'API key not valid. Please pass a valid API key.'],
      [403, 'accessNotConfigured', 'YouTube Data API v3 has not been used in project 123 before or it is disabled.'],
      [403, 'forbidden', 'Requests to this API youtube method youtube.api.v3.V3DataChannelService.List are blocked.'],
    ])('says that YouTube refused the key, and why, when it answers %i %s', async (status, reason, message) => {
      youtubeAnswers(failure(status, reason, message))

      const failed = youtube.channel(KEY, CHANNEL_ID)

      await expect(failed).rejects.toBeInstanceOf(YouTubeKeyRefused)
      await expect(failed).rejects.toThrow(`YouTube refused this key: ${message}`)
    })

    it.each(['quotaExceeded', 'dailyLimitExceeded', 'rateLimitExceeded', 'userRateLimitExceeded'])(
      "doesn't take YouTube refusing requests for now (%s) for a refused key",
      async (reason) => {
        youtubeAnswers(failure(403, reason, 'The request cannot be completed because you have exceeded your quota.'))

        const failed = youtube.channel(KEY, CHANNEL_ID)

        await expect(failed).rejects.not.toBeInstanceOf(YouTubeKeyRefused)
        await expect(failed).rejects.toThrow('YouTube refuses requests for now: The request cannot be completed because you have exceeded your quota.')
      },
    )

    it('keeps the key out of what YouTube says', async () => {
      youtubeAnswers(failure(400, 'badRequest', `API key ${KEY} not valid.`))

      await expect(youtube.channel(KEY, CHANNEL_ID)).rejects.toThrow('YouTube refused this key: API key [key] not valid.')
    })

    it("says when YouTube can't be reached, or answers unexpectedly", async () => {
      fetchMock.mockRejectedValue(new TypeError('fetch failed'))
      await expect(youtube.channel(KEY, CHANNEL_ID)).rejects.toThrow('YouTube cannot be reached: fetch failed')

      youtubeAnswers(() => new Response('<html>Bad gateway</html>', { status: 502 }))
      await expect(youtube.channel(KEY, CHANNEL_ID)).rejects.toThrow('YouTube responded to /channels with 502: 502')

      youtubeAnswers(failure(500, 'backendError', 'Backend Error'))
      await expect(youtube.channel(KEY, CHANNEL_ID)).rejects.toThrow('YouTube responded to /channels with 500: Backend Error')
    })

    it("says why YouTube can't be reached, which fetch gives as its error's cause, without keeping that error", async () => {
      const cause = Object.assign(new Error(`getaddrinfo ENOTFOUND www.googleapis.com (${KEY})`), { code: 'ENOTFOUND' })
      fetchMock.mockRejectedValue(new TypeError('fetch failed', { cause }))

      const failed = youtube.channel(KEY, CHANNEL_ID)

      await expect(failed).rejects.toThrow(new Error('YouTube cannot be reached: getaddrinfo ENOTFOUND www.googleapis.com ([key])'))
      await expect(failed).rejects.not.toHaveProperty('cause')
    })

    it("gives the code of fetch's cause when its message is blank, e.g. when none of YouTube's addresses can be reached", async () => {
      const cause = Object.assign(new AggregateError([new Error('connect ECONNREFUSED 142.250.0.1:443')], ''), { code: 'ECONNREFUSED' })
      fetchMock.mockRejectedValue(new TypeError('fetch failed', { cause }))

      await expect(youtube.channel(KEY, CHANNEL_ID)).rejects.toThrow(new Error('YouTube cannot be reached: ECONNREFUSED'))
    })

    it.each([
      ['a key with a line break, which fetch would refuse with an error that quotes the header', 'AIza-the\nkey'],
      ['a key with a letter past U+00FF', 'AIza-the-keyŁ'],
      ['a key with a letter Latin-1 has', 'AIza-the-key\u00e9'],
      ['a key with a space', 'AIza the-key'],
      ['a blank key', ''],
    ])('refuses %s before sending any request, without quoting it', async (_, key) => {
      const failed = youtube.channel(key, CHANNEL_ID)

      await expect(failed).rejects.toBeInstanceOf(YouTubeKeyRefused)
      await expect(failed).rejects.toThrow(new Error(NOT_AN_API_KEY))
      expect(fetchMock).not.toHaveBeenCalled()
    })
  })

  describe('uploads', () => {
    const upload = (videoId: unknown) => ({ kind: 'youtube#playlistItem', contentDetails: { videoId, videoPublishedAt: '2026-10-01T12:00:00Z' } })
    type Details = { scheduledStartTime?: string; actualStartTime?: string; actualEndTime?: string }
    const video = (id: string, liveBroadcastContent = 'none', liveStreamingDetails?: Details) => ({
      kind: 'youtube#video',
      id,
      snippet: { title: `Title of ${id}`, liveBroadcastContent },
      ...(liveStreamingDetails && { liveStreamingDetails }),
    })

    // Answers the request for the uploads with `ids`, and the one for their videos with `videos`.
    function answers(ids: unknown[], videos: unknown[] = []) {
      fetchMock.mockImplementation(async (url) =>
        Response.json(new URL(url).pathname.endsWith('/playlistItems') ? { items: ids.map(upload) } : { items: videos }),
      )
    }

    const urls = () => fetchMock.mock.calls.map(([url]) => new URL(url))

    it('reads the 20 newest uploads, then their videos, with two requests', async () => {
      answers(['dQw4w9WgXcQ', 'aBcDeFgHiJk'], [video('dQw4w9WgXcQ'), video('aBcDeFgHiJk')])

      expect(await youtube.uploads(KEY, UPLOADS)).toEqual({ newest: 'dQw4w9WgXcQ', lives: [], scheduled: [] })

      const [uploads, videos] = urls()
      expect(uploads.pathname).toBe('/youtube/v3/playlistItems')
      expect(Object.fromEntries(uploads.searchParams)).toEqual({ part: 'contentDetails', playlistId: UPLOADS, maxResults: '20', fields: 'items/contentDetails/videoId' })
      expect(videos.pathname).toBe('/youtube/v3/videos')
      expect(Object.fromEntries(videos.searchParams)).toEqual({
        part: 'snippet,liveStreamingDetails',
        id: 'dQw4w9WgXcQ,aBcDeFgHiJk',
        fields: 'items(id,snippet(title,liveBroadcastContent),liveStreamingDetails(scheduledStartTime,actualStartTime,actualEndTime))',
      })
      for (const [url, init] of fetchMock.mock.calls) {
        expect(new Headers(init.headers).get('x-goog-api-key')).toBe(KEY)
        expect(url).not.toContain(KEY)
      }
    })

    it('gives the videos that are live, with their titles and when they started, but not those that have ended or are only scheduled', async () => {
      answers(
        ['scheduled01', 'liveNow0001', 'endedLive01', 'liveNow0002', 'notStarted1'],
        [
          video('scheduled01', 'upcoming', { scheduledStartTime: '2026-10-02T01:00:00Z' }),
          video('liveNow0001', 'live', { scheduledStartTime: '2026-10-01T11:00:00Z', actualStartTime: '2026-10-01T11:04:12Z' }),
          // Marked live, though it has ended, as YouTube may say for a moment.
          video('endedLive01', 'live', { actualStartTime: '2026-10-01T08:00:00Z', actualEndTime: '2026-10-01T10:00:00Z' }),
          video('liveNow0002', 'live', { actualStartTime: '2026-10-01T09:30:00.5-04:00' }),
          video('notStarted1', 'live', {}),
        ],
      )

      expect((await youtube.uploads(KEY, UPLOADS)).lives).toEqual([
        { id: 'liveNow0001', title: 'Title of liveNow0001', startedAt: new Date('2026-10-01T11:04:12Z') },
        { id: 'liveNow0002', title: 'Title of liveNow0002', startedAt: new Date('2026-10-01T13:30:00.500Z') },
      ])
    })

    it('gives the scheduled lives, with when they are scheduled to start, but not those YouTube gives no time for', async () => {
      answers(
        ['scheduled01', 'scheduled02', 'scheduled03', 'pastVideo01'],
        [
          video('scheduled01', 'upcoming', { scheduledStartTime: '2026-10-03T01:00:00Z' }),
          video('scheduled02', 'upcoming', { scheduledStartTime: '2026-10-02T01:00:00Z' }),
          video('scheduled03', 'upcoming'),
          video('pastVideo01', 'none', { scheduledStartTime: '2026-09-01T01:00:00Z', actualStartTime: '2026-09-01T01:10:00Z', actualEndTime: '2026-09-01T03:00:00Z' }),
        ],
      )

      expect(await youtube.uploads(KEY, UPLOADS)).toEqual({
        newest: 'scheduled01',
        lives: [],
        scheduled: [
          { id: 'scheduled01', title: 'Title of scheduled01', scheduledStart: new Date('2026-10-03T01:00:00Z') },
          { id: 'scheduled02', title: 'Title of scheduled02', scheduledStart: new Date('2026-10-02T01:00:00Z') },
        ],
      })
    })

    it("keeps the newest upload even when YouTube doesn't show its video anymore", async () => {
      answers(['dQw4w9WgXcQ', 'aBcDeFgHiJk'], [video('aBcDeFgHiJk')])

      expect(await youtube.uploads(KEY, UPLOADS)).toEqual({ newest: 'dQw4w9WgXcQ', lives: [], scheduled: [] })
    })

    it('is empty when the channel has no uploads, whether YouTube answers with none or with a 404, without asking for videos', async () => {
      const none = { newest: null, lives: [], scheduled: [] }
      answers([])
      expect(await youtube.uploads(KEY, UPLOADS)).toEqual(none)

      youtubeAnswers(failure(404, 'playlistNotFound', 'The playlist identified with the request\'s <code>playlistId</code> parameter cannot be found.'))
      expect(await youtube.uploads(KEY, UPLOADS)).toEqual(none)

      expect(urls().map((url) => url.pathname)).toEqual(['/youtube/v3/playlistItems', '/youtube/v3/playlistItems'])
    })

    it('fails, saying so, for any other 404', async () => {
      youtubeAnswers(failure(404, 'notFound', 'Not Found'))

      await expect(youtube.uploads(KEY, UPLOADS)).rejects.toThrow('YouTube responded to /playlistItems with 404: Not Found')
    })

    it("fails, saying so, when YouTube's answer isn't JSON", async () => {
      youtubeAnswers(() => new Response('<html>Hello</html>', { status: 200 }))

      await expect(youtube.uploads(KEY, UPLOADS)).rejects.toThrow(/^Unexpected answer from YouTube to \/playlistItems: .*JSON/)
    })

    it.each([['too short', 'abc'], ['with characters ids do not have', 'dQw4w9WgX"Q'], ['not a string', 42]])(
      'fails when a video id is %s',
      async (_, videoId) => {
        answers(['dQw4w9WgXcQ', videoId])
        await expect(youtube.uploads(KEY, UPLOADS)).rejects.toThrow(/^Unexpected answer from YouTube to \/playlistItems: /)

        answers(['dQw4w9WgXcQ'], [{ ...video('dQw4w9WgXcQ'), id: videoId }])
        await expect(youtube.uploads(KEY, UPLOADS)).rejects.toThrow(/^Unexpected answer from YouTube to \/videos: /)
      },
    )

    it("fails when a live's start isn't a time", async () => {
      answers(['dQw4w9WgXcQ'], [video('dQw4w9WgXcQ', 'live', { actualStartTime: 'soon' })])

      await expect(youtube.uploads(KEY, UPLOADS)).rejects.toThrow(/^Unexpected answer from YouTube to \/videos: /)
    })

    it("fails like `channel` when the key isn't in its format, YouTube refuses it, or YouTube refuses requests for now", async () => {
      youtubeAnswers(failure(400, 'badRequest', 'API key expired. Please renew the API key.'))
      await expect(youtube.uploads(KEY, UPLOADS)).rejects.toBeInstanceOf(YouTubeKeyRefused)

      youtubeAnswers(failure(403, 'quotaExceeded', 'Quota exceeded.'))
      await expect(youtube.uploads(KEY, UPLOADS)).rejects.toThrow('YouTube refuses requests for now: Quota exceeded.')

      fetchMock.mockClear()
      const failed = youtube.uploads('AIza-the\nkey', UPLOADS)
      await expect(failed).rejects.toBeInstanceOf(YouTubeKeyRefused)
      await expect(failed).rejects.toThrow(new Error(NOT_AN_API_KEY))
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('is cut short by its signal, besides its timeout', async () => {
      fetchMock.mockImplementation(
        (_, init) => new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))),
      )
      const stopping = new AbortController()

      const reading = youtube.uploads(KEY, UPLOADS, stopping.signal)
      stopping.abort()

      await expect(reading).rejects.toBe(stopping.signal.reason)
    })
  })
})
