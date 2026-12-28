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
    it("reads the channel's uploads and handle in a single request, sending the key in a header rather than in the URL", async () => {
      const channel = { snippet: { customUrl: '@parkingdotradio' }, contentDetails: { relatedPlaylists: { uploads: UPLOADS, likes: '' } } }
      youtubeAnswers(() => Response.json({ items: [channel] }))

      expect(await youtube.channel(KEY, CHANNEL_ID)).toEqual({ uploadsPlaylistId: UPLOADS, handle: '@parkingdotradio' })

      expect(fetchMock).toHaveBeenCalledOnce()
      const [url, init] = fetchMock.mock.calls[0]
      expect(url).toBe(
        `https://www.googleapis.com/youtube/v3/channels?${new URLSearchParams({ part: 'snippet,contentDetails', id: CHANNEL_ID, fields: 'items(snippet/customUrl,contentDetails/relatedPlaylists/uploads)' })}`,
      )
      expect(new Headers(init.headers).get('x-goog-api-key')).toBe(KEY)
      expect(url).not.toContain(KEY)
    })

    it("reads no handle when YouTube leaves out the channel's snippet, which only has what was asked of it", async () => {
      youtubeAnswers(() => Response.json({ items: [{ contentDetails: { relatedPlaylists: { uploads: UPLOADS } } }] }))

      expect(await youtube.channel(KEY, CHANNEL_ID)).toEqual({ uploadsPlaylistId: UPLOADS, handle: null })
    })

    it.each([
      ['in any script', '@パーキング', '@パーキング'],
      ['without one', undefined, null],
      ['with an older custom address rather than a handle', 'parkingradio', null],
      ['with something that is not one', '@parking radio', null],
    ])("reads the channel's handle %s", async (_, customUrl, handle) => {
      youtubeAnswers(() => Response.json({ items: [{ snippet: { customUrl }, contentDetails: { relatedPlaylists: { uploads: UPLOADS } } }] }))

      expect(await youtube.channel(KEY, CHANNEL_ID)).toEqual({ uploadsPlaylistId: UPLOADS, handle })
    })

    it('encodes the channel id in the query', async () => {
      youtubeAnswers(() => Response.json({}))

      await youtube.channel(KEY, 'UC&part=snippet')

      expect(lastUrl().searchParams.getAll('id')).toEqual(['UC&part=snippet'])
      expect(lastUrl().searchParams.getAll('part')).toEqual(['snippet,contentDetails'])
    })

    it('is null when YouTube finds no such channel', async () => {
      youtubeAnswers(() => Response.json({ kind: 'youtube#channelListResponse', pageInfo: { totalResults: 0 } }))

      expect(await youtube.channel(KEY, CHANNEL_ID)).toBeNull()
    })

    it('fails when YouTube answers with more than one channel', async () => {
      const channel = { snippet: {}, contentDetails: { relatedPlaylists: { uploads: UPLOADS } } }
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
    const video = (id: string, liveBroadcastContent = 'none', liveStreamingDetails?: Details, privacyStatus = 'public') => ({
      kind: 'youtube#video',
      id,
      snippet: { title: `Title of ${id}`, publishedAt: '2026-10-01T12:00:00Z', liveBroadcastContent },
      status: { privacyStatus },
      ...(liveStreamingDetails && { liveStreamingDetails }),
    })

    // Answers the request for the uploads with `ids`, and the one for their videos with `videos`.
    function answers(ids: unknown[], videos: unknown[] = []) {
      fetchMock.mockImplementation(async (url) =>
        Response.json(new URL(url).pathname.endsWith('/playlistItems') ? { items: ids.map(upload) } : { items: videos }),
      )
    }

    const urls = () => fetchMock.mock.calls.map(([url]) => new URL(url))

    it('reads the 50 newest uploads, then their videos, with two requests', async () => {
      answers(['dQw4w9WgXcQ', 'aBcDeFgHiJk'], [video('dQw4w9WgXcQ'), video('aBcDeFgHiJk')])

      expect(await youtube.uploads(KEY, UPLOADS)).toEqual({ lives: [], scheduled: [] })

      const [uploads, videos] = urls()
      expect(uploads.pathname).toBe('/youtube/v3/playlistItems')
      expect(Object.fromEntries(uploads.searchParams)).toEqual({ part: 'contentDetails', playlistId: UPLOADS, maxResults: '50', fields: 'items/contentDetails/videoId' })
      expect(videos.pathname).toBe('/youtube/v3/videos')
      expect(Object.fromEntries(videos.searchParams)).toEqual({
        part: 'snippet,status,liveStreamingDetails',
        id: 'dQw4w9WgXcQ,aBcDeFgHiJk',
        fields:
          'items(id,snippet(title,publishedAt,liveBroadcastContent),status(privacyStatus),liveStreamingDetails(scheduledStartTime,actualStartTime,actualEndTime))',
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
        lives: [],
        scheduled: [
          { id: 'scheduled01', title: 'Title of scheduled01', scheduledStart: new Date('2026-10-03T01:00:00Z') },
          { id: 'scheduled02', title: 'Title of scheduled02', scheduledStart: new Date('2026-10-02T01:00:00Z') },
        ],
      })
    })

    it.each(['private', 'unlisted'])('leaves out %s lives, under way or scheduled, even newer than a public one', async (privacyStatus) => {
      const hidden = [
        video('hiddenLive1', 'live', { actualStartTime: '2026-10-01T11:30:00Z' }, privacyStatus),
        video('hiddenNext1', 'upcoming', { scheduledStartTime: '2026-10-02T01:00:00Z' }, privacyStatus),
      ]
      answers(['hiddenLive1', 'hiddenNext1'], hidden)
      expect(await youtube.uploads(KEY, UPLOADS)).toEqual({ lives: [], scheduled: [] })

      const [live, scheduled] = [video('publicLive1', 'live', { actualStartTime: '2026-10-01T11:00:00Z' }), video('publicNext1', 'upcoming', { scheduledStartTime: '2026-10-03T01:00:00Z' })]
      answers(['hiddenLive1', 'hiddenNext1', 'publicLive1', 'publicNext1'], [...hidden, live, scheduled])
      const read = await youtube.uploads(KEY, UPLOADS)
      expect(read.lives.map(({ id }) => id)).toEqual(['publicLive1'])
      expect(read.scheduled.map(({ id }) => id)).toEqual(['publicNext1'])
    })

    it('leaves out a private video whatever else is missing of it, but fails for a public one, or one without a status', async () => {
      const live = video('publicLive1', 'live', { actualStartTime: '2026-10-01T11:00:00Z' })
      answers(['hiddenLive1', 'publicLive1'], [{ id: 'hiddenLive1', status: { privacyStatus: 'private' } }, live])
      expect((await youtube.uploads(KEY, UPLOADS)).lives.map(({ id }) => id)).toEqual(['publicLive1'])

      answers(['publicLive2', 'publicLive1'], [{ id: 'publicLive2', status: { privacyStatus: 'public' } }, live])
      await expect(youtube.uploads(KEY, UPLOADS)).rejects.toThrow(/^Unexpected answer from YouTube to \/videos: /)
      answers(['hiddenLive1', 'publicLive1'], [{ id: 'hiddenLive1' }, live])
      await expect(youtube.uploads(KEY, UPLOADS)).rejects.toThrow(/^Unexpected answer from YouTube to \/videos: /)
    })

    it('is empty when the channel has no uploads, whether YouTube answers with none or with a 404, without asking for videos', async () => {
      const none = { lives: [], scheduled: [] }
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

  describe('videos', () => {
    // An id of 11 characters for the video n.
    const idOf = (n: number) => `video${String(n).padStart(6, '0')}`
    const video = (id: string, { privacyStatus = 'public', liveBroadcastContent = 'none', actualStartTime = undefined as string | undefined } = {}) => ({
      kind: 'youtube#video',
      id,
      snippet: { title: `Title of ${id}`, publishedAt: '2026-10-01T12:00:00Z', liveBroadcastContent },
      status: { privacyStatus },
      ...(actualStartTime && { liveStreamingDetails: { actualStartTime } }),
    })

    // Answers the pages of the uploads with `pages`, each its videos' ids, and the requests for videos with those of
    // `videos` they ask for, or public ones that weren't lives.
    function answers(pages: string[][], videos: ReturnType<typeof video>[] = []) {
      fetchMock.mockImplementation(async (url) => {
        const { pathname, searchParams } = new URL(url)
        if (pathname.endsWith('/playlistItems')) {
          const page = Number(searchParams.get('pageToken') ?? 0)
          const next = page + 1 < pages.length ? { nextPageToken: String(page + 1) } : {}
          return Response.json({ items: pages[page].map((videoId) => ({ contentDetails: { videoId } })), ...next })
        }
        const ids = searchParams.get('id')!.split(',')
        return Response.json({ items: ids.map((id) => videos.find((given) => given.id === id) ?? video(id)) })
      })
    }

    const requests = () => fetchMock.mock.calls.map(([url]) => new URL(url))

    it('reads every page of the uploads, then their videos, 50 at a time', async () => {
      const ids = Array.from({ length: 120 }, (_, n) => idOf(n))
      answers([ids.slice(0, 50), ids.slice(50, 100), ids.slice(100)])

      expect((await youtube.videos(KEY, UPLOADS)).map(({ id }) => id)).toEqual(ids)

      const [first, second, third, ...videos] = requests()
      expect(Object.fromEntries(first.searchParams)).toEqual({
        part: 'contentDetails',
        playlistId: UPLOADS,
        maxResults: '50',
        fields: 'nextPageToken,items/contentDetails/videoId',
      })
      expect(second.searchParams.get('pageToken')).toBe('1')
      expect(third.searchParams.get('pageToken')).toBe('2')
      expect(videos.map((url) => url.searchParams.get('id')!.split(',').length)).toEqual([50, 50, 20])
      expect(Object.fromEntries(videos[0].searchParams)).toMatchObject({
        part: 'snippet,status,liveStreamingDetails',
        fields:
          'items(id,snippet(title,publishedAt,liveBroadcastContent),status(privacyStatus),liveStreamingDetails(scheduledStartTime,actualStartTime,actualEndTime))',
      })
      for (const [url, init] of fetchMock.mock.calls) {
        expect(new Headers(init.headers).get('x-goog-api-key')).toBe(KEY)
        expect(url).not.toContain(KEY)
      }
    })

    it('gives the public videos, with when they were published, and when their live started, but not those that are only scheduled', async () => {
      answers(
        [[idOf(1), idOf(2), idOf(3), idOf(4), idOf(5), idOf(6)]],
        [
          video(idOf(2), { actualStartTime: '2026-09-30T23:00:00Z' }),
          video(idOf(3), { privacyStatus: 'unlisted' }),
          video(idOf(4), { privacyStatus: 'private' }),
          video(idOf(5), { liveBroadcastContent: 'upcoming' }),
          video(idOf(6), { liveBroadcastContent: 'live', actualStartTime: '2026-10-01T11:00:00Z' }),
        ],
      )

      expect(await youtube.videos(KEY, UPLOADS)).toEqual([
        { id: idOf(1), title: `Title of ${idOf(1)}`, publishedAt: new Date('2026-10-01T12:00:00Z'), liveStartedAt: null },
        { id: idOf(2), title: `Title of ${idOf(2)}`, publishedAt: new Date('2026-10-01T12:00:00Z'), liveStartedAt: new Date('2026-09-30T23:00:00Z') },
        { id: idOf(6), title: `Title of ${idOf(6)}`, publishedAt: new Date('2026-10-01T12:00:00Z'), liveStartedAt: new Date('2026-10-01T11:00:00Z') },
      ])
    })

    it('is empty when the channel has no uploads, whether YouTube answers with none or with a 404, without asking for videos', async () => {
      answers([[]])
      expect(await youtube.videos(KEY, UPLOADS)).toEqual([])

      youtubeAnswers(failure(404, 'playlistNotFound', 'Not found'))
      expect(await youtube.videos(KEY, UPLOADS)).toEqual([])

      expect(requests().map((url) => url.pathname)).toEqual(['/youtube/v3/playlistItems', '/youtube/v3/playlistItems'])
    })

    it('fails when YouTube no longer finds the uploads partway through them', async () => {
      fetchMock.mockImplementation(async (url) =>
        new URL(url).searchParams.has('pageToken')
          ? failure(404, 'playlistNotFound', 'Not found')()
          : Response.json({ items: [{ contentDetails: { videoId: idOf(1) } }], nextPageToken: '1' }),
      )

      await expect(youtube.videos(KEY, UPLOADS)).rejects.toThrow('partway')
    })

    it('fails rather than reading pages forever', async () => {
      fetchMock.mockImplementation(async () => Response.json({ items: [], nextPageToken: 'again' }))

      await expect(youtube.videos(KEY, UPLOADS)).rejects.toThrow('more than 100 pages')
    })

    it("fails like `uploads` when YouTube refuses requests for now, or a video isn't as expected", async () => {
      youtubeAnswers(failure(403, 'quotaExceeded', 'The request cannot be completed because you have exceeded your quota.'))
      await expect(youtube.videos(KEY, UPLOADS)).rejects.toThrow('YouTube refuses requests for now')

      answers([[idOf(1)]], [{ ...video(idOf(1)), snippet: { title: 'No date', liveBroadcastContent: 'none' } } as unknown as ReturnType<typeof video>])
      await expect(youtube.videos(KEY, UPLOADS)).rejects.toThrow('Unexpected answer from YouTube to /videos')
    })
  })

  describe('hasThumbnail', () => {
    const VIDEO = 'ktTsEHfsQdA'

    it("asks for the 1280 × 720 size of the video's thumbnail, at the address of sets' covers, without the image", async () => {
      youtubeAnswers(() => new Response(null, { status: 200 }))

      expect(await youtube.hasThumbnail(VIDEO)).toBe(true)
      const [url, init] = fetchMock.mock.calls[0]
      expect(url).toBe(`https://i.ytimg.com/vi/${VIDEO}/maxresdefault.jpg`)
      expect(init.method).toBe('HEAD')
    })

    it("says YouTube doesn't have it when YouTube responds 404", async () => {
      youtubeAnswers(() => new Response(null, { status: 404 }))
      expect(await youtube.hasThumbnail(VIDEO)).toBe(false)
    })

    it.each([429, 405, 500, 503])('fails when YouTube responds %i, rather than saying whether it has it', async (status) => {
      youtubeAnswers(() => new Response(null, { status }))
      await expect(youtube.hasThumbnail(VIDEO)).rejects.toThrow(`YouTube responded to a thumbnail with ${status}`)
    })

    it("fails when YouTube can't be reached, or doesn't answer in time", async () => {
      fetchMock.mockRejectedValue(new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND i.ytimg.com') }))
      await expect(youtube.hasThumbnail(VIDEO)).rejects.toThrow('YouTube cannot be reached for a thumbnail: getaddrinfo ENOTFOUND i.ytimg.com')

      fetchMock.mockRejectedValue(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))
      await expect(youtube.hasThumbnail(VIDEO)).rejects.toThrow('YouTube cannot be reached for a thumbnail: The operation was aborted due to timeout')
    })
  })
})
