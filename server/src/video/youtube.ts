import { z } from 'zod'
import { whyUnreachable } from '../api/errors.js'
import { YOUTUBE_VIDEO_ID, thumbnailUrl } from '../sessions/links.js'
import { GoogleUnavailable, YouTubeRefused, sendToYouTube } from './google.js'
import type { CountRequest } from './google.js'

// A minimal client for the YouTube Data API (https://developers.google.com/youtube/v3/docs), which reads a channel with an
// access token of its Google login, creates broadcasts on it, or deletes them (see docs/design/server/video.md), and reads
// its lives' chats, and writes in them, for the relay (see "The relay" in docs/design/server/chat.md). What its requests
// cost of the daily quota is counted where they're sent (see `sendToYouTube`). And whether YouTube has a video's thumbnail,
// which it's asked without the API, at no cost (see `hasThumbnail`).
//
// YouTube's answers are checked against these schemas rather than trusted.
const REQUEST_TIMEOUT_MS = 10_000

const VideoId = z.string().regex(YOUTUBE_VIDEO_ID)

// A page of a playlist's videos, with the token of the next page, if there's one.
const PlaylistPage = z.object({
  items: z.array(z.object({ contentDetails: z.object({ videoId: VideoId }) })).optional(),
  nextPageToken: z.string().min(1).optional(),
})

// What's read of the videos, which is all YouTube answers with.
const VIDEO_PARTS = 'snippet,status,liveStreamingDetails'
const VIDEO_FIELDS =
  'items(id,snippet(title,publishedAt,liveBroadcastContent),status(privacyStatus),liveStreamingDetails(scheduledStartTime,actualStartTime,actualEndTime,activeLiveChatId))'

const Instant = z.iso.datetime({ offset: true })
const PublicVideo = z.object({
  id: VideoId,
  status: z.object({ privacyStatus: z.literal('public') }),
  snippet: z.object({ title: z.string(), publishedAt: Instant, liveBroadcastContent: z.string() }),
  liveStreamingDetails: z
    .object({
      scheduledStartTime: Instant.optional(),
      actualStartTime: Instant.optional(),
      actualEndTime: Instant.optional(),
      activeLiveChatId: z.string().min(1).optional(),
    })
    .optional(),
})

const StartedVideo = z.object({ id: z.string(), liveStreamingDetails: z.object({ actualStartTime: z.string().min(1) }) })

// Only the public ones, without the videos YouTube doesn't show anymore, e.g. one deleted since the uploads were read. The
// others are left out by their status alone, so that nothing else about them can fail the request. And the ids of those
// whose live has started, even if it has ended since, whatever their status.
const Videos = z
  .object({ items: z.array(z.looseObject({ status: z.object({ privacyStatus: z.string() }) })).default([]) })
  .transform(({ items }) => ({
    items: items.filter(({ status }) => status.privacyStatus === 'public'),
    started: items.flatMap((video) => StartedVideo.safeParse(video).data?.id ?? []),
  }))
  .pipe(z.object({ items: z.array(PublicVideo), started: z.array(z.string()) }))

// How many videos a page of a playlist, or a request for videos, has at most, as YouTube allows: either costs a unit. And
// how many pages are read at most, so that a list that never ends fails rather than being read forever. A page of the
// newest uploads is also what the lives are read from (see "Reading YouTube" in docs/design/server/video.md).
const PAGE_SIZE = 50
const MAX_PAGES = 100

// How many of the sets' broadcasts are asked about at most, along with the newest uploads, in a request for PAGE_SIZE
// videos, so that broadcasts that never start don't leave the uploads out.
export const MAX_PENDING = 25

// What's chosen for each broadcast besides its text and its start, and what the server suggests, which is what the studio
// uses in OBS (see "Settings" in docs/design/server/video.md).
export const LATENCIES = ['normal', 'low', 'ultraLow'] as const
type BroadcastChoices = { latency: (typeof LATENCIES)[number]; dvr: boolean }
export const BROADCAST_DEFAULTS: BroadcastChoices = { latency: 'normal', dvr: true }

// How every broadcast is created.
const BROADCAST_SETTINGS = {
  snippet: { categoryId: '10' }, // Music
  status: { selfDeclaredMadeForKids: false },
  contentDetails: {
    // It starts and ends with the stream, so that nobody has to do either in OBS, or can forget to.
    enableAutoStart: true,
    enableAutoStop: true,
    monitorStream: { enableMonitorStream: false },
  },
}
// Longer than the other requests': when this one is cut short, the broadcast can be created without anyone knowing.
const CREATE_TIMEOUT_MS = 30_000

const CreatedBroadcast = z.object({ id: VideoId })

// Whether a broadcast's live has started, or is about to, after which there's a recording, by each status that YouTube gives
// it (https://developers.google.com/youtube/v3/live/docs/liveBroadcasts#status.lifeCycleStatus). Another status fails the
// request, rather than being taken for either. One with a start has started whatever its status, e.g. once it's revoked.
// There's no broadcast when YouTube doesn't have it.
const HAS_STARTED = { created: false, ready: false, testStarting: false, testing: false, liveStarting: true, live: true, complete: true, revoked: false }
const LifeCycleStatus = z.enum(Object.keys(HAS_STARTED) as (keyof typeof HAS_STARTED)[])
const BroadcastState = z.object({ status: z.object({ lifeCycleStatus: LifeCycleStatus }), snippet: z.object({ actualStartTime: z.string().optional() }).optional() })
const BroadcastStates = z.object({ items: z.array(BroadcastState).max(1).default([]) })

// What reading a page of a live's chat, and writing a message in it, cost of the quota.
export const CHAT_READ_UNITS = 5
const CHAT_WRITE_UNITS = 20

// The codes with which YouTube refuses a message of a live's chat for what it is, e.g. since it repeats another one:
// https://developers.google.com/youtube/v3/live/docs/errors.
const MESSAGE_REFUSED = new Set(['INVALID_REQUEST_METADATA', 'messageTextInvalid'])

// YouTube refused a message of a live's chat for what it is.
export class ChatMessageRefused extends YouTubeRefused {}

// A message of a live's chat, of those that have a text and an author, but not that someone was banned. The others, e.g. the
// trace of one that was deleted, are left out, rather than failing the read, which would keep every other message from being
// read.
const TextMessage = z.object({
  id: z.string().min(1),
  snippet: z.object({ type: z.string().refine((type) => type !== 'userBannedEvent'), publishedAt: Instant, displayMessage: z.string().min(1) }),
  authorDetails: z.object({ displayName: z.string(), isChatOwner: z.boolean().default(false) }),
})
const ChatPage = z.object({
  items: z.array(z.unknown()).default([]),
  nextPageToken: z.string().min(1).optional(),
  pollingIntervalMillis: z.number().nonnegative().default(0),
})

// A video that's live: it has started, and hasn't ended, as YouTube says. Without `chatId`, it has no chat.
export type Live = { id: string; title: string; startedAt: Date; chatId?: string }

// A message of a live's chat, with when it was sent, and whether the channel itself wrote it.
export type LiveChatMessage = { id: string; author: string; text: string; sentAt: Date; byChannel: boolean }

// A live that's scheduled, and hasn't started: when it's scheduled to start, which isn't when it really starts.
export type ScheduledLive = { id: string; title: string; scheduledStart: Date }

// What's read of a channel's newest uploads: the public ones that are live, and those that are scheduled. And, of the
// sets' broadcasts that were asked about, the ids of those that have started.
export type Uploads = { lives: Live[]; scheduled: ScheduledLive[]; started: string[] }

// A broadcast to create, scheduled at `start`.
export type NewBroadcast = { title: string; description: string; start: Date; privacy: 'public' | 'unlisted' } & BroadcastChoices

// A public video of a channel's, as `videos` reads it: when it was published, and when its live started, for a video that
// was a live, or is one.
export type ChannelVideo = { id: string; title: string; publishedAt: Date; liveStartedAt: Date | null }

export type YouTube = {
  // The public lives among the PAGE_SIZE newest videos of an uploads playlist. Throws a YouTubeRefused, e.g. a
  // YouTubeTokenRefused, or a GoogleUnavailable, e.g. when YouTube can't be reached, refuses requests for now, or
  // gives a video's id that isn't one. `signal` cuts the requests short, besides their timeout. `pending` are the ids of
  // the sets' broadcasts to ask about, at most MAX_PENDING, which take the place of as many uploads that aren't.
  uploads(token: string, uploadsPlaylistId: string, options?: { pending?: string[]; signal?: AbortSignal }): Promise<Uploads>
  // Every public video of an uploads playlist, but the lives that are only scheduled, page after page. Throws like
  // `uploads`, and when there are more pages than there should be.
  videos(token: string, uploadsPlaylistId: string): Promise<ChannelVideo[]>
  // Creates a broadcast, and gives its id, which is its video's. Throws like `uploads`: a YouTubeRefused means that there's
  // no broadcast, while there can be one after any other error.
  createBroadcast(token: string, broadcast: NewBroadcast): Promise<string>
  // Deletes the broadcast `id`, unless YouTube says that its live is starting, has started, or is over: it then returns
  // "started", or "gone" when YouTube doesn't have it. Throws like `uploads`: it can be deleted all the same after a
  // GoogleUnavailable.
  deleteBroadcast(token: string, id: string): Promise<'deleted' | 'started' | 'gone'>
  // The messages of the chat `chatId` of a live since the page that `pageToken` came with, or else its latest, the oldest
  // first, with the token of the next page, and how long YouTube asks to wait before reading it. Throws like `uploads`, e.g.
  // a YouTubeRefused with the code "liveChatEnded", or "pageTokenInvalid". `signal` cuts the request short, besides its
  // timeout.
  readChat(token: string, chatId: string, options?: { pageToken?: string; signal?: AbortSignal }): Promise<{ messages: LiveChatMessage[]; pageToken?: string; waitMs: number }>
  // Writes `text`, of up to 200 characters, in the chat `chatId` of a live, as the channel. Throws like `uploads`: YouTube
  // surely didn't take the message after a YouTubeRefused, e.g. a ChatMessageRefused, or after a GoogleBusy, while it can be
  // there after any other error.
  writeChat(token: string, chatId: string, text: string, signal?: AbortSignal): Promise<void>
  // The page that shows the chat of the live `videoId`: its address, or its path on the site.
  chatPageOf(videoId: string): string
  // Whether YouTube has the 1280 × 720 size of the video's thumbnail, at the address of a set's cover (see "Covers" in
  // docs/design/server/sessions.md). Throws when YouTube can't tell, e.g. when it can't be reached, or answers otherwise.
  // `signal` cuts the request short, besides its timeout.
  hasThumbnail(videoId: string, signal?: AbortSignal): Promise<boolean>
}

// The ids of a page of the videos of an uploads playlist, the newest first, and the token of the next page, if there's one,
// which `pageToken` then asks for. Null when YouTube finds no such playlist, which is what it answers for the uploads of a
// channel that has none.
async function uploadsPage(
  count: CountRequest,
  token: string,
  playlistId: string,
  { pageToken, signal }: { pageToken?: string; signal?: AbortSignal },
): Promise<{ ids: string[]; nextPageToken?: string } | null> {
  // Only what's read of the answers (https://developers.google.com/youtube/v3/getting-started#partial), which costs no
  // more, rather than every video's description, thumbnails and so on.
  const fields = 'nextPageToken,items/contentDetails/videoId'
  const query = { part: 'contentDetails', playlistId, maxResults: String(PAGE_SIZE), fields, ...(pageToken && { pageToken }) }
  try {
    const { items, nextPageToken } = await sendToYouTube(count, token, 'playlistItems', query, PlaylistPage, { signal })
    return { ids: (items ?? []).map((item) => item.contentDetails.videoId), nextPageToken }
  } catch (error) {
    if (error instanceof YouTubeRefused && error.code === 'playlistNotFound') return null
    throw error
  }
}

// The public ones of up to PAGE_SIZE videos, and the ids of those that have started (see `Videos`).
function readVideos(count: CountRequest, token: string, ids: string[], signal?: AbortSignal) {
  return sendToYouTube(count, token, 'videos', { part: VIDEO_PARTS, id: ids.join(','), fields: VIDEO_FIELDS }, Videos, { signal })
}

export const youtubeApi = (count: CountRequest): YouTube => ({
  async uploads(token, uploadsPlaylistId, { pending = [], signal } = {}) {
    const uploads = (await uploadsPage(count, token, uploadsPlaylistId, { signal }))?.ids ?? []
    const ids = [...new Set([...pending, ...uploads])].slice(0, PAGE_SIZE)
    if (ids.length === 0) return { lives: [], scheduled: [], started: [] }

    const { items, started } = await readVideos(count, token, ids, signal)
    const lives: Live[] = []
    const scheduled: ScheduledLive[] = []
    for (const { id, snippet, liveStreamingDetails: details } of items) {
      // A broadcast that was only asked about isn't one of the channel's lives.
      if (!uploads.includes(id)) continue
      // `liveBroadcastContent` is "upcoming" for a live that's only scheduled, and "none" for any other video, a live that
      // has ended included.
      if (snippet.liveBroadcastContent === 'live' && details?.actualStartTime && !details.actualEndTime) {
        lives.push({ id, title: snippet.title, startedAt: new Date(details.actualStartTime), chatId: details.activeLiveChatId })
      } else if (snippet.liveBroadcastContent === 'upcoming' && details?.scheduledStartTime) {
        scheduled.push({ id, title: snippet.title, scheduledStart: new Date(details.scheduledStartTime) })
      }
    }
    return { lives, scheduled, started: started.filter((id) => pending.includes(id)) }
  },

  async videos(token, uploadsPlaylistId) {
    const ids: string[] = []
    let pages = 0
    let pageToken: string | undefined
    do {
      if (pages++ === MAX_PAGES) throw new Error(`YouTube gave more than ${MAX_PAGES} pages of videos`)
      const page = await uploadsPage(count, token, uploadsPlaylistId, { pageToken })
      if (!page) {
        // The uploads can only be missing from the start, when the channel has none.
        if (pages > 1) throw new Error('YouTube no longer finds the uploads, partway through them')
        return []
      }
      ids.push(...page.ids)
      pageToken = page.nextPageToken
    } while (pageToken)

    const videos: z.infer<typeof PublicVideo>[] = []
    for (let start = 0; start < ids.length; start += PAGE_SIZE) videos.push(...(await readVideos(count, token, ids.slice(start, start + PAGE_SIZE))).items)
    return videos
      .filter(({ snippet }) => snippet.liveBroadcastContent !== 'upcoming')
      .map(({ id, snippet, liveStreamingDetails: details }) => ({
        id,
        title: snippet.title,
        publishedAt: new Date(snippet.publishedAt),
        liveStartedAt: details?.actualStartTime ? new Date(details.actualStartTime) : null,
      }))
  },

  async createBroadcast(token, { title, description, start, privacy, latency, dvr }) {
    const broadcast = {
      ...BROADCAST_SETTINGS,
      snippet: { ...BROADCAST_SETTINGS.snippet, title, description, scheduledStartTime: start.toISOString() },
      status: { ...BROADCAST_SETTINGS.status, privacyStatus: privacy },
      contentDetails: { ...BROADCAST_SETTINGS.contentDetails, latencyPreference: latency, enableDvr: dvr },
    }
    const query = { part: 'snippet,status,contentDetails', fields: 'id' }
    try {
      return (await sendToYouTube(count, token, 'liveBroadcasts', query, CreatedBroadcast, { insert: broadcast, timeoutMs: CREATE_TIMEOUT_MS })).id
    } catch (error) {
      // The one refusal after which there can be a broadcast, e.g. an earlier request's.
      if (error instanceof YouTubeRefused && error.code === 'ALREADY_EXISTS') throw new GoogleUnavailable('YouTube says that this broadcast already exists')
      throw error
    }
  },

  async deleteBroadcast(token, id) {
    try {
      const query = { part: 'snippet,status', id, fields: 'items(snippet/actualStartTime,status/lifeCycleStatus)' }
      const [broadcast] = (await sendToYouTube(count, token, 'liveBroadcasts', query, BroadcastStates)).items
      if (!broadcast) return 'gone'
      if (HAS_STARTED[broadcast.status.lifeCycleStatus] || broadcast.snippet?.actualStartTime) return 'started'
      await sendToYouTube(count, token, 'liveBroadcasts', { id }, z.unknown(), { method: 'DELETE' })
      return 'deleted'
    } catch (error) {
      if (error instanceof YouTubeRefused && error.code === 'liveBroadcastNotFound') return 'gone'
      throw error
    }
  },

  async readChat(token, chatId, { pageToken, signal } = {}) {
    // In French, for the texts that YouTube writes itself, e.g. a new membership's.
    const fields = 'nextPageToken,pollingIntervalMillis,items(id,snippet(type,publishedAt,displayMessage),authorDetails(displayName,isChatOwner))'
    const query = { part: 'id,snippet,authorDetails', liveChatId: chatId, hl: 'fr', fields, ...(pageToken && { pageToken }) }
    const page = await sendToYouTube(count, token, 'liveChat/messages', query, ChatPage, { units: CHAT_READ_UNITS, signal })
    const messages = page.items.flatMap((item) => TextMessage.safeParse(item).data ?? [])
    return {
      messages: messages.map(({ id, snippet, authorDetails }) => ({
        id,
        author: authorDetails.displayName,
        text: snippet.displayMessage,
        sentAt: new Date(snippet.publishedAt),
        byChannel: authorDetails.isChatOwner,
      })),
      pageToken: page.nextPageToken,
      waitMs: page.pollingIntervalMillis,
    }
  },

  async writeChat(token, chatId, text, signal) {
    const message = { snippet: { liveChatId: chatId, type: 'textMessageEvent', textMessageDetails: { messageText: text } } }
    try {
      await sendToYouTube(count, token, 'liveChat/messages', { part: 'snippet', fields: 'id' }, z.unknown(), { insert: message, units: CHAT_WRITE_UNITS, signal })
    } catch (error) {
      if (error instanceof YouTubeRefused && error.code && MESSAGE_REFUSED.has(error.code)) throw new ChatMessageRefused(error.message, error.code)
      throw error
    }
  },

  // https://support.google.com/youtube/answer/2524549.
  chatPageOf: (videoId) => `https://www.youtube.com/live_chat?v=${videoId}`,

  // From the status alone, which a HEAD request gets without the image: 200 when YouTube has it, and 404 when it doesn't,
  // which it answers to a GET with a 120 × 90 grey placeholder.
  async hasThumbnail(videoId, signal) {
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    let response: Response
    try {
      response = await fetch(thumbnailUrl(videoId), { method: 'HEAD', signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
    } catch (error) {
      if (signal?.aborted) throw signal.reason
      throw new Error(`YouTube cannot be reached for a thumbnail: ${whyUnreachable(error)}`, { cause: error })
    }
    if (response.status === 200) return true
    if (response.status === 404) return false
    throw new Error(`YouTube responded to a thumbnail with ${response.status}`)
  },
})
