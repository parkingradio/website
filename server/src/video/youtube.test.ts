import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { GoogleBusy, GoogleUnavailable, YouTubeRefused, YouTubeTokenRefused } from './google.js'
import { ChatMessageRefused, youtubeApi } from './youtube.js'

const TOKEN = 'the-access-token'
const UPLOADS = 'UUvMw4qUIPPwkcZmBRRS0vNA'

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()

const count = vi.fn()
const youtube = youtubeApi(count)

// Answers every request with `answer`.
function youtubeAnswers(answer: () => Response) {
  fetchMock.mockImplementation(async () => answer())
}

// A 404 as Google's APIs answer it.
function notFound(reason: string) {
  return () => Response.json({ error: { code: 404, message: 'Not found', errors: [{ message: 'Not found', domain: 'global', reason }] } }, { status: 404 })
}

const urls = () => fetchMock.mock.calls.map(([url]) => new URL(url))

type Details = { scheduledStartTime?: string; actualStartTime?: string; actualEndTime?: string; activeLiveChatId?: string }
// A video as YouTube answers it: an upload that's public, unless told otherwise.
const video = (id: string, liveBroadcastContent = 'none', liveStreamingDetails?: Details, privacyStatus = 'public') => ({
  kind: 'youtube#video',
  id,
  snippet: { title: `Title of ${id}`, publishedAt: '2026-10-01T12:00:00Z', liveBroadcastContent },
  status: { privacyStatus },
  ...(liveStreamingDetails && { liveStreamingDetails }),
})

describe('youtube', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock)
    fetchMock.mockReset()
    count.mockReset()
  })

  // Whatever the test: every request to the API is counted, refused or not, but not those for thumbnails.
  afterEach(() => {
    vi.unstubAllGlobals()
    expect(count).toHaveBeenCalledTimes(urls().filter(({ pathname }) => pathname.startsWith('/youtube/v3/')).length)
  })

  describe('uploads', () => {
    // Answers the request for the uploads with `ids`, and the one for their videos with `videos`.
    function answers(ids: unknown[], videos: unknown[] = []) {
      fetchMock.mockImplementation(async (url) =>
        Response.json(new URL(url).pathname.endsWith('/playlistItems') ? { items: ids.map((videoId) => ({ contentDetails: { videoId } })) } : { items: videos }),
      )
    }

    it('reads the 50 newest uploads, then their videos, with two requests', async () => {
      answers(['dQw4w9WgXcQ', 'aBcDeFgHiJk'], [video('dQw4w9WgXcQ'), video('aBcDeFgHiJk')])

      expect(await youtube.uploads(TOKEN, UPLOADS)).toEqual({ lives: [], scheduled: [], started: [] })

      const [uploads, videos] = urls()
      expect(uploads.pathname).toBe('/youtube/v3/playlistItems')
      expect(Object.fromEntries(uploads.searchParams)).toEqual({ part: 'contentDetails', playlistId: UPLOADS, maxResults: '50', fields: 'nextPageToken,items/contentDetails/videoId' })
      expect(videos.pathname).toBe('/youtube/v3/videos')
      expect(Object.fromEntries(videos.searchParams)).toEqual({
        part: 'snippet,status,liveStreamingDetails',
        id: 'dQw4w9WgXcQ,aBcDeFgHiJk',
        fields:
          'items(id,snippet(title,publishedAt,liveBroadcastContent),status(privacyStatus),liveStreamingDetails(scheduledStartTime,actualStartTime,actualEndTime,activeLiveChatId))',
      })
      for (const [url, init] of fetchMock.mock.calls) {
        expect(new Headers(init.headers).get('authorization')).toBe(`Bearer ${TOKEN}`)
        expect(url).not.toContain(TOKEN)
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

      expect((await youtube.uploads(TOKEN, UPLOADS)).lives).toEqual([
        { id: 'liveNow0001', title: 'Title of liveNow0001', startedAt: new Date('2026-10-01T11:04:12Z') },
        { id: 'liveNow0002', title: 'Title of liveNow0002', startedAt: new Date('2026-10-01T13:30:00.500Z') },
      ])
    })

    it('gives the chat of a live that has one', async () => {
      const start = '2026-10-01T11:04:12Z'
      answers(['liveNow0001', 'liveNow0002'], [video('liveNow0001', 'live', { actualStartTime: start, activeLiveChatId: 'the-chat' }), video('liveNow0002', 'live', { actualStartTime: start })])

      expect((await youtube.uploads(TOKEN, UPLOADS)).lives.map(({ chatId }) => chatId)).toEqual(['the-chat', undefined])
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

      expect(await youtube.uploads(TOKEN, UPLOADS)).toEqual({
        lives: [],
        scheduled: [
          { id: 'scheduled01', title: 'Title of scheduled01', scheduledStart: new Date('2026-10-03T01:00:00Z') },
          { id: 'scheduled02', title: 'Title of scheduled02', scheduledStart: new Date('2026-10-02T01:00:00Z') },
        ],
        started: [],
      })
    })

    it.each(['private', 'unlisted'])('leaves out %s lives, under way or scheduled, even newer than a public one', async (privacyStatus) => {
      const hidden = [
        video('hiddenLive1', 'live', { actualStartTime: '2026-10-01T11:30:00Z' }, privacyStatus),
        video('hiddenNext1', 'upcoming', { scheduledStartTime: '2026-10-02T01:00:00Z' }, privacyStatus),
      ]
      answers(['hiddenLive1', 'hiddenNext1'], hidden)
      expect(await youtube.uploads(TOKEN, UPLOADS)).toEqual({ lives: [], scheduled: [], started: [] })

      const [live, scheduled] = [video('publicLive1', 'live', { actualStartTime: '2026-10-01T11:00:00Z' }), video('publicNext1', 'upcoming', { scheduledStartTime: '2026-10-03T01:00:00Z' })]
      answers(['hiddenLive1', 'hiddenNext1', 'publicLive1', 'publicNext1'], [...hidden, live, scheduled])
      const read = await youtube.uploads(TOKEN, UPLOADS)
      expect(read.lives.map(({ id }) => id)).toEqual(['publicLive1'])
      expect(read.scheduled.map(({ id }) => id)).toEqual(['publicNext1'])
    })

    it('leaves out a private video whatever else is missing of it, but fails for a public one, or one without a status', async () => {
      const live = video('publicLive1', 'live', { actualStartTime: '2026-10-01T11:00:00Z' })
      answers(['hiddenLive1', 'publicLive1'], [{ id: 'hiddenLive1', status: { privacyStatus: 'private' } }, live])
      expect((await youtube.uploads(TOKEN, UPLOADS)).lives.map(({ id }) => id)).toEqual(['publicLive1'])

      answers(['publicLive2', 'publicLive1'], [{ id: 'publicLive2', status: { privacyStatus: 'public' } }, live])
      await expect(youtube.uploads(TOKEN, UPLOADS)).rejects.toThrow('Google answered something unexpected: items.0.snippet')
      answers(['hiddenLive1', 'publicLive1'], [{ id: 'hiddenLive1', snippet: { title: 'A private title' } }, live])
      // The whole message, which doesn't quote the title.
      await expect(youtube.uploads(TOKEN, UPLOADS)).rejects.toThrow(new GoogleUnavailable('Google answered something unexpected: items.0.status'))
    })

    it('is empty when the channel has no uploads, whether YouTube answers with none or with a 404, without asking for videos', async () => {
      const none = { lives: [], scheduled: [], started: [] }
      answers([])
      expect(await youtube.uploads(TOKEN, UPLOADS)).toEqual(none)

      youtubeAnswers(notFound('playlistNotFound'))
      expect(await youtube.uploads(TOKEN, UPLOADS)).toEqual(none)

      expect(urls().map((url) => url.pathname)).toEqual(['/youtube/v3/playlistItems', '/youtube/v3/playlistItems'])
    })

    it('fails, saying so, for any other 404', async () => {
      youtubeAnswers(notFound('notFound'))

      await expect(youtube.uploads(TOKEN, UPLOADS)).rejects.toThrow('Google refused: notFound')
    })

    // The ids that the last request for videos asked for.
    const asked = () => urls().at(-1)!.searchParams.get('id')!.split(',')

    it("asks about the sets' broadcasts in the same request as the uploads, first, each once, within 50 videos", async () => {
      const uploads = Array.from({ length: 50 }, (_, n) => `upload${String(n).padStart(5, '0')}`)
      answers(uploads)

      await youtube.uploads(TOKEN, UPLOADS, { pending: ['broadcast01', uploads[3]] })

      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(asked()).toEqual(['broadcast01', uploads[3], ...uploads.filter((id) => id !== uploads[3])].slice(0, 50))

      // Even when the channel has no uploads.
      answers([])
      await youtube.uploads(TOKEN, UPLOADS, { pending: ['broadcast01'] })
      expect(asked()).toEqual(['broadcast01'])
    })

    it('says which broadcasts have started, whatever their privacy, and even once they have ended', async () => {
      const started = { actualStartTime: '2026-10-01T11:00:00Z' }
      const videos = [
        video('publicLive1', 'live', started),
        video('unlistLive1', 'live', started, 'unlisted'),
        // Nothing else of a private one is looked at.
        { id: 'privateEnd1', status: { privacyStatus: 'private' }, liveStreamingDetails: { actualStartTime: '2026-10-01T08:00:00Z' } },
        video('notStarted1', 'upcoming', { scheduledStartTime: '2026-10-02T01:00:00Z' }),
        video('justUpload1', 'live', started),
      ]
      answers(['publicLive1', 'justUpload1'], videos)

      const { started: found } = await youtube.uploads(TOKEN, UPLOADS, { pending: ['publicLive1', 'unlistLive1', 'privateEnd1', 'notStarted1', 'deletedOne1'] })

      expect(found).toEqual(['publicLive1', 'unlistLive1', 'privateEnd1'])
    })

    it("never takes a broadcast that isn't among the uploads for the channel's live, nor for a scheduled one", async () => {
      answers(['dQw4w9WgXcQ'], [
        video('dQw4w9WgXcQ'),
        video('broadcast01', 'live', { actualStartTime: '2026-10-01T11:00:00Z' }),
        video('broadcast02', 'upcoming', { scheduledStartTime: '2026-10-02T01:00:00Z' }),
      ])

      expect(await youtube.uploads(TOKEN, UPLOADS, { pending: ['broadcast01', 'broadcast02'] })).toEqual({ lives: [], scheduled: [], started: ['broadcast01'] })
    })

    it.each([['too short', 'abc'], ['with characters ids do not have', 'dQw4w9WgX"Q'], ['not a string', 42]])(
      'fails when a video id is %s',
      async (_, videoId) => {
        answers(['dQw4w9WgXcQ', videoId])
        await expect(youtube.uploads(TOKEN, UPLOADS)).rejects.toThrow('Google answered something unexpected: items.1.contentDetails.videoId')

        answers(['dQw4w9WgXcQ'], [{ ...video('dQw4w9WgXcQ'), id: videoId }])
        await expect(youtube.uploads(TOKEN, UPLOADS)).rejects.toThrow('Google answered something unexpected: items.0.id')
      },
    )

    it("fails when a live's start isn't a time", async () => {
      answers(['dQw4w9WgXcQ'], [video('dQw4w9WgXcQ', 'live', { actualStartTime: 'soon' })])

      await expect(youtube.uploads(TOKEN, UPLOADS)).rejects.toThrow('Google answered something unexpected: items.0.liveStreamingDetails.actualStartTime')
    })

    it('is cut short by its signal, besides its timeout', async () => {
      fetchMock.mockImplementation(
        (_, init) => new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))),
      )
      const stopping = new AbortController()

      const reading = youtube.uploads(TOKEN, UPLOADS, { signal: stopping.signal })
      stopping.abort()

      await expect(reading).rejects.toBeInstanceOf(GoogleUnavailable)
    })
  })

  describe('videos', () => {
    // An id of 11 characters for the video n.
    const idOf = (n: number) => `video${String(n).padStart(6, '0')}`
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

    it('reads every page of the uploads, then their videos, 50 at a time', async () => {
      const ids = Array.from({ length: 120 }, (_, n) => idOf(n))
      answers([ids.slice(0, 50), ids.slice(50, 100), ids.slice(100)])

      expect((await youtube.videos(TOKEN, UPLOADS)).map(({ id }) => id)).toEqual(ids)

      const [, second, third, ...videos] = urls()
      expect(second.searchParams.get('pageToken')).toBe('1')
      expect(third.searchParams.get('pageToken')).toBe('2')
      expect(videos.map((url) => url.searchParams.get('id')!.split(',').length)).toEqual([50, 50, 20])
    })

    it('gives the public videos, with when they were published, and when their live started, but not those that are only scheduled', async () => {
      answers(
        [[idOf(1), idOf(2), idOf(3), idOf(4), idOf(5), idOf(6)]],
        [
          video(idOf(2), 'none', { actualStartTime: '2026-09-30T23:00:00Z' }),
          video(idOf(3), 'none', undefined, 'unlisted'),
          video(idOf(4), 'none', undefined, 'private'),
          video(idOf(5), 'upcoming'),
          video(idOf(6), 'live', { actualStartTime: '2026-10-01T11:00:00Z' }),
        ],
      )

      expect(await youtube.videos(TOKEN, UPLOADS)).toEqual([
        { id: idOf(1), title: `Title of ${idOf(1)}`, publishedAt: new Date('2026-10-01T12:00:00Z'), liveStartedAt: null },
        { id: idOf(2), title: `Title of ${idOf(2)}`, publishedAt: new Date('2026-10-01T12:00:00Z'), liveStartedAt: new Date('2026-09-30T23:00:00Z') },
        { id: idOf(6), title: `Title of ${idOf(6)}`, publishedAt: new Date('2026-10-01T12:00:00Z'), liveStartedAt: new Date('2026-10-01T11:00:00Z') },
      ])
    })

    it('is empty when the channel has no uploads, whether YouTube answers with none or with a 404, without asking for videos', async () => {
      answers([[]])
      expect(await youtube.videos(TOKEN, UPLOADS)).toEqual([])

      youtubeAnswers(notFound('playlistNotFound'))
      expect(await youtube.videos(TOKEN, UPLOADS)).toEqual([])

      expect(urls().map((url) => url.pathname)).toEqual(['/youtube/v3/playlistItems', '/youtube/v3/playlistItems'])
    })

    it('fails when YouTube no longer finds the uploads partway through them', async () => {
      fetchMock.mockImplementation(async (url) =>
        new URL(url).searchParams.has('pageToken')
          ? notFound('playlistNotFound')()
          : Response.json({ items: [{ contentDetails: { videoId: idOf(1) } }], nextPageToken: '1' }),
      )

      await expect(youtube.videos(TOKEN, UPLOADS)).rejects.toThrow('partway')
    })

    it('fails rather than reading pages forever', async () => {
      fetchMock.mockImplementation(async () => Response.json({ items: [], nextPageToken: 'again' }))

      await expect(youtube.videos(TOKEN, UPLOADS)).rejects.toThrow('more than 100 pages')
    })

    it("fails when a public video isn't as expected", async () => {
      answers([[idOf(1)]], [{ ...video(idOf(1)), snippet: { title: 'No date', liveBroadcastContent: 'none' } } as unknown as ReturnType<typeof video>])
      await expect(youtube.videos(TOKEN, UPLOADS)).rejects.toThrow('Google answered something unexpected: items.0.snippet.publishedAt')
    })
  })

  describe('createBroadcast', () => {
    const BROADCAST = { title: 'AURORE | parking.radio | 2026.10.01', description: 'AURORE', start: new Date('2026-10-02T01:00:00Z'), privacy: 'unlisted' as const, latency: 'ultraLow' as const, dvr: false }

    it("creates it with what's chosen, and the settings that never are, in a single request, and gives its id", async () => {
      youtubeAnswers(() => Response.json({ id: 'broadcast01' }))

      expect(await youtube.createBroadcast(TOKEN, BROADCAST)).toBe('broadcast01')

      expect(fetchMock).toHaveBeenCalledOnce()
      const [url, init] = fetchMock.mock.calls[0]
      expect(url).toBe('https://www.googleapis.com/youtube/v3/liveBroadcasts?part=snippet%2Cstatus%2CcontentDetails&fields=id')
      expect(init.method).toBe('POST')
      const headers = new Headers(init.headers)
      expect([headers.get('authorization'), headers.get('content-type')]).toEqual([`Bearer ${TOKEN}`, 'application/json'])
      expect(JSON.parse(init.body as string)).toEqual({
        snippet: { title: BROADCAST.title, description: 'AURORE', scheduledStartTime: '2026-10-02T01:00:00.000Z', categoryId: '10' },
        status: { privacyStatus: 'unlisted', selfDeclaredMadeForKids: false },
        contentDetails: { latencyPreference: 'ultraLow', enableDvr: false, enableAutoStart: true, enableAutoStop: true, monitorStream: { enableMonitorStream: false } },
      })
    })

    it("doesn't take an answer without its id for a refusal, since there can be a broadcast", async () => {
      youtubeAnswers(() => Response.json({}))
      await expect(youtube.createBroadcast(TOKEN, BROADCAST)).rejects.toBeInstanceOf(GoogleUnavailable)
    })

    it.each([
      // There can be one, e.g. an earlier request's.
      ['ALREADY_EXISTS', 409, GoogleUnavailable, 'YouTube says that this broadcast already exists'],
      ['userRequestsExceedRateLimit', 403, GoogleUnavailable, 'Google refuses requests for now: userRequestsExceedRateLimit'],
      ['invalidTitle', 400, YouTubeRefused, 'Google refused: invalidTitle'],
    ])('only takes for a refusal what means that there is no broadcast: %s', async (reason, status, type, message) => {
      youtubeAnswers(() => Response.json({ error: { code: status, errors: [{ reason }] } }, { status }))
      const failure = youtube.createBroadcast(TOKEN, BROADCAST)
      await expect(failure).rejects.toBeInstanceOf(type)
      await expect(failure).rejects.toThrow(message)
    })
  })

  describe('deleteBroadcast', () => {
    const ID = 'broadcast01'
    // Answers the request for the broadcast's status with `lifeCycleStatus`, or without a broadcast, and its deletion with
    // `deletion`.
    function answers(lifeCycleStatus: string | null, { deletion = () => new Response(null, { status: 204 }), snippet }: { deletion?: () => Response; snippet?: object } = {}) {
      fetchMock.mockImplementation(async (_, { method }) => (method === 'DELETE' ? deletion() : Response.json(lifeCycleStatus ? { items: [{ status: { lifeCycleStatus }, snippet }] } : {})))
    }
    const requests = () => fetchMock.mock.calls.map(([url, { method = 'GET' }]) => `${method} ${decodeURIComponent(url.replace('https://www.googleapis.com/youtube/v3', ''))}`)
    const ASKS = `GET /liveBroadcasts?part=snippet,status&id=${ID}&fields=items(snippet/actualStartTime,status/lifeCycleStatus)`

    it.each(['created', 'ready', 'testStarting', 'testing', 'revoked'])("deletes one that's %s, once YouTube has said so", async (status) => {
      answers(status)
      expect(await youtube.deleteBroadcast(TOKEN, ID)).toBe('deleted')
      expect(requests()).toEqual([ASKS, `DELETE /liveBroadcasts?id=${ID}`])
      expect(new Headers(fetchMock.mock.calls[1][1].headers).get('authorization')).toBe(`Bearer ${TOKEN}`)
    })

    it.each(['liveStarting', 'live', 'complete'])("never deletes one whose live is starting, has started, or is over: %s", async (status) => {
      answers(status)
      expect(await youtube.deleteBroadcast(TOKEN, ID)).toBe('started')
      expect(requests()).toEqual([ASKS])
    })

    it.each(['revoked', 'ready'])('never deletes one that has a start, whatever its status, e.g. once it was taken down: %s', async (status) => {
      answers(status, { snippet: { actualStartTime: '2026-10-02T01:00:00Z' } })
      expect(await youtube.deleteBroadcast(TOKEN, ID)).toBe('started')
      expect(requests()).toEqual([ASKS])
    })

    it("doesn't delete one whose status it doesn't know", async () => {
      answers('paused')
      await expect(youtube.deleteBroadcast(TOKEN, ID)).rejects.toBeInstanceOf(GoogleUnavailable)
      expect(requests()).toEqual([ASKS])
    })

    it("takes one that YouTube doesn't have for gone, at either request", async () => {
      answers(null)
      expect(await youtube.deleteBroadcast(TOKEN, ID)).toBe('gone')
      expect(requests()).toEqual([ASKS])

      answers('ready', { deletion: notFound('liveBroadcastNotFound') })
      expect(await youtube.deleteBroadcast(TOKEN, ID)).toBe('gone')
    })

    it("fails when YouTube doesn't delete it, e.g. since it started in the meantime", async () => {
      answers('ready', { deletion: () => Response.json({ error: { code: 403, errors: [{ reason: 'liveBroadcastDeletionNotAllowed' }] } }, { status: 403 }) })
      const failure = youtube.deleteBroadcast(TOKEN, ID)
      await expect(failure).rejects.toBeInstanceOf(YouTubeRefused)
      await expect(failure).rejects.toThrow("YouTube doesn't let this broadcast be deleted in its current state")
    })
  })

  describe('readChat', () => {
    const message = (id: string, displayMessage: string | undefined, authorDetails?: object) => ({
      id,
      snippet: { type: 'textMessageEvent', publishedAt: '2026-10-01T11:05:00.123456Z', displayMessage },
      authorDetails: { displayName: '@lea', isChatOwner: false, ...authorDetails },
    })

    it("reads the latest messages, then those since a page, with its token, for 5 units each, and says how long to wait", async () => {
      youtubeAnswers(() => Response.json({ items: [message('m1', 'Allo'), message('m2', 'Salut', { displayName: 'Parking Radio', isChatOwner: true })], nextPageToken: 'page-2', pollingIntervalMillis: 4210 }))

      expect(await youtube.readChat(TOKEN, 'the-chat')).toEqual({
        messages: [
          { id: 'm1', author: '@lea', text: 'Allo', sentAt: new Date('2026-10-01T11:05:00.123Z'), byChannel: false },
          { id: 'm2', author: 'Parking Radio', text: 'Salut', sentAt: new Date('2026-10-01T11:05:00.123Z'), byChannel: true },
        ],
        pageToken: 'page-2',
        waitMs: 4210,
      })
      await youtube.readChat(TOKEN, 'the-chat', { pageToken: 'page-2' })

      const [first, second] = urls()
      expect(first.pathname).toBe('/youtube/v3/liveChat/messages')
      expect(Object.fromEntries(first.searchParams)).toEqual({
        part: 'id,snippet,authorDetails',
        liveChatId: 'the-chat',
        hl: 'fr',
        fields: 'nextPageToken,pollingIntervalMillis,items(id,snippet(type,publishedAt,displayMessage),authorDetails(displayName,isChatOwner))',
      })
      expect(second.searchParams.get('pageToken')).toBe('page-2')
      expect(count.mock.calls).toEqual([[5], [5]])
    })

    it("leaves out what has no text or no author, e.g. the trace of a deleted message, and what it can't read, but not the others", async () => {
      const tombstone = { id: 'm1', snippet: { type: 'tombstone', publishedAt: '2026-10-01T11:05:00Z' } }
      youtubeAnswers(() => Response.json({ items: [tombstone, message('m2', undefined), message('m3', ''), { id: 'm4' }, null, message('m5', 'Allo')] }))

      const { messages, pageToken, waitMs } = await youtube.readChat(TOKEN, 'the-chat')
      expect(messages.map(({ id }) => id)).toEqual(['m5'])
      expect([pageToken, waitMs]).toEqual([undefined, 0])
    })

    it('leaves out that someone was banned, even with a text, but not e.g. a new member', async () => {
      const event = (id: string, type: string) => ({ ...message(id, 'Texte'), snippet: { ...message(id, 'Texte').snippet, type } })
      youtubeAnswers(() => Response.json({ items: [event('m1', 'userBannedEvent'), event('m2', 'newSponsorEvent')] }))
      expect((await youtube.readChat(TOKEN, 'the-chat')).messages.map(({ id }) => id)).toEqual(['m2'])
    })

    it.each([
      [403, 'liveChatEnded'],
      [400, 'pageTokenInvalid'],
    ])("fails with YouTube's code when it refuses: %i %s", async (status, reason) => {
      youtubeAnswers(() => Response.json({ error: { code: status, errors: [{ reason }] } }, { status }))
      const failure = youtube.readChat(TOKEN, 'the-chat')
      await expect(failure).rejects.toBeInstanceOf(YouTubeRefused)
      await expect(failure).rejects.toMatchObject({ code: reason })
    })

    it.each([
      ['quotaExceeded', true],
      ['rateLimitExceeded', false],
    ])("tells the day's quota being used up from too many requests at once: %s", async (reason, quotaUsedUp) => {
      youtubeAnswers(() => Response.json({ error: { code: 403, errors: [{ reason }] } }, { status: 403 }))
      const failure = youtube.readChat(TOKEN, 'the-chat')
      await expect(failure).rejects.toBeInstanceOf(GoogleBusy)
      await expect(failure).rejects.toMatchObject({ quotaUsedUp })
    })
  })

  describe('writeChat', () => {
    const write = (signal?: AbortSignal) => youtube.writeChat(TOKEN, 'the-chat', '[Discord] marc : Allo', signal)
    const refuses = (status: number, reason: string) => youtubeAnswers(() => Response.json({ error: { code: status, errors: [{ reason }] } }, { status }))

    it('writes in the chat, for 20 units, whatever YouTube answers once it has taken it', async () => {
      for (const answer of [() => Response.json({ id: 'm1' }), () => new Response('')]) {
        youtubeAnswers(answer)
        await write()
      }
      const [url, init] = fetchMock.mock.calls[0]
      expect(new URL(url).pathname).toBe('/youtube/v3/liveChat/messages')
      expect(new URL(url).searchParams.get('part')).toBe('snippet')
      expect(init.method).toBe('POST')
      expect(JSON.parse(init.body as string)).toEqual({ snippet: { liveChatId: 'the-chat', type: 'textMessageEvent', textMessageDetails: { messageText: '[Discord] marc : Allo' } } })
      expect(count.mock.calls).toEqual([[20], [20]])
    })

    // The relay writes again what YouTube surely didn't take, so what leaves a doubt can't pass for it.
    it.each([
      ['refuses the message', 400, 'INVALID_REQUEST_METADATA', ChatMessageRefused],
      ['refuses it for something else', 403, 'forbidden', YouTubeRefused],
      ['refuses the token', 401, 'authError', YouTubeTokenRefused],
      ['refuses requests for now', 403, 'rateLimitExceeded', GoogleBusy],
    ])('says that YouTube surely has no message when it %s', async (_, status, reason, type) => {
      refuses(status, reason)
      const error = await write().catch((error: unknown) => error)
      expect(error).toBeInstanceOf(type)
      expect(error instanceof ChatMessageRefused).toBe(type === ChatMessageRefused)
    })

    it.each<[string, () => void]>([
      ['fails', () => refuses(500, 'internalError')],
      ['fails without a code', () => youtubeAnswers(() => new Response('Bad gateway', { status: 502 }))],
      ['answers without a code', () => youtubeAnswers(() => new Response('Not found', { status: 404 }))],
      ["doesn't answer in time", () => fetchMock.mockRejectedValue(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))],
      ['is cut off while it answers', () => youtubeAnswers(() => new Response(new ReadableStream({ start: (body) => body.error(new Error('terminated')) })))],
    ])("doesn't say so when YouTube %s", async (_, arrange) => {
      arrange()
      const error = await write().catch((error: unknown) => error)
      expect(error).toBeInstanceOf(GoogleUnavailable)
      expect(error).not.toBeInstanceOf(GoogleBusy)
    })
  })

  it("gives YouTube's page of a live's chat, without asking for anything", () => {
    expect(youtube.chatPageOf('dQw4w9WgXcQ')).toBe('https://www.youtube.com/live_chat?v=dQw4w9WgXcQ')
    expect(fetchMock).not.toHaveBeenCalled()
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
